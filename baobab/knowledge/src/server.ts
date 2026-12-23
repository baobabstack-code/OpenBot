/**
 * The knowledge page over HTTP, behind a password (HTTP Basic, so the browser asks for it).
 *
 * Changes are form posts. The browser sends the password with every request, so a page on another
 * site could post a form here too: each form carries a token only this page hands out, and a post
 * from an origin other than the page's own is refused. Behind a TLS proxy the page's own origin is
 * its public address (`publicUrl`), not the one the proxy forwards to.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { type OpenBot, OpenBotError, writeKey } from "./openbot";
import { type Knowledge, MAX_MEMORY, renderKnowledge } from "./page";

export type KnowledgeServerConfig = {
  openbot: OpenBot;
  password: string;
  /** Where people open OpenBot, for links to a skill. */
  openbotUrl?: string;
  /** Where people open this page, when a proxy forwards to it from another address. */
  publicUrl?: string;
};

/** The Basic password as the bytes the browser sent (UTF-8), compared with the configured bytes. */
function allowed(req: Request, password: string): boolean {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Basic ")) return false;
  const decoded = Buffer.from(header.slice(6).trim(), "base64");
  const colon = decoded.indexOf(0x3a);
  if (colon < 0) return false;
  const given = decoded.subarray(colon + 1);
  const want = Buffer.from(password, "utf8");
  return given.length === want.length && timingSafeEqual(given, want);
}

const SECURITY = {
  "cache-control": "private, no-store",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

function why(e: unknown): string {
  if (e instanceof OpenBotError && (e.status === 404 || e.status === 403))
    return "This OpenBot doesn't offer it to you.";
  return "Couldn't read it from OpenBot this time. Reload to try again.";
}

export function knowledgeHandler(config: KnowledgeServerConfig) {
  // A token for this process: forms carry it, and a post without it is refused.
  const csrf = createHmac("sha256", randomBytes(32))
    .update("knowledge")
    .digest("hex");
  const ownOrigin = config.publicUrl ? new URL(config.publicUrl).origin : null;

  async function change(
    id: string,
    form: FormData,
  ): Promise<{ done: string; bot?: string }> {
    const action = String(form.get("action") ?? "");
    const nonce = String(form.get("nonce") ?? "");
    const key = writeKey(action, id, nonce);
    const current = await config.openbot.memory(id);
    if (action === "forget") {
      await config.openbot.forgetMemory(id, key);
      return { done: "forgotten" };
    }
    if (!current) return { done: "gone" };
    const bot = current.formedByBotId ?? undefined;
    const backend = current.formedBy === "intelligence";
    if (action === "accept" && !backend) {
      await config.openbot.updateMemory(id, { reviewState: "confirmed" }, key);
      return { done: "accepted", bot };
    }
    if (action === "correct") {
      const content = String(form.get("content") ?? "").trim();
      if (!content || content.length > MAX_MEMORY) return { done: "failed" };
      // A correction made on an older copy of the fact would overwrite a newer one.
      if (String(form.get("updatedAt") ?? "") !== current.updatedAt)
        return { done: "stale" };
      // A memory only the backend holds takes new words, never a review state.
      await config.openbot.updateMemory(
        id,
        backend ? { content } : { content, reviewState: "edited" },
        key,
      );
      return { done: "corrected", bot };
    }
    if ((action === "pause" || action === "resume") && !backend) {
      await config.openbot.updateMemory(
        id,
        { enabled: action === "resume" },
        key,
      );
      return { done: action === "pause" ? "paused" : "resumed", bot };
    }
    return { done: "failed" };
  }

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return new Response("ok");
    if (!allowed(req, config.password))
      return new Response("A password is needed.", {
        status: 401,
        headers: {
          "www-authenticate":
            'Basic realm="What your Bots know", charset="UTF-8"',
        },
      });

    if (req.method === "POST") {
      const m = url.pathname.match(/^\/memories\/([^/]+)$/);
      if (!m) return new Response("Not found", { status: 404 });
      const from = req.headers.get("origin");
      if (from && from !== (ownOrigin ?? url.origin))
        return new Response("Refused: this form came from another site.", {
          status: 403,
        });
      const form = await req.formData();
      const token = String(form.get("csrf") ?? "");
      if (
        token.length !== csrf.length ||
        !timingSafeEqual(Buffer.from(token), Buffer.from(csrf))
      )
        return new Response("Refused: reload the page and try again.", {
          status: 403,
        });
      const id = decodeURIComponent(m[1] as string);
      const q = String(form.get("q") ?? "");
      let outcome: { done: string; bot?: string };
      try {
        outcome = await change(id, form);
      } catch (e) {
        // Logged for whoever runs the page; the person is told only that it didn't go through.
        console.error(
          `knowledge: ${form.get("action")} on memory ${id} failed: ${e instanceof Error ? e.message : e}`,
        );
        outcome = { done: "failed" };
      }
      // Back to the page, as a fresh read: reloading it never sends the change again.
      const back = new URLSearchParams({
        done: outcome.done,
        ...(outcome.bot ? { bot: outcome.bot } : {}),
        ...(q ? { q } : {}),
      });
      return new Response(null, {
        status: 303,
        headers: { location: `/?${back}`, ...SECURITY },
      });
    }

    if (url.pathname !== "/" || req.method !== "GET")
      return new Response("Not found", { status: 404 });

    const search = (url.searchParams.get("q") ?? "").slice(0, 200);
    const [memories, skills, botNames, me] = await Promise.all([
      config.openbot.memories(search).catch((e) => {
        console.error(
          `knowledge: reading memories failed: ${e instanceof Error ? e.message : e}`,
        );
        return { unavailable: why(e) };
      }),
      config.openbot.skills().catch((e) => {
        console.error(
          `knowledge: reading skills failed: ${e instanceof Error ? e.message : e}`,
        );
        return { unavailable: why(e) };
      }),
      config.openbot.botNames(),
      config.openbot.me().catch(() => null),
    ]);
    const knowledge: Knowledge = {
      memories,
      skills,
      botNames,
      me,
      search,
      done: url.searchParams.get("done") ?? undefined,
      doneBot: url.searchParams.get("bot") ?? undefined,
    };
    return new Response(renderKnowledge(knowledge, csrf, config.openbotUrl), {
      headers: { "content-type": "text/html; charset=utf-8", ...SECURITY },
    });
  };
}
