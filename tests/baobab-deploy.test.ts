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

// ---- The same deployment under Coolify (deploy/baobab/coolify) ---------------------------------

const coolifyDir = join(dir, "coolify");
const coolifyFiles = [
  "openbot.compose.yml",
  "services.compose.yml",
  "evals.compose.yml",
  "media.compose.yml",
];
type CoolifyService = Service & {
  mem_limit?: string;
  build?: {
    context: string;
    dockerfile: string;
    args?: Record<string, string>;
  };
  volumes?: string[];
};
const coolify = coolifyFiles.map((file) => ({
  file,
  text: read(join(coolifyDir, file)),
  services: (
    parse(read(join(coolifyDir, file)), { merge: true }) as {
      services: Record<string, CoolifyService>;
    }
  ).services,
}));
const coolifyReadme = read(join(coolifyDir, "README.md"));

test("under Coolify, every Baobab service runs in exactly one resource, with every setting it requires", () => {
  for (const name of workspaces) {
    const found = coolify.flatMap(({ file, services: s }) =>
      Object.entries(s)
        .filter(
          ([, svc]) =>
            svc.command?.join(" ") === `bun baobab/${name}/src/main.ts`,
        )
        .map(([, svc]) => ({ file, svc })),
    );
    expect(found, `baobab/${name} in the Coolify files`).toHaveLength(1);
    const envMap = found[0]?.svc.environment ?? {};
    const env = Object.keys(envMap);
    for (const anyOf of requirements(
      read(join(root, "baobab", name, "src/main.ts")),
    )) {
      const given = anyOf.filter((setting) => env.includes(setting));
      expect(
        given.length,
        `${name} needs one of ${anyOf.join(", ")}`,
      ).toBeGreaterThan(0);
      // Given as a value Coolify can't deploy without: never empty, and every ${…} in it required
      // (:?) or with a default, so a service can't start with an empty secret.
      for (const setting of given) {
        const value = String(envMap[setting] ?? "");
        expect(value, `${name} ${setting} is empty`).not.toBe("");
        for (const ref of value.matchAll(/\$\{([A-Z0-9_]+)([^}]*)\}/g))
          expect(
            /^:\?|^:-.+/.test(ref[2] as string),
            `${name} ${setting} lets ${ref[1]} be empty`,
          ).toBe(true);
      }
    }
    // Each resource has its own network, so the services reach OpenBot at its public address.
    const url = found[0]?.svc.environment?.OPENBOT_URL;
    if (url) expect(url).toStartWith("https://");
  }
});

test("under Coolify, nothing publishes a port, every container has a memory limit, and OpenBot builds at the pinned tag", () => {
  const pinned = read(join(root, "backend-images.env")).match(
    /^OPENBOT_BACKEND_TAG=(.+)$/m,
  )?.[1];
  for (const { file, services: s } of coolify) {
    expect(s.caddy, `${file} runs its own Caddy`).toBeUndefined();
    for (const [name, svc] of Object.entries(s)) {
      expect(svc.ports, `${file} ${name} publishes a port`).toBeUndefined();
      expect(
        svc.mem_limit,
        `${file} ${name} has no memory limit`,
      ).toBeDefined();
      const extra = svc as {
        logging?: { options?: Record<string, string> };
        labels?: Record<string, string>;
      };
      expect(
        extra.logging?.options?.["max-size"],
        `${file} ${name} keeps its logs without limit`,
      ).toBeDefined();
      expect(
        extra.labels?.["baobab.openbot.part"],
        `${file} ${name} has no baobab.openbot.part label`,
      ).toBe(name);
      // Coolify's proxy reaches a service over its network, not its loopback.
      if (svc.environment?.PORT)
        expect(svc.environment.HOST, `${file} ${name} HOST`).toBe("0.0.0.0");
      if (svc.build) {
        expect(svc.build.context).toBe(".");
        expect(read(join(root, svc.build.dockerfile)).length).toBeGreaterThan(
          0,
        );
      }
    }
  }
  const openbot = coolify[0]?.services.openbot;
  expect(openbot?.build?.args?.OPENBOT_BACKEND_TAG).toBe(pinned);
});

test("the Coolify runbook gives each service the domain and port its file serves, and names every required setting", () => {
  for (const { services: s } of coolify)
    for (const [name, svc] of Object.entries(s)) {
      const port = svc.environment?.PORT;
      if (!port) continue;
      const host = (ADDRESSES[name] as string).replace("{$DOMAIN}", "<DOMAIN>");
      expect(coolifyReadme, `${name}'s domain`).toContain(
        `https://${host}:${port}`,
      );
    }
  expect(coolifyReadme).toContain("https://<DOMAIN>:3001");
  for (const { text } of coolify)
    for (const m of text
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n")
      .matchAll(/\$\{([A-Z0-9_]+):\?\}/g))
      expect(coolifyReadme, `${m[1]} isn't in the runbook`).toContain(
        m[1] as string,
      );
});

test("the backup finds only OpenBot's own containers and volumes, by labels every deployment gives them, and saves each", () => {
  const backup = read(join(dir, "backup.sh"));
  expect(backup).toContain("label=baobab.openbot.part=$1");
  expect(backup).toContain("label=baobab.openbot.volume=$volume");
  expect(backup).not.toContain("com.docker.compose");
  expect(backup).not.toContain("baobab_");
  type Labelled = { labels?: Record<string, string> };
  const plain = parse(read(join(dir, "docker-compose.yml")), {
    merge: true,
  }) as {
    services: Record<string, Labelled>;
    volumes: Record<string, Labelled | null>;
  };
  // Each part it reads or pauses is labelled in both deployments.
  for (const p of ["postgres", "first-plan", "evals-sync", "media"]) {
    expect(
      plain.services[p]?.labels?.["baobab.openbot.part"],
      `plain ${p}`,
    ).toBe(p);
    expect(
      coolify.some(
        ({ services: s }) =>
          (s[p] as Labelled | undefined)?.labels?.["baobab.openbot.part"] === p,
      ),
      `coolify ${p}`,
    ).toBe(true);
  }
  // And so is each volume, which it saves (the database is dumped instead).
  for (const volume of [
    "postgres-data",
    "openbot-workspace",
    "first-plan-state",
    "evals-sync-state",
    "media-data",
  ]) {
    expect(
      plain.volumes[volume]?.labels?.["baobab.openbot.volume"],
      `plain ${volume}`,
    ).toBe(volume);
    expect(
      coolify.some(({ text }) =>
        text.includes(
          `${volume}:\n    labels:\n      baobab.openbot.volume: ${volume}`,
        ),
      ),
      `coolify ${volume} isn't labelled`,
    ).toBe(true);
    if (volume !== "postgres-data")
      expect(backup, `backup.sh doesn't save ${volume}`).toContain(volume);
  }
});

test("OpenBot lets each person connect an AI from the full list of providers, never at a private address, in both deployments", () => {
  // Without OPENBOT_PERSONAL_AI a team OpenBot's AI comes from its configuration, and the only way
  // to give it one is Admin, Vault's OpenAI or Anthropic key: no Gemini, OpenRouter or the rest.
  const coolifyOpenbot = coolify[0]?.services.openbot;
  for (const [where, env] of [
    ["docker-compose.yml", services.openbot?.environment],
    ["coolify/openbot.compose.yml", coolifyOpenbot?.environment],
  ] as const) {
    expect(env?.OPENBOT_PERSONAL_AI, where).toMatch(
      /^\$\{OPENBOT_PERSONAL_AI:-keys\}$/,
    );
    // Any person may name an OpenAI-compatible address, so none may be one only the server reaches.
    expect(env?.REFUSE_PRIVATE_ADDRESSES, where).toBe("on");
  }
});
