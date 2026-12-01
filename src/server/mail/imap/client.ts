import {
  type ImapArg,
  type RawResponse,
  type Tagged,
  isContinuation,
  parseTagged,
  responseCode,
  responseText,
  takeResponse,
} from "./protocol";
import { authPlain, base64Utf8, capabilities, dotStuff, takeReply } from "./smtp-protocol";
import type { SmtpReply } from "./smtp-protocol";

/**
 * IMAP and SMTP over Workers TCP sockets (`cloudflare:sockets`), TLS only: implicit TLS or
 * STARTTLS, never plain text. Everything about the protocols themselves is in ./protocol.ts and
 * ./smtp-protocol.ts; this file moves bytes and enforces deadlines.
 */

export type ServerConfig = { host: string; port: number; secure: "tls" | "starttls" };

export class MailServerError extends Error {}
/** The server refused the username or password. */
export class MailAuthFailed extends MailServerError {}

type CfSocket = {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close(): Promise<void>;
  startTls(options?: { expectedServerHostname?: string }): CfSocket;
};

async function openSocket(cfg: ServerConfig): Promise<CfSocket> {
  // Left for wrangler to resolve: workerd provides it (see OpenNext's `serverExternals`).
  const { connect } = (await import(/* webpackIgnore: true */ "cloudflare:sockets")) as {
    connect: (address: { hostname: string; port: number }, options: unknown) => CfSocket;
  };
  return connect(
    { hostname: cfg.host, port: cfg.port },
    { secureTransport: cfg.secure === "tls" ? "on" : "starttls", allowHalfOpen: false },
  );
}

/** A socket with a read buffer and a deadline every read and write must meet. */
class Wire {
  private reader!: ReadableStreamDefaultReader<Uint8Array>;
  private writer!: WritableStreamDefaultWriter<Uint8Array>;
  buffer: Uint8Array = new Uint8Array(0);

  constructor(
    private socket: CfSocket,
    private host: string,
    public deadline: number,
  ) {
    this.attach();
  }

  private attach() {
    this.reader = this.socket.readable.getReader();
    this.writer = this.socket.writable.getWriter();
  }

  private timeout<T>(p: Promise<T>): Promise<T> {
    const left = this.deadline - Date.now();
    if (left <= 0) return Promise.reject(new MailServerError("The mail server took too long"));
    let timer: ReturnType<typeof setTimeout>;
    return Promise.race([
      p,
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () => reject(new MailServerError("The mail server took too long")),
          left,
        );
      }),
    ]).finally(() => clearTimeout(timer));
  }

  async more(): Promise<void> {
    const { value, done } = await this.timeout(this.reader.read());
    if (done || !value) throw new MailServerError("The mail server closed the connection");
    const next = new Uint8Array(this.buffer.length + value.length);
    next.set(this.buffer);
    next.set(value, this.buffer.length);
    this.buffer = next;
  }

  async write(data: Uint8Array | string): Promise<void> {
    await this.timeout(
      this.writer.write(typeof data === "string" ? new TextEncoder().encode(data) : data),
    );
  }

  /** STARTTLS: from here on everything is encrypted, and the certificate must name the host. */
  upgrade(): void {
    this.reader.releaseLock();
    this.writer.releaseLock();
    this.socket = this.socket.startTls({ expectedServerHostname: this.host });
    this.buffer = new Uint8Array(0);
    this.attach();
  }

  async close(): Promise<void> {
    try {
      this.reader.releaseLock();
      this.writer.releaseLock();
    } catch {}
    await this.socket.close().catch(() => {});
  }
}

// ── IMAP ────────────────────────────────────────────────────────────────────────────────────

export type CommandResult = { untagged: RawResponse[]; tagged: Tagged };

export class ImapClient {
  private seq = 0;
  capabilities = new Set<string>();

  private constructor(private wire: Wire) {}

  static async open(cfg: ServerConfig, timeoutMs = 20_000): Promise<ImapClient> {
    const wire = new Wire(await openSocket(cfg), cfg.host, Date.now() + timeoutMs);
    const client = new ImapClient(wire);
    try {
      const greeting = await client.next();
      const text = responseText(greeting);
      if (/^\* BYE/i.test(text)) throw new MailServerError("The mail server turned us away");
      client.noteCapabilities(text);
      if (cfg.secure === "starttls") {
        await client.command("STARTTLS");
        wire.upgrade();
        client.capabilities.clear();
      }
      if (!client.capabilities.size) await client.refreshCapabilities();
      return client;
    } catch (e) {
      await wire.close();
      throw e;
    }
  }

  private noteCapabilities(text: string) {
    const code = responseCode(text, "CAPABILITY");
    const list = code ?? /^\* CAPABILITY (.*)$/i.exec(text)?.[1];
    if (list) for (const c of list.trim().split(/\s+/)) this.capabilities.add(c.toUpperCase());
  }

  async refreshCapabilities(): Promise<void> {
    const res = await this.command("CAPABILITY");
    for (const r of res.untagged) this.noteCapabilities(responseText(r));
  }

  private async next(): Promise<RawResponse> {
    for (;;) {
      const taken = takeResponse(this.wire.buffer);
      if (taken) {
        this.wire.buffer = taken.rest;
        return taken.response;
      }
      await this.wire.more();
    }
  }

  /**
   * Sends a command and collects everything up to its tagged reply. Literal arguments wait for
   * the server's "+" before their bytes go. A NO or BAD throws.
   */
  async command(name: string, ...args: ImapArg[]): Promise<CommandResult> {
    const tag = `E${++this.seq}`;
    const untagged: RawResponse[] = [];
    let line = `${tag} ${name}`;
    for (const arg of args) {
      if (typeof arg === "string") {
        line += ` ${arg}`;
        continue;
      }
      await this.wire.write(`${line} {${arg.literal.length}}\r\n`);
      for (;;) {
        const r = await this.next();
        if (isContinuation(r)) break;
        const done = parseTagged(r);
        if (done?.tag === tag) throw new MailServerError(done.text || "The mail server refused");
        untagged.push(r);
      }
      await this.wire.write(arg.literal);
      line = "";
    }
    await this.wire.write(`${line}\r\n`);
    for (;;) {
      const r = await this.next();
      const done = parseTagged(r);
      if (done?.tag === tag) {
        if (done.status !== "OK") {
          if (/^(LOGIN|AUTHENTICATE)/i.test(name) || /AUTHENTICATIONFAILED/i.test(done.text))
            throw new MailAuthFailed(done.text || "The mail server didn’t accept those details");
          throw new MailServerError(done.text || `${name} failed`);
        }
        return { untagged, tagged: done };
      }
      if (!isContinuation(r)) untagged.push(r);
    }
  }

  async login(username: string, password: string, astring: (v: string) => ImapArg): Promise<void> {
    if (this.capabilities.has("LOGINDISABLED")) {
      // AUTHENTICATE PLAIN with the initial response inline (SASL-IR) or after the "+".
      const token = authPlain(username, password);
      if (this.capabilities.has("SASL-IR")) await this.command("AUTHENTICATE PLAIN", token);
      else await this.authenticateAfterContinuation(token);
    } else await this.command("LOGIN", astring(username), astring(password));
    // Servers often announce more once you are in.
    this.capabilities.clear();
    await this.refreshCapabilities();
  }

  /** `AUTHENTICATE PLAIN`, then the token as its own line once the server says "+". */
  private async authenticateAfterContinuation(token: string): Promise<void> {
    const tag = `E${++this.seq}`;
    await this.wire.write(`${tag} AUTHENTICATE PLAIN\r\n`);
    for (;;) {
      const r = await this.next();
      if (isContinuation(r)) {
        await this.wire.write(`${token}\r\n`);
        continue;
      }
      const done = parseTagged(r);
      if (done?.tag !== tag) continue;
      if (done.status !== "OK")
        throw new MailAuthFailed(done.text || "The mail server didn’t accept those details");
      return;
    }
  }

  async close(): Promise<void> {
    try {
      this.wire.deadline = Math.max(this.wire.deadline, Date.now() + 2000);
      await this.command("LOGOUT");
    } catch {}
    await this.wire.close();
  }
}

// ── SMTP ────────────────────────────────────────────────────────────────────────────────────

export type SmtpConfig = ServerConfig & { username: string; password: string };

class SmtpSession {
  private text = "";
  constructor(private wire: Wire) {}

  async reply(): Promise<SmtpReply> {
    for (;;) {
      const taken = takeReply(this.text);
      if (taken) {
        this.text = taken.rest;
        return taken.reply;
      }
      await this.wire.more();
      this.text += new TextDecoder().decode(this.wire.buffer);
      this.wire.buffer = new Uint8Array(0);
    }
  }

  async expect(codes: number[], line?: string): Promise<SmtpReply> {
    if (line !== undefined) await this.wire.write(`${line}\r\n`);
    const r = await this.reply();
    if (!codes.includes(r.code)) {
      const message = r.lines.join(" ").trim() || `The mail server said ${r.code}`;
      if (r.code === 535 || r.code === 534) throw new MailAuthFailed(message);
      throw new MailServerError(message);
    }
    return r;
  }

  upgrade() {
    this.text = "";
    this.wire.upgrade();
  }
}

const ehloName = () => "easel.mail";

/** Opens and authenticates an SMTP session, runs `fn`, and always says goodbye. */
async function withSmtp<T>(cfg: SmtpConfig, fn: (s: SmtpSession) => Promise<T>): Promise<T> {
  const wire = new Wire(await openSocket(cfg), cfg.host, Date.now() + 25_000);
  const s = new SmtpSession(wire);
  try {
    await s.expect([220]);
    let caps = capabilities(await s.expect([250], `EHLO ${ehloName()}`));
    if (cfg.secure === "starttls") {
      if (!caps.has("STARTTLS")) throw new MailServerError("This server doesn’t offer STARTTLS");
      await s.expect([220], "STARTTLS");
      s.upgrade();
      caps = capabilities(await s.expect([250], `EHLO ${ehloName()}`));
    }
    const mechanisms = caps.get("AUTH") ?? "";
    if (/\bPLAIN\b/.test(mechanisms) || !/\bLOGIN\b/.test(mechanisms))
      await s.expect([235], `AUTH PLAIN ${authPlain(cfg.username, cfg.password)}`);
    else {
      await s.expect([334], "AUTH LOGIN");
      await s.expect([334], base64Utf8(cfg.username));
      await s.expect([235], base64Utf8(cfg.password));
    }
    const result = await fn(s);
    await s.expect([221], "QUIT").catch(() => undefined);
    return result;
  } finally {
    await wire.close();
  }
}

/** Checks the details work: connects, upgrades, authenticates, quits. */
export const verifySmtp = (cfg: SmtpConfig) => withSmtp(cfg, async () => true);

/** Sends `raw` (a complete RFC 5322 message, Bcc already removed) to the envelope recipients. */
export function sendSmtp(
  cfg: SmtpConfig,
  envelope: { from: string; to: string[] },
  raw: string,
): Promise<void> {
  return withSmtp(cfg, async (s) => {
    await s.expect([250], `MAIL FROM:<${envelope.from}>`);
    for (const rcpt of envelope.to) await s.expect([250, 251], `RCPT TO:<${rcpt}>`);
    await s.expect([354], "DATA");
    await s.expect([250], dotStuff(raw).replace(/\r\n$/, ""));
  });
}
