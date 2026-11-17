"use client";

import { type FormPayload, FormRuntime } from "@/forms/runtime";
import { isHttpsUrl } from "@/forms/sections";
import { inlineToPlain } from "@/lib/rich-text";
import { fileSrc } from "@/lib/upload";
import { gradientCss } from "@/ui/gradients";
import { PageIcon } from "@/ui/page-icon";

/**
 * Question cards sit a step above the page in every theme: white on warm grey in light, and the
 * lighter surface on the darker one in dark and AMOLED, where --bg-secondary is the raised tone.
 */
const SURFACES =
  "[--form-page:var(--bg-secondary)] [--form-card:var(--bg-primary)] [:is([data-theme=dark],[data-theme=amoled])_&]:[--form-page:var(--bg-primary)] [:is([data-theme=dark],[data-theme=amoled])_&]:[--form-card:var(--bg-secondary)]";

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
    <main className={embed ? "pb-6" : `min-h-dvh bg-[var(--form-page)] pb-16 ${SURFACES}`}>
      {cover ? (
        <div
          aria-hidden
          className="h-[22vh] max-h-[240px] min-h-[120px] w-full bg-cover"
          style={{ ...cover, backgroundPosition: `center ${settings.coverJson?.position ?? 50}%` }}
        />
      ) : null}
      <div className={`mx-auto w-full max-w-[680px] px-4 ${embed ? "pt-4" : "sm:px-6"}`}>
        {!embed ? (
          <header
            className={
              // Only the icon straddles the cover's edge; a bare title starts below it.
              cover ? (settings.iconJson ? "-mt-8 mb-6" : "mb-6 pt-8") : "mb-6 pt-12 sm:pt-16"
            }
          >
            {settings.iconJson ? (
              <div className="relative mb-4 flex h-16 w-16 items-center justify-center rounded-[8px] bg-[var(--form-card)] shadow-[var(--shadow-card)]">
                <PageIcon icon={settings.iconJson} size={40} fallback={false} />
              </div>
            ) : null}
            <h1 className="text-[28px] font-bold leading-[1.2] tracking-[-0.01em] [overflow-wrap:anywhere] [text-wrap:balance] sm:text-[36px]">
              {settings.title || "Untitled form"}
            </h1>
            {description ? (
              <p className="mt-2 whitespace-pre-wrap text-[16px] leading-[24px] text-[var(--text-secondary)] [overflow-wrap:anywhere] [text-wrap:pretty]">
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
          <footer className="mt-12 text-[12px] leading-[16px] text-[var(--text-tertiary)] [overflow-wrap:anywhere]">
            A form from {workspaceName} · made with Easel
          </footer>
        ) : null}
      </div>
    </main>
  );
}
