/**
 * Turns one exchange's messages into runs: a Bot's finished reply, with the person's message it
 * answered and what its run recorded beside it.
 */
import type { Message } from "./openbot";

export type Run = {
  conversationId: string;
  messageId: string;
  botId: string;
  personId: string | null;
  input: string;
  output: string;
  status: string;
  startedAt: Date | null;
  endedAt: Date | null;
  /** What the run recorded beside the reply (role tool), oldest first. */
  steps: string[];
};

/** A reply in one of these is done and won't change. */
const FINAL = new Set(["completed", "failed", "stopped"]);

/**
 * Runs from `messages` (newest first, as OpenBot answers them), the watermark to read after next
 * time, and whether nothing in the exchange is still changing.
 *
 * Only runs before the first message that is still changing are returned, and the watermark is the
 * last finished reply before it. So a reply still being written is read again, with the person's
 * message it answers, on the next pass, and nothing is returned twice.
 */
export function runsFrom(
  conversationId: string,
  messages: Message[],
): { runs: Run[]; watermark: string | null; settled: boolean } {
  const runs: Run[] = [];
  let watermark: string | null = null;
  let asked: Message | null = null;
  let steps: string[] = [];

  for (const m of [...messages].reverse()) {
    if (!FINAL.has(m.status)) return { runs, watermark, settled: false };
    if (m.role === "person") {
      asked = m;
      steps = [];
    } else if (m.role === "tool") {
      steps.push(m.text);
    } else if (m.role === "bot" && m.botId) {
      runs.push({
        conversationId,
        messageId: m.id,
        botId: m.botId,
        personId: m.personId,
        input: asked?.text ?? "",
        output: m.text,
        status: m.status,
        startedAt: asked?.createdAt ? new Date(asked.createdAt) : null,
        endedAt: m.createdAt ? new Date(m.createdAt) : null,
        steps,
      });
      steps = [];
      watermark = m.id;
    }
  }
  return { runs, watermark, settled: true };
}
