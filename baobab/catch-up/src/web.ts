/**
 * What a password-protected Baobab page needs on the web: HTTP Basic compared as UTF-8 bytes in
 * constant time, a per-process form token, a same-origin check that knows the page's public address
 * behind a TLS proxy, escaping, and the headers every page is served with.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const esc = (v: unknown) =>
  String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ] as string,
  );

/** The Basic password as the bytes the browser sent, compared with the configured bytes. */
export function passwordOk(req: Request, password: string): boolean {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Basic ")) return false;
  const decoded = Buffer.from(header.slice(6).trim(), "base64");
  const colon = decoded.indexOf(0x3a);
  if (colon < 0) return false;
  const given = decoded.subarray(colon + 1);
  const want = Buffer.from(password, "utf8");
  return given.length === want.length && timingSafeEqual(given, want);
}

export const askForPassword = (realm: string) =>
  new Response("A password is needed.", {
    status: 401,
    headers: { "www-authenticate": `Basic realm="${realm}", charset="UTF-8"` },
  });

/** A token for this process: every form carries it, and a post without it is refused. */
export function formToken(): string {
  return createHmac("sha256", randomBytes(32)).update("form").digest("hex");
}

/**
 * Whether a post comes from this page: its Origin, when sent, is the page's own (its public address
 * behind a proxy), and it carries the page's token.
 */
export function sameSite(
  req: Request,
  form: FormData,
  token: string,
  publicUrl?: string,
): boolean {
  const own = publicUrl ? new URL(publicUrl).origin : new URL(req.url).origin;
  const from = req.headers.get("origin");
  if (from && from !== own) return false;
  const given = String(form.get("csrf") ?? "");
  return (
    given.length === token.length &&
    timingSafeEqual(Buffer.from(given), Buffer.from(token))
  );
}

export const SECURITY = {
  "cache-control": "private, no-store",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};
