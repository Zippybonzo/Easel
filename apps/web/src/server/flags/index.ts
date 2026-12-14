/**
 * Feature flags and A/B experiments, for server code:
 *
 *   const ctx = await flagContext({ userId, workspaceId });
 *   if (await flagEnabled("ai.new-composer", ctx)) { ... }
 *   const variant = await experimentVariant("upgrade-banner", ctx); // "control" | "new" | ...
 *   await trackExperimentEvent("upgrade_requested", ctx);
 *
 * Both read one cached query per isolate, so a call costs no D1 round trip.
 */
export { flagContext, workspacePlanId } from "./context";
export { enabledFlags, flagEnabled } from "./flags";
export { ensureExperiment, experimentVariant, trackExperimentEvent } from "./experiments";
