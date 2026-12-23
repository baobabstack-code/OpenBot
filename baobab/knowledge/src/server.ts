/**
 * The knowledge page over HTTP, behind a password (HTTP Basic, so the browser asks for it).
 *
 * Changes are form posts. The browser sends the password with every request, so a page on another
 * site could post a form here too: each form carries a token only this page hands out, and a post
 * from another origin is refused.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { type OpenBot, OpenBotError } from "./openbot";
import { type Knowledge, renderKnowledge } from "./page";

export type KnowledgeServerConfig = {
  openbot: OpenBot;
  password: string;
  /** Where people open OpenBot, for links to a skill. */
  openbotUrl?: string;
};

function allowed(req: Request, password: string): boolean {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Basic ")) return false;
  try {
    const decoded = atob(header.slice(6));
    const given = Buffer.from(decoded.slice(decoded.indexOf(":") + 1));
    const want = Buffer.from(password);
    return given.length === want.length && timingSafeEqual(given, want);
  } catch {
    return false;
  }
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
  const secret = randomBytes(32);
  const csrf = createHmac("sha256", secret).update("knowledge").digest("hex");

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
      if (from && from !== url.origin)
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
      const action = String(form.get("action") ?? "");
      const q = String(form.get("q") ?? "");
      let done: string;
      try {
        if (action === "accept") {
          await config.openbot.updateMemory(id, { reviewState: "confirmed" });
          done = "accepted";
        } else if (action === "correct") {
          const content = String(form.get("content") ?? "").trim();
          if (!content)
            return new Response("Write the new words first.", { status: 400 });
          await config.openbot.updateMemory(id, {
            content,
            reviewState: "edited",
          });
          done = "corrected";
        } else if (action === "pause" || action === "resume") {
          await config.openbot.updateMemory(id, {
            enabled: action === "resume",
          });
          done = action === "pause" ? "paused" : "resumed";
        } else if (action === "forget") {
          await config.openbot.forgetMemory(id);
          done = "forgotten";
        } else return new Response("Unknown change.", { status: 400 });
      } catch {
        done = "failed";
      }
      // Back to the page, as a fresh read: reloading it never sends the change again.
      const back = new URLSearchParams({ done, ...(q ? { q } : {}) });
      return new Response(null, {
        status: 303,
        headers: { location: `/?${back}`, ...SECURITY },
      });
    }

    if (url.pathname !== "/" || req.method !== "GET")
      return new Response("Not found", { status: 404 });

    const search = (url.searchParams.get("q") ?? "").slice(0, 200);
    const [memories, skills, owned] = await Promise.all([
      config.openbot.memories(search).catch((e) => ({ unavailable: why(e) })),
      config.openbot.skills().catch((e) => ({ unavailable: why(e) })),
      config.openbot.ownedBots().catch(() => null),
    ]);
    const knowledge: Knowledge = {
      memories,
      skills,
      botNames: owned?.names ?? new Map(),
      search,
      done: url.searchParams.get("done") ?? undefined,
    };
    return new Response(renderKnowledge(knowledge, csrf, config.openbotUrl), {
      headers: { "content-type": "text/html; charset=utf-8", ...SECURITY },
    });
  };
}
