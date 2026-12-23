import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { parse } from "yaml";
import {
  GetBotResponse,
  ListBotsResponse,
} from "../../../app/src/lib/api/generated/bots/bots.zod";
import {
  ListMemoriesResponse,
  UpdateMemoryResponse,
} from "../../../app/src/lib/api/generated/memory/memory.zod";
import { ListSkillsResponse } from "../../../app/src/lib/api/generated/skills/skills.zod";
import { OpenBot } from "../src/openbot";
import { knowledgeHandler } from "../src/server";

// The page end to end: the real handler reads and changes a fake OpenBot whose answers are built from
// api/openapi.yaml's examples and checked with the validators generated from it, and which refuses a
// write without an Idempotency-Key. The page is read as a browser reads it, through the DOM, and its
// forms are posted back as a browser posts them.

const root = fileURLToPath(new URL("../../..", import.meta.url));
const ex = parse(await Bun.file(join(root, "api/openapi.yaml")).text())
  .components.examples;
const KEY = "obk_knowledge_test";
const PASSWORD = "knowledge-test-password";
const ORIGIN = "http://knowledge.local";

const [mine, noticed] = ex.MemoryPageExample.value.memories;
type Mem = typeof mine;
let memories: Mem[];
let skills: unknown[];
let memoryOff: boolean;
let calls: {
  method: string;
  path: string;
  body?: unknown;
  search?: string | null;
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
      ...mine,
      id: "m-learned",
      content: "Ana prefers quotes as a PDF.",
      formedBy: "bot",
      formedByBotId: "estimator",
      reviewState: "confirmed",
      provenance: "Estimator",
    },
    {
      ...mine,
      id: "m-paused",
      content: "Office closes at 4 on Fridays.",
      enabled: false,
    },
    { ...mine, id: "m-xss", content: "<img src=x onerror=alert(1)>" },
  ];
  skills = [
    ex.SkillPageExample.value.skills[0],
    {
      ...ex.SkillPageExample.value.skills[0],
      slug: "draft-a-quote",
      title: "Draft a quote",
      summary: "Turn a request and the price list into a draft quote.",
      instructions: "Find the price list first.\nPrice only from the list.",
      ownerId: null,
      botIds: ["estimator"],
    },
  ];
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
      if (req.method !== "GET" && !req.headers.get("idempotency-key"))
        return new Response("Idempotency-Key", { status: 400 });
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
        return Response.json(
          ListMemoriesResponse.parse({
            memories: memories.filter(
              (m) => !s || m.content.toLowerCase().includes(s),
            ),
            nextCursor: null,
          }),
        );
      }
      const m = p.match(/^\/people\/me\/memories\/([^/]+)$/);
      if (m) {
        const mem = memories.find(
          (x) => x.id === decodeURIComponent(m[1] as string),
        );
        if (!mem) return new Response("not found", { status: 404 });
        if (req.method === "DELETE") {
          calls.push({ method: "DELETE", path: p });
          memories = memories.filter((x) => x !== mem);
          return new Response(null, { status: 204 });
        }
        const body = await req.json();
        calls.push({ method: "PATCH", path: p, body });
        Object.assign(mem, body);
        return Response.json(UpdateMemoryResponse.parse(mem));
      }
      if (p === "/skills")
        return Response.json(
          ListSkillsResponse.parse({ skills, nextCursor: null }),
        );
      if (p === "/bots") {
        const bots =
          url.searchParams.get("hidden") === "true"
            ? []
            : [
                {
                  ...ex.BotPageLast.value.bots[0],
                  id: "estimator",
                  name: "Estimator",
                  mine: true,
                  canManage: true,
                  systemOwned: false,
                },
              ];
        return Response.json(
          ListBotsResponse.parse({ bots, nextCursor: null }),
        );
      }
      if (p === "/bots/estimator")
        return Response.json(
          GetBotResponse.parse({
            bot: {
              ...ex.BotPageLast.value.bots[0],
              id: "estimator",
              name: "Estimator",
              mine: true,
              canManage: true,
              systemOwned: false,
            },
          }),
        );
      return new Response("not found", { status: 404 });
    },
  });
});
afterAll(() => {
  openbot.stop(true);
});

const handler = () =>
  knowledgeHandler({
    openbot: new OpenBot(`http://127.0.0.1:${openbot.port}`, KEY),
    password: PASSWORD,
    openbotUrl: "https://openbot.example.com",
  });
const auth = { authorization: `Basic ${btoa(`me:${PASSWORD}`)}` };

const parseDoc = (html: string) =>
  new new Window().DOMParser().parseFromString(html, "text/html");
type Doc = ReturnType<typeof parseDoc>;

async function open(h: ReturnType<typeof handler>, path = "/") {
  const res = await h(new Request(ORIGIN + path, { headers: auth }));
  expect(res.status).toBe(200);
  const doc = parseDoc(await res.text());
  const section = (id: string) =>
    doc.getElementById(id)?.closest("section") ?? null;
  const facts = (id: string) =>
    [...(section(id)?.querySelectorAll(".fact") ?? [])].map(
      (f) => f.textContent ?? "",
    );
  return { doc, section, facts };
}

/** Post the form with this action on the fact with this id, as the browser would. */
async function submit(
  h: ReturnType<typeof handler>,
  doc: Doc,
  memoryId: string,
  action: string,
  fields: Record<string, string> = {},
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
    new Request(ORIGIN + (form.getAttribute("action") ?? ""), {
      method: "POST",
      headers: {
        ...auth,
        origin: ORIGIN,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: data,
    }),
  );
}

test("the page reads like a handbook: what's waiting for you, what every Bot knows, what one Bot learned, and how jobs are done", async () => {
  const { section, facts, doc } = await open(handler());
  expect(facts("review")).toEqual([
    "The rate card is the Prices sheet in Drive.",
  ]);
  expect(section("review")?.textContent).toContain(
    "Estimator noticed this in Google Drive",
  );
  expect(facts("shared")).toEqual([
    "We quote in US dollars and add 8% sales tax.",
    "Office closes at 4 on Fridays. Paused",
    "<img src=x onerror=alert(1)>",
  ]);
  expect(section("learned")?.querySelector("h3")?.textContent).toBe(
    "Estimator",
  );
  expect(facts("learned")).toEqual(["Ana prefers quotes as a PDF."]);

  const skills = section("skills");
  expect(skills?.textContent).toContain("Draft a quote");
  expect(skills?.textContent).toContain(
    "Your organization's. Used by Estimator.",
  );
  const quote = [...(skills?.querySelectorAll("li") ?? [])].find((li) =>
    li.textContent?.includes("Draft a quote"),
  );
  expect(quote?.querySelector(".steps")?.textContent).toBe(
    "Find the price list first.\nPrice only from the list.",
  );
  expect(
    [...(skills?.querySelectorAll("a") ?? [])].map((a) =>
      a.getAttribute("href"),
    ),
  ).toContain("https://openbot.example.com/skills/draft-a-quote");
  // A fact is shown as text, never run as markup.
  expect(doc.querySelector("main img")).toBeNull();
});

test("accepting, correcting, pausing and forgetting go back into OpenBot's Memory, then the page says what changed", async () => {
  const h = handler();
  let { doc } = await open(h);

  const accepted = await submit(h, doc, "m-noticed", "accept");
  expect(accepted.status).toBe(303);
  expect(accepted.headers.get("location")).toBe("/?done=accepted");
  expect(calls.at(-1)).toEqual({
    method: "PATCH",
    path: "/people/me/memories/m-noticed",
    body: { reviewState: "confirmed" },
  });

  ({ doc } = await open(h, "/?done=accepted"));
  expect(doc.querySelector('[role="status"]')?.textContent).toContain(
    "Accepted",
  );
  // Accepted from the review list, it joins what one Bot has learned.
  expect(doc.getElementById("review")).toBeNull();

  await submit(h, doc, "m-you", "correct", {
    content: "We quote in US dollars and add 8.25% sales tax.",
  });
  expect(calls.at(-1)).toEqual({
    method: "PATCH",
    path: "/people/me/memories/m-you",
    body: {
      content: "We quote in US dollars and add 8.25% sales tax.",
      reviewState: "edited",
    },
  });

  await submit(h, doc, "m-paused", "resume");
  expect(calls.at(-1)?.body).toEqual({ enabled: true });

  await submit(h, doc, "m-learned", "forget");
  expect(calls.at(-1)).toEqual({
    method: "DELETE",
    path: "/people/me/memories/m-learned",
  });
  ({ doc } = await open(h, "/?done=forgotten"));
  expect(doc.body.textContent).not.toContain("Ana prefers quotes as a PDF.");
  expect(doc.body.textContent).toContain(
    "We quote in US dollars and add 8.25% sales tax.",
  );
});

test("a change from another site, or without the page's token, is refused and nothing changes", async () => {
  const h = handler();
  const { doc } = await open(h);
  const before = calls.length;
  const crossSite = await h(
    new Request(`${ORIGIN}/memories/m-you`, {
      method: "POST",
      headers: {
        ...auth,
        origin: "https://evil.example",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        action: "forget",
        csrf:
          doc.querySelector('input[name="csrf"]')?.getAttribute("value") ?? "",
      }),
    }),
  );
  expect(crossSite.status).toBe(403);
  const noToken = await h(
    new Request(`${ORIGIN}/memories/m-you`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ action: "forget" }),
    }),
  );
  expect(noToken.status).toBe(403);
  expect(calls.slice(before).filter((c) => c.method !== "GET")).toEqual([]);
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

test("the page asks for its password", async () => {
  const res = await handler()(new Request(`${ORIGIN}/`));
  expect(res.status).toBe(401);
  expect(res.headers.get("www-authenticate")).toContain("Basic");
});
