# Run Baobab Stack's OpenBot on one server

**Running other apps on the same server?** Use [coolify/README.md](coolify/README.md) instead: the same
OpenBot and services, with [Coolify](https://coolify.io) as the one front door for all your apps.

This folder runs everything on one Linux server with Docker:
- **OpenBot**, with the fork's own app (the nine role templates) and the small-business Bots;
- **all nine Baobab services**;
- **its own database**;
- **Caddy**, which gets and renews HTTPS certificates by itself.

**What it costs.** Only the server: a VPS with 8 GB of memory is about €5–9 a month. Contabo Cloud
VPS 4 is the cheapest; Hetzner CX33 is steadier. Everything else here can be free:
- a DuckDNS name instead of a domain;
- Gemini's free tier for the AI model;
- CopilotKit's and Langfuse's free plans.

Video generation is the one part with no free tier, so it stays off unless you pay a video provider.

**What you need on your computer:** an SSH client (built into Windows, macOS and Linux) and a web
browser.

## 1. Get the server

Buy a VPS with **Ubuntu 24.04**, at least **4 vCPU, 8 GB memory and 80 GB disk**. Note its public
IP address. Then, from your computer:

```sh
ssh root@<server-ip>
# Docker and its Compose plugin, from Docker's own script.
curl -fsSL https://get.docker.com | sh
# Only SSH and the web are open.
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443 && ufw --force enable
```

## 2. Give it a name

At [duckdns.org](https://www.duckdns.org), sign in, add a name (say `baobabteam`), and set its IP
to your server's. That gives you `baobabteam.duckdns.org`. Every name under it, such as
`fleet.baobabteam.duckdns.org`, points to the same server with nothing more to set up. A domain you
own works the same way: point it and `*.` at the server.

Check that the sub-names reach the server before going on. Each line should print your server's
IP:

```sh
nslookup baobabteam.duckdns.org
nslookup fleet.baobabteam.duckdns.org
```

DuckDNS answers every sub-name of a name it holds with that name's address, so there's nothing to
add. If `fleet.` doesn't resolve, Caddy can't get its certificate: add a record for each
sub-name (or a wildcard `*`) at your DNS provider.

From here on, `<DOMAIN>` means that name.

## 3. Make the free accounts

| For | Where | What you copy into `.env` |
| --- | --- | --- |
| Sign-in | [Google Cloud console](https://console.cloud.google.com/apis/credentials): Create credentials, OAuth client ID, Web application. Authorized redirect URI: `https://<DOMAIN>/api/auth/callback/google` | `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` |
| CopilotKit Intelligence (OpenBot needs it to start) | [CopilotKit](https://www.copilotkit.ai), free plan | `INTELLIGENCE_API_URL`, `INTELLIGENCE_GATEWAY_WS_URL`, `CPK_INTELLIGENCE_API_KEY` |
| The AI model | [Google AI Studio](https://aistudio.google.com/apikey), "Create API key" (free tier) | Pasted into OpenBot in step 5, and into `PAGES_MODEL_API_KEY` (and `MEDIA_GOOGLE_API_KEY` for speech) |
| Evals and the fleet page | [Langfuse Cloud](https://cloud.langfuse.com), a project's API keys (free plan) | `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` |

On Gemini's free tier, Google may use what you send it to improve its products, and its limits are
lower. A paid key removes both.

## 4. Phase 1: OpenBot

On the server:

```sh
git clone https://github.com/baobabstack-code/OpenBot.git /opt/openbot
cd /opt/openbot/deploy/baobab
cp .env.example .env
chmod 600 .env    # it holds every secret: readable by you only
nano .env    # fill in the Phase 1 part; secrets with: openssl rand -base64 32
./build.sh   # builds the two images; the first time takes a while
docker compose up -d
docker compose logs -f openbot    # Ctrl+C to stop watching
```

Then open `https://<DOMAIN>` and sign in with Google as one of `INITIAL_ADMIN_EMAILS`.

**Check, before going on:**
- [ ] The page loads over HTTPS, and sign-in works.
- [ ] **Settings → AI providers → Your AI → Google Gemini**: paste your AI Studio key. The same list
      offers Grok, OpenRouter, any OpenAI-compatible endpoint and more (`OPENBOT_PERSONAL_AI=keys`).
- [ ] **Settings → Setup** shows Intelligence and the AI model as Ready.
- [ ] **Bots → Templates** lists the nine small-business roles (Estimator, Lead Finder and the rest).
- [ ] A Bot made from a template answers a message.

If the server won't start, `docker compose logs openbot` says why in one line, naming the setting
to fix.

## 5. Phase 2: the Baobab services

1. In OpenBot, **Settings → API keys**: make a key for the person the services act as (usually
   you). Put it in `.env` as `OPENBOT_API_KEY`.
2. Fill in the Phase 2 part of `.env`: the page passwords, the Gemini key for the pages, Langfuse,
   and the MCP keys.
3. Start them:

   ```sh
   docker compose --profile baobab --profile evals --profile media up -d
   docker compose ps    # each should say "Up"
   ```

   Leave out `--profile evals` if you skipped Langfuse, and `--profile media` if you set neither a
   speech nor a video model.
4. In OpenBot, as admin, **Add custom MCP** twice, and give the tools to the Bots that should have
   them:
   - `https://scores.<DOMAIN>/mcp` with `EVALS_SCORES_KEY` (the "how am I scoring?" tool);
   - `https://media.<DOMAIN>/mcp` with `MEDIA_KEY` (spoken audio, and video if you pay for it).
     On each Bot's Connectors, set `generate_video` to **Ask first**.

**Check:**
- [ ] Each page opens and asks for its password:
  - `https://fleet.<DOMAIN>` (with the `evals` profile only)
  - `https://knowledge.<DOMAIN>`
  - `https://catchup.<DOMAIN>`
  - `https://planfirst.<DOMAIN>`
  - `https://room.<DOMAIN>`
- [ ] Catch-up writes a summary, and the group room picks a Bot. Both use the Gemini key.
- [ ] With `evals`: a Bot asked "how am I scoring?" answers. With `media`: one asked to read
  something aloud returns a `media.` link that plays.
- [ ] A new Bot proposes its standing work (first-plan), and `docker compose logs first-plan`
  shows it found the Bot.

These services were tested against a copy of OpenBot's API, not yet against a running OpenBot.
This is the first time they meet one, so check each, and `docker compose logs <service>` says what
went wrong.

## Running it

| Task | Command (in `/opt/openbot/deploy/baobab`) |
| --- | --- |
| Update to the latest code | `git pull && ./build.sh && docker compose --profile baobab --profile evals --profile media up -d` |
| See what's running | `docker compose ps` |
| Read a service's log | `docker compose logs --tail 100 <service>` |
| Restart one | `docker compose restart <service>` |
| Back up | `./backup.sh` (and daily from cron, as its first lines show) |
| Stop everything | `docker compose --profile baobab --profile evals --profile media down` (data stays in its volumes) |

**Backups.** `backup.sh` saves one dated set to `backups/`, keeping 14 sets:
- OpenBot's database;
- the Bots' workspace;
- the first-plan and evals-sync state;
- the media.

While it saves, it pauses the two workers that keep state, so their state matches the database. It
runs one at a time, and only a set that finished whole gets its dated name. Copy `backups/` off the
server now and then. A backup on the same disk is gone with the disk, and one server means no spare
if it fails.

To restore a set, stop everything first, so nothing writes to the database or the volumes while
they're replaced:

```sh
set=backups/<the set's folder>
docker compose --profile baobab --profile evals --profile media stop
docker compose up -d postgres            # only the database
docker compose exec -T postgres pg_restore -U openbot -d openbot --clean --if-exists < "$set/openbot.dump"
for v in openbot-workspace first-plan-state evals-sync-state media-data; do
  [ -f "$set/$v.tar.gz" ] || continue
  docker volume create "baobab_$v" >/dev/null
  docker run --rm -v "baobab_$v":/data -v "$PWD/$set":/in:ro alpine \
    sh -c 'rm -rf /data/* /data/..?* /data/.[!.]* 2>/dev/null; tar -xzf "/in/'"$v"'.tar.gz" -C /data'
done
docker compose --profile baobab --profile evals --profile media up -d
```

On a new server, follow steps 1 to 4 first, through `./build.sh`, then restore before signing in.

**A newer OpenBot.** The server image is pinned in `backend-images.env` at the repository root. When
the fork moves to a newer one, `./build.sh` builds the app against it. Then run the Phase 1 checks
again.

## How it fits together

```text
internet ──443──▶ Caddy ─┬─▶ openbot:3001   (<DOMAIN>: the app and its API)
                         ├─▶ fleet, knowledge, catch-up, plan-first, group-room (their sub-names)
                         └─▶ media, evals-scores (MCP, and media's links)
openbot ◀── postgres (database, a volume)
Baobab services ──http──▶ openbot:3001 over the private Docker network (never leaves the server)
```

- `openbot.Dockerfile` builds the fork's app in a first stage, then adds it to CopilotKit's
  published image at the pinned tag (`APP_DIST_DIR`), with the small-business package
  (`TENANT_PACKAGE_DIR`).
- `services.Dockerfile` is one image for all nine services, each started with its own command.
- Each container is given only its own settings from `.env`. Only Caddy is reachable from outside.
- `tests/baobab-deploy.test.ts` keeps these files in step with the code:
  - every service runs, with every setting it requires;
  - ports don't collide, and each has an address;
  - every setting is documented in `.env.example`.
