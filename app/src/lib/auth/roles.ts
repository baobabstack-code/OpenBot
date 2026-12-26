/** The roles this app knows. A newer server may answer one it doesn't. */
export type KnownRole = "owner" | "admin" | "member";

/**
 * Whether a role administers its organization.
 *
 * The one place the app decides it. A person's role is their role as a member of the organization
 * they are working in (the API's `PersonRole`): an owner, who created it, governs it exactly as an
 * admin does, so everything offered to an admin is offered to an owner. The server decides the same
 * way and refuses whatever the app should not have offered.
 */
export function isOrganizationAdmin(role: string | null | undefined): boolean {
  return role === "admin" || role === "owner";
}

/**
 * Whether this person adds apps, a server by its address among them: an admin of the organization,
 * or the one person of a personal OpenBot, who is its admin. An app is added for everyone in the
 * organization, so nobody else is offered a button the server would refuse. Connections and Admin's
 * Apps page both ask this, so the two offer Add custom MCP to the same people.
 */
export function mayAddApps(
  personal: boolean,
  role: string | null | undefined,
): boolean {
  return personal || isOrganizationAdmin(role);
}

/**
 * A role as the server answered it, read as one this app knows. The list of roles can grow, and a role
 * this app doesn't know is read as the least it could be: a member.
 */
export function knownRole(role: string | null | undefined): KnownRole {
  return role === "owner" || role === "admin" ? role : "member";
}

/** Whether a role is one this app knows, and so can name and give. */
export function isKnownRole(role: string): role is KnownRole {
  return role === "owner" || role === "admin" || role === "member";
}

const ROLE_RANK: Record<KnownRole, number> = {
  member: 1,
  admin: 2,
  owner: 3,
};

/**
 * Whether a role meets or exceeds a minimum organization role.
 * Unknown, null, or undefined roles always evaluate as `member` (least privilege).
 */
export function hasMinimumRole(
  role: string | null | undefined,
  minimum: KnownRole,
): boolean {
  return ROLE_RANK[knownRole(role)] >= ROLE_RANK[minimum];
}

/**
 * Workspace capabilities governed by organization role.
 * Admin capabilities require `admin` or `owner` (or personal single-user edition).
 * Member capabilities are available to any authenticated member of the organization.
 */
export type OrganizationPermission =
  | "admin.access"
  | "apps.add"
  | "flows.manage"
  | "flows.run"
  | "mail.configure"
  | "mail.send"
  | "meetings.host"
  | "meetings.join"
  | "organization.rename"
  | "people.manage";

const ADMIN_ONLY_PERMISSIONS: ReadonlySet<OrganizationPermission> = new Set([
  "admin.access",
  "apps.add",
  "flows.manage",
  "mail.configure",
  "organization.rename",
  "people.manage",
]);

/**
 * Single source of truth for role-based capability checks in the web app.
 * Fails closed: unknown or missing roles are treated as `member`.
 */
export function hasOrganizationPermission(
  role: string | null | undefined,
  permission: OrganizationPermission,
  options?: { personal?: boolean },
): boolean {
  if (ADMIN_ONLY_PERMISSIONS.has(permission)) {
    return options?.personal === true || isOrganizationAdmin(role);
  }
  return role !== null && role !== undefined && role.trim().length > 0;
}

