"use client";

import { cn } from "@/lib/cn";
import type { ReactNode } from "react";

export function SettingsPage({
  title,
  description,
  actions,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="easel-settings-page">
      <header className="easel-settings-page-head">
        <div className="min-w-0 flex-1">
          <h2 className="easel-settings-page-title">{title}</h2>
          {description ? <p className="easel-settings-page-desc">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </header>
      <div className="easel-settings-page-body">{children}</div>
    </div>
  );
}

export function SettingsSection({
  title,
  description,
  actions,
  children,
  id,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section className="easel-settings-section" id={id}>
      <div className="easel-settings-section-head">
        <div className="min-w-0 flex-1">
          <h3 className="easel-settings-section-title">{title}</h3>
          {description ? <p className="easel-settings-section-desc">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      <div className="easel-settings-section-body">{children}</div>
    </section>
  );
}

export function SettingsRow({
  label,
  description,
  control,
  htmlFor,
  stack,
  danger,
}: {
  label: ReactNode;
  description?: ReactNode;
  control?: ReactNode;
  htmlFor?: string;
  stack?: boolean;
  danger?: boolean;
}) {
  const Label = htmlFor ? "label" : "div";
  return (
    <div
      className={cn("easel-settings-row", stack && "easel-settings-row-stack")}
      data-settings-row
    >
      <div className="easel-settings-row-text">
        <Label
          {...(htmlFor ? { htmlFor } : {})}
          className={cn("easel-settings-row-label", danger && "text-[var(--color-text-red)]")}
        >
          {label}
        </Label>
        {description ? <div className="easel-settings-row-desc">{description}</div> : null}
      </div>
      {control ? <div className="easel-settings-row-control">{control}</div> : null}
    </div>
  );
}

export function SettingsTable({
  children,
  className,
}: { children: ReactNode; className?: string }) {
  return <div className={cn("easel-settings-table", className)}>{children}</div>;
}

export function SettingsNote({ children }: { children: ReactNode }) {
  return <p className="easel-settings-note">{children}</p>;
}

export function SettingsEmpty({ children }: { children: ReactNode }) {
  return <div className="easel-settings-empty">{children}</div>;
}

export function SettingsSkeleton() {
  return (
    <div className="flex flex-col gap-3 pt-2">
      <div className="easel-skeleton h-[20px] w-full" />
      <div className="easel-skeleton h-[20px] w-[92%]" />
      <div className="easel-skeleton h-[20px] w-[70%]" />
    </div>
  );
}
