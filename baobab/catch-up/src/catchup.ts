/**
 * What the person hasn't read, and catch-ups for it. A catch-up is written only when asked for, and
 * kept until something new is said in that conversation, so reloading the page sends nothing to the
 * model and two requests for the same conversation share one answer.
 */
import type { LanguageModel } from "ai";
import type { Conversation, Message, OpenBot } from "./openbot";
import { type Summary, summarize, transcript } from "./summarize";

export type CatchUpResult =
  | { summary: Summary; count: number; partial: boolean; at: Date }
  | { error: string; at: Date };

export type Unread = {
  conversation: Conversation;
  /** The catch-up written for what's unread now, if one was asked for. */
  catchUp?: CatchUpResult;
};

/** Whether something was said after the person last read the conversation. */
export const isUnread = (c: Conversation) =>
  c.lastMessageAt !== null &&
  (c.lastReadAt === null || new Date(c.lastMessageAt) > new Date(c.lastReadAt));

export class CatchUp {
  /** conversationId → the catch-up, and the lastMessageAt it covers. */
  readonly #held = new Map<string, { upTo: string; result: CatchUpResult }>();
  readonly #writing = new Map<string, Promise<CatchUpResult>>();

  constructor(
    private readonly openbot: OpenBot,
    private readonly model: LanguageModel,
  ) {}

  /** The unread conversations, newest first, each with its catch-up if one is current. */
  async unread(): Promise<{ items: Unread[]; complete: boolean }> {
    const all = await this.openbot.conversations();
    const items = all.items
      .filter(isUnread)
      .sort(
        (a, b) =>
          Date.parse(b.lastMessageAt ?? "") - Date.parse(a.lastMessageAt ?? ""),
      )
      .map((conversation) => {
        const held = this.#held.get(conversation.id);
        return held && held.upTo === conversation.lastMessageAt
          ? { conversation, catchUp: held.result }
          : { conversation };
      });
    return { items, complete: all.complete };
  }

  /** Write (or reuse) the catch-up for one unread conversation. */
  async write(
    c: Conversation,
    me: string | null,
    botNames: Map<string, string>,
  ): Promise<CatchUpResult> {
    const upTo = c.lastMessageAt ?? "";
    const held = this.#held.get(c.id);
    if (held && held.upTo === upTo && "summary" in held.result)
      return held.result;
    const key = `${c.id}|${upTo}`;
    const running = this.#writing.get(key);
    if (running) return running;
    const job = (async (): Promise<CatchUpResult> => {
      try {
        const { messages, complete } = await this.openbot.sinceLastRead(c);
        if (!messages.length)
          return {
            summary: {
              happened: ["Nothing new was said, only steps a Bot took."],
              decided: [],
              waitingOnYou: [],
            },
            count: 0,
            partial: false,
            at: new Date(),
          };
        const label = (m: Message) =>
          m.role === "bot"
            ? (botNames.get(m.botId ?? "") ?? "A Bot")
            : m.personId && m.personId === me
              ? "You"
              : "Another person";
        const summary = await summarize(
          this.model,
          c.summary ?? c.name,
          transcript(messages, label),
          !complete,
        );
        return {
          summary,
          count: messages.length,
          partial: !complete,
          at: new Date(),
        };
      } catch (e) {
        console.error(
          `catch-up: writing one for conversation ${c.id} failed: ${e instanceof Error ? e.message : e}`,
        );
        return {
          error: "Couldn't write a catch-up this time. Try again.",
          at: new Date(),
        };
      }
    })();
    this.#writing.set(key, job);
    try {
      const result = await job;
      this.#held.set(c.id, { upTo, result });
      return result;
    } finally {
      this.#writing.delete(key);
    }
  }
}
