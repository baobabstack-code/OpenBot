import type { QueryClient } from "@tanstack/react-query";
import { redirect } from "@tanstack/react-router";
import { deploymentCapabilitiesQueryOptions } from "../deployment/queries";
import { currentUserQueryOptions } from "./queries";
import {
  hasMinimumRole,
  hasOrganizationPermission,
  isOrganizationAdmin,
  type KnownRole,
  type OrganizationPermission,
} from "./roles";

/**
 * Admin's gate: Admin is for an admin of the organization the person is working in, in every
 * edition, and anybody else is sent home. In the personal edition the one person is the admin:
 * single-user mode signs them in as one (`DEV_ACTOR` on the server).
 *
 * The edition is read first, though nothing here depends on it: a page that draws something else
 * in the personal edition (`components/edition/for-a-team.tsx`) then knows which on its first
 * frame. One that could not be read is the team edition, as everywhere else.
 */
export async function adminGate(queryClient: QueryClient): Promise<void> {
  await queryClient
    .ensureQueryData(deploymentCapabilitiesQueryOptions())
    .catch(() => undefined);
  const user = await queryClient.ensureQueryData(currentUserQueryOptions());
  if (!isOrganizationAdmin(user?.role)) {
    throw redirect({ to: "/" });
  }
}

/**
 * Generic route-level RBAC gate. Ensures the signed-in user holds the required minimum role
 * and/or organization permission before loading a route; otherwise redirects safely to `/`.
 */
export async function requireRoleGate(
  queryClient: QueryClient,
  requirement: {
    minimumRole?: KnownRole;
    permission?: OrganizationPermission;
  },
): Promise<void> {
  const capabilities = await queryClient
    .ensureQueryData(deploymentCapabilitiesQueryOptions())
    .catch(() => undefined);
  const user = await queryClient.ensureQueryData(currentUserQueryOptions());
  const personal = capabilities?.edition === "personal";
  if (
    requirement.minimumRole &&
    !personal &&
    !hasMinimumRole(user?.role, requirement.minimumRole)
  ) {
    throw redirect({ to: "/" });
  }
  if (
    requirement.permission &&
    !hasOrganizationPermission(user?.role, requirement.permission, { personal })
  ) {
    throw redirect({ to: "/" });
  }
}

