import { redirect } from "next/navigation";

/** Mail moved to its own app at /mail: it follows the person, not the workspace. */
export default async function MailRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams))
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value])
      params.append(key, v);
  const query = params.toString();
  redirect(`/mail${query ? `?${query}` : ""}`);
}
