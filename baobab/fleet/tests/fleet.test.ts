import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { parse } from "yaml";
import { ListApprovalsResponse } from "../../../app/src/lib/api/generated/approvals/approvals.zod";
import { GetBotUsageResponse } from "../../../app/src/lib/api/generated/bot-admin-usage/bot-admin-usage.zod";
import { ListBotsResponse } from "../../../app/src/lib/api/generated/bots/bots.zod";
import { ListChiefOfStaffInFlightResponse } from "../../../app/src/lib/api/generated/chief-of-staff/chief-of-staff.zod";
import { OpenBot } from "../src/openbot";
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

const bot = (id: string, name: string, mine = true) => ({
  ...examples.BotPageLast.value.bots[0],
  id,
  name,
  mine,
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

let botAdmin = true;
let state: {
  bots: unknown[];
  usage: Record<string, unknown>;
  approvals: unknown[];
  facts: unknown[];
};

let openbot: ReturnType<typeof Bun.serve>;
let langfuse: ReturnType<typeof Bun.serve>;

beforeEach(() => {
  botAdmin = true;
  state = {
    bots: [
      bot("estimator", "Estimator"),
      bot("lead-finder", "Lead Finder"),
      bot("<script>alert(1)</script>", "<img src=x onerror=alert(1)>"),
      bot("general-assistant", "General Assistant", false),
    ],
    usage: {
      estimator: usage("estimator", 40, 0, 12.5),
      "lead-finder": usage("lead-finder", 10, 3, 2),
      "<script>alert(1)</script>": usage("<script>alert(1)</script>", 1, 0, 0),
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

beforeAll(() => {
  openbot = Bun.serve({
    port: 0,
    fetch(req) {
      if (req.headers.get("authorization") !== `Bearer ${KEY}`)
        return new Response("unauthorized", { status: 401 });
      const p = new URL(req.url).pathname.replace(
        "/api/v2/organizations/default",
        "",
      );
      if (p === "/bots")
        return Response.json(
          ListBotsResponse.parse({ bots: state.bots, nextCursor: null }),
        );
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
      const m = p.match(/^\/bots\/([^/]+)\/usage$/);
      if (m) {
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
  // The Estimator's runs in Langfuse: 9 of 10 pass this month, 1 of 2 the month before.
  const runs: { traceId: string; tag: string; start: Date; value: string }[] =
    [];
  for (let i = 0; i < 10; i++)
    runs.push({
      traceId: `t${i}`,
      tag: "bot:estimator",
      start: new Date(NOW.getTime() - (i + 1) * 86_400_000),
      value: i ? "PASS" : "FAIL",
    });
  for (let i = 0; i < 2; i++)
    runs.push({
      traceId: `p${i}`,
      tag: "bot:estimator",
      start: new Date(NOW.getTime() - (40 + i) * 86_400_000),
      value: i ? "PASS" : "FAIL",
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
          .map((r) => ({
            id: `s-${r.traceId}`,
            name: "rubric",
            dataType: "CATEGORICAL",
            value: r.value,
            timestamp: r.start.toISOString(),
            subject: { kind: "trace", id: r.traceId },
          }));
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

async function open(h: ReturnType<typeof handler>, path = "/") {
  const res = await h(
    new Request(`http://fleet.local${path}`, { headers: auth() }),
  );
  expect(res.status).toBe(200);
  const doc = new new Window().DOMParser().parseFromString(
    await res.text(),
    "text/html",
  );
  const rows = [...doc.querySelectorAll("tbody tr")].map((tr) => ({
    bot: tr.querySelector("th")?.textContent ?? "",
    cells: [...tr.querySelectorAll("td")].map((td) => td.textContent ?? ""),
    links: [...tr.querySelectorAll("a")].map((a) => a.getAttribute("href")),
  }));
  return { doc, rows };
}

test("each of the owner's Bots gets a row with its runs, spend, pass rate and what waits on the owner, most in need first", async () => {
  const { doc, rows } = await open(handler());
  expect(rows.map((r) => r.bot)).toEqual([
    "Lead Finder", // 3 failed, an approval and a failed task
    // Nothing needs the owner on either of these, so they follow by name.
    "<img src=x onerror=alert(1)>",
    "Estimator",
  ]);
  const byName = (name: string) => {
    const row = rows.find((r) => r.bot === name);
    if (!row) throw new Error(`no row for ${name}`);
    return row;
  };
  const lead = byName("Lead Finder");
  const estimator = byName("Estimator");
  expect(lead.cells[0]).toContain("10 runs, 3 failed");
  expect(lead.cells[1]).toContain("$2.00");
  expect(lead.cells[3]).toContain("1 approval waiting on you");
  expect(lead.cells[3]).toContain("Draft the intro to Rosa");
  expect(lead.links).toContain(
    "https://openbot.example.com/bots/lead-finder/approvals",
  );
  expect(lead.links).toContain(
    `https://openbot.example.com/channel/${taskFailed.conversationId}`,
  );

  expect(estimator.cells[1]).toContain("$12.50");
  expect(estimator.cells[1]).toContain("+100% vs $6.25");
  expect(estimator.cells[2]).toContain("90% passed of 10");
  expect(estimator.cells[2]).toContain("up 40 points from 50%");
  // A finished task isn't waiting on anyone.
  expect(estimator.cells[3]).toBe("Nothing");

  // A Bot that isn't the owner's has no row; a broken app connection is listed apart.
  expect(rows.some((r) => r.bot === "General Assistant")).toBe(false);
  expect(doc.querySelector("#other")?.parentElement?.textContent).toContain(
    "Slack",
  );
  // Bots 3, runs 51 (3 failed), spend $14.50, waiting 3: the approval, the failed task, Slack.
  const figures = Object.fromEntries(
    [...doc.querySelectorAll("dl div")].map((d) => [
      d.querySelector("dt")?.textContent,
      d.querySelector("dd")?.textContent,
    ]),
  );
  expect(figures).toEqual({
    Bots: "3",
    Runs: "51 (3 failed)",
    "Estimated spend": "$14.50",
    "Waiting on you": "3",
  });
});

test("a Bot's name is shown as text, never run as markup", async () => {
  const { doc } = await open(handler());
  expect(doc.querySelector("tbody img")).toBeNull();
  expect(doc.querySelector("script")).toBeNull();
});

test("where OpenBot doesn't offer Bot Admin, usage says so and the page still shows grades and what's waiting", async () => {
  botAdmin = false;
  const { doc, rows } = await open(handler());
  const estimator = rows.find((r) => r.bot === "Estimator");
  expect(estimator?.cells[0]).toContain("doesn't offer Bot Admin");
  expect(estimator?.cells[1]).toContain("90% passed");
  expect([...doc.querySelectorAll("dt")].map((d) => d.textContent)).toEqual([
    "Bots",
    "Waiting on you",
  ]);
});

test("without Langfuse set up, pass rate says so", async () => {
  const { rows } = await open(handler(false));
  expect(rows.find((r) => r.bot === "Estimator")?.cells[2]).toBe("Not set up");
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
