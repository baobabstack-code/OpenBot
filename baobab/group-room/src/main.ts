/**
 * Serves the group room. Configuration is environment only; see ../README.md.
 */

import { languageModel, type ModelConfig } from "./choose";
import { OpenBot } from "./openbot";
import { groupRoomHandler } from "./server";

function fail(message: string): never {
  console.error(`group-room: ${message} See baobab/group-room/README.md.`);
  process.exit(1);
}
const required = (name: string) =>
  process.env[name] || fail(`${name} is not set.`);

const password = required("GROUP_ROOM_PASSWORD");
if (password.length < 16)
  fail(
    "GROUP_ROOM_PASSWORD must be at least 16 characters. Make one with: openssl rand -base64 24",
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
      `${name} must be https, or http on this machine, not ${u.origin}. On a private network only, GROUP_ROOM_ALLOW_HTTP=1 allows plain http.`,
    );
  return u;
}
const allowHttp = process.env.GROUP_ROOM_ALLOW_HTTP === "1";
const openbotUrl = checkUrl("OPENBOT_URL", required("OPENBOT_URL"), allowHttp);

// The model: GROUP_ROOM_MODEL is provider:model, such as anthropic:claude-haiku-5-5.
const [provider, ...rest] = (process.env.GROUP_ROOM_MODEL || "").split(":");
const model = rest.join(":");
if ((provider !== "openai" && provider !== "anthropic") || !model)
  fail(
    "GROUP_ROOM_MODEL must be openai:<model> or anthropic:<model>, such as anthropic:claude-haiku-5-5.",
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
const publicUrl = process.env.GROUP_ROOM_PUBLIC_URL || undefined;
if (publicUrl) checkUrl("GROUP_ROOM_PUBLIC_URL", publicUrl, true);
// Where a person opens OpenBot, for each conversation's link: OPENBOT_URL unless it differs.
// The whole address, so an OpenBot served under a path keeps it in the links.
const openbotPublic =
  process.env.OPENBOT_PUBLIC_URL || openbotUrl.toString().replace(/\/+$/, "");
if (process.env.OPENBOT_PUBLIC_URL)
  checkUrl("OPENBOT_PUBLIC_URL", process.env.OPENBOT_PUBLIC_URL, true);

const openbot = new OpenBot(
  openbotUrl.toString(),
  required("OPENBOT_API_KEY"),
  process.env.OPENBOT_ORGANIZATION || "default",
);
const server = Bun.serve({
  port: Number(process.env.PORT || 4650),
  hostname: process.env.HOST || "127.0.0.1",
  fetch: groupRoomHandler({
    openbot,
    model: languageModel(modelConfig),
    password,
    openbotUrl: openbotPublic,
    publicUrl,
  }),
  // A message is a few hundred bytes; nothing posted here needs more.
  maxRequestBodySize: 64 * 1024,
  // Sending waits on the chooser's model, then on OpenBot.
  idleTimeout: 120,
});
console.log(`group-room: serving at ${server.url}`);
