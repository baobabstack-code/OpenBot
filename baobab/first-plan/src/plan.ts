/**
 * One pass: for each Bot the person owns that is new since the worker started and has no standing
 * work yet, open a conversation with it and ask it to propose its own plan, once.
 *
 * The ask is an ordinary message from the person, sent through OpenBot's public API, so every Bot
 * answers it the same way: built in, or connected over AG-UI. The Bot proposes; it makes nothing
 * until the person says which to set up.
 */
import { readFile, rename, writeFile } from "node:fs/promises";
import type { OpenBot } from "./openbot";

/** What the person's message to a new Bot says. It says who sent it. */
export const PLAN_REQUEST = `You've just been set up, so before I ask you for anything, plan your own work.

Read your instructions, the apps you can use, and what you know about me and this business. Then propose two to four standing jobs you could do without being asked: routines that run on a schedule, or things to watch and tell me about. For each one, say what you would do, when or how often, where you would post it, and why it would help me.

Don't set anything up yet. List the proposals, numbered, and ask me which ones to set up. Then set up only the ones I say yes to, exactly as we agreed. If your job is only to answer when asked, say so and propose nothing.

(Sent for me by Baobab's first-plan worker, which asks each new Bot of mine to plan its work once.)`;

/** Which Bots have been asked, kept in one JSON file between passes and restarts. */
export type State = {
  /** When the worker first ran: Bots made before it aren't asked. */
  since: string;
  /** botId → the conversation it was asked in, and whether the message has gone. */
  asked: Record<string, { conversationId: string; sent: boolean; at: string }>;
};

export async function loadState(path: string, now: Date): Promise<State> {
  try {
    const raw = JSON.parse(await readFile(path, "utf8"));
    return { since: raw.since ?? now.toISOString(), asked: raw.asked ?? {} };
  } catch {
    return { since: now.toISOString(), asked: {} };
  }
}

/** Written beside and renamed over, so a crash mid-write never leaves half a file. */
export async function saveState(path: string, state: State): Promise<void> {
  await writeFile(`${path}.tmp`, JSON.stringify(state, null, 2));
  await rename(`${path}.tmp`, path);
}

export type PassResult = {
  asked: string[];
  skipped: { botId: string; why: string }[];
  failed: { botId: string; error: string }[];
};

/**
 * Asks each new Bot to plan. `state` is changed as it goes and is safe to save at any point: a
 * conversation is recorded the moment it is made, so a send that fails is tried again in that same
 * conversation, and both writes carry idempotency keys, so nothing is ever made twice.
 */
export async function planOnce(
  openbot: OpenBot,
  state: State,
  options: { message?: string; now?: Date } = {},
): Promise<PassResult> {
  const result: PassResult = { asked: [], skipped: [], failed: [] };
  const since = new Date(state.since);
  const { bots } = await openbot.ownedBots();

  for (const bot of bots) {
    const held = state.asked[bot.id];
    if (held?.sent) continue;
    try {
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
        held?.conversationId ?? (await openbot.startConversation(bot.id));
      state.asked[bot.id] = {
        conversationId,
        sent: false,
        at: (options.now ?? new Date()).toISOString(),
      };
      await openbot.ask(
        conversationId,
        bot.id,
        options.message ?? PLAN_REQUEST,
      );
      state.asked[bot.id] = {
        ...state.asked[bot.id],
        conversationId,
        sent: true,
      } as State["asked"][string];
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
