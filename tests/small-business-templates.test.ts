import { expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { BOT_TEMPLATES } from "../shared/bot-templates";
import { SMALL_BUSINESS_TEMPLATES } from "../shared/bot-templates/small-business";

// Baobab Stack's role gallery: every small-business role in `examples/small-business` is also a
// template on the Templates tab, with the package's own name, instructions and job skill, word for
// word. A Bot made from the template and one loaded from the package then behave the same,
// and an edit on one side that misses the other fails here.

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = join(root, "examples/small-business");

type Role = {
  id: string;
  name: string;
  system_prompt: string;
  skills: string[];
};
type Skill = {
  slug: string;
  title: string;
  summary: string;
  instructions: string;
};

const read = async (path: string) => parse(await readFile(path, "utf8"));

async function roles(): Promise<Role[]> {
  const found: Role[] = [];
  for (const dir of ["agents", "catalog"]) {
    for (const name of await readdir(join(pkg, dir))) {
      if (name.endsWith(".yaml")) found.push(await read(join(pkg, dir, name)));
    }
  }
  return found;
}

/** The skills every role carries, or that other templates' slugs would clash with. */
const SHARED = new Set([
  "plan-my-work",
  "plan-first",
  "research-public-web",
  "find-a-document",
]);

test("every small-business role is a template on the Templates tab, and nothing else is", async () => {
  const ids = (await roles()).map((role) => role.id).sort();
  expect(ids).toHaveLength(9);
  expect(SMALL_BUSINESS_TEMPLATES.map((t) => t.id).sort()).toEqual(ids);
  for (const template of SMALL_BUSINESS_TEMPLATES)
    expect(BOT_TEMPLATES).toContain(template);
});

test("each template carries its role's name, instructions and job skill word for word", async () => {
  const skills = (await read(join(pkg, "skills.yaml"))).skills as Skill[];
  for (const role of await roles()) {
    const template = SMALL_BUSINESS_TEMPLATES.find((t) => t.id === role.id);
    if (!template) throw new Error(`no template for ${role.id}`);
    expect(template.name).toBe(role.name);
    expect(template.instructions).toBe(role.system_prompt);

    // A template's skills are saved under their slugs when a Bot is made from it, so each carries
    // only its role's own job: the shared ones would clash across templates.
    const own = role.skills.filter((slug) => !SHARED.has(slug));
    expect(template.skills.map((skill) => skill.slug)).toEqual(own);
    for (const skill of template.skills) {
      const source = skills.find((s) => s.slug === skill.slug);
      expect(source).toBeDefined();
      expect({
        slug: skill.slug,
        title: skill.title,
        summary: skill.summary,
        instructions: skill.instructions,
      }).toEqual({
        slug: source?.slug,
        title: source?.title,
        summary: source?.summary,
        instructions: source?.instructions,
      } as Skill);
    }
  }
});
