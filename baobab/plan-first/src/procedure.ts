/**
 * Plan-first, in words a Bot follows: look around with tools that only read, post a numbered plan,
 * ask on the question card (`ask_person`, which every Bot holds), and change nothing until the person
 * says go ahead. As Claude Code's plan mode does it: read-only exploration, a plan, approval, then
 * the work. OpenBot's approval cards stay the hard stop on every write the Bot then makes.
 *
 * The same procedure is the `/plan-first` skill (one request) and the block the switch puts in a
 * Bot's standing instructions (every request).
 */

export const PROCEDURE = `Before you change, send, create, book, buy or delete anything, plan it first:
1. Look around using only tools that read: open, search and list, but write nothing.
2. Post a short numbered plan: each step, the app or tool it uses, and exactly what it would change or send.
3. Ask with your question card (ask_person) whether to go ahead, with the choices Go ahead, Change it and Cancel.
4. Change nothing until the person chooses Go ahead. If they choose Change it, revise the plan and ask again. If they cancel, stop.
5. Then carry out the plan as agreed. If you find you need to do something it didn't say, stop and ask again.
A request that only reads, looks something up or answers a question needs no plan.`;

/** Marks around the block, so the switch can find it again and take out exactly what it put in. */
export const START = "<!-- baobab:plan-first -->";
export const END = "<!-- /baobab:plan-first -->";

export const BLOCK = `${START}
Plan first (switched on for this Bot).
${PROCEDURE}
${END}`;

export const hasPlanFirst = (instructions: string) =>
  instructions.includes(START) && instructions.includes(END);

/** The instructions with the block added at the end, once. */
export function withPlanFirst(instructions: string): string {
  if (hasPlanFirst(instructions)) return instructions;
  const body = instructions.trimEnd();
  return body ? `${body}\n\n${BLOCK}` : BLOCK;
}

/** The instructions with the block taken out, and nothing else changed. */
export function withoutPlanFirst(instructions: string): string {
  const start = instructions.indexOf(START);
  const end = instructions.indexOf(END);
  if (start < 0 || end < start) return instructions;
  const before = instructions.slice(0, start).replace(/\s+$/, "");
  const after = instructions.slice(end + END.length).replace(/^\s+/, "");
  return [before, after].filter(Boolean).join("\n\n");
}

/** The `/plan-first` skill: the same procedure, for the one request it's used with. */
export const SKILL = {
  slug: "plan-first",
  title: "Plan first",
  summary:
    "Plan this request and wait for my go-ahead before changing anything.",
  instructions: `For this request, plan before you act. ${PROCEDURE.replace(/\nA request that only reads[^\n]*$/, "")}`,
};
