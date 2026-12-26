import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient } from "@tanstack/react-query";
import { adminGate, requireRoleGate } from "@/lib/auth/admin-gate";
import { currentUserQueryOptions } from "@/lib/auth/queries";
import {
  hasMinimumRole,
  hasOrganizationPermission,
  isKnownRole,
  isOrganizationAdmin,
  knownRole,
  mayAddApps,
} from "@/lib/auth/roles";
import { administers, seesActivity } from "@/lib/bot-admin/access";
import { canEditBot } from "@/lib/bot-admin/can-edit";
import { deploymentCapabilitiesQueryOptions } from "@/lib/deployment/queries";
import { navigationFor } from "@/lib/navigation";

function queryClientWith(
  role: string | undefined,
  edition: "team" | "personal" = "team",
): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(deploymentCapabilitiesQueryOptions().queryKey, {
    edition,
    generativeUi: true,
    selfHostBanner: false,
    localEvaluation: false,
  });
  client.setQueryData(currentUserQueryOptions().queryKey, {
    id: "usr_1",
    email: "person@example.com",
    name: "Person",
    role: role as "owner" | "admin" | "member",
  });
  return client;
}

describe("organization role helpers (fail-closed RBAC)", () => {
  test("recognizes owner and admin as organization admins, and fails closed for member/unknown", () => {
    expect(isOrganizationAdmin("owner")).toBe(true);
    expect(isOrganizationAdmin("admin")).toBe(true);
    expect(isOrganizationAdmin("member")).toBe(false);
    expect(isOrganizationAdmin("superadmin")).toBe(false);
    expect(isOrganizationAdmin("")).toBe(false);
    expect(isOrganizationAdmin(null)).toBe(false);
    expect(isOrganizationAdmin(undefined)).toBe(false);
  });

  test("knownRole defaults unknown roles to member (least privilege)", () => {
    expect(knownRole("owner")).toBe("owner");
    expect(knownRole("admin")).toBe("admin");
    expect(knownRole("member")).toBe("member");
    expect(knownRole("auditor")).toBe("member");
    expect(knownRole(undefined)).toBe("member");
    expect(isKnownRole("owner")).toBe(true);
    expect(isKnownRole("auditor")).toBe(false);
  });

  test("hasMinimumRole enforces member < admin < owner ordering", () => {
    expect(hasMinimumRole("owner", "owner")).toBe(true);
    expect(hasMinimumRole("owner", "admin")).toBe(true);
    expect(hasMinimumRole("admin", "owner")).toBe(false);
    expect(hasMinimumRole("admin", "admin")).toBe(true);
    expect(hasMinimumRole("member", "admin")).toBe(false);
    expect(hasMinimumRole("member", "member")).toBe(true);
    expect(hasMinimumRole("unknown", "admin")).toBe(false);
    expect(hasMinimumRole(undefined, "member")).toBe(true);
  });

  test("hasOrganizationPermission separates admin-only and member permissions", () => {
    expect(hasOrganizationPermission("member", "admin.access")).toBe(false);
    expect(hasOrganizationPermission("member", "mail.configure")).toBe(false);
    expect(hasOrganizationPermission("member", "flows.manage")).toBe(false);
    expect(hasOrganizationPermission("member", "flows.run")).toBe(true);
    expect(hasOrganizationPermission("member", "mail.send")).toBe(true);
    expect(hasOrganizationPermission("member", "meetings.host")).toBe(true);

    expect(hasOrganizationPermission("admin", "mail.configure")).toBe(true);
    expect(hasOrganizationPermission("owner", "flows.manage")).toBe(true);
    expect(
      hasOrganizationPermission("member", "mail.configure", { personal: true }),
    ).toBe(true);
    expect(hasOrganizationPermission(undefined, "mail.send")).toBe(false);
  });

  test("mayAddApps grants personal users and org admins only", () => {
    expect(mayAddApps(false, "member")).toBe(false);
    expect(mayAddApps(false, "admin")).toBe(true);
    expect(mayAddApps(false, "owner")).toBe(true);
    expect(mayAddApps(true, "member")).toBe(true);
  });
});

describe("route-level role gates", () => {
  test("adminGate allows owner and admin, redirects member and unknown roles to /", async () => {
    await expect(adminGate(queryClientWith("owner"))).resolves.toBeUndefined();
    await expect(adminGate(queryClientWith("admin"))).resolves.toBeUndefined();

    for (const role of ["member", "viewer", undefined]) {
      let caught: unknown;
      try {
        await adminGate(queryClientWith(role));
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeDefined();
    }
  });

  test("requireRoleGate enforces permission and minimumRole", async () => {
    await expect(
      requireRoleGate(queryClientWith("admin"), {
        permission: "mail.configure",
      }),
    ).resolves.toBeUndefined();

    await expect(
      requireRoleGate(queryClientWith("member", "personal"), {
        permission: "mail.configure",
      }),
    ).resolves.toBeUndefined();

    let caught: unknown;
    try {
      await requireRoleGate(queryClientWith("member", "team"), {
        permission: "mail.configure",
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeDefined();
  });
});

describe("navigation and bot-level RBAC", () => {
  test("navigationFor hides admin-only entries from members and unknown roles", () => {
    const memberNav = navigationFor("member", "team").map((i) => i.id);
    const unknownNav = navigationFor("guest", "team").map((i) => i.id);
    const adminNav = navigationFor("admin", "team").map((i) => i.id);

    expect(memberNav).not.toContain("admin");
    expect(unknownNav).not.toContain("admin");
    expect(adminNav).toContain("admin");
  });

  test("bot-level access denies withheld bots and plain users", () => {
    const withheld = {
      canManage: true,
      withheld: true,
      viewerAccess: { role: "owner", canEdit: true, canSeeAudit: true },
    } as Parameters<typeof administers>[0];
    expect(administers(withheld)).toBe(false);
    expect(seesActivity(withheld)).toBe(false);

    const botAdmin = {
      canManage: false,
      withheld: false,
      viewerAccess: { role: "bot_admin", canEdit: true, canSeeAudit: false },
    } as Parameters<typeof administers>[0];
    expect(administers(botAdmin)).toBe(true);
    expect(seesActivity(botAdmin)).toBe(true);
    expect(canEditBot(botAdmin)).toBe(true);

    const plainUser = {
      canManage: false,
      withheld: false,
      viewerAccess: { role: "user", canEdit: false, canSeeAudit: false },
    } as Parameters<typeof administers>[0];
    expect(administers(plainUser)).toBe(false);
    expect(seesActivity(plainUser)).toBe(false);
    expect(canEditBot(plainUser)).toBe(false);
  });
});

describe("static RBAC hygiene", () => {
  test("app/src components do not duplicate inline owner/admin string checks", () => {
    const srcDir = join(import.meta.dir, "..", "src");
    const offenders: string[] = [];
    const inlineCheck =
      /\brole\s*===\s*["']owner["']\s*\|\|\s*[\w?.]*role\s*===\s*["']admin["']|\brole\s*===\s*["']admin["']\s*\|\|\s*[\w?.]*role\s*===\s*["']owner["']/;

    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === "generated") continue;
          walk(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          if (full.endsWith("lib/auth/roles.ts")) continue;
          const text = readFileSync(full, "utf8");
          if (inlineCheck.test(text)) offenders.push(full);
        }
      }
    };
    walk(srcDir);
    expect(offenders).toEqual([]);
  });
});
