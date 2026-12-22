/**
 * Serves the fleet page. Configuration is environment only; see ../README.md.
 */
import { OpenBot } from "./openbot";
import { fleetHandler } from "./server";

function fail(message: string): never {
  console.error(`fleet: ${message} See baobab/fleet/README.md.`);
  process.exit(1);
}
const required = (name: string) =>
  process.env[name] || fail(`${name} is not set.`);

const password = required("FLEET_PASSWORD");
if (password.length < 16)
  fail(
    "FLEET_PASSWORD must be at least 16 characters. Make one with: openssl rand -base64 24",
  );

const langfuse = process.env.LANGFUSE_BASE_URL
  ? {
      baseUrl: process.env.LANGFUSE_BASE_URL,
      publicKey: required("LANGFUSE_PUBLIC_KEY"),
      secretKey: required("LANGFUSE_SECRET_KEY"),
      environment: process.env.LANGFUSE_ENVIRONMENT || undefined,
    }
  : undefined;

const server = Bun.serve({
  port: Number(process.env.PORT || 4620),
  hostname: process.env.HOST || "127.0.0.1",
  fetch: fleetHandler({
    openbot: new OpenBot(
      required("OPENBOT_URL"),
      required("OPENBOT_API_KEY"),
      process.env.OPENBOT_ORGANIZATION || "default",
    ),
    langfuse,
    password,
    openbotUrl: process.env.OPENBOT_PUBLIC_URL || undefined,
  }),
});
console.log(`fleet: serving at ${server.url}`);
