/**
 * Serves the knowledge page. Configuration is environment only; see ../README.md.
 */
import { OpenBot } from "./openbot";
import { knowledgeHandler } from "./server";

function fail(message: string): never {
  console.error(`knowledge: ${message} See baobab/knowledge/README.md.`);
  process.exit(1);
}
const required = (name: string) =>
  process.env[name] || fail(`${name} is not set.`);

const password = required("KNOWLEDGE_PASSWORD");
if (password.length < 16)
  fail(
    "KNOWLEDGE_PASSWORD must be at least 16 characters. Make one with: openssl rand -base64 24",
  );

// The API key crosses the network with every request: https, or this machine.
const openbotUrl = new URL(required("OPENBOT_URL"));
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(
  openbotUrl.hostname,
);
if (
  openbotUrl.protocol !== "https:" &&
  !(openbotUrl.protocol === "http:" && loopback) &&
  process.env.KNOWLEDGE_ALLOW_HTTP !== "1"
)
  fail(
    `OPENBOT_URL must be https, or http on this machine, not ${openbotUrl.origin}. On a private network only, KNOWLEDGE_ALLOW_HTTP=1 allows plain http.`,
  );

const server = Bun.serve({
  port: Number(process.env.PORT || 4630),
  hostname: process.env.HOST || "127.0.0.1",
  fetch: knowledgeHandler({
    openbot: new OpenBot(
      openbotUrl.toString(),
      required("OPENBOT_API_KEY"),
      process.env.OPENBOT_ORGANIZATION || "default",
    ),
    password,
    openbotUrl: process.env.OPENBOT_PUBLIC_URL || undefined,
    publicUrl: process.env.KNOWLEDGE_PUBLIC_URL || undefined,
  }),
});
console.log(`knowledge: serving at ${server.url}`);
