// ci-reads: examples/small-business/skills.yaml
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SMALL_BUSINESS_TEMPLATES } from "@openbot/shared/bot-templates/small-business";
import { parse } from "yaml";
import { placeTemplateSkill } from "@/lib/skills/mutations";
import type { Skill } from "@/lib/skills/queries";

/**
 * Baobab Stack's role gallery, on a deployment that runs the small-business package: a Bot made from
 * one of the role templates gets the package's own job skill, with the tools that skill names, not a
 * second copy without them.
 *
 * New Bot saves a template's skills with no tools (`saveTemplateSkill`), because the server refuses a
 * skill that names an app the deployment has never seen. Where the package is loaded, its skills are
 * already there as the deployment's, carrying their tool refs, and New Bot offers a skill already
 * there with the template's own instructions as it is (`placeTemplateSkill`). So the template's
 * instructions have to be the package's word for word, which this holds on the real files.
 */
const shipped = parse(
  readFileSync(
    fileURLToPath(
      new URL("../../examples/small-business/skills.yaml", import.meta.url),
    ),
    "utf8",
  ),
) as { skills: { slug: string; instructions: string }[] };

/** The package's skills as the person sees them once the server has seeded them. */
const seeded = shipped.skills.map(
  (skill) =>
    ({
      slug: skill.slug,
      instructions: skill.instructions,
      usableOnYourBots: true,
    }) as Skill,
);

test.each(
  SMALL_BUSINESS_TEMPLATES.flatMap((template) =>
    template.skills.map((skill) => [template.id, skill.slug, skill] as const),
  ),
)(
  "the %s template's /%s is the package's own skill where the package is loaded",
  (_, slug, skill) => {
    expect(placeTemplateSkill(seeded, skill)).toEqual({
      wanted: slug,
      slug,
      reused: true,
    });
  },
);

test("without the package, each role's skill is saved under its own slug", () => {
  for (const template of SMALL_BUSINESS_TEMPLATES)
    for (const skill of template.skills)
      expect(placeTemplateSkill([], skill)).toEqual({
        wanted: skill.slug,
        slug: skill.slug,
        reused: false,
      });
});
