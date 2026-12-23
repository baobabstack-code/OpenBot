import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import {
  GetBotResponse,
  ListBotsResponse,
} from "../../../app/src/lib/api/generated/bots/bots.zod";
import { ListCheckInsResponse } from "../../../app/src/lib/api/generated/check-ins/check-ins.zod";
import {
  CreateConversationResponse,
  SendConversationMessageResponse,
} from "../../../app/src/lib/api/generated/conversations/conversations.zod";
import { ListRoutinesResponse } from "../../../app/src/lib/api/generated/routines/routines.zod";
import { OpenBot } from "../src/openbot";
import { PLAN_REQUEST, planOnce, type State } from "../src/plan";

// The worker end to end against a fake OpenBot that keeps the spec's rules the worker depends on:
// answers built from api/openapi.yaml's examples and checked with the validators generated from it;
// every write refused without an Idempotency-Key; the same key with the same request answers the
// first result and makes nothing new (createConversation, sendConversationMessage); a message's own
// id sent again is the same message.

const root = fileURLToPath(new URL("../../..", import.meta.url));
const examples = parse(await Bun.file(join(root, "api/openapi.yaml")).text())
  .components.examples;
const KEY = "obk_plan_test";
const SINCE = new Date("2026-12-20T00:00:00Z");

type FakeBot = {
  id: string;
  name: string;
  createdAt: string;
  role: "owner" | "bot_admin" | null;
  mine?: boolean;
};
let bots: FakeBot[];
let routines: { botId: string }[];
let checkIns: { botId: string }[];
let conversations: { id: string; botIds: string[] }[];
let messages: {
  conversationId: string;
  id: string;
  text: string;
  botId: string;
}[];
let replies: Map<string, Response>;
let failSends = 0;

beforeEach(() => {
  bots = [
    {
      id: "estimator",
      name: "Estimator",
      createdAt: "2026-12-21T10:00:00Z",
      role: "owner",
    },
    {
      id: "old-hand",
      name: "Old Hand",
      createdAt: "2026-11-01T10:00:00Z",
      role: "owner",
    },
    {
      id: "has-routine",
      name: "Has Routine",
      createdAt: "2026-12-21T11:00:00Z",
      role: "owner",
    },
    {
      id: "has-check",
      name: "Has Check",
      createdAt: "2026-12-21T12:00:00Z",
      role: "owner",
    },
    {
      id: "someone-elses",
      name: "Someone Else's",
      createdAt: "2026-12-21T13:00:00Z",
      role: null,
      mine: false,
    },
  ];
  routines = [{ botId: "has-routine" }];
  checkIns = [{ botId: "has-check" }];
  conversations = [];
  messages = [];
  replies = new Map();
  failSends = 0;
});

const listed = (b: FakeBot) => ({
  ...examples.BotPageLast.value.bots[0],
  id: b.id,
  name: b.name,
  createdAt: b.createdAt,
  mine: b.mine ?? true,
  hidden: false,
  canManage: b.role !== null,
  systemOwned: false,
});

let openbot: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  openbot = Bun.serve({
    port: 0,
    async fetch(req) {
      if (req.headers.get("authorization") !== `Bearer ${KEY}`)
        return new Response("unauthorized", { status: 401 });
      const url = new URL(req.url);
      const p = url.pathname.replace("/api/v2/organizations/default", "");

      if (req.method === "POST") {
        const key = req.headers.get("idempotency-key");
        if (!key)
          return new Response("Idempotency-Key is required", { status: 400 });
        const body = await req.text();
        const seen = replies.get(`${p}|${key}|${body}`);
        if (seen) return seen.clone();
        let res: Response;
        if (p === "/conversations") {
          const { botIds } = JSON.parse(body);
          const id = crypto.randomUUID();
          conversations.push({ id, botIds });
          const base = examples.ConversationResponseExample.value.conversation;
          res = Response.json(
            CreateConversationResponse.parse({
              conversation: { ...base, id, botIds },
            }),
            { status: 201 },
          );
        } else {
          const m = p.match(/^\/conversations\/([^/]+)\/messages$/);
          if (!m || !conversations.some((c) => c.id === m[1]))
            return new Response("not found", { status: 404 });
          if (failSends > 0) {
            failSends--;
            return new Response("unavailable", { status: 503 });
          }
          const { id, text, botId } = JSON.parse(body);
          if (!messages.some((x) => x.conversationId === m[1] && x.id === id))
            messages.push({ conversationId: m[1] as string, id, text, botId });
          res = Response.json(
            SendConversationMessageResponse.parse({
              ...examples.SentConversationMessageExample.value,
              id,
            }),
            { status: 202 },
          );
        }
        replies.set(`${p}|${key}|${body}`, res.clone());
        return res;
      }

      if (p === "/bots") {
        const hidden = url.searchParams.get("hidden") === "true";
        return Response.json(
          ListBotsResponse.parse({
            bots: hidden ? [] : bots.map(listed),
            nextCursor: null,
          }),
        );
      }
      const one = p.match(/^\/bots\/([^/]+)$/);
      if (one) {
        const b = bots.find(
          (x) => x.id === decodeURIComponent(one[1] as string),
        );
        if (!b) return new Response("not found", { status: 404 });
        return Response.json(
          GetBotResponse.parse({
            bot: {
              ...listed(b),
              viewerAccess: {
                role: b.role,
                canEdit: true,
                canDelete: true,
                canShare: true,
                canManageAccess: true,
                canTransferOwnership: b.role === "owner",
                canSeeAudit: true,
              },
            },
          }),
        );
      }
      if (p === "/routines") {
        const botId = url.searchParams.get("botId");
        const base = examples.RoutinePageExample.value.routines[0];
        return Response.json(
          ListRoutinesResponse.parse({
            routines: routines
              .filter((r) => !botId || r.botId === botId)
              .map((r) => ({ ...base, botId: r.botId })),
            nextCursor: null,
          }),
        );
      }
      if (p === "/check-ins") {
        const base = examples.CheckInPageExample.value;
        return Response.json(
          ListCheckInsResponse.parse({
            ...base,
            checkIns: checkIns.map((c) => ({
              ...base.checkIns[0],
              botId: c.botId,
            })),
            nextCursor: null,
          }),
        );
      }
      return new Response("not found", { status: 404 });
    },
  });
});

afterAll(() => {
  openbot.stop(true);
});

const client = () => new OpenBot(`http://127.0.0.1:${openbot.port}`, KEY);
const fresh = (): State => ({ since: SINCE.toISOString(), asked: {} });

test("a new Bot the person owns, with no standing work, is asked once to plan its own work", async () => {
  const state = fresh();
  const first = await planOnce(client(), state);
  expect(first.asked).toEqual(["estimator"]);

  expect(conversations).toEqual([
    { id: expect.any(String), botIds: ["estimator"] },
  ]);
  expect(messages).toHaveLength(1);
  const [message] = messages as [(typeof messages)[0]];
  expect(message.botId).toBe("estimator");
  expect(message.conversationId).toBe(conversations[0]?.id as string);
  // It asks for proposals, not for anything to be set up, and says who sent it.
  expect(message.text).toBe(PLAN_REQUEST);
  expect(message.text).toContain("Don't set anything up yet");
  expect(message.text).toContain("Sent for me by Baobab's first-plan worker");
  expect(state.asked.estimator).toMatchObject({
    conversationId: conversations[0]?.id,
    sent: true,
  });

  // Asked once: the next pass asks nobody.
  expect((await planOnce(client(), state)).asked).toEqual([]);
  expect(conversations).toHaveLength(1);
  expect(messages).toHaveLength(1);
});

test("Bots made before the worker started, Bots with routines or proactive checks, and Bots the person doesn't own are left alone", async () => {
  const result = await planOnce(client(), fresh());
  const asked = new Set(messages.map((m) => m.botId));
  expect(asked.has("old-hand")).toBe(false);
  expect(asked.has("someone-elses")).toBe(false);
  expect(asked.has("has-routine")).toBe(false);
  expect(asked.has("has-check")).toBe(false);
  expect(result.skipped.map((s) => s.botId).sort()).toEqual([
    "has-check",
    "has-routine",
  ]);
});

test("a message that fails to send is sent again in the same conversation, and nothing is made twice", async () => {
  failSends = 1;
  const state = fresh();
  const first = await planOnce(client(), state);
  expect(first.failed.map((f) => f.botId)).toEqual(["estimator"]);
  expect(conversations).toHaveLength(1);
  expect(messages).toHaveLength(0);
  expect(state.asked.estimator).toMatchObject({
    sent: false,
    conversationId: conversations[0]?.id,
  });

  const second = await planOnce(client(), state);
  expect(second.asked).toEqual(["estimator"]);
  expect(conversations).toHaveLength(1);
  expect(messages).toHaveLength(1);
  expect(messages[0]?.conversationId).toBe(conversations[0]?.id as string);
});

test("a worker whose state was lost asks no Bot it has asked before", async () => {
  const state = fresh();
  await planOnce(client(), state);
  // A new state starts from now, so every Bot that already exists is before it.
  const lost: State = { since: new Date().toISOString(), asked: {} };
  expect((await planOnce(client(), lost)).asked).toEqual([]);
  expect(messages).toHaveLength(1);
});
