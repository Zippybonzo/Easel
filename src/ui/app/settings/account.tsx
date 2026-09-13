"use client";

import { apiPost } from "@/lib/fetcher";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { Field, Select } from "@/ui/inputs";
import { useRouter } from "next/navigation";
import { useTheme } from "../providers";
import { ApiTokens } from "./api-tokens";

export function AccountSettings({
  user,
}: {
  user: {
    id: string;
    name: string;
    username: string;
    avatarUrl: string | null;
    email: string | null;
    role: string;
  };
}) {
  const { theme, setTheme } = useTheme();
  const router = useRouter();

  return (
    <div>
      <h1 className="mb-6 text-[24px] font-bold">My account</h1>

      <section className="mb-8">
        <div className="flex items-center gap-4">
          <Avatar name={user.name} src={user.avatarUrl} userId={user.id} size={64} />
          <div>
            <div className="text-[16px] font-medium">{user.name}</div>
            <div className="text-[13px] text-[var(--text-secondary)]">
              @{user.username} · {user.role}
            </div>
            {user.email ? (
              <div className="text-[13px] text-[var(--text-tertiary)]">{user.email}</div>
            ) : null}
          </div>
        </div>
        <p className="mt-3 text-[13px] text-[var(--text-tertiary)]">
          Your name and avatar come from Discord and refresh when you sign in.
        </p>
      </section>

      <section className="mb-8 border-t border-[var(--border)] pt-4">
        <h2 className="mb-2 text-[15px] font-semibold">Appearance</h2>
        <Field label="Theme" description="Match your system, or pick one.">
          <Select
            className="border border-[var(--border-strong)]"
            value={theme}
            onValueChange={(v) => setTheme(v as any)}
            options={[
              { value: "system", label: "Use system setting" },
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
          />
        </Field>
      </section>

      <section className="mb-8 border-t border-[var(--border)] pt-4">
        <h2 className="mb-2 text-[15px] font-semibold">Integrations</h2>
        <ApiTokens />
      </section>

      <section className="border-t border-[var(--border)] pt-4">
        <Button
          variant="danger"
          size="sm"
          onClick={async () => {
            await apiPost("/api/auth/logout");
            router.push("/login");
          }}
        >
          Log out
        </Button>
      </section>
    </div>
  );
}
