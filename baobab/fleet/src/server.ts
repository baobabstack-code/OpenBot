/**
 * The fleet page over HTTP, behind a password (HTTP Basic, so the browser asks for it). A read is
 * kept for a minute per period, so reloading doesn't read OpenBot and Langfuse again each time.
 */
import type { LangfuseConfig } from "../../evals-scores/src/scores";
import { type Days, type Fleet, fleet } from "./fleet";
import type { OpenBot } from "./openbot";
import { renderFleet } from "./page";

export type FleetServerConfig = {
  openbot: OpenBot;
  langfuse?: LangfuseConfig;
  password: string;
  /** Where people open OpenBot, for links to a Bot and a conversation. */
  openbotUrl?: string;
  cacheMs?: number;
  now?: () => Date;
};

function allowed(req: Request, password: string): boolean {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Basic ")) return false;
  try {
    const decoded = atob(header.slice(6));
    return decoded.slice(decoded.indexOf(":") + 1) === password;
  } catch {
    return false;
  }
}

export function fleetHandler(config: FleetServerConfig) {
  // One read per period at a time: requests that overlap share it, and it is kept for a minute.
  // A read that fails isn't kept, so the next request tries again.
  const cache = new Map<Days, { at: number; page: Promise<Fleet> }>();
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return new Response("ok");
    if (url.pathname !== "/") return new Response("Not found", { status: 404 });
    if (!allowed(req, config.password))
      return new Response("A password is needed.", {
        status: 401,
        headers: {
          "www-authenticate": 'Basic realm="Your Bots", charset="UTF-8"',
        },
      });
    const asked = Number(url.searchParams.get("days") ?? 30);
    const days: Days = asked === 7 || asked === 90 ? asked : 30;
    const now = config.now?.() ?? new Date();
    let held = cache.get(days);
    if (!held || now.getTime() - held.at > (config.cacheMs ?? 60_000)) {
      const entry = {
        at: now.getTime(),
        page: fleet(config.openbot, config.langfuse, days, now),
      };
      entry.page.catch(() => {
        if (cache.get(days) === entry) cache.delete(days);
      });
      cache.set(days, entry);
      held = entry;
    }
    let page: Fleet;
    try {
      page = await held.page;
    } catch (e) {
      return new Response(
        `Couldn't read OpenBot: ${e instanceof Error ? e.message : String(e)}`,
        {
          status: 502,
          headers: { "content-type": "text/plain; charset=utf-8" },
        },
      );
    }
    return new Response(renderFleet(page, config.openbotUrl), {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "private, no-store",
        "content-security-policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        "x-content-type-options": "nosniff",
      },
    });
  };
}
