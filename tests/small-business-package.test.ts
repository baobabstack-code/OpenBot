import { expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

// Baobab Stack's small-business package, read as the server reads it: `agents.yaml` and one Bot per
// file in `agents/`, the skills in `skills.yaml`, and the roles in `catalog/` that a person copies
// into `agents/`. The server is CopilotKit's image, so these are the rules it refuses a package for
// (or silently drops a Bot or skill under), held here where a mistake would otherwise surface only
// as a Bot missing from /bots.

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = join(root, "examples/small-business");

type Bot = {
  id: string;
  name: string;
  title: string;
  role_description: string;
  avatar_seed: string;
  type: string;
  system_prompt?: string;
  skills?: string[];
};

const read = async (path: string) => parse(await readFile(path, "utf8"));

async function yamlFiles(dir: string) {
  const names = (await readdir(join(pkg, dir))).filter((n) =>
    n.endsWith(".yaml"),
  );
  return Promise.all(
    names.map(async (n) => ({
      file: `${dir}/${n}`,
      bot: (await read(join(pkg, dir, n))) as Bot,
    })),
  );
}

const started = async () => [
  ...((await read(join(pkg, "agents.yaml"))).agents as Bot[]).map((bot) => ({
    file: "agents.yaml",
    bot,
  })),
  ...(await yamlFiles("agents")),
];
const catalogue = () => yamlFiles("catalog");
const skillSlugs = async () =>
  new Set(
    ((await read(join(pkg, "skills.yaml"))).skills as { slug: string }[]).map(
      (s) => s.slug,
    ),
  );

test("every Bot, started or in the catalogue, is a complete built-in Bot under the form's limit", async () => {
  const bots = [...(await started()), ...(await catalogue())];
  expect(bots.length).toBeGreaterThan(1);
  for (const { file, bot } of bots) {
    for (const field of [
      "id",
      "name",
      "title",
      "role_description",
      "avatar_seed",
    ] as const)
      expect(
        typeof bot[field] === "string" && bot[field].length > 0,
        `${file}: ${field}`,
      ).toBe(true);
    expect(bot.type, file).toBe("built-in");
    expect(bot.id, file).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    // The Bot form's limit; a longer prompt can't be edited on the Setup page.
    expect(
      (bot.system_prompt ?? "").length,
      `${file}: system_prompt`,
    ).toBeLessThanOrEqual(1000);
    expect(
      (bot.system_prompt ?? "").length,
      `${file}: system_prompt`,
    ).toBeGreaterThan(0);
  }
});

test("a Bot names only skills the package defines, and no id is used twice", async () => {
  const slugs = await skillSlugs();
  const bots = [...(await started()), ...(await catalogue())];
  for (const { file, bot } of bots)
    for (const skill of bot.skills ?? [])
      expect(slugs.has(skill), `${file}: ${skill}`).toBe(true);
  const ids = bots.map(({ bot }) => bot.id);
  expect(new Set(ids).size).toBe(ids.length);
});

test("the Estimator registers at start, and the General Assistant still makes Bots and skills", async () => {
  const bots = new Map((await started()).map(({ bot }) => [bot.id, bot]));
  expect(bots.get("estimator")?.skills).toContain("draft-a-quote");
  expect(bots.get("general-assistant")?.skills).toEqual(
    expect.arrayContaining(["bot-creator", "skill-creator"]),
  );
});

test("the catalogue carries the eight roles beside the Estimator, each with a skill of its own", async () => {
  const bots = new Map((await catalogue()).map(({ bot }) => [bot.id, bot]));
  const own: Record<string, string> = {
    "lead-finder": "find-prospects",
    "mailing-planner": "plan-a-mailing",
    "content-writer": "draft-an-article",
    "ad-creative": "draft-ad-openings",
    "web-editor": "prepare-a-page-change",
    "demo-video-producer": "make-a-demo-video",
    "data-analyst": "answer-from-a-report",
    "account-researcher": "check-account-timing",
  };
  for (const [id, skill] of Object.entries(own))
    expect(bots.get(id)?.skills, id).toContain(skill);
});

test("every channel lets in only Bots that register at start", async () => {
  const ids = new Set((await started()).map(({ bot }) => bot.id));
  for (const channel of (await read(join(pkg, "channels.yaml"))).channels as {
    id: string;
    permitted_agents: string[];
  }[])
    for (const agent of channel.permitted_agents)
      expect(ids.has(agent), `${channel.id}: ${agent}`).toBe(true);
});

test("the package keeps the deployment's tenant id, so switching to it keeps its Bots and conversations", async () => {
  expect((await read(join(pkg, "brand.yaml"))).tenant.id).toBe("openbot");
});

test("the server container is given the package, which its image does not carry", async () => {
  const compose = await read(join(root, "docker-compose.yml"));
  expect(compose.services.server.volumes).toContain(
    "./examples/small-business:/app/examples/small-business:ro",
  );
});
