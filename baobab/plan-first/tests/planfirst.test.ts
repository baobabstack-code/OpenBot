import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { parse } from "yaml";
import {
  GetBotDeterminedResponse,
  ReplaceBotInstructionsResponse,
} from "../../../app/src/lib/api/generated/bot-instructions-and-skills/bot-instructions-and-skills.zod";
import {
  GetBotResponse,
  ListBotsResponse,
  UpdateBotResponse,
} from "../../../app/src/lib/api/generated/bots/bots.zod";
import { GetPersonResponse } from "../../../app/src/lib/api/generated/people/people.zod";
import {
  GetSkillResponse,
  ReplaceSkillResponse,
} from "../../../app/src/lib/api/generated/skills/skills.zod";
import { OpenBot } from "../src/openbot";
import {
  BLOCK,
  PROCEDURE,
  SKILL,
  withoutPlanFirst,
  withPlanFirst,
} from "../src/procedure";
import { planFirstHandler } from "../src/server";

// The page end to end against a fake OpenBot built from api/openapi.yaml's examples and checked with
// the validators generated from it, which keeps the spec's rules the switch depends on: a Bot whose
// INSTRUCTIONS.md was edited follows that file; one whose wasn't runs on its description (or the
// starter Bot's instructions); Bot Admin's folder is refused where Bot Admin isn't on; a Bot set up
// in the deployment's package refuses a change; writes need an Idempotency-Key.

const root = fileURLToPath(new URL("../../..", import.meta.url));
const ex = parse(await Bun.file(join(root, "api/openapi.yaml")).text())
  .components.examples;
const KEY = "obk_planfirst_test";
const PASSWORD = "plan-first-test-password";
const ORIGIN = "http://planfirst.local";
const ME = "user_me";

type FakeBot = {
  id: string;
  name: string;
  description: string;
  /** The starter Bot's own instructions. */
  instructions?: string;
  /** INSTRUCTIONS.md, when someone edited it. Absent while the Bot runs on its description. */
  file?: string;
  botAdmin: boolean;
  /** Set up in the deployment's package: changes are refused. */
  packaged?: boolean;
  mine?: boolean;
};

let bots: FakeBot[];
let skills: Map<
  string,
  { ownerId: string; title: string; summary: string; instructions: string }
>;
let writes: { op: string; botId?: string; body: unknown }[];

beforeEach(() => {
  bots = [
    {
      id: "estimator",
      name: "Estimator",
      description: "Draft quotes.",
      file: "You draft quotes from the price list.\nNever send.",
      botAdmin: true,
    },
    {
      id: "lead-finder",
      name: "Lead Finder",
      description: "Find prospects in the service area.",
      botAdmin: true,
    },
    {
      id: "assistant",
      name: "Personal Assistant",
      description: "Everyday help.",
      instructions: "You are a personal assistant.",
      botAdmin: false,
    },
    {
      id: "plain",
      name: "<img src=x onerror=alert(1)>",
      description: "A Bot with no Bot Admin.",
      botAdmin: false,
    },
    {
      id: "packaged",
      name: "Packaged",
      description: "From the package.",
      botAdmin: false,
      packaged: true,
    },
    {
      id: "theirs",
      name: "Theirs",
      description: "Someone else's.",
      botAdmin: false,
      mine: false,
    },
  ];
  skills = new Map();
  writes = [];
});

const exampleBot = ex.BotPageLast.value.bots[0];
const asBot = (b: FakeBot) => ({
  ...exampleBot,
  id: b.id,
  name: b.name,
  roleDescription: b.description,
  ...(b.instructions !== undefined ? { instructions: b.instructions } : {}),
  mine: b.mine ?? true,
  canManage: b.mine !== false,
  systemOwned: false,
  hidden: false,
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
      const body = req.method === "GET" ? undefined : await req.json();
      if (p === "/people/me")
        return Response.json(
          GetPersonResponse.parse({
            person: {
              id: ME,
              email: "me@example.com",
              name: "Me",
              image: null,
              role: "member",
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
      if (p === "/bots")
        return Response.json(
          ListBotsResponse.parse({
            bots:
              url.searchParams.get("hidden") === "true" ? [] : bots.map(asBot),
            nextCursor: null,
          }),
        );
      let m = p.match(/^\/bots\/([^/]+)\/determined(\/instructions)?$/);
      if (m) {
        const b = bots.find(
          (x) => x.id === decodeURIComponent(m?.[1] as string),
        );
        if (!b) return new Response("not found", { status: 404 });
        if (!b.botAdmin)
          return Response.json(
            { status: 403, code: "BOT_ADMIN_OFF" },
            { status: 403 },
          );
        if (req.method === "PUT") {
          writes.push({ op: "replaceBotInstructions", botId: b.id, body });
          b.file = (body as { text: string }).text;
        }
        const instructions = {
          path: "INSTRUCTIONS.md",
          supported: true,
          text: b.file ?? b.instructions ?? b.description,
          edited: b.file !== undefined,
          editedBy: null,
          editedAt: null,
          maxLength: 32000,
        };
        return req.method === "PUT"
          ? Response.json(ReplaceBotInstructionsResponse.parse(instructions))
          : Response.json(
              GetBotDeterminedResponse.parse({
                botId: b.id,
                instructions,
                skills: [],
              }),
            );
      }
      m = p.match(/^\/bots\/([^/]+)$/);
      if (m) {
        const b = bots.find(
          (x) => x.id === decodeURIComponent(m?.[1] as string),
        );
        if (!b) return new Response("not found", { status: 404 });
        if (req.method === "PATCH") {
          if (b.packaged)
            return Response.json(
              { status: 409, code: "BOT_FROM_PACKAGE" },
              { status: 409 },
            );
          writes.push({ op: "updateBot", botId: b.id, body });
          const change = body as {
            roleDescription?: string;
            instructions?: string;
          };
          if (change.roleDescription !== undefined)
            b.description = change.roleDescription;
          if (change.instructions !== undefined)
            b.instructions = change.instructions;
          return Response.json(UpdateBotResponse.parse({ bot: asBot(b) }));
        }
        return Response.json(GetBotResponse.parse({ bot: asBot(b) }));
      }
      m = p.match(/^\/skills\/([^/]+)$/);
      if (m) {
        const slug = decodeURIComponent(m[1] as string);
        const base = ex.SkillPageExample.value.skills[0];
        if (req.method === "PUT") {
          writes.push({ op: "replaceSkill", body });
          const s = body as {
            title: string;
            summary: string;
            instructions: string;
          };
          skills.set(slug, { ownerId: skills.get(slug)?.ownerId ?? ME, ...s });
        }
        const s = skills.get(slug);
        if (!s)
          return Response.json(
            { status: 404, code: "NOT_FOUND" },
            { status: 404 },
          );
        const answer = {
          ...base,
          slug,
          title: s.title,
          summary: s.summary,
          instructions: s.instructions,
          ownerId: s.ownerId,
          botIds: [],
          tools: [],
        };
        return Response.json(
          req.method === "PUT"
            ? ReplaceSkillResponse.parse(answer)
            : GetSkillResponse.parse(answer),
        );
      }
      return new Response("not found", { status: 404 });
    },
  });
});
afterAll(() => {
  openbot.stop(true);
});

const handler = () =>
  planFirstHandler({
    openbot: new OpenBot(`http://127.0.0.1:${openbot.port}`, KEY),
    password: PASSWORD,
    openbotUrl: "https://openbot.example.com",
  });
const auth = {
  authorization: `Basic ${Buffer.from(`me:${PASSWORD}`).toString("base64")}`,
};
const parseDoc = (html: string) =>
  new new Window().DOMParser().parseFromString(html, "text/html");
type Doc = ReturnType<typeof parseDoc>;

async function open(h: ReturnType<typeof handler>, path = "/") {
  const res = await h(new Request(ORIGIN + path, { headers: auth }));
  expect(res.status).toBe(200);
  const doc = parseDoc(await res.text());
  const state = (id: string) =>
    doc.querySelector(`#b-${id} .state`)?.textContent ??
    doc.querySelector(`#b-${id} .muted`)?.textContent ??
    "";
  return { doc, state };
}
async function post(h: ReturnType<typeof handler>, doc: Doc, selector: string) {
  const form = doc.querySelector(selector);
  if (!form) throw new Error(`no form at ${selector}`);
  const data = new URLSearchParams();
  for (const input of form.querySelectorAll("input"))
    data.set(
      input.getAttribute("name") ?? "",
      input.getAttribute("value") ?? "",
    );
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

test("turning plan-first on and off adds and removes exactly its block, leaving the rest as it was", () => {
  for (const original of [
    "You draft quotes.\nNever send.",
    "",
    "One line.\n\n\nWith blank lines kept inside.\n",
  ]) {
    const on = withPlanFirst(original);
    expect(on).toContain(BLOCK);
    expect(withPlanFirst(on)).toBe(on);
    expect(withoutPlanFirst(on)).toBe(original.trimEnd());
  }
  expect(PROCEDURE).toContain("ask_person");
  expect(SKILL.instructions).toContain(
    "Change nothing until the person chooses Go ahead",
  );
});

test("the switch writes where each Bot reads its instructions, and the page says it's on", async () => {
  const h = handler();
  let { doc, state } = await open(h);
  expect(state("estimator")).toBe("Plan first: Off");
  expect(doc.getElementById("b-theirs")).toBeNull();

  for (const id of ["estimator", "lead-finder", "assistant", "plain"]) {
    const res = await post(h, doc, `#b-${id} form`);
    expect(res.headers.get("location")).toBe("/?done=on");
  }
  // Edited INSTRUCTIONS.md: the file. Never edited, Bot Admin on: still its description, so the Bot
  // isn't moved onto the file. The starter Bot: its instructions. No Bot Admin: its description.
  expect(writes.map((w) => [w.op, w.botId])).toEqual([
    ["replaceBotInstructions", "estimator"],
    ["updateBot", "lead-finder"],
    ["updateBot", "assistant"],
    ["updateBot", "plain"],
  ]);
  expect(bots.find((b) => b.id === "estimator")?.file).toBe(
    `You draft quotes from the price list.\nNever send.\n\n${BLOCK}`,
  );
  expect(writes[1]?.body).toEqual({
    roleDescription: `Find prospects in the service area.\n\n${BLOCK}`,
  });
  expect(writes[2]?.body).toEqual({
    instructions: `You are a personal assistant.\n\n${BLOCK}`,
  });

  ({ doc, state } = await open(h, "/?done=on"));
  expect(state("estimator")).toBe("Plan first: On");
  expect(doc.querySelector('[role="status"]')?.textContent).toContain(
    "Plan first is on",
  );

  // Off restores each exactly.
  for (const id of ["estimator", "lead-finder", "assistant", "plain"])
    await post(h, doc, `#b-${id} form`);
  expect(bots.find((b) => b.id === "estimator")?.file).toBe(
    "You draft quotes from the price list.\nNever send.",
  );
  expect(bots.find((b) => b.id === "lead-finder")?.description).toBe(
    "Find prospects in the service area.",
  );
  expect(bots.find((b) => b.id === "assistant")?.instructions).toBe(
    "You are a personal assistant.",
  );
});

test("a Bot whose instructions the deployment's package sets is left unchanged, and the page says why", async () => {
  const h = handler();
  const { doc } = await open(h);
  const res = await post(h, doc, "#b-packaged form");
  expect(res.headers.get("location")).toBe("/?done=refused");
  expect(bots.find((b) => b.id === "packaged")?.description).toBe(
    "From the package.",
  );
  const after = await open(h, "/?done=refused");
  expect(after.doc.querySelector('[role="status"]')?.textContent).toContain(
    "Nothing was changed",
  );
});

test("instructions too long to take the block are left alone", async () => {
  const plain = bots.find((b) => b.id === "plain");
  if (plain) plain.description = "x".repeat(4900);
  const h = handler();
  const { doc } = await open(h);
  const res = await post(h, doc, "#b-plain form");
  expect(res.headers.get("location")).toBe("/?done=too-long");
  expect(writes).toEqual([]);
});

test("the /plan-first skill installs as the person's own, and never replaces someone else's", async () => {
  const h = handler();
  let { doc } = await open(h);
  await post(h, doc, 'form[action="/skill"]');
  expect(writes.at(-1)).toEqual({
    op: "replaceSkill",
    body: {
      title: SKILL.title,
      summary: SKILL.summary,
      instructions: SKILL.instructions,
      tools: [],
    },
  });
  ({ doc } = await open(h, "/?done=installed"));
  expect(doc.body.textContent).toContain("skill is installed");

  skills.set("plan-first", {
    ownerId: "user_other",
    title: "Theirs",
    summary: "",
    instructions: "Their own.",
  });
  writes = [];
  ({ doc } = await open(h));
  expect(doc.querySelector('form[action="/skill"]')).toBeNull();
  const forced = await h(
    new Request(`${ORIGIN}/skill`, {
      method: "POST",
      headers: {
        ...auth,
        origin: ORIGIN,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        csrf:
          doc.querySelector('input[name="csrf"]')?.getAttribute("value") ?? "",
      }),
    }),
  );
  expect(forced.headers.get("location")).toBe("/?done=taken");
  expect(writes).toEqual([]);
});

test("a switch for a Bot the person doesn't own, from another site, or without the token, changes nothing", async () => {
  const h = handler();
  const { doc } = await open(h);
  const csrf =
    doc.querySelector('input[name="csrf"]')?.getAttribute("value") ?? "";
  const send = (path: string, origin: string, token: string) =>
    h(
      new Request(ORIGIN + path, {
        method: "POST",
        headers: {
          ...auth,
          origin,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ csrf: token, to: "on" }),
      }),
    );
  expect(
    (await send("/bots/theirs/plan-first", ORIGIN, csrf)).headers.get(
      "location",
    ),
  ).toBe("/?done=refused");
  expect(
    (await send("/bots/estimator/plan-first", "https://evil.example", csrf))
      .status,
  ).toBe(403);
  expect(
    (await send("/bots/estimator/plan-first", ORIGIN, "nope")).status,
  ).toBe(403);
  expect(writes).toEqual([]);
});

test("a Bot's name is shown as text, and the page asks for its password", async () => {
  const { doc } = await open(handler());
  expect(doc.querySelector("main img")).toBeNull();
  expect(doc.getElementById("b-plain")?.textContent).toContain(
    "<img src=x onerror=alert(1)>",
  );
  expect((await handler()(new Request(`${ORIGIN}/`))).status).toBe(401);
});
