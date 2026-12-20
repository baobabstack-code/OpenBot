/**
 * One pass: read what changed in the person's conversations since the last pass, and send each
 * finished Bot reply to Langfuse once.
 */
import { readFile, rename, writeFile } from "node:fs/promises";
import type { LangfuseSink } from "./langfuse";
import { type Message, type OpenBot, OpenBotError } from "./openbot";
import { runsFrom } from "./runs";

/** Where each exchange was read up to, kept in one JSON file between passes and restarts. */
export type State = {
  /** `${conversationId}|${botId or "group"}` → the last finished reply sent. */
  watermarks: Record<string, string>;
  /** conversationId → its lastMessageAt when it was last read, to skip what hasn't changed. */
  seen: Record<string, string | null>;
};

export async function loadState(path: string): Promise<State> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as State;
  } catch {
    return { watermarks: {}, seen: {} };
  }
}

/** Written beside and renamed over, so a crash mid-write never leaves half a file. */
export async function saveState(path: string, state: State): Promise<void> {
  await writeFile(`${path}.tmp`, JSON.stringify(state));
  await rename(`${path}.tmp`, path);
}

export type PassResult = { sent: number; conversations: number };

export async function syncOnce(
  openbot: OpenBot,
  sink: LangfuseSink,
  state: State,
  options: { since: Date },
): Promise<PassResult> {
  const names = await openbot.botNames();
  let sent = 0;
  let conversations = 0;

  for await (const c of openbot.conversations()) {
    if (c.lastMessageAt === null) continue;
    if (state.seen[c.id] === c.lastMessageAt) continue;
    const known = Object.keys(state.watermarks).some((k) =>
      k.startsWith(`${c.id}|`),
    );
    if (!known && new Date(c.lastMessageAt) < options.since) continue;
    conversations++;

    // A conversation with one Bot answers the person's exchange with it, named by botId; one
    // with several is a group, which answers its shared transcript without one.
    const exchanges = c.botIds.length > 1 ? [undefined] : c.botIds;
    let settled = true;
    for (const botId of exchanges) {
      const key = `${c.id}|${botId ?? "group"}`;
      const after = state.watermarks[key];
      let messages: Message[];
      try {
        messages = await openbot.messages(c.id, {
          botId,
          after,
          since: options.since,
        });
      } catch (e) {
        // A watermark no longer in the conversation is refused with 400: read it again without.
        if (!(e instanceof OpenBotError && e.status === 400 && after)) throw e;
        messages = await openbot.messages(c.id, {
          botId,
          since: options.since,
        });
      }
      const result = runsFrom(c.id, messages);
      const { runs, watermark } = result;
      settled &&= result.settled;
      for (const run of runs) {
        await sink.send(run, names.get(run.botId) ?? run.botId);
        sent++;
      }
      if (watermark) state.watermarks[key] = watermark;
    }
    // A reply still being written may finish without lastMessageAt moving, so the conversation
    // is only marked read once nothing in it is still changing.
    if (settled) state.seen[c.id] = c.lastMessageAt;
  }
  await sink.flush();
  return { sent, conversations };
}
