/**
 * Serves the catch-up page. Configuration is environment only; see ../README.md.
 */
import { CatchUp } from "./catchup";
import { OpenBot } from "./openbot";
import { catchUpHandler } from "./server";
import { languageModel, type ModelConfig } from "./summarize";

function fail(message: string): never {
  console.error(`catch-up: ${message} See baobab/catch-up/README.md.`);
  process.exit(1);
}
const required = (name: string) =>
  process.env[name] || fail(`${name} is not set.`);

const password = required("CATCHUP_PASSWORD");
if (password.length < 16)
  fail(
    "CATCHUP_PASSWORD must be at least 16 characters. Make one with: openssl rand -base64 24",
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
      `${name} must be https, or http on this machine, not ${u.origin}. On a private network only, CATCHUP_ALLOW_HTTP=1 allows plain http.`,
    );
  return u;
}
const allowHttp = process.env.CATCHUP_ALLOW_HTTP === "1";
const openbotUrl = checkUrl("OPENBOT_URL", required("OPENBOT_URL"), allowHttp);

// The model: CATCHUP_MODEL is provider:model, such as anthropic:claude-haiku-5-5.
const [provider, ...rest] = (process.env.CATCHUP_MODEL || "").split(":");
const model = rest.join(":");
if ((provider !== "openai" && provider !== "anthropic") || !model)
  fail(
    "CATCHUP_MODEL must be openai:<model> or anthropic:<model>, such as anthropic:claude-haiku-5-5.",
  );
const baseUrl =
  (provider === "openai"
    ? process.env.OPENAI_BASE_URL
    : process.env.ANTHROPIC_BASE_URL) || undefined;
if (baseUrl)
  checkUrl(
    provider === "openai" ? "OPENAI_BASE_URL" : "ANTHROPIC_BASE_URL",
    baseUrl,
    allowHttp,
  );
const modelConfig: ModelConfig = {
  provider,
  model,
  apiKey: required(
    provider === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY",
  ),
  baseUrl,
};

// Where a person opens this page, behind a proxy: checked now, rather than on every press.
const publicUrl = process.env.CATCHUP_PUBLIC_URL || undefined;
if (publicUrl) checkUrl("CATCHUP_PUBLIC_URL", publicUrl, true);
// Where a person opens OpenBot, for each conversation's link: OPENBOT_URL unless it differs.
const openbotPublic = process.env.OPENBOT_PUBLIC_URL || openbotUrl.origin;
if (process.env.OPENBOT_PUBLIC_URL)
  checkUrl("OPENBOT_PUBLIC_URL", process.env.OPENBOT_PUBLIC_URL, true);

const openbot = new OpenBot(
  openbotUrl.toString(),
  required("OPENBOT_API_KEY"),
  process.env.OPENBOT_ORGANIZATION || "default",
);
const server = Bun.serve({
  port: Number(process.env.PORT || 4640),
  hostname: process.env.HOST || "127.0.0.1",
  fetch: catchUpHandler({
    openbot,
    catchUp: new CatchUp(openbot, languageModel(modelConfig)),
    password,
    openbotUrl: openbotPublic,
    publicUrl,
  }),
  // A catch-up of all waits on the model for each conversation.
  idleTimeout: 255,
});
console.log(`catch-up: serving at ${server.url}`);
