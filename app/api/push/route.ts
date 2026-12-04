import { json, parseBody, parseQuery, requireAuthContext, route } from "@/server/api/handler";
import { dropSubscription, pushPublicKey, saveSubscription } from "@/server/push";
import { z } from "zod";

/**
 * Web Push subscriptions for this browser (src/server/push). GET gives the key a browser
 * subscribes with (null when push isn't set up on this server), POST records a subscription,
 * DELETE forgets one.
 */
export const GET = route(async () => {
  await requireAuthContext();
  return json({ key: await pushPublicKey() }, { headers: { "cache-control": "no-store" } });
});

const subscription = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().min(40).max(200), auth: z.string().min(16).max(100) }),
});

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const body = await parseBody(request, subscription);
  await saveSubscription(user.id, {
    endpoint: body.endpoint,
    p256dh: body.keys.p256dh,
    auth: body.keys.auth,
  });
  return json({ ok: true });
});

export const DELETE = route(async (request) => {
  const { user } = await requireAuthContext();
  const query = parseQuery(request, z.object({ endpoint: z.string().min(1).max(1000) }));
  await dropSubscription(user.id, query.endpoint);
  return json({ ok: true });
});
