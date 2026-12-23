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

/** What separates the block from the instructions before it, so it comes off exactly. */
const SEPARATOR = "\n\n";

const count = (text: string, mark: string) => text.split(mark).length - 1;

/**
 * on: one well-formed block; off: no marker at all; damaged: a marker without its partner, more than
 * one block, or an end before its start. A damaged block is never added to or taken from, so text
 * between stray markers can't be lost.
 */
export function planFirstState(instructions: string): "on" | "off" | "damaged" {
  const starts = count(instructions, START);
  const ends = count(instructions, END);
  if (starts === 0 && ends === 0) return "off";
  if (
    starts === 1 &&
    ends === 1 &&
    instructions.indexOf(START) < instructions.indexOf(END)
  )
    return "on";
  return "damaged";
}

export const hasPlanFirst = (instructions: string) =>
  planFirstState(instructions) === "on";

/**
 * The instructions with the block added at the end, after a blank line, and nothing else touched;
 * null when they are empty (OpenBot accepts no empty instructions, so it couldn't be taken off again)
 * or the markers are damaged.
 */
export function withPlanFirst(instructions: string): string | null {
  const state = planFirstState(instructions);
  if (state === "on") return instructions;
  if (state === "damaged" || !instructions.trim()) return null;
  return `${instructions}${SEPARATOR}${BLOCK}`;
}

/**
 * The instructions with the block and the blank line before it taken out, so turning plan-first on and
 * off gives back the very same text; null when the markers are damaged.
 */
export function withoutPlanFirst(instructions: string): string | null {
  const state = planFirstState(instructions);
  if (state === "off") return instructions;
  if (state === "damaged") return null;
  let start = instructions.indexOf(START);
  const end = instructions.indexOf(END) + END.length;
  if (instructions.slice(start - SEPARATOR.length, start) === SEPARATOR)
    start -= SEPARATOR.length;
  return instructions.slice(0, start) + instructions.slice(end);
}

/** The `/plan-first` skill: the same procedure, for the one request it's used with. */
export const SKILL = {
  slug: "plan-first",
  title: "Plan first",
  summary:
    "Plan this request and wait for my go-ahead before changing anything.",
  instructions: `For this request, plan before you act. ${PROCEDURE}`,
};
