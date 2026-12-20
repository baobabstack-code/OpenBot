/**
 * One pass: read what changed in the person's conversations, and send each finished Bot reply
 * that hasn't been sent to Langfuse.
 */
import { readFile, rename, writeFile } from "node:fs/promises";
import type { LangfuseSink } from "./langfuse";
import type { OpenBot } from "./openbot";
import { runsFrom } from "./runs";

/** What has been sent, kept in one JSON file between passes and restarts. */
export type State = {
  /** `${conversationId}:${messageId}` of every reply sent → when it was said, to prune by. */
  sent: Record<string, string>;
  /** conversationId → its lastMessageAt when it was last read with nothing left to change. */
  seen: Record<string, string | null>;
};

export async function loadState(path: string): Promise<State> {
  try {
    const raw = JSON.parse(await readFile(path, "utf8"));
    return { sent: raw.sent ?? {}, seen: raw.seen ?? {} };
  } catch {
    return { sent: {}, seen: {} };
  }
}

/** Written beside and renamed over, so a crash mid-write never leaves half a file. */
export async function saveState(path: string, state: State): Promise<void> {
  await writeFile(`${path}.tmp`, JSON.stringify(state));
  await rename(`${path}.tmp`, path);
}

export type PassResult = { sent: number; conversations: number };

/**
 * Each changed conversation is read back to `since`, and a reply is sent unless its id is in
 * `state.sent`. Reading the window again, rather than only what came after the last reply sent,
 * keeps the question a later reply answers in view, and leaves nothing to skip when a reply
 * finishes out of order.
 *
 * `state` changes only once Langfuse has taken the whole pass. A pass that fails changes nothing,
 * and the next one sends its replies again onto the same observations.
 */
export async function syncOnce(
  openbot: OpenBot,
  sink: LangfuseSink,
  state: State,
  options: { since: Date },
): Promise<PassResult> {
  const names = await openbot.botNames();
  const sent: Record<string, string> = {};
  const seen: Record<string, string> = {};
  let conversations = 0;

  for await (const c of openbot.conversations()) {
    if (c.lastMessageAt === null) continue;
    if (state.seen[c.id] === c.lastMessageAt) continue;
    if (new Date(c.lastMessageAt) < options.since) continue;
    conversations++;

    // A shared conversation, or one with several Bots, answers its whole transcript without a
    // botId. Any other answers the person's exchange with one Bot, named by botId.
    const whole = c.shared === true || c.botIds.length > 1;
    const exchanges = whole ? [undefined] : c.botIds;
    let settled = true;
    for (const botId of exchanges) {
      const messages = await openbot.messages(c.id, {
        botId,
        since: options.since,
      });
      const result = runsFrom(c.id, messages, options.since);
      settled &&= result.settled;
      for (const run of result.runs) {
        const key = `${c.id}:${run.messageId}`;
        if (state.sent[key] || sent[key]) continue;
        await sink.send(run, names.get(run.botId) ?? run.botId);
        sent[key] = run.endedAt.toISOString();
      }
    }
    // A reply still being written may finish without lastMessageAt moving, so the conversation
    // is only marked read once nothing in it is still changing.
    if (settled) seen[c.id] = c.lastMessageAt;
  }

  await sink.flush();
  Object.assign(state.sent, sent);
  Object.assign(state.seen, seen);
  for (const [key, at] of Object.entries(state.sent))
    if (new Date(at) < options.since) delete state.sent[key];
  return { sent: Object.keys(sent).length, conversations };
}
