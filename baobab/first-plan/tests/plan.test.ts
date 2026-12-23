import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { ListBotRoutinesAndTriggersResponse } from "../../../app/src/lib/api/generated/bot-routines-and-triggers/bot-routines-and-triggers.zod";
import {
  GetBotResponse,
  ListBotsResponse,
} from "../../../app/src/lib/api/generated/bots/bots.zod";
import {
  ListCheckInsResponse,
  UpdateCheckInResponse,
} from "../../../app/src/lib/api/generated/check-ins/check-ins.zod";
import {
  CreateConversationResponse,
  ListConversationMessagesResponse,
  ListConversationsResponse,
  SendConversationMessageResponse,
} from "../../../app/src/lib/api/generated/conversations/conversations.zod";
import {
  ListGoalsResponse,
  PauseGoalResponse,
} from "../../../app/src/lib/api/generated/goals/goals.zod";
import {
  ListRoutinesResponse,
  PauseRoutineResponse,
} from "../../../app/src/lib/api/generated/routines/routines.zod";
import { messageId, OpenBot } from "../src/openbot";
import {
  loadState,
  nextLookMs,
  PLAN_REQUEST,
  planOnce,
  type State,
  saveState,
} from "../src/plan";

// The worker end to end against a fake OpenBot that keeps the spec's rules the worker depends on:
// answers built from api/openapi.yaml's examples and checked with the validators generated from it;
// writes refused without an Idempotency-Key, or with one over 128 characters; the same key and body
// answering the first result for as long as keys are held (a test can expire them); a message's own
// id the same message however late; a Date header on every answer, from OpenBot's own clock.

const root = fileURLToPath(new URL("../../..", import.meta.url));
const ex = parse(await Bun.file(join(root, "api/openapi.yaml")).text())
  .components.examples;
const KEY = "obk_plan_test";

type FakeBot = {
  id: string;
  name: string;
  createdAt: string;
  role: "owner" | null;
  mine?: boolean;
};
type Work = {
  kind: "routine" | "goal" | "check-in";
  id: string;
  botId: string;
  conversationId: string;
  createdAt: string;
  enabled: boolean;
  byOther?: boolean;
};
type Msg = {
  conversationId: string;
  id: string;
  role: string;
  text: string;
  botId: string | null;
  createdAt: string;
};

let clock: number;
let bots: FakeBot[];
let work: Work[];
let conversations: { id: string; botIds: string[] }[];
let messages: Msg[];
let keys: Map<string, Response>;
let botAdmin: boolean;
let endlessBotList: boolean;
let failSends: number;
/** Set to make the Bot misbehave: what it sets up during the planning run. */
let onAsked: ((conversationId: string, botId: string) => void) | null;

const iso = () => new Date(clock).toISOString();

beforeEach(() => {
  clock = Date.parse("2026-12-22T12:00:00Z");
  bots = [
    {
      id: "estimator",
      name: "Estimator",
      createdAt: "2026-12-22T11:00:00Z",
      role: "owner",
    },
    {
      id: "old-hand",
      name: "Old Hand",
      createdAt: "2026-11-01T10:00:00Z",
      role: "owner",
    },
    {
      id: "someone-elses",
      name: "Someone Else's",
      createdAt: "2026-12-22T11:00:00Z",
      role: null,
      mine: false,
    },
  ];
  work = [];
  conversations = [];
  messages = [];
  keys = new Map();
  botAdmin = true;
  endlessBotList = false;
  failSends = 0;
  onAsked = null;
});

const listed = (b: FakeBot) => ({
  ...ex.BotPageLast.value.bots[0],
  id: b.id,
  name: b.name,
  createdAt: b.createdAt,
  mine: b.mine ?? true,
  hidden: false,
  canManage: b.role !== null,
  systemOwned: false,
});
let server: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const answer = await handle(req);
      answer.headers.set("date", new Date(clock).toUTCString());
      return answer;
    },
  });
});

async function handle(req: Request): Promise<Response> {
  if (req.headers.get("authorization") !== `Bearer ${KEY}`)
    return new Response("unauthorized", { status: 401 });
  const url = new URL(req.url);
  const q = url.searchParams;
  const p = url.pathname.replace("/api/v2/organizations/default", "");

  if (req.method !== "GET") {
    const key = req.headers.get("idempotency-key");
    if (!key || key.length > 128)
      return new Response("Idempotency-Key", { status: 400 });
    const body = await req.text();
    const seen = keys.get(`${req.method} ${p}|${key}|${body}`);
    if (seen) return seen.clone();
    const res = await write(req.method, p, body);
    if (res.ok) keys.set(`${req.method} ${p}|${key}|${body}`, res.clone());
    return res;
  }

  if (p === "/bots") {
    if (q.get("limit") === "1")
      return Response.json(
        ListBotsResponse.parse({ bots: [], nextCursor: null }),
      );
    const hidden = q.get("hidden") === "true";
    return Response.json(
      ListBotsResponse.parse({
        bots: hidden ? [] : bots.map(listed),
        nextCursor: endlessBotList ? "bW9yZQ" : null,
      }),
    );
  }
  let m = p.match(/^\/bots\/([^/]+)\/routines-and-triggers$/);
  if (m) {
    if (!botAdmin)
      return Response.json(
        { status: 403, code: "BOT_ADMIN_OFF" },
        { status: 403 },
      );
    const base = ex.BotRoutineOrTriggerPageExample.value;
    const items = work.filter(
      (w) => w.botId === decodeURIComponent(m?.[1] as string),
    );
    return Response.json(
      ListBotRoutinesAndTriggersResponse.parse({
        ...base,
        items: items.slice(0, 1).map((w) => ({ ...base.items[0], id: w.id })),
        nextCursor: null,
      }),
    );
  }
  m = p.match(/^\/bots\/([^/]+)$/);
  if (m) {
    const b = bots.find((x) => x.id === decodeURIComponent(m?.[1] as string));
    if (!b) return new Response("not found", { status: 404 });
    const viewerAccess = {
      role: b.role,
      canEdit: true,
      canDelete: true,
      canShare: true,
      canManageAccess: true,
      canTransferOwnership: true,
      canSeeAudit: true,
    };
    return Response.json(
      GetBotResponse.parse({ bot: { ...listed(b), viewerAccess } }),
    );
  }
  if (p === "/routines") {
    const base = ex.RoutinePageExample.value.routines[0];
    const botId = q.get("botId");
    return Response.json(
      ListRoutinesResponse.parse({
        routines: work
          .filter(
            (w) =>
              w.kind === "routine" &&
              !w.byOther &&
              (!botId || w.botId === botId),
          )
          .map((w) => ({
            ...base,
            id: w.id,
            botId: w.botId,
            createdAt: w.createdAt,
            enabled: w.enabled,
            conversation: { ...base.conversation, id: w.conversationId },
          })),
        nextCursor: null,
      }),
    );
  }
  if (p === "/goals") {
    const base = ex.GoalPageExample.value.goals[0];
    return Response.json(
      ListGoalsResponse.parse({
        goals: work
          .filter((w) => w.kind === "goal" && !w.byOther)
          .map((w) => ({
            ...base,
            id: w.id,
            botId: w.botId,
            conversationId: w.conversationId,
            createdAt: w.createdAt,
            status: w.enabled ? "active" : "paused",
          })),
        nextCursor: null,
      }),
    );
  }
  if (p === "/check-ins") {
    const base = ex.CheckInPageExample.value;
    return Response.json(
      ListCheckInsResponse.parse({
        ...base,
        checkIns: work
          .filter((w) => w.kind === "check-in" && !w.byOther)
          .map((w) => ({
            ...base.checkIns[0],
            id: w.id,
            botId: w.botId,
            conversationId: w.conversationId,
            createdAt: w.createdAt,
            enabled: w.enabled,
          })),
        nextCursor: null,
      }),
    );
  }
  if (p === "/conversations") {
    const botId = q.get("botId");
    const base = ex.ConversationPageExample.value.conversations[0];
    return Response.json(
      ListConversationsResponse.parse({
        conversations: conversations
          .filter((c) => !botId || c.botIds.includes(botId))
          .map((c) => {
            const last = messages
              .filter((x) => x.conversationId === c.id)
              .at(-1);
            return {
              ...base,
              id: c.id,
              botIds: c.botIds,
              lastMessageAt: last?.createdAt ?? null,
            };
          }),
        nextCursor: null,
      }),
    );
  }
  m = p.match(/^\/conversations\/([^/]+)\/messages$/);
  if (m) {
    const base = ex.ConversationMessagePageExample.value.messages[0];
    return Response.json(
      ListConversationMessagesResponse.parse({
        messages: messages
          .filter((x) => x.conversationId === m?.[1])
          .map((x) => ({
            ...base,
            id: x.id,
            role: x.role,
            text: x.text,
            botId: x.botId,
            createdAt: x.createdAt,
            status: "completed",
          }))
          .reverse(),
        nextCursor: null,
      }),
    );
  }
  return new Response("not found", { status: 404 });
}

async function write(
  method: string,
  p: string,
  body: string,
): Promise<Response> {
  if (method === "POST" && p === "/conversations") {
    const { botIds } = JSON.parse(body);
    const id = crypto.randomUUID();
    conversations.push({ id, botIds });
    return Response.json(
      CreateConversationResponse.parse({
        conversation: {
          ...ex.ConversationResponseExample.value.conversation,
          id,
          botIds,
          lastMessageAt: null,
        },
      }),
      { status: 201 },
    );
  }
  let m = p.match(/^\/conversations\/([^/]+)\/messages$/);
  if (method === "POST" && m) {
    const conversationId = m[1] as string;
    if (!conversations.some((c) => c.id === conversationId))
      return new Response("not found", { status: 404 });
    if (failSends > 0) {
      failSends--;
      return new Response("unavailable", { status: 503 });
    }
    const { id, text, botId } = JSON.parse(body);
    if (id.length > 160) return new Response("id too long", { status: 400 });
    if (
      !messages.some((x) => x.conversationId === conversationId && x.id === id)
    ) {
      messages.push({
        conversationId,
        id,
        role: "person",
        text,
        botId: null,
        createdAt: iso(),
      });
      clock += 1000;
      onAsked?.(conversationId, botId);
      messages.push({
        conversationId,
        id: `${id}-reply`,
        role: "bot",
        text: "1. Morning quotes digest…",
        botId,
        createdAt: iso(),
      });
      clock += 1000;
    }
    return Response.json(
      SendConversationMessageResponse.parse({
        ...ex.SentConversationMessageExample.value,
        id,
      }),
      { status: 202 },
    );
  }
  m = p.match(/^\/(routines|goals)\/([^/]+)\/pause$/);
  if (method === "POST" && m) {
    const w = work.find((x) => x.id === m?.[2]);
    if (!w) return new Response("not found", { status: 404 });
    w.enabled = false;
    return m[1] === "routines"
      ? Response.json(
          PauseRoutineResponse.parse({
            ...ex.RoutineSwitchExample.value,
            id: w.id,
            enabled: false,
          }),
        )
      : Response.json(
          PauseGoalResponse.parse({
            goal: {
              ...ex.GoalResponseExample.value.goal,
              id: w.id,
              status: "paused",
            },
          }),
        );
  }
  m = p.match(/^\/check-ins\/([^/]+)$/);
  if (method === "PATCH" && m) {
    const w = work.find((x) => x.id === m?.[1]);
    if (!w) return new Response("not found", { status: 404 });
    if (JSON.parse(body).enabled === false) w.enabled = false;
    return Response.json(
      UpdateCheckInResponse.parse({
        checkIn: {
          ...ex.CheckInResponseExample.value.checkIn,
          id: w.id,
          enabled: w.enabled,
        },
      }),
    );
  }
  return new Response("not found", { status: 404 });
}

afterAll(() => {
  server.stop(true);
});

const client = () => new OpenBot(`http://127.0.0.1:${server.port}`, KEY);
const fresh = (): State => ({ since: "2026-12-22T00:00:00Z", asked: {} });
const sent = (botId: string) =>
  messages.filter((x) => x.id === messageId(botId));

test("a new Bot the person owns, with nothing set up, is asked once to plan its own work", async () => {
  const state = fresh();
  expect((await planOnce(client(), state)).asked).toEqual(["estimator"]);
  expect(conversations).toEqual([
    { id: expect.any(String), botIds: ["estimator"] },
  ]);
  const [message] = sent("estimator");
  expect(message?.text).toBe(PLAN_REQUEST);
  expect(message?.text).toContain("Don't set anything up yet");
  expect(message?.text).toContain("Sent for me by Baobab's first-plan worker");
  expect(state.asked.estimator).toMatchObject({ sent: true, guarding: true });

  expect((await planOnce(client(), state)).asked).toEqual([]);
  expect(conversations).toHaveLength(1);
  expect(sent("estimator")).toHaveLength(1);
});

test("Bots made earlier, Bots the person doesn't own, and Bots with anything that starts them are left alone", async () => {
  bots.push(
    {
      id: "theirs-routine",
      name: "A",
      createdAt: "2026-12-22T11:00:00Z",
      role: "owner",
    },
    {
      id: "goal-only",
      name: "B",
      createdAt: "2026-12-22T11:00:00Z",
      role: "owner",
    },
  );
  // A routine somebody else set up, seen only through Bot Admin's list of everyone's.
  work.push({
    kind: "routine",
    id: "r-other",
    botId: "theirs-routine",
    conversationId: "x",
    createdAt: iso(),
    enabled: true,
    byOther: true,
  });
  work.push({
    kind: "goal",
    id: "g1",
    botId: "goal-only",
    conversationId: "y",
    createdAt: iso(),
    enabled: true,
  });
  const withAdmin = await planOnce(client(), fresh());
  expect(withAdmin.asked).toEqual(["estimator"]);
  expect(withAdmin.skipped.map((s) => s.botId).sort()).toEqual([
    "goal-only",
    "theirs-routine",
  ]);

  // Without Bot Admin, the person's own goals are read too.
  botAdmin = false;
  const without = await planOnce(client(), fresh());
  expect(without.skipped.map((s) => s.botId)).toContain("goal-only");
});

test("anything the Bot sets up in the planning conversation before the person answers is switched off; what it sets up after their answer stays", async () => {
  onAsked = (conversationId, botId) =>
    work.push({
      kind: "routine",
      id: "eager",
      botId,
      conversationId,
      createdAt: iso(),
      enabled: true,
    });
  const state = fresh();
  await planOnce(client(), state);
  expect(work.find((w) => w.id === "eager")?.enabled).toBe(true);

  const guarded = await planOnce(client(), state);
  expect(guarded.paused.map((x) => x.what.id)).toEqual(["eager"]);
  expect(work.find((w) => w.id === "eager")?.enabled).toBe(false);

  // The person answers; the routine they chose is set up after it, and is left on.
  const conversationId = state.asked.estimator?.conversationId as string;
  clock += 60_000;
  messages.push({
    conversationId,
    id: "reply-1",
    role: "person",
    text: "Set up 1.",
    botId: null,
    createdAt: iso(),
  });
  clock += 1000;
  work.push({
    kind: "check-in",
    id: "chosen",
    botId: "estimator",
    conversationId,
    createdAt: iso(),
    enabled: true,
  });
  const after = await planOnce(client(), state);
  expect(after.paused).toEqual([]);
  expect(work.find((w) => w.id === "chosen")?.enabled).toBe(true);
  expect(state.asked.estimator?.guarding).toBe(false);
});

test("a send that fails is sent again in the same conversation, and a conversation whose answer was lost is found again after its key expired", async () => {
  failSends = 1;
  const state = fresh();
  const first = await planOnce(client(), state);
  expect(first.failed.map((f) => f.botId)).toEqual(["estimator"]);
  expect(state.asked.estimator).toMatchObject({ sent: false });
  expect((await planOnce(client(), state)).asked).toEqual(["estimator"]);
  expect(conversations).toHaveLength(1);
  expect(sent("estimator")).toHaveLength(1);

  // The conversation was made but the worker never recorded it, and the key has since expired.
  conversations.length = 0;
  messages.length = 0;
  conversations.push({ id: "made-before", botIds: ["estimator"] });
  keys.clear();
  const again = fresh();
  await planOnce(client(), again);
  expect(conversations).toHaveLength(1);
  expect(again.asked.estimator?.conversationId).toBe("made-before");
});

test("progress is saved after each write, and a cut-off Bot list fails the pass rather than leaving Bots unasked", async () => {
  const dir = await mkdtemp(join(tmpdir(), "first-plan-"));
  try {
    const path = join(dir, "state.json");
    const state = fresh();
    const saves: string[] = [];
    await planOnce(client(), state, {
      save: async () => {
        await saveState(path, state);
        saves.push(JSON.stringify(state.asked.estimator));
      },
    });
    // The conversation is on disk before the message is sent.
    expect(saves[0]).toContain('"sent":false');
    expect(saves.at(-1)).toContain('"sent":true');
    expect((await readdir(dir)).filter((f) => f.endsWith(".tmp"))).toEqual([]);

    endlessBotList = true;
    await expect(planOnce(client(), fresh())).rejects.toThrow("too long");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a state file that can't be read is an error and is left as it is, rather than replaced", async () => {
  const dir = await mkdtemp(join(tmpdir(), "first-plan-"));
  try {
    const path = join(dir, "state.json");
    expect(await loadState(path)).toBeNull();
    await writeFile(path, "{ not json");
    await expect(loadState(path)).rejects.toThrow();
    expect(await readFile(path, "utf8")).toBe("{ not json");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a Bot with a very long id is still asked: keys and message ids stay inside OpenBot's limits", async () => {
  const long = `bot-${"x".repeat(190)}`;
  bots.push({
    id: long,
    name: "Long",
    createdAt: "2026-12-22T11:00:00Z",
    role: "owner",
  });
  const result = await planOnce(client(), fresh());
  expect(result.asked).toContain(long);
  expect(result.failed).toEqual([]);
});

test("while a planning conversation is fresh, the guard looks every 15 seconds, then at the ordinary interval", () => {
  const now = new Date("2026-12-22T12:00:00Z");
  const asked = (minutesAgo: number, guarding = true): State => ({
    since: "2026-12-22T00:00:00Z",
    asked: {
      a: {
        conversationId: "c",
        sent: true,
        guarding,
        askedAt: new Date(now.getTime() - minutesAgo * 60_000).toISOString(),
      },
    },
  });
  expect(nextLookMs(asked(2), now, 120_000)).toBe(15_000);
  expect(nextLookMs(asked(20), now, 120_000)).toBe(120_000);
  expect(nextLookMs(asked(2, false), now, 120_000)).toBe(120_000);
  expect(nextLookMs(fresh(), now, 120_000)).toBe(120_000);
});
