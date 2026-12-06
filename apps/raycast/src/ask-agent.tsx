import {
  Action,
  ActionPanel,
  Detail,
  Form,
  Icon,
  type LaunchProps,
  useNavigation,
} from "@raycast/api";
import { showFailureToast } from "@raycast/utils";
import { useCallback, useEffect, useRef, useState } from "react";
import { agentPath, askAgent, me, openDesktopVerb, openInEasel, pagePath, webUrl } from "./easel";

type Source = { n: number; title: string; pageId?: string; url?: string };
type Turn = {
  prompt: string;
  answer: string;
  /** What the agent is doing right now ("Searching pages…"), while it works. */
  doing: string | null;
  sources: Source[];
  made: { title: string; id: string; kind: string }[];
  done: boolean;
  error: string | null;
};

/**
 * A conversation with Easel Agent in Raycast. The answer streams in; ⌘⏎ carries on in Easel,
 * where the same conversation is waiting in your history.
 */
export default function AskEaselAgent(props: LaunchProps<{ arguments: { prompt: string } }>) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [thread, setThread] = useState<string | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const threadRef = useRef<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const { push } = useNavigation();

  const update = (index: number, change: (turn: Turn) => Partial<Turn>) =>
    setTurns((all) => all.map((t, i) => (i === index ? { ...t, ...change(t) } : t)));

  const ask = useCallback(async (prompt: string, index: number) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setTurns((all) => [
      ...all,
      { prompt, answer: "", doing: "Thinking…", sources: [], made: [], done: false, error: null },
    ]);
    try {
      for await (const event of askAgent(prompt, threadRef.current, controller.signal)) {
        switch (event.t) {
          case "text":
            update(index, (t) => ({ answer: t.answer + event.v, doing: null }));
            break;
          case "tool":
            update(index, () => ({ doing: event.state === "running" ? `${event.label}…` : null }));
            break;
          case "cite":
            update(index, (t) => ({ sources: [...t.sources, event] }));
            break;
          case "artifact":
            update(index, (t) => ({ made: [...t.made, event] }));
            break;
          case "meta":
            if (event.threadId) {
              threadRef.current = event.threadId;
              setThread(event.threadId);
            }
            break;
          case "paused":
            update(index, () => ({ doing: "Waiting on another agent — carry on in Easel." }));
            break;
          case "error":
            update(index, () => ({ error: event.message }));
            break;
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        update(index, () => ({ error: (error as Error).message }));
        await showFailureToast(error, { title: "Easel Agent couldn't answer" });
      }
    } finally {
      update(index, () => ({ done: true, doing: null }));
    }
  }, []);

  useEffect(() => {
    void ask(props.arguments.prompt, 0);
    me()
      .then((m) => setSlug(m.workspace?.slug ?? null))
      .catch(() => {});
    return () => abort.current?.abort();
  }, []);

  const working = turns.some((t) => !t.done);
  const last = turns.at(-1);
  const continueInEasel = () =>
    thread
      ? openDesktopVerb(`agent?thread=${encodeURIComponent(thread)}`, agentPath(slug ?? "", thread))
      : undefined;

  return (
    <Detail
      isLoading={working}
      navigationTitle={working ? (last?.doing ?? "Easel Agent is answering…") : "Easel Agent"}
      markdown={turns.map(markdownFor).join("\n\n---\n\n")}
      actions={
        <ActionPanel>
          <Action
            title="Ask a Follow-Up"
            icon={Icon.Bubble}
            onAction={() =>
              push(
                <FollowUp
                  onAsk={(prompt) => {
                    void ask(prompt, turns.length);
                  }}
                />,
              )
            }
          />
          {thread && slug ? (
            <Action
              title="Continue in Easel"
              icon={Icon.ArrowNe}
              shortcut={{ modifiers: ["cmd"], key: "return" }}
              onAction={continueInEasel}
            />
          ) : null}
          {last?.answer ? (
            <Action.CopyToClipboard
              title="Copy Answer"
              content={last.answer}
              shortcut={{ modifiers: ["cmd", "shift"], key: "c" }}
            />
          ) : null}
          {last?.made.map((item) => (
            <Action
              key={item.id}
              title={`Open “${item.title}”`}
              icon={Icon.Document}
              onAction={() => openInEasel(pagePath(item.id))}
            />
          ))}
          {thread && slug ? (
            <Action.OpenInBrowser
              title="Open Chat in Browser"
              url={webUrl(agentPath(slug, thread))}
            />
          ) : null}
          {working ? (
            <Action
              title="Stop"
              icon={Icon.Stop}
              shortcut={{ modifiers: ["cmd"], key: "." }}
              onAction={() => abort.current?.abort()}
            />
          ) : null}
        </ActionPanel>
      }
    />
  );
}

function markdownFor(turn: Turn): string {
  const parts = [`> ${turn.prompt.replace(/\n/g, "\n> ")}`];
  if (turn.answer) parts.push(turn.answer);
  else if (turn.doing) parts.push(`_${turn.doing}_`);
  if (turn.error) parts.push(`**Couldn't finish:** ${turn.error}`);
  if (turn.made.length)
    parts.push(
      `**Made:** ${turn.made.map((m) => `[${m.title}](${webUrl(pagePath(m.id))})`).join(", ")}`,
    );
  if (turn.sources.length)
    parts.push(
      `**Sources:** ${turn.sources
        .map((s) => {
          const href = s.pageId ? webUrl(pagePath(s.pageId)) : s.url;
          return href ? `[${s.n}. ${s.title}](${href})` : `${s.n}. ${s.title}`;
        })
        .join(" · ")}`,
    );
  return parts.join("\n\n");
}

function FollowUp({ onAsk }: { onAsk: (prompt: string) => void }) {
  const { pop } = useNavigation();
  return (
    <Form
      navigationTitle="Ask a Follow-Up"
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Ask"
            onSubmit={(values: { prompt: string }) => {
              if (!values.prompt.trim()) return;
              pop();
              onAsk(values.prompt.trim());
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextArea id="prompt" title="Follow-up" placeholder="Ask anything" autoFocus />
    </Form>
  );
}
