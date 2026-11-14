"use client";

import { resetGrafanaStatus } from "@/editor/blocks/grafana/use-grafana";
import { ApiError, apiDelete, apiGet, apiPost, apiPut } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Check } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { SettingsCode, SettingsRow, SettingsSection, SettingsSkeleton } from "./primitives";

type Datasource = { uid: string; name: string; type: string; isDefault: boolean };

type Connection = {
  configured: boolean;
  url: string | null;
  tokenHint: string | null;
  defaultDatasourceUid: string | null;
};

type TestResult = { version: string | null; datasources: Datasource[] };

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

function TestSummary({ result }: { result: TestResult }) {
  const count = result.datasources.length;
  return (
    <p className="flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)]">
      <Check size={14} className="shrink-0 text-[var(--color-text-green)]" />
      Connected{result.version ? ` to Grafana ${result.version}` : ""}.{" "}
      {count
        ? `${count} Prometheus data source${count === 1 ? "" : "s"} available.`
        : "No Prometheus data sources this token can use yet."}
    </p>
  );
}

/**
 * The workspace's Grafana connection. Admins set Grafana's address and a service account token
 * here; the token stays on the server, which runs every query for the workspace's members.
 */
export function GrafanaSettings() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [conn, setConn] = useState<Connection | null>(null);
  const [datasources, setDatasources] = useState<Datasource[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState<"test" | "save" | "remove" | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);

  useEffect(() => {
    apiGet<Connection>("/api/workspace/grafana")
      .then((c) => {
        setConn(c);
        setUrl(c.url ?? "");
        if (c.configured)
          apiGet<{ datasources: Datasource[] }>("/api/grafana/datasources")
            .then((r) => setDatasources(r.datasources))
            .catch(() => setDatasources([]));
      })
      .catch(() =>
        setConn({ configured: false, url: null, tokenHint: null, defaultDatasourceUid: null }),
      );
  }, []);

  if (!conn) return <SettingsSkeleton rows={2} />;

  const showForm = !conn.configured || editing;

  const test = async () => {
    setBusy("test");
    setResult(null);
    try {
      const res = await apiPost<TestResult>("/api/workspace/grafana/test", {
        url: url.trim() || undefined,
        token: token.trim() || undefined,
      });
      setResult(res);
    } catch (e) {
      toast(errorText(e, "Couldn’t reach Grafana"), { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const save = async (patch: { defaultDatasourceUid?: string | null } = {}) => {
    setBusy("save");
    try {
      const res = await apiPut<Connection & { datasources: Datasource[] }>(
        "/api/workspace/grafana",
        {
          url: url.trim() || conn.url,
          token: token.trim() || undefined,
          ...patch,
        },
      );
      setConn(res);
      setUrl(res.url ?? "");
      setDatasources(res.datasources);
      setToken("");
      setEditing(false);
      setResult(null);
      resetGrafanaStatus();
      toast("Grafana saved");
    } catch (e) {
      toast(errorText(e, "Couldn’t save the connection"), { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: "Disconnect Grafana?",
      description:
        "Grafana charts on pages stop loading until it is connected again. Their queries are kept.",
      confirmLabel: "Disconnect Grafana",
    });
    if (!ok) return;
    setBusy("remove");
    try {
      await apiDelete("/api/workspace/grafana");
      setConn({ configured: false, url: null, tokenHint: null, defaultDatasourceUid: null });
      setDatasources(null);
      setUrl("");
      resetGrafanaStatus();
      toast("Grafana disconnected");
    } catch (e) {
      toast(errorText(e, "Couldn’t disconnect Grafana"), { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {conn.configured && !editing ? (
        <>
          <SettingsRow
            label="Connection"
            description={
              <>
                Connected to <SettingsCode>{conn.url}</SettingsCode> with a token ending in{" "}
                <code className="font-mono">{conn.tokenHint}</code>.
              </>
            }
            control={
              <>
                <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                  Change
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  loading={busy === "remove"}
                  onClick={() => void remove()}
                >
                  Disconnect
                </Button>
              </>
            }
          />
          <SettingsRow
            label="Default data source"
            description="New charts query this one unless they pick another."
            control={
              datasources ? (
                <Select
                  value={conn.defaultDatasourceUid ?? "__grafana"}
                  disabled={busy === "save"}
                  onValueChange={(v) =>
                    void save({ defaultDatasourceUid: v === "__grafana" ? null : v })
                  }
                  options={[
                    { value: "__grafana", label: "Grafana’s default" },
                    ...datasources.map((d) => ({ value: d.uid, label: d.name })),
                  ]}
                />
              ) : (
                <span className="text-[13px] text-[var(--text-tertiary)]">Loading…</span>
              )
            }
          />
        </>
      ) : null}

      {showForm ? (
        <form
          className="flex max-w-[560px] flex-col gap-2.5 py-3"
          data-settings-row
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {!conn.configured ? (
            <p className="text-[13px] leading-5 text-[var(--text-secondary)]">
              Add Grafana charts to pages with the <b>/grafana</b> block. In Grafana, open
              Administration → Users and access → Service accounts, add one with the <b>Viewer</b>{" "}
              role, then add a token to it and paste it here. Easel keeps the token on its server
              and runs queries for members of this workspace; it never reaches their browsers.
            </p>
          ) : null}
          <label className="flex flex-col gap-1 text-[13px]">
            <span className="font-medium">Grafana address</span>
            <Input
              type="url"
              required
              autoComplete="off"
              placeholder="https://grafana.example.com"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setResult(null);
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-[13px]">
            <span className="font-medium">Service account token</span>
            <Input
              type="password"
              autoComplete="off"
              required={!conn.configured}
              placeholder={
                conn.configured ? `Keep the current token (${conn.tokenHint})` : "glsa_…"
              }
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                setResult(null);
              }}
            />
          </label>
          {result ? <TestSummary result={result} /> : null}
          <div className="flex items-center gap-2 pt-1">
            <Button
              size="md"
              variant="outline"
              loading={busy === "test"}
              disabled={!url.trim() || (!conn.configured && !token.trim())}
              onClick={() => void test()}
            >
              Test connection
            </Button>
            <Button
              size="md"
              variant="primary"
              type="submit"
              loading={busy === "save"}
              disabled={!url.trim() || (!conn.configured && !token.trim())}
            >
              {conn.configured ? "Save changes" : "Connect Grafana"}
            </Button>
            {editing ? (
              <Button
                size="md"
                variant="ghost"
                onClick={() => {
                  setEditing(false);
                  setUrl(conn.url ?? "");
                  setToken("");
                  setResult(null);
                }}
              >
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
    </>
  );
}
