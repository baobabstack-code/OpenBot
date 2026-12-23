/**
 * One pass: for each Bot the person owns that is new since the worker started and has no standing
 * work, open a conversation with it and ask it to propose its own plan, once. Then guard each
 * planning conversation until the person answers: anything the Bot set up there before they chose
 * is paused.
 *
 * The ask is an ordinary message from the person, sent through OpenBot's public API, so every Bot
 * answers it the same way: built in, or connected over AG-UI.
 */
import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import type { OpenBot, SetUp } from "./openbot";

/** What the person's message to a new Bot says. It says who sent it. */
export const PLAN_REQUEST = `You've just been set up, so before I ask you for anything, plan your own work.

Read your instructions, the apps you can use, and what you know about me and this business. Then propose two to four standing jobs you could do without being asked: routines that run on a schedule, or things to watch and tell me about. For each one, say what you would do, when or how often, where you would post it, and why it would help me.

Don't set anything up yet. List the proposals, numbered, and ask me which ones to set up. Then set up only the ones I say yes to, exactly as we agreed. If your job is only to answer when asked, say so and propose nothing.

(Sent for me by Baobab's first-plan worker, which asks each new Bot of mine to plan its work once. Anything set up in this conversation before I answer is switched off.)`;

/**
 * How soon to look again. While a planning conversation is younger than OpenBot's shortest routine
 * interval (15 minutes), the guard looks every 15 seconds, so anything the Bot set up there is
 * switched off within seconds, not at the next ordinary look. OpenBot can't withhold a Bot's tools
 * for one conversation, so this is as close to before as an outside worker can get.
 */
export function nextLookMs(
  state: State,
  now: Date,
  intervalMs: number,
): number {
  const fresh = Object.values(state.asked).some(
    (a) =>
      a.guarding &&
      a.askedAt &&
      now.getTime() - new Date(a.askedAt).getTime() < 15 * 60_000,
  );
  return fresh ? Math.min(15_000, intervalMs) : intervalMs;
}

/** How long a planning conversation is guarded when the person never answers. */
const GUARD_DAYS = 7;
const DAY = 24 * 3600 * 1000;

export type Asked = {
  conversationId: string;
  sent: boolean;
  /** When the message was sent (OpenBot's clock): what is set up after it, before the answer, is paused. */
  askedAt?: string;
  /** False once the person has answered, or the guard ran out. */
  guarding?: boolean;
  /** What the guard switched off, `kind:id`. */
  paused?: string[];
};

/** Which Bots have been asked, kept in one JSON file between passes and restarts. */
export type State = {
  /** From when Bots are new (OpenBot's clock): Bots made before it aren't asked. */
  since: string;
  asked: Record<string, Asked>;
};

/**
 * The state file, or null when there is none yet. A file that can't be read or parsed is an error:
 * replacing it would forget which Bots were asked.
 */
export async function loadState(path: string): Promise<State | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  const raw = JSON.parse(text);
  if (typeof raw?.since !== "string" || typeof raw?.asked !== "object")
    throw new Error(`${path} isn't a first-plan state file`);
  return { since: raw.since, asked: raw.asked };
}

/**
 * Written to a new file of its own (created exclusively, so nothing already at that name is
 * followed or overwritten) and renamed over the old one, so a crash never leaves half a file.
 */
export async function saveState(path: string, state: State): Promise<void> {
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(state, null, 2), { flag: "wx" });
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

export type PassResult = {
  asked: string[];
  skipped: { botId: string; why: string }[];
  paused: { botId: string; what: SetUp }[];
  failed: { botId: string; error: string }[];
};

async function guard(
  openbot: OpenBot,
  botId: string,
  held: Asked,
  now: Date,
  result: PassResult,
): Promise<boolean> {
  if (!held.guarding || !held.askedAt) return false;
  const askedAt = new Date(held.askedAt);
  const reply = await openbot.firstReply(held.conversationId, botId);
  let changed = false;
  for (const s of await openbot.setUpIn(botId, held.conversationId)) {
    const made = new Date(s.createdAt);
    const before = made >= askedAt && (!reply || made < reply);
    const key = `${s.kind}:${s.id}`;
    if (!before || !s.enabled || held.paused?.includes(key)) continue;
    await openbot.pause(s);
    held.paused = [...(held.paused ?? []), key];
    result.paused.push({ botId, what: s });
    changed = true;
  }
  if (reply || now.getTime() - askedAt.getTime() > GUARD_DAYS * DAY) {
    held.guarding = false;
    changed = true;
  }
  return changed;
}

/**
 * Asks each new Bot to plan, and guards the conversations already asked. `save` is called after
 * every change, so a write that succeeded is on disk before the next one starts, and a restart
 * picks up exactly where this pass stopped.
 */
export async function planOnce(
  openbot: OpenBot,
  state: State,
  options: {
    save?: () => Promise<void>;
    message?: string;
  } = {},
): Promise<PassResult> {
  const save = options.save ?? (async () => {});
  const result: PassResult = { asked: [], skipped: [], paused: [], failed: [] };
  const since = new Date(state.since);
  const owned = await openbot.ownedBots();
  // A cut-off list would leave the Bots past the cut-off unasked for good: fail and say so.
  if (!owned.complete)
    throw new Error("the list of Bots was too long to read whole");

  for (const bot of owned.bots) {
    const held = state.asked[bot.id];
    try {
      if (held?.sent) {
        if (held.guarding) {
          const now = await openbot.serverNow();
          if (await guard(openbot, bot.id, held, now, result)) await save();
        }
        continue;
      }
      if (!held) {
        if (!bot.createdAt || new Date(bot.createdAt) < since) continue;
        if (await openbot.hasStandingWork(bot.id)) {
          result.skipped.push({
            botId: bot.id,
            why: "already has standing work",
          });
          continue;
        }
      }
      const conversationId =
        held?.conversationId ??
        (await openbot.emptyConversation(bot.id)) ??
        (await openbot.startConversation(bot.id));
      state.asked[bot.id] = { conversationId, sent: false };
      await save();

      // OpenBot's clock: what the Bot sets up from here, before the person answers, is paused.
      const askedAt = (await openbot.serverNow()).toISOString();
      if (!(await openbot.asked(conversationId, bot.id))) {
        // Looked at again just before asking: work set up meanwhile means it needn't plan.
        if (await openbot.hasStandingWork(bot.id)) {
          result.skipped.push({ botId: bot.id, why: "standing work appeared" });
          state.asked[bot.id] = { conversationId, sent: true, guarding: false };
          await save();
          continue;
        }
        await openbot.ask(
          conversationId,
          bot.id,
          options.message ?? PLAN_REQUEST,
        );
      }
      state.asked[bot.id] = {
        conversationId,
        sent: true,
        askedAt,
        guarding: true,
        paused: [],
      };
      await save();
      result.asked.push(bot.id);
    } catch (e) {
      result.failed.push({
        botId: bot.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return result;
}
