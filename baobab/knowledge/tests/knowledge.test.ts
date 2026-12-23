import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { parse } from "yaml";
import { ListBotsResponse } from "../../../app/src/lib/api/generated/bots/bots.zod";
import {
  ListMemoriesResponse,
  UpdateMemoryResponse,
} from "../../../app/src/lib/api/generated/memory/memory.zod";
import { GetPersonResponse } from "../../../app/src/lib/api/generated/people/people.zod";
import { ListSkillsResponse } from "../../../app/src/lib/api/generated/skills/skills.zod";
import { OpenBot } from "../src/openbot";
import { knowledgeHandler } from "../src/server";

// The page end to end: the real handler reads and changes a fake OpenBot whose answers are built from
// api/openapi.yaml's examples and checked with the validators generated from it, and which keeps the
// spec's rules the page depends on: a write needs an Idempotency-Key; a memory only the backend holds
// takes new words but no review state and no pause; search matches a memory's words or where it came
// from; a forgotten memory is not found. The page is read through the DOM and its forms are posted
// back as a browser posts them.

const root = fileURLToPath(new URL("../../..", import.meta.url));
const ex = parse(await Bun.file(join(root, "api/openapi.yaml")).text())
  .components.examples;
const KEY = "obk_knowledge_test";
const PASSWORD = "knowledge-test-password";
const ORIGIN = "http://knowledge.local";
const ME = "user_me";

const [mine, noticed] = ex.MemoryPageExample.value.memories;
type Mem = typeof mine;
let memories: Mem[];
let skills: unknown[];
let admin: boolean;
let memoryOff: boolean;
let calls: {
  method: string;
  path: string;
  body?: unknown;
  search?: string | null;
  key?: string | null;
}[];

beforeEach(() => {
  memories = [
    {
      ...mine,
      id: "m-you",
      content: "We quote in US dollars and add 8% sales tax.",
    },
    {
      ...noticed,
      id: "m-noticed",
      content: "The rate card is the Prices sheet in Drive.",
      formedByBotId: "estimator",
    },
    {
      ...noticed,
      id: "m-paused-waiting",
      content: "Ben approves quotes over $5,000.",
      formedByBotId: null,
      enabled: false,
      provenance: "Gmail (a thread with Ben), observed 2026-12-01",
    },
    {
      ...mine,
      id: "m-learned",
      content: "Ana prefers quotes as a PDF.",
      formedBy: "bot",
      formedByBotId: "estimator",
      reviewState: "confirmed",
      provenance: "A conversation with Estimator",
    },
    {
      ...mine,
      id: "m-paused",
      content: "Office closes at 4 on Fridays.",
      enabled: false,
    },
    {
      ...mine,
      id: "m-backend",
      content: "Prefers short replies.",
      formedBy: "intelligence",
      provenance: "OpenBot's memory service",
    },
    { ...mine, id: "m-xss", content: "<img src=x onerror=alert(1)>" },
  ];
  const skill = ex.SkillPageExample.value.skills[0];
  skills = [
    { ...skill, slug: "standup", title: "Standup", ownerId: ME, botIds: [] },
    {
      ...skill,
      slug: "draft-a-quote",
      title: "Draft a quote",
      summary: "Turn a request and the price list into a draft quote.",
      instructions: "Find the price list first.\nPrice only from the list.",
      ownerId: null,
      botIds: ["estimator"],
    },
    {
      ...skill,
      slug: "team-brief",
      title: "Team brief",
      summary: "Brief the team.",
      instructions: "Write it.",
      ownerId: "user_colleague",
      botIds: [],
    },
  ];
  admin = false;
  memoryOff = false;
  calls = [];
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
      const key = req.headers.get("idempotency-key");
      if (req.method !== "GET" && (!key || key.length > 128))
        return new Response("Idempotency-Key", { status: 400 });
      if (p === "/people/me") {
        const person = ex.PersonExample?.value?.person ?? {};
        return Response.json(
          GetPersonResponse.parse({
            person: {
              ...person,
              id: ME,
              email: "me@example.com",
              name: "Me",
              image: null,
              role: admin ? "admin" : "member",
              needsName: false,
              onboarding: null,
              providers: [],
              lastSignedInAt: null,
              revoked: false,
              configuredAdmin: false,
            },
            openbotVersion: null,
          }),
        );
      }
      if (p === "/people/me/memories") {
        calls.push({
          method: "GET",
          path: p,
          search: url.searchParams.get("search"),
        });
        if (memoryOff)
          return Response.json(
            { status: 404, code: "NOT_FOUND" },
            { status: 404 },
          );
        const s = url.searchParams.get("search")?.toLowerCase();
        const hit = (m: Mem) =>
          !s ||
          m.content.toLowerCase().includes(s) ||
          m.provenance.toLowerCase().includes(s);
        return Response.json(
          ListMemoriesResponse.parse({
            memories: memories.filter(hit),
            nextCursor: null,
          }),
        );
      }
      const m = p.match(/^\/people\/me\/memories\/([^/]+)$/);
      if (m) {
        const mem = memories.find(
          (x) => x.id === decodeURIComponent(m[1] as string),
        );
        if (req.method === "DELETE") {
          calls.push({ method: "DELETE", path: p, key });
          if (!mem)
            return Response.json(
              { status: 404, code: "NOT_FOUND" },
              { status: 404 },
            );
          memories = memories.filter((x) => x !== mem);
          return new Response(null, { status: 204 });
        }
        if (!mem) return new Response("not found", { status: 404 });
        const body = await req.json();
        calls.push({ method: "PATCH", path: p, body, key });
        if (
          mem.formedBy === "intelligence" &&
          ("reviewState" in body || "enabled" in body)
        )
          return Response.json(
            { status: 400, code: "BACKEND_MEMORY" },
            { status: 400 },
          );
        Object.assign(mem, body, {
          updatedAt: new Date(Date.parse(mem.updatedAt) + 60_000).toISOString(),
        });
        return Response.json(UpdateMemoryResponse.parse(mem));
      }
      if (p === "/skills")
        return Response.json(
          ListSkillsResponse.parse({ skills, nextCursor: null }),
        );
      if (p === "/bots") {
        calls.push({ method: "GET", path: p });
        const bots =
          url.searchParams.get("hidden") === "true"
            ? []
            : [
                {
                  ...ex.BotPageLast.value.bots[0],
                  id: "estimator",
                  name: "Estimator",
                },
              ];
        return Response.json(
          ListBotsResponse.parse({ bots, nextCursor: null }),
        );
      }
      calls.push({ method: "GET", path: p });
      return new Response("not found", { status: 404 });
    },
  });
});
afterAll(() => {
  openbot.stop(true);
});

const handler = (options: { publicUrl?: string; password?: string } = {}) =>
  knowledgeHandler({
    openbot: new OpenBot(`http://127.0.0.1:${openbot.port}`, KEY),
    password: options.password ?? PASSWORD,
    openbotUrl: "https://openbot.example.com",
    publicUrl: options.publicUrl,
  });
const basic = (password: string) => ({
  authorization: `Basic ${Buffer.from(`me:${password}`, "utf8").toString("base64")}`,
});
const auth = basic(PASSWORD);

const parseDoc = (html: string) =>
  new new Window().DOMParser().parseFromString(html, "text/html");
type Doc = ReturnType<typeof parseDoc>;

async function open(
  h: ReturnType<typeof handler>,
  path = "/",
  origin = ORIGIN,
  headers = auth,
) {
  const res = await h(new Request(origin + path, { headers }));
  expect(res.status).toBe(200);
  const doc = parseDoc(await res.text());
  const section = (id: string) =>
    doc.getElementById(id)?.closest("section") ?? null;
  const facts = (id: string) =>
    [...(section(id)?.querySelectorAll(".fact") ?? [])].map(
      (f) => f.textContent ?? "",
    );
  const fact = (id: string) => doc.getElementById(`m-${id}`);
  const buttons = (id: string) =>
    [...(fact(id)?.querySelectorAll("button, summary") ?? [])].map(
      (b) => b.textContent,
    );
  return { doc, section, facts, fact, buttons };
}

/** Post the form with this action on the fact with this id, as the browser would. */
async function submit(
  h: ReturnType<typeof handler>,
  doc: Doc,
  memoryId: string,
  action: string,
  fields: Record<string, string> = {},
  origin = ORIGIN,
  at = ORIGIN,
) {
  const form = [...doc.querySelectorAll(`#m-${memoryId} form`)].find(
    (f) =>
      f.querySelector('input[name="action"]')?.getAttribute("value") === action,
  );
  if (!form) throw new Error(`no ${action} form on ${memoryId}`);
  const data = new URLSearchParams();
  for (const input of form.querySelectorAll("input, textarea"))
    data.set(
      input.getAttribute("name") ?? "",
      (input as unknown as { value?: string }).value ?? input.textContent ?? "",
    );
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return h(
    new Request(at + (form.getAttribute("action") ?? ""), {
      method: "POST",
      headers: {
        ...auth,
        origin,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: data,
    }),
  );
}

test("the page reads like a handbook, saying truly where each fact came from and which Bots recall it", async () => {
  const { section, facts, fact, buttons, doc } = await open(handler());
  expect(facts("review")).toEqual([
    "The rate card is the Prices sheet in Drive.",
    "Ben approves quotes over $5,000. Paused",
  ]);
  expect(fact("m-noticed")?.textContent).toContain("Google Drive");
  expect(fact("m-noticed")?.textContent).toContain("Only Estimator recalls it");
  // A paused fact waiting for review can be resumed.
  expect(buttons("m-paused-waiting")).toContain("Resume");
  expect(facts("shared")).toEqual([
    "We quote in US dollars and add 8% sales tax.",
    "Office closes at 4 on Fridays. Paused",
    "<img src=x onerror=alert(1)>",
  ]);
  expect(facts("learned")).toEqual(["Ana prefers quotes as a PDF."]);
  // Held only by the memory service: its own section, correctable but not pausable.
  expect(facts("backend")).toEqual(["Prefers short replies."]);
  expect(buttons("m-backend")).toEqual([
    "Correct",
    "Save",
    "Forget",
    "Forget it",
  ]);
  expect(
    fact("m-you")?.querySelector("textarea")?.getAttribute("maxlength"),
  ).toBe("6000");
  expect(doc.querySelector("main img")).toBeNull();

  const skillText = (title: string) =>
    [...(section("skills")?.querySelectorAll("li") ?? [])].find((li) =>
      li.textContent?.includes(title),
    )?.textContent ?? "";
  expect(skillText("Standup")).toContain("Yours.");
  expect(skillText("Team brief")).toContain("Shared with a team you're in");
  expect(skillText("Draft a quote")).toContain(
    "Your organization's. An admin changes it.",
  );
  // Names come from two list reads, never one read per Bot.
  expect(calls.filter((c) => c.path.startsWith("/bots/"))).toEqual([]);
});

test("an admin's link for the organization's skill goes to Admin, where it can be changed", async () => {
  admin = true;
  const { section } = await open(handler());
  const hrefs = [...(section("skills")?.querySelectorAll("a") ?? [])].map((a) =>
    a.getAttribute("href"),
  );
  expect(hrefs).toContain(
    "https://openbot.example.com/admin/skills/draft-a-quote",
  );
  expect(hrefs).toContain("https://openbot.example.com/skills/standup");
});

test("changes go back into OpenBot's Memory the way each kind of fact allows, and the page says which Bots recall it", async () => {
  const h = handler();
  let { doc } = await open(h);

  const accepted = await submit(h, doc, "m-noticed", "accept");
  expect(accepted.headers.get("location")).toBe(
    "/?done=accepted&bot=estimator",
  );
  expect(calls.at(-1)).toMatchObject({
    method: "PATCH",
    body: { reviewState: "confirmed" },
  });
  ({ doc } = await open(h, "/?done=accepted&bot=estimator"));
  expect(doc.querySelector('[role="status"]')?.textContent).toBe(
    "Accepted. Estimator recalls it from now on.",
  );

  await submit(h, doc, "m-you", "correct", {
    content: "We quote in US dollars and add 8.25% sales tax.",
  });
  expect(calls.at(-1)).toMatchObject({
    body: {
      content: "We quote in US dollars and add 8.25% sales tax.",
      reviewState: "edited",
    },
  });

  // A fact only the memory service holds takes new words alone.
  const backend = await submit(h, doc, "m-backend", "correct", {
    content: "Prefers short, direct replies.",
  });
  expect(backend.headers.get("location")).toBe("/?done=corrected");
  expect(calls.at(-1)).toMatchObject({
    method: "PATCH",
    body: { content: "Prefers short, direct replies." },
  });

  await submit(h, doc, "m-paused-waiting", "resume");
  expect(calls.at(-1)?.body).toEqual({ enabled: true });
});

test("a correction made on an older copy of a fact isn't saved over a newer one", async () => {
  const h = handler();
  const { doc } = await open(h);
  // Another tab corrects it first.
  const other = await open(h);
  await submit(h, other.doc, "m-you", "correct", { content: "Newer words." });
  const stale = await submit(h, doc, "m-you", "correct", {
    content: "Older words.",
  });
  expect(stale.headers.get("location")).toBe("/?done=stale");
  expect(memories.find((x) => x.id === "m-you")?.content).toBe("Newer words.");
});

test("Forget sent twice is forgotten once, with one key, and says so both times", async () => {
  const h = handler();
  const { doc } = await open(h);
  const first = await submit(h, doc, "m-learned", "forget");
  const again = await submit(h, doc, "m-learned", "forget");
  expect(first.headers.get("location")).toBe("/?done=forgotten");
  expect(again.headers.get("location")).toBe("/?done=forgotten");
  const deletes = calls.filter((c) => c.method === "DELETE");
  expect(deletes).toHaveLength(2);
  expect(deletes[0]?.key).toBe(deletes[1]?.key as string);
  expect(memories.some((x) => x.id === "m-learned")).toBe(false);
});

test("behind a TLS proxy, a change from the page's public address is accepted; one from anywhere else, or without the token, is refused", async () => {
  const h = handler({ publicUrl: "https://knowledge.example.com" });
  const { doc } = await open(h, "/", "http://10.0.0.5:4630");
  const ok = await submit(
    h,
    doc,
    "m-you",
    "pause",
    {},
    "https://knowledge.example.com",
    "http://10.0.0.5:4630",
  );
  expect(ok.status).toBe(303);
  expect(calls.at(-1)?.body).toEqual({ enabled: false });

  const before = calls.filter((c) => c.method !== "GET").length;
  const crossSite = await submit(
    h,
    doc,
    "m-you",
    "forget",
    {},
    "https://evil.example",
    "http://10.0.0.5:4630",
  );
  expect(crossSite.status).toBe(403);
  const noToken = await h(
    new Request("http://10.0.0.5:4630/memories/m-you", {
      method: "POST",
      headers: { ...auth, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ action: "forget" }),
    }),
  );
  expect(noToken.status).toBe(403);
  expect(calls.filter((c) => c.method !== "GET")).toHaveLength(before);
});

test("search narrows facts and skills alike", async () => {
  const { facts, section } = await open(handler(), "/?q=quote");
  expect(calls.find((c) => c.path === "/people/me/memories")?.search).toBe(
    "quote",
  );
  expect(facts("shared")).toEqual([
    "We quote in US dollars and add 8% sales tax.",
  ]);
  expect(section("skills")?.textContent).toContain("Draft a quote");
  expect(section("skills")?.textContent).not.toContain("Standup");
});

test("where OpenBot doesn't offer Memory, the page says so and still shows the skills", async () => {
  memoryOff = true;
  const { doc, section } = await open(handler());
  expect(doc.body.textContent).toContain(
    "This OpenBot doesn't offer it to you.",
  );
  expect(section("skills")?.textContent).toContain("Draft a quote");
});

test("the page asks for its password, and takes one with letters beyond English", async () => {
  const res = await handler()(new Request(`${ORIGIN}/`));
  expect(res.status).toBe(401);
  expect(res.headers.get("www-authenticate")).toContain("Basic");
  const password = "mot-de-passe-très-sûr-ñ";
  await open(handler({ password }), "/", ORIGIN, basic(password));
});
