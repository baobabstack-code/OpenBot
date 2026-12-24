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

test("each service is given every setting it refuses to start without", () => {
  for (const name of workspaces) {
    const main = read(join(root, "baobab", name, "src/main.ts"));
    const required = [...main.matchAll(/required\("([A-Z0-9_]+)"\)/g)].map(
      (m) => m[1] as string,
    );
    const env = Object.keys(serviceFor(name)?.[1].environment ?? {});
    for (const setting of required)
      expect(env, `${name} needs ${setting}`).toContain(setting);
  }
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

test("ports don't collide, and every service that listens has an HTTPS address in the Caddyfile", () => {
  const caddy = read(join(dir, "Caddyfile"));
  const ports = new Map<string, string>();
  for (const [name, s] of Object.entries(services)) {
    const port = s.environment?.PORT;
    if (!port) continue;
    expect(
      ports.get(port),
      `${name} and ${ports.get(port)} share ${port}`,
    ).toBeUndefined();
    ports.set(port, name);
    expect(caddy, `no Caddy address for ${name}`).toContain(
      `reverse_proxy ${name}:${port}`,
    );
  }
  expect(caddy).toContain("reverse_proxy openbot:3001");
  // Only Caddy is reachable from outside.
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
