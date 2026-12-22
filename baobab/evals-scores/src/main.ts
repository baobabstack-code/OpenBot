/**
 * Serves get_bot_scores over MCP at /mcp. Configuration is environment only; see ../README.md.
 */
import { scoresEndpoint } from "./server";

function required(name: string): string {
  const value = process.env[name];
  if (value) return value;
  console.error(
    `evals-scores: ${name} is not set. See baobab/evals-scores/README.md.`,
  );
  process.exit(1);
}

const key = required("EVALS_SCORES_KEY");
if (key.length < 24) {
  console.error(
    "evals-scores: EVALS_SCORES_KEY must be at least 24 characters. Make one with: openssl rand -base64 32",
  );
  process.exit(1);
}
const port = Number(process.env.PORT || 4610);
const endpoint = scoresEndpoint(
  {
    baseUrl: required("LANGFUSE_BASE_URL"),
    publicKey: required("LANGFUSE_PUBLIC_KEY"),
    secretKey: required("LANGFUSE_SECRET_KEY"),
  },
  key,
);

const server = Bun.serve({
  port,
  hostname: process.env.HOST || "127.0.0.1",
  fetch(req) {
    const { pathname } = new URL(req.url);
    if (pathname === "/healthz") return new Response("ok");
    if (pathname === "/mcp") return endpoint(req);
    return new Response("not found", { status: 404 });
  },
});
console.log(`evals-scores: serving MCP at ${server.url}mcp`);
