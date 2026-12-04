import {
  b64url,
  encryptPayload,
  fromB64url,
  loadVapid,
  pushEndpointAllowed,
} from "@/server/push/web-push";
import { describe, expect, it } from "vitest";

const enc = new TextEncoder();

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, [
    "deriveBits",
  ]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource },
      key,
      bytes * 8,
    ),
  );
}

describe("web push", () => {
  it("encrypts a payload the browser can read (RFC 8291)", async () => {
    const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair;
    const uaPublic = new Uint8Array(
      (await crypto.subtle.exportKey("raw", ua.publicKey)) as ArrayBuffer,
    );
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const body = await encryptPayload(
      { endpoint: "https://fcm.googleapis.com/x", p256dh: b64url(uaPublic), auth: b64url(auth) },
      enc.encode('{"title":"hi"}'),
    );
    // What the browser does with it.
    const salt = body.slice(0, 16);
    expect(new DataView(body.buffer).getUint32(16)).toBe(4096);
    expect(body[20]).toBe(65);
    const asPublic = body.slice(21, 86);
    const asKey = await crypto.subtle.importKey(
      "raw",
      asPublic,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      [],
    );
    const shared = new Uint8Array(
      await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, ua.privateKey, 256),
    );
    const info = new Uint8Array([...enc.encode("WebPush: info\0"), ...uaPublic, ...asPublic]);
    const ikm = await hkdf(auth, shared, info, 32);
    const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
    const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
    const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
    const plain = new Uint8Array(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, body.slice(86)),
    );
    expect(plain.at(-1)).toBe(2);
    expect(new TextDecoder().decode(plain.slice(0, -1))).toBe('{"title":"hi"}');
  });

  it("reads the VAPID key pair from a private JWK", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    const vapid = await loadVapid(JSON.stringify(jwk));
    const raw = new Uint8Array(
      (await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer,
    );
    expect(vapid.publicKey).toBe(b64url(raw));
    expect(fromB64url(vapid.publicKey)).toHaveLength(65);
  });

  it("only posts to known push services", () => {
    expect(pushEndpointAllowed("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(pushEndpointAllowed("https://web.push.apple.com/abc")).toBe(true);
    expect(pushEndpointAllowed("https://wns2-db5p.notify.windows.com/w/?token=x")).toBe(true);
    expect(pushEndpointAllowed("https://evil.example.com/push")).toBe(false);
    expect(pushEndpointAllowed("http://fcm.googleapis.com/x")).toBe(false);
    expect(pushEndpointAllowed("https://fcm.googleapis.com:8443/x")).toBe(false);
  });
});
