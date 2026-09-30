"use client";

import { type FormPayload, FormRuntime } from "@/forms/runtime";
import { isHttpsUrl } from "@/forms/sections";
import { inlineToPlain } from "@/lib/rich-text";
import { fileSrc } from "@/lib/upload";
import { gradientCss } from "@/ui/gradients";
import { PageIcon } from "@/ui/page-icon";

function coverStyle(cover: any): React.CSSProperties | null {
  if (cover?.type === "gradient") return { background: gradientCss(cover.id) };
  if (cover?.type === "file") return { backgroundImage: `url(${fileSrc(cover.fileId, "large")})` };
  if (cover?.type === "external" && isHttpsUrl(cover.url))
    return { backgroundImage: `url("${encodeURI(cover.url)}")` };
  return null;
}

export function FormPage({
  form,
  turnstileSiteKey,
  loggedIn,
  fillToken,
  embed,
  workspaceName,
}: {
  form: FormPayload;
  turnstileSiteKey: string | null;
  loggedIn: boolean;
  fillToken?: string | null;
  embed?: boolean;
  workspaceName?: string;
}) {
  const settings = form.settings ?? {};
  const cover = embed ? null : coverStyle(settings.coverJson);
  const description = Array.isArray(settings.description)
    ? inlineToPlain(settings.description)
    : String(settings.description ?? "");

  return (
    <main className={embed ? "pb-6" : "min-h-screen bg-[var(--bg-secondary)] pb-16"}>
      {cover ? (
        <div
          className="h-[22vh] max-h-[240px] min-h-[120px] w-full bg-cover"
          style={{ ...cover, backgroundPosition: `center ${settings.coverJson?.position ?? 50}%` }}
        />
      ) : null}
      <div className={`mx-auto w-full max-w-[680px] px-4 ${embed ? "pt-4" : "sm:px-6"}`}>
        {!embed ? (
          <header className={cover ? "-mt-8 mb-6" : "mb-6 pt-12 sm:pt-16"}>
            {settings.iconJson ? (
              <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-[12px] bg-[var(--bg-primary)] shadow-[var(--shadow-card)]">
                <PageIcon icon={settings.iconJson} size={40} fallback={false} />
              </div>
            ) : null}
            <h1 className="text-[28px] font-bold leading-tight sm:text-[36px]">
              {settings.title || "Untitled form"}
            </h1>
            {description ? (
              <p className="mt-2 whitespace-pre-wrap text-[15px] text-[var(--text-secondary)]">
                {description}
              </p>
            ) : null}
          </header>
        ) : null}
        <FormRuntime
          form={form}
          turnstileSiteKey={turnstileSiteKey}
          loggedIn={loggedIn}
          fillToken={fillToken}
        />
        {!embed && workspaceName ? (
          <footer className="mt-12 text-[12px] text-[var(--text-tertiary)]">
            Powered by {workspaceName}
          </footer>
        ) : null}
      </div>
    </main>
  );
}
