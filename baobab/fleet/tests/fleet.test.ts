import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { parse } from "yaml";
import { ListApprovalsResponse } from "../../../app/src/lib/api/generated/approvals/approvals.zod";
import { GetBotUsageResponse } from "../../../app/src/lib/api/generated/bot-admin-usage/bot-admin-usage.zod";
import {
  GetBotResponse,
  ListBotsResponse,
} from "../../../app/src/lib/api/generated/bots/bots.zod";
import { ListChiefOfStaffInFlightResponse } from "../../../app/src/lib/api/generated/chief-of-staff/chief-of-staff.zod";
import { CONCURRENCY, OpenBot } from "../src/openbot";
import { fleetHandler } from "../src/server";

// The page end to end: the real handler reads a fake OpenBot whose answers are built from
// api/openapi.yaml's examples and checked with the validators generated from it before they are
// sent, and a fake Langfuse answering the two endpoints the grade reader uses. The page is read as
// a browser would, through the DOM, by the table's row headers and cells.

const root = fileURLToPath(new URL("../../..", import.meta.url));
const examples = parse(await Bun.file(join(root, "api/openapi.yaml")).text())
  .components.examples;
const KEY = "obk_fleet_test";
const PASSWORD = "fleet-test-password-123";
const NOW = new Date("2026-12-22T12:00:00Z");
const DAY = 86_400_000;
const exampleBot = examples.BotPageLast.value.bots[0];

type FakeBot = {
  id: string;
  name: string;
  /** Who created it. */
  mine: boolean;
  /** The caller's role on it now, as getBot's viewerAccess says. */
  role: "owner" | "bot_admin" | "user" | null;
  hidden?: boolean;
  personal?: boolean;
};
const listed = (b: FakeBot) => ({
  ...exampleBot,
  id: b.id,
  name: b.name,
  mine: b.mine,
  hidden: !!b.hidden,
  canManage: b.role === "owner" || b.role === "bot_admin",
  systemOwned: b.personal === false,
});
const usage = (botId: string, runs: number, failed: number, spend: number) => ({
  ...examples.BotUsageExample.value,
  botId,
  days: 30,
  runs: { value: runs, previous: runs, failed },
  spend: {
    ...examples.BotUsageExample.value.spend,
    estimatedUsd: spend,
    previousUsd: spend / 2,
  },
});
const approval = (botId: string, status = "pending") => ({
  ...examples.ApprovalPageExample.value.approvals[0],
  id: crypto.randomUUID(),
  status,
  action: { ...examples.ApprovalPageExample.value.approvals[0].action, botId },
});
const [taskFailed, connectionBroken] =
  examples.ChiefOfStaffInFlightPageExample.value.facts;

let state: {
  bots: FakeBot[];
  usage: Record<string, unknown | number>;
  approvals: unknown[];
  facts: unknown[];
};
let botAdmin = true;
let calls: Record<string, number> = {};
let usageInFlight = 0;
let usageMaxInFlight = 0;
const observationFilters: {
  column: string;
  operator: string;
  value: unknown;
}[][] = [];

beforeEach(() => {
  botAdmin = true;
  calls = {};
  usageInFlight = 0;
  usageMaxInFlight = 0;
  observationFilters.length = 0;
  state = {
    bots: [
      { id: "estimator", name: "Estimator", mine: true, role: "owner" },
      { id: "lead-finder", name: "Lead Finder", mine: true, role: "owner" },
      {
        id: "<script>alert(1)</script>",
        name: "<img src=x onerror=alert(1)>",
        mine: true,
        role: "owner",
      },
      // Handed to the caller by its creator: theirs now, though `mine` is false.
      { id: "handed-over", name: "Handed Over", mine: false, role: "owner" },
      // Created by the caller and handed on: no longer theirs, though `mine` is true.
      { id: "given-away", name: "Given Away", mine: true, role: "bot_admin" },
      {
        id: "tucked-away",
        name: "Tucked Away",
        mine: true,
        role: "owner",
        hidden: true,
      },
      {
        id: "general-assistant",
        name: "General Assistant",
        mine: false,
        role: null,
        personal: false,
      },
    ],
    usage: {
      estimator: usage("estimator", 40, 0, 12.5),
      "lead-finder": usage("lead-finder", 10, 3, 2),
      "<script>alert(1)</script>": usage("<script>alert(1)</script>", 1, 0, 0),
      "handed-over": usage("handed-over", 5, 2, 1), // failed runs and nothing else
      "tucked-away": 500, // its read fails
    },
    approvals: [
      approval("lead-finder"),
      approval("lead-finder", "approved"),
      approval("general-assistant"),
    ],
    facts: [
      {
        ...taskFailed,
        botId: "lead-finder",
        botName: "Lead Finder",
        title: "Draft the intro to Rosa",
      },
      // The same approval the approvals list holds, raised as waiting too long.
      {
        ...taskFailed,
        id: "approval_waiting:1",
        kind: "approval_waiting",
        botId: "lead-finder",
        title: "Send to Rosa?",
      },
      {
        ...taskFailed,
        id: "task_finished:1",
        kind: "task_finished",
        botId: "estimator",
        title: "Done",
      },
      connectionBroken,
    ],
  };
});

const count = (k: string) => {
  calls[k] = (calls[k] ?? 0) + 1;
};

let openbot: ReturnType<typeof Bun.serve>;
let langfuse: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  openbot = Bun.serve({
    port: 0,
    async fetch(req) {
      if (req.headers.get("authorization") !== `Bearer ${KEY}`)
        return new Response("unauthorized", { status: 401 });
      const url = new URL(req.url);
      const p = url.pathname.replace("/api/v2/organizations/default", "");
      if (p === "/bots") {
        count("listBots");
        const hidden = url.searchParams.get("hidden") === "true";
        return Response.json(
          ListBotsResponse.parse({
            bots: state.bots.filter((b) => !!b.hidden === hidden).map(listed),
            nextCursor: null,
          }),
        );
      }
      if (p === "/people/me/approvals")
        return Response.json(
          ListApprovalsResponse.parse({
            approvals: state.approvals,
            nextCursor: null,
          }),
        );
      if (p === "/people/me/chief-of-staff/in-flight")
        return Response.json(
          ListChiefOfStaffInFlightResponse.parse({
            facts: state.facts,
            nextCursor: null,
          }),
        );
      const one = p.match(/^\/bots\/([^/]+)$/);
      if (one) {
        const b = state.bots.find(
          (x) => x.id === decodeURIComponent(one[1] as string),
        );
        if (!b) return new Response("not found", { status: 404 });
        const viewerAccess = {
          role: b.role,
          canEdit: true,
          canDelete: b.role === "owner",
          canShare: true,
          canManageAccess: true,
          canTransferOwnership: b.role === "owner",
          canSeeAudit: true,
        };
        return Response.json(
          GetBotResponse.parse({
            bot: { ...listed(b), ...(botAdmin ? { viewerAccess } : {}) },
          }),
        );
      }
      const m = p.match(/^\/bots\/([^/]+)\/usage$/);
      if (m) {
        usageInFlight++;
        usageMaxInFlight = Math.max(usageMaxInFlight, usageInFlight);
        await Bun.sleep(15);
        usageInFlight--;
        if (!botAdmin)
          return Response.json(
            {
              type: "https://open.bot/errors/bot-admin-off",
              title: "Bot Admin isn't available.",
              status: 403,
              code: "BOT_ADMIN_OFF",
            },
            {
              status: 403,
              headers: { "content-type": "application/problem+json" },
            },
          );
        const u = state.usage[decodeURIComponent(m[1] as string)];
        if (typeof u === "number") return new Response("failed", { status: u });
        return u
          ? Response.json(GetBotUsageResponse.parse(u))
          : Response.json(
              { status: 403, code: "PERMISSION_DENIED" },
              { status: 403 },
            );
      }
      return new Response("not found", { status: 404 });
    },
  });

  // The Estimator's replies, each graded by two rubrics. This month 10 replies: both rubrics pass 9,
  // and on the 10th one passes and one fails, so 9 of 10 replies pass (19 of 20 grades would).
  // The month before: 2 replies, 1 passes. A Bot graded only with numbers has no pass or fail.
  type Run = {
    traceId: string;
    tag: string;
    start: Date;
    grades: [string, string, unknown][];
  };
  const runs: Run[] = [];
  for (let i = 0; i < 10; i++)
    runs.push({
      traceId: `t${i}`,
      tag: "bot:estimator",
      start: new Date(NOW.getTime() - (i + 1) * DAY),
      grades: [
        ["accuracy", "CATEGORICAL", "PASS"],
        ["tone", "CATEGORICAL", i ? "PASS" : "FAIL"],
      ],
    });
  for (let i = 0; i < 2; i++)
    runs.push({
      traceId: `p${i}`,
      tag: "bot:estimator",
      start: new Date(NOW.getTime() - (40 + i) * DAY),
      grades: [["accuracy", "CATEGORICAL", i ? "PASS" : "FAIL"]],
    });
  for (let i = 0; i < 3; i++)
    runs.push({
      traceId: `n${i}`,
      tag: "bot:lead-finder",
      start: new Date(NOW.getTime() - (i + 1) * DAY),
      grades: [["helpfulness", "NUMERIC", 4]],
    });
  langfuse = Bun.serve({
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      const q = url.searchParams;
      if (url.pathname === "/api/public/v2/observations") {
        const f = JSON.parse(q.get("filter") ?? "[]") as {
          column: string;
          operator: string;
          value: unknown;
        }[];
        observationFilters.push(f);
        const tags = f.find((x) => x.column === "tags")?.value as string[];
        const from = new Date(
          f.find((x) => x.operator === ">=")?.value as string,
        );
        const to = new Date(f.find((x) => x.operator === "<")?.value as string);
        const data = runs
          .filter(
            (r) => tags.includes(r.tag) && r.start >= from && r.start < to,
          )
          .map((r) => ({ id: `o-${r.traceId}`, traceId: r.traceId }));
        return Response.json({ data, meta: {} });
      }
      if (url.pathname === "/api/public/v3/scores") {
        const ids = (q.get("traceId") ?? "").split(",");
        const data = runs
          .filter((r) => ids.includes(r.traceId))
          .flatMap((r) =>
            r.grades.map(([name, dataType, value]) => ({
              id: `s-${r.traceId}-${name}`,
              name,
              dataType,
              value,
              timestamp: r.start.toISOString(),
              subject: { kind: "trace", id: r.traceId },
            })),
          );
        return Response.json({ data, meta: {} });
      }
      return new Response("not found", { status: 404 });
    },
  });
});

afterAll(() => {
  openbot.stop(true);
  langfuse.stop(true);
});

function handler(withLangfuse = true) {
  return fleetHandler({
    openbot: new OpenBot(`http://127.0.0.1:${openbot.port}`, KEY),
    langfuse: withLangfuse
      ? {
          baseUrl: `http://127.0.0.1:${langfuse.port}`,
          publicKey: "pk",
          secretKey: "sk",
        }
      : undefined,
    password: PASSWORD,
    openbotUrl: "https://openbot.example.com",
    now: () => NOW,
  });
}
const auth = (password = PASSWORD) => ({
  authorization: `Basic ${btoa(`owner:${password}`)}`,
});

function read(html: string) {
  const doc = new new Window().DOMParser().parseFromString(html, "text/html");
  const rows = [...doc.querySelectorAll("tbody tr")].map((tr) => ({
    bot: tr.querySelector("th")?.textContent ?? "",
    cells: [...tr.querySelectorAll("td")].map((td) => td.textContent ?? ""),
    links: [...tr.querySelectorAll("a")].map((a) => a.getAttribute("href")),
  }));
  const figures = Object.fromEntries(
    [...doc.querySelectorAll("dl div")].map((d) => [
      d.querySelector("dt")?.textContent,
      d.querySelector("dd")?.textContent,
    ]),
  );
  const row = (name: string) => {
    const r = rows.find((x) => x.bot === name);
    if (!r) throw new Error(`no row for ${name}`);
    return r;
  };
  return { doc, rows, figures, row };
}

async function open(h: ReturnType<typeof handler>, path = "/") {
  const res = await h(
    new Request(`http://fleet.local${path}`, { headers: auth() }),
  );
  expect(res.status).toBe(200);
  return read(await res.text());
}

test("the page lists the Bots the person owns now, hidden ones included, not the ones they merely made", async () => {
  const { rows } = await open(handler());
  const names = rows.map((r) => r.bot);
  expect(names).toContain("Handed Over");
  expect(names).toContain("Tucked Away");
  expect(names).not.toContain("Given Away");
  expect(names).not.toContain("General Assistant");
});

test("each row shows runs, spend, pass rate and what waits on the person, most in need first", async () => {
  const { doc, rows, row, figures } = await open(handler());
  // Lead Finder: 3 failed, an approval and a failed task. Handed Over: 2 failed runs and nothing
  // else, still ahead of the Bots with nothing.
  expect(rows.slice(0, 2).map((r) => r.bot)).toEqual([
    "Lead Finder",
    "Handed Over",
  ]);

  const lead = row("Lead Finder");
  expect(lead.cells[0]).toContain("10 runs, 3 failed");
  // The approval waiting too long is the same approval: counted once.
  expect(lead.cells[3]).toContain("1 approval waiting on you");
  expect(lead.cells[3]).not.toContain("Send to Rosa?");
  expect(lead.cells[3]).toContain("Draft the intro to Rosa");
  expect(lead.links).toContain(
    "https://openbot.example.com/bots/lead-finder/approvals",
  );
  // Graded only with numbers: grades, but no pass or fail.
  expect(lead.cells[2]).toContain("3 graded, none pass or fail");

  const estimator = row("Estimator");
  expect(estimator.cells[1]).toContain("$12.50");
  expect(estimator.cells[1]).toContain("+100% vs $6.25");
  // Each reply once, though two rubrics graded it.
  expect(estimator.cells[2]).toContain("90% passed of 10");
  expect(estimator.cells[2]).toContain("up 40 points from 50%");
  expect(estimator.cells[3]).toBe("Nothing");

  // One Bot's usage read failing shows in its row; the page still answers.
  expect(row("Tucked Away").cells[0]).toContain("Couldn't read it this time");

  // Waiting on the person but about no Bot of theirs: an approval for a Bot they don't own, and a
  // broken app connection, which links to the apps page.
  const other = doc.querySelector("#other")?.parentElement;
  expect(other?.textContent).toContain(
    "for General Assistant, a Bot you don't own",
  );
  expect(other?.textContent).toContain("Slack");
  expect(
    [...(other?.querySelectorAll("a") ?? [])].map((a) =>
      a.getAttribute("href"),
    ),
  ).toContain("https://openbot.example.com/connections");

  // Totals over the Bots whose usage was read, and they say so.
  expect(figures).toEqual({
    Bots: "5",
    "Runs (4 of 5 Bots)": "56 (5 failed)",
    "Estimated spend (4 of 5 Bots)": "$15.50",
    "Waiting on you": "4",
  });
});

test("grades are read over the UTC days OpenBot counts usage over", async () => {
  await open(handler(), "/?days=7");
  const froms = observationFilters.map(
    (f) => f.find((x) => x.operator === ">=")?.value,
  );
  // The last 7 days ending today (UTC), today so far included, and the 7 whole days before.
  expect(froms).toContain("2026-12-16T00:00:00.000Z");
  expect(froms).toContain("2026-12-09T00:00:00.000Z");
});

test("a big fleet is read a few Bots at a time, and overlapping reloads share one read", async () => {
  for (let i = 0; i < 12; i++) {
    state.bots.push({
      id: `extra-${i}`,
      name: `Extra ${i}`,
      mine: true,
      role: "owner",
    });
    state.usage[`extra-${i}`] = usage(`extra-${i}`, 1, 0, 0);
  }
  state.usage["extra-3"] = 429;
  const h = handler();
  const [a, b] = await Promise.all([
    h(new Request("http://fleet.local/", { headers: auth() })),
    h(new Request("http://fleet.local/", { headers: auth() })),
  ]);
  expect(a.status).toBe(200);
  expect(b.status).toBe(200);
  expect(calls.listBots).toBe(2); // shown and hidden, once for both requests
  expect(usageMaxInFlight).toBeLessThanOrEqual(CONCURRENCY);
  expect(read(await a.text()).row("Extra 3").cells[0]).toContain(
    "asked to slow down",
  );
});

test("a Bot's name is shown as text, never run as markup", async () => {
  const { doc } = await open(handler());
  expect(doc.querySelector("tbody img")).toBeNull();
  expect(doc.querySelector("script")).toBeNull();
});

test("where OpenBot doesn't offer Bot Admin, usage says so, ownership falls back to who made the Bot, and the rest still shows", async () => {
  botAdmin = false;
  const { doc, rows, row } = await open(handler());
  expect(row("Estimator").cells[0]).toContain("doesn't offer Bot Admin");
  expect(row("Estimator").cells[1]).toContain("90% passed");
  // Without Bot Admin ownership can't be handed on, so the creator is the owner.
  expect(rows.map((r) => r.bot)).toContain("Given Away");
  expect(rows.map((r) => r.bot)).not.toContain("Handed Over");
  expect([...doc.querySelectorAll("dt")].map((d) => d.textContent)).toEqual([
    "Bots",
    "Waiting on you",
  ]);
});

test("without Langfuse set up, pass rate says so", async () => {
  const { row } = await open(handler(false));
  expect(row("Estimator").cells[2]).toBe("Not set up");
});

test("the page asks for its password, and refuses a wrong one", async () => {
  const h = handler();
  const none = await h(new Request("http://fleet.local/"));
  expect(none.status).toBe(401);
  expect(none.headers.get("www-authenticate")).toContain("Basic");
  const wrong = await h(
    new Request("http://fleet.local/", { headers: auth("nope") }),
  );
  expect(wrong.status).toBe(401);
});
