/**
 * Roles and scopes for the admin console. Pure data, so the server guard, the nav and the
 * admins screen all read the same table.
 *
 * A scope is `area.read` or `area.write`; a write scope implies the read of the same area.
 */

export const ADMIN_SCOPES = [
  "overview.read",
  "requests.read",
  "requests.write",
  "mail.read",
  "mail.write",
  "workspaces.read",
  "workspaces.write",
  "users.read",
  "users.write",
  "admins.read",
  "admins.write",
  "ai.read",
  "ai.write",
  "audit.read",
  "jobs.read",
  "jobs.write",
  "settings.read",
  "settings.write",
  "inspect",
  "flags.read",
  "flags.write",
  "experiments.read",
  "experiments.write",
  "plans.read",
  "plans.write",
] as const;

export type AdminScope = (typeof ADMIN_SCOPES)[number];

export const ADMIN_ROLES = ["owner", "admin", "support", "billing", "developer", "viewer"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const isAdminRole = (v: unknown): v is AdminRole =>
  typeof v === "string" && (ADMIN_ROLES as readonly string[]).includes(v);

const READS = ADMIN_SCOPES.filter((s) => s.endsWith(".read")) as AdminScope[];

const ROLE_SCOPES: Record<AdminRole, readonly AdminScope[]> = {
  owner: ADMIN_SCOPES,
  // Everything except managing who else is an administrator.
  admin: ADMIN_SCOPES.filter((s) => s !== "admins.write"),
  support: [
    "overview.read",
    "requests.read",
    "requests.write",
    "mail.read",
    "workspaces.read",
    "users.read",
    "audit.read",
    "jobs.read",
    "inspect",
    "plans.read",
  ],
  billing: [
    "overview.read",
    "requests.read",
    "workspaces.read",
    "users.read",
    "audit.read",
    "plans.read",
    "plans.write",
  ],
  developer: [
    "overview.read",
    "workspaces.read",
    "users.read",
    "audit.read",
    "ai.read",
    "ai.write",
    "jobs.read",
    "jobs.write",
    "flags.read",
    "flags.write",
    "experiments.read",
    "experiments.write",
    "plans.read",
  ],
  viewer: READS.filter((s) => s !== "admins.read" && s !== "settings.read"),
};

export const ROLE_INFO: Record<AdminRole, { label: string; summary: string }> = {
  owner: { label: "Owner", summary: "Everything, including who else is an administrator." },
  admin: { label: "Admin", summary: "Everything except managing administrators." },
  support: {
    label: "Support",
    summary: "Handles requests and looks into accounts. Can inspect, cannot change settings.",
  },
  billing: { label: "Billing", summary: "Manages plans and upgrade requests. Reads the rest." },
  developer: {
    label: "Developer",
    summary: "Feature flags, experiments, AI and jobs. Reads accounts.",
  },
  viewer: { label: "Viewer", summary: "Read-only access to the console." },
};

export function roleScopes(role: AdminRole): readonly AdminScope[] {
  return ROLE_SCOPES[role];
}

/** Whether a role holds a scope. `x.write` also satisfies a check for `x.read`. */
export function roleCan(role: AdminRole, scope: AdminScope): boolean {
  const held = ROLE_SCOPES[role];
  if (held.includes(scope)) return true;
  return scope.endsWith(".read") && held.includes(scope.replace(/\.read$/, ".write") as AdminScope);
}

/** Roles an actor may hand out: their own and anything below it. Only an owner makes owners. */
export function grantableRoles(actor: AdminRole): AdminRole[] {
  return actor === "owner" ? [...ADMIN_ROLES] : [];
}
