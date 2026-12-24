import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

// Baobab Stack's one-server deployment (deploy/baobab), held to the code it runs: a service added
// under baobab/, a setting a service starts to require, or a port changed, fails here rather than
// on a server, where it would show only as a container that won't start or a 502.

const root = fileURLToPath(new URL("..", import.meta.url));
const dir = join(root, "deploy/baobab");
const read = (path: string) => readFileSync(path, "utf8");

type Service = {
  command?: string[];
  environment?: Record<string, string>;
  profiles?: string[];
  ports?: string[];
};
const compose = parse(read(join(dir, "docker-compose.yml")), {
  merge: true,
}) as { services: Record<string, Service> };
const services = compose.services;

const workspaces = (
  JSON.parse(read(join(root, "package.json"))) as { workspaces: string[] }
).workspaces
  .filter((w) => w.startsWith("baobab/"))
  .map((w) => w.slice("baobab/".length));

/** The compose service that runs a Baobab package. */
const serviceFor = (name: string) =>
  Object.entries(services).find(
    ([, s]) => s.command?.join(" ") === `bun baobab/${name}/src/main.ts`,
  );

test("every Baobab service in the workspace runs in the deployment, in a profile, so phase 1 is OpenBot alone", () => {
  expect(workspaces.length).toBeGreaterThan(0);
  for (const name of workspaces) {
    const found = serviceFor(name);
    expect(found, `no compose service runs baobab/${name}`).toBeDefined();
    expect(found?.[1].profiles?.length ?? 0).toBeGreaterThan(0);
  }
  for (const core of ["postgres", "openbot", "caddy"])
    expect(services[core]?.profiles).toBeUndefined();
});

/**
 * The settings a service's main.ts refuses to start without. `required("X")` needs X; a call that
 * chooses, such as `required(provider === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY")`,
 * however it is wrapped, needs one of the names it chooses from.
 */
function requirements(main: string): string[][] {
  return [...main.matchAll(/\brequired\(([^()]*)\)/g)]
    .map((m) =>
      [...(m[1] as string).matchAll(/"([A-Z0-9_]+)"/g)].map(
        (n) => n[1] as string,
      ),
    )
    .filter((names) => names.length > 0);
}

test("each service is given every setting it refuses to start without, including a model key chosen by provider", () => {
  for (const name of workspaces) {
    const main = read(join(root, "baobab", name, "src/main.ts"));
    const env = Object.keys(serviceFor(name)?.[1].environment ?? {});
    for (const anyOf of requirements(main))
      expect(
        anyOf.some((setting) => env.includes(setting)),
        `${name} needs one of ${anyOf.join(", ")}`,
      ).toBe(true);
  }
  // The chooser is read: catch-up's key depends on its provider.
  expect(
    requirements(read(join(root, "baobab/catch-up/src/main.ts"))),
  ).toContainEqual(["OPENAI_API_KEY", "ANTHROPIC_API_KEY"]);
});

test("each service that keeps state has a volume of its own, and the backup saves every volume that holds data", () => {
  const owners = new Map<string, string[]>();
  for (const [name, s] of Object.entries(services))
    for (const v of (s as { volumes?: string[] }).volumes ?? []) {
      const volume = v.split(":")[0] as string;
      if (volume.startsWith(".")) continue;
      owners.set(volume, [...(owners.get(volume) ?? []), name]);
    }
  for (const [volume, names] of owners)
    expect(names, `${volume} is shared by ${names.join(", ")}`).toHaveLength(1);
  // A page that keeps nothing gets no volume.
  for (const page of [
    "knowledge",
    "catch-up",
    "plan-first",
    "group-room",
    "fleet",
  ])
    expect((services[page] as { volumes?: string[] }).volumes).toBeUndefined();
  const backup = read(join(dir, "backup.sh"));
  expect(backup).toContain("pg_dump");
  for (const volume of owners.keys())
    if (!["postgres-data", "caddy-data", "caddy-config"].includes(volume))
      expect(backup, `backup.sh doesn't save ${volume}`).toContain(volume);
});

test("a service reached over the private network's plain http has its http switch on, and only there", () => {
  for (const name of workspaces) {
    const main = read(join(root, "baobab", name, "src/main.ts"));
    const env = serviceFor(name)?.[1].environment ?? {};
    const switches = [...new Set(main.match(/[A-Z_]+_ALLOW_HTTP/g) ?? [])];
    if (String(env.OPENBOT_URL ?? "").startsWith("http://"))
      for (const s of switches) expect(env[s], `${name} ${s}`).toBe("1");
  }
});

test("every setting the compose file reads is explained in .env.example", () => {
  const example = read(join(dir, ".env.example"));
  const documented = new Set(
    [...example.matchAll(/^([A-Z0-9_]+)=/gm)].map((m) => m[1]),
  );
  const used = new Set(
    [
      ...read(join(dir, "docker-compose.yml")).matchAll(/\$\{([A-Z0-9_]+)/g),
    ].map((m) => m[1] as string),
  );
  // Set by build.sh from backend-images.env, not by hand.
  used.delete("OPENBOT_BACKEND_TAG");
  for (const name of used)
    expect(documented, `${name} isn't in .env.example`).toContain(name);
});

/**
 * Each Caddy site's address and where it sends requests, read line by line: a site opens with a line
 * ending in "{" (its address before it), and closes with a line that is only "}". The global options
 * block, a bare "{", has no address.
 */
function caddySites(caddy: string): Map<string, string> {
  const sites = new Map<string, string>();
  let site: string | undefined;
  for (const raw of caddy.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line === "}") site = undefined;
    else if (line.endsWith("{")) site = line.slice(0, -1).trim() || undefined;
    else if (site && line.startsWith("reverse_proxy "))
      sites.set(site, line.split(/\s+/)[1] as string);
  }
  return sites;
}

/** The address each service is meant to be reached at. */
const ADDRESSES: Record<string, string> = {
  openbot: "{$DOMAIN}",
  fleet: "fleet.{$DOMAIN}",
  knowledge: "knowledge.{$DOMAIN}",
  "catch-up": "catchup.{$DOMAIN}",
  "plan-first": "planfirst.{$DOMAIN}",
  "group-room": "room.{$DOMAIN}",
  media: "media.{$DOMAIN}",
  "evals-scores": "scores.{$DOMAIN}",
};

test("ports don't collide, each address reaches its own service, and only Caddy is open to the internet", () => {
  const sites = caddySites(read(join(dir, "Caddyfile")));
  const ports = new Map<string, string>();
  for (const [name, s] of Object.entries(services)) {
    const port = s.environment?.PORT;
    if (!port) continue;
    expect(
      ports.get(port),
      `${name} and ${ports.get(port)} share ${port}`,
    ).toBeUndefined();
    ports.set(port, name);
    expect(ADDRESSES[name], `no address planned for ${name}`).toBeDefined();
    expect(sites.get(ADDRESSES[name] as string), `${ADDRESSES[name]}`).toBe(
      `${name}:${port}`,
    );
  }
  expect(sites.get("{$DOMAIN}")).toBe("openbot:3001");
  // Every site the Caddyfile serves is one of these, so none is left pointing somewhere stale.
  expect([...sites.keys()].sort()).toEqual(Object.values(ADDRESSES).sort());
  for (const [name, s] of Object.entries(services))
    if (name !== "caddy")
      expect(s.ports, `${name} publishes a port`).toBeUndefined();
});

test("OpenBot is built at the server tag the checkout pins, and no .env reaches an image build", () => {
  expect(read(join(dir, "openbot.Dockerfile"))).toMatch(
    /FROM ghcr\.io\/copilotkit\/openbot:\$\{OPENBOT_BACKEND_TAG\}/,
  );
  expect(read(join(dir, "build.sh"))).toContain("backend-images.env");
  for (const ignore of [
    "openbot.Dockerfile.dockerignore",
    "services.Dockerfile.dockerignore",
  ]) {
    const lines = read(join(dir, ignore)).split("\n");
    expect(lines[lines.findIndex((l) => !l.startsWith("#") && l.trim())]).toBe(
      "*",
    );
    expect(lines).toContain("**/.env");
    expect(lines).toContain("**/.env.*");
  }
});
