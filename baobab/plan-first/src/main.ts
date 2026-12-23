/**
 * Serves the plan-first page. Configuration is environment only; see ../README.md.
 */
import { OpenBot } from "./openbot";
import { planFirstHandler } from "./server";

function fail(message: string): never {
  console.error(`plan-first: ${message} See baobab/plan-first/README.md.`);
  process.exit(1);
}
const required = (name: string) =>
  process.env[name] || fail(`${name} is not set.`);

const password = required("PLANFIRST_PASSWORD");
if (password.length < 16)
  fail(
    "PLANFIRST_PASSWORD must be at least 16 characters. Make one with: openssl rand -base64 24",
  );

// Keys cross the network with every request: https, or this machine.
function checkUrl(name: string, value: string, allowHttp: boolean): URL {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    fail(`${name} isn't an address: ${value}`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:")
    fail(`${name} must be an https or http address, not ${u.protocol}`);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol === "http:" && !loopback && !allowHttp)
    fail(
      `${name} must be https, or http on this machine, not ${u.origin}. On a private network only, PLANFIRST_ALLOW_HTTP=1 allows plain http.`,
    );
  return u;
}
const openbotUrl = checkUrl(
  "OPENBOT_URL",
  required("OPENBOT_URL"),
  process.env.PLANFIRST_ALLOW_HTTP === "1",
);
const publicUrl = process.env.PLANFIRST_PUBLIC_URL || undefined;
if (publicUrl) checkUrl("PLANFIRST_PUBLIC_URL", publicUrl, true);
if (process.env.OPENBOT_PUBLIC_URL)
  checkUrl("OPENBOT_PUBLIC_URL", process.env.OPENBOT_PUBLIC_URL, true);

const server = Bun.serve({
  port: Number(process.env.PORT || 4650),
  hostname: process.env.HOST || "127.0.0.1",
  fetch: planFirstHandler({
    openbot: new OpenBot(
      openbotUrl.toString(),
      required("OPENBOT_API_KEY"),
      process.env.OPENBOT_ORGANIZATION || "default",
    ),
    password,
    // Links keep any path OpenBot is served under, such as https://example.com/openbot.
    openbotUrl:
      process.env.OPENBOT_PUBLIC_URL ||
      openbotUrl.toString().replace(/\/+$/, ""),
    publicUrl,
  }),
});
console.log(`plan-first: serving at ${server.url}`);
