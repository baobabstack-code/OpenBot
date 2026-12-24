# Run Baobab Stack's OpenBot under Coolify

On a server that runs many apps, [Coolify](https://coolify.io) is the one front door: it gives each
app its domain and HTTPS, and deploys from Git. OpenBot goes in as four Coolify resources, built from
this repository, one file each:

| Resource | File | What it is | When |
| --- | --- | --- | --- |
| OpenBot | `openbot.compose.yml` | OpenBot (with the fork's app and the small-business Bots) and its database | First |
| Baobab services | `services.compose.yml` | The knowledge, catch-up, plan-first and group-room pages, and first-plan | Once you have an OpenBot API key |
| Evals | `evals.compose.yml` | evals-sync, the scores tool and the fleet page | Optional, needs Langfuse |
| Media | `media.compose.yml` | Spoken audio (and video) for Bots | Optional, needs a speech model |

This replaces the Caddy setup in `../README.md`: Coolify's proxy takes ports 80 and 443, so don't
start that one on the same server. The images, settings and services are the same.

Coolify's screens change between versions. Where a button's name differs from what's written here,
look for the same idea nearby.

## Before you start

- A server with Coolify installed, with its admin account made **by the installer**, so nobody can
  claim it first. Coolify opens a sign-up page on port 8000, and whoever reaches it first becomes the
  server's admin, with full control. Its docs offer a way round that: give the installer the admin
  account, and the sign-up page stays closed. As root (the leading space keeps the password out of
  your shell history):

  ```sh
   export ROOT_USERNAME=admin ROOT_USER_EMAIL=you@example.com ROOT_USER_PASSWORD='<a long password>'
  curl -fsSL https://cdn.coollabs.io/coolify/install.sh | bash
  ```

  Then sign in at `http://<server-ip>:8000` with that email and password. If you've already
  installed without it, create the admin account at that address **now**, before anything else.
  Then copy `/data/coolify/source/.env` (Coolify's own keys) into your password manager.
- Your name (a DuckDNS name works; its sub-names reach the server too), and the free accounts from
  `../README.md` step 3: Google OAuth client, CopilotKit Intelligence, a Gemini key, and optionally
  Langfuse.
- The secrets. Make them once and keep them in your password manager; each is pasted into Coolify
  below:

  ```sh
  echo POSTGRES_PASSWORD=$(openssl rand -hex 24)
  echo BETTER_AUTH_SECRET=$(openssl rand -base64 32)
  echo KEY_ENCRYPTION_KEY=$(openssl rand -base64 32)
  for p in KNOWLEDGE CATCHUP PLANFIRST GROUP_ROOM FLEET; do echo ${p}_PASSWORD=$(openssl rand -hex 12); done
  for k in EVALS_SCORES_KEY MEDIA_KEY; do echo $k=$(openssl rand -hex 24); done
  ```

  Never change `KEY_ENCRYPTION_KEY` once OpenBot has started: it encrypts the keys OpenBot stores.

## 1. Give Coolify's dashboard its own address

In Coolify, **Settings**: set the instance's domain to `https://coolify.<DOMAIN>` and save. Open it
over HTTPS and sign in. Once that works (not before: you could lock yourself out), the
dashboard's direct ports 8000, 6001 and 6002 can be closed. Coolify's firewall docs give the
override for that.

## 2. OpenBot

1. **Projects → New** (call it Baobab), then **+ New resource → Public repository**:
   - Repository: `https://github.com/baobabstack-code/OpenBot`, branch `main`.
   - Build pack: **Docker Compose**.
   - Base Directory: `/`
   - Docker Compose Location: `/deploy/baobab/coolify/openbot.compose.yml`
2. **Environment variables.** Coolify lists every variable the file uses; the required ones
   (`${…:?}`) block the deploy until filled:
   `DOMAIN` (your name, without https://), `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`,
   `KEY_ENCRYPTION_KEY`, `INITIAL_ADMIN_EMAILS`, `GOOGLE_OAUTH_CLIENT_ID`,
   `GOOGLE_OAUTH_CLIENT_SECRET`, `INTELLIGENCE_API_URL`, `INTELLIGENCE_GATEWAY_WS_URL`,
   `CPK_INTELLIGENCE_API_KEY`. Leave `OPENBOT_OPENAI_API_KEY` empty.
3. **Domains.** For the **openbot** service: `https://<DOMAIN>:3001` (the port is OpenBot's inside
   the container; people use plain `https://<DOMAIN>`). The postgres service gets no domain.
4. **Deploy.** The first build takes a while (it builds the fork's app, then pulls CopilotKit's
   image). Follow it in the deployment log.
5. Open `https://<DOMAIN>`, sign in with Google as one of `INITIAL_ADMIN_EMAILS`, and do the
   Phase 1 checks in `../README.md` step 4: paste your Gemini key in **Settings → AI providers →
   Your AI → Google Gemini** (or any other provider on that list), check **Settings → Setup**, and the nine templates on **Bots → Templates**.

The Google OAuth client's redirect URI is `https://<DOMAIN>/api/auth/callback/google`.

## 3. The Baobab services

1. In OpenBot, **Settings → API keys**: make a key for the person the services act as.
2. **+ New resource → Public repository**, same repository and branch, Docker Compose, Base
   Directory `/`, Docker Compose Location `/deploy/baobab/coolify/services.compose.yml`.
3. Variables: `DOMAIN`, `OPENBOT_API_KEY`, the four page passwords (`KNOWLEDGE_PASSWORD`,
   `CATCHUP_PASSWORD`, `PLANFIRST_PASSWORD`, `GROUP_ROOM_PASSWORD`), and `PAGES_MODEL_API_KEY` (your
   Gemini key; catch-up and the group room write with it).
4. Domains: knowledge `https://knowledge.<DOMAIN>:4630`, catch-up `https://catchup.<DOMAIN>:4640`,
   plan-first `https://planfirst.<DOMAIN>:4650`, group-room `https://room.<DOMAIN>:4651`.
   first-plan gets none.
5. Deploy, then open each page: it asks for its password (any user name).

**Evals** (`evals.compose.yml`), when you have Langfuse: variables `DOMAIN`, `OPENBOT_API_KEY`,
`LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `EVALS_SCORES_KEY`, `EVALS_SCORES_BOTS`
(`estimator=Estimator,…`), `FLEET_PASSWORD`; domains fleet `https://fleet.<DOMAIN>:4620` and
evals-scores `https://scores.<DOMAIN>:4610`.

**Media** (`media.compose.yml`): variables `DOMAIN`, `MEDIA_KEY`, `MEDIA_SPEECH_MODEL` (for Gemini,
`google:<a TTS model your key lists>`) and `MEDIA_GOOGLE_API_KEY`; domain media
`https://media.<DOMAIN>:4660`.

Then, in OpenBot as admin, **Add custom MCP** for `https://scores.<DOMAIN>/mcp` (key
`EVALS_SCORES_KEY`) and `https://media.<DOMAIN>/mcp` (key `MEDIA_KEY`), and give the tools to Bots.
Set `generate_video` to **Ask first**.

## Memory

Every container has a memory limit, so OpenBot can't starve your other apps: OpenBot 6 GB (its
server, engine and the Bots' browser), its database 1 GB, each page or worker 256 MB, media 512 MB.
On a 12 GB server that leaves about 3–4 GB for Coolify and your other apps. If Bots that browse a lot
get stopped (Coolify shows the container restarting, "OOM"), raise `mem_limit` for openbot in
`openbot.compose.yml` if the server has room.

## Backups and updates

- **Updates:** Coolify redeploys from `main` when you press Deploy (or automatically, if you turn
  that on for the resource).
- **Backups:** clone the repository once on the server and run its `backup.sh` daily from cron:

  ```sh
  git clone https://github.com/baobabstack-code/OpenBot.git /opt/openbot
  crontab -e    # then add this line:
  0 3 * * * cd /opt/openbot/deploy/baobab && mkdir -p backups && ./backup.sh >> backups/backup.log 2>&1
  ```

  It finds OpenBot's containers and volumes by the `baobab.openbot.*` labels these files give them,
  so it works under Coolify and never touches another app. While it saves, it pauses first-plan,
  evals-sync and media, and if a deploy starts one again before it's done, it keeps nothing and says
  so. Copy `backups/` off the server. A Contabo snapshot before each big update is a second safety
  net.
- **Restore** a set, under Coolify:
  1. In Coolify, **stop** the Baobab services, Evals and Media resources, and in the OpenBot
     resource stop the **openbot** service, leaving only its **postgres** running.
  2. On the server, from `/opt/openbot/deploy/baobab`:

     ```sh
     set=backups/<the set's folder>
     pg=$(docker ps -q --filter label=baobab.openbot.part=postgres)
     docker exec -i "$pg" pg_restore -U openbot -d openbot --clean --if-exists < "$set/openbot.dump"
     for v in openbot-workspace first-plan-state evals-sync-state media-data; do
       [ -f "$set/$v.tar.gz" ] || continue
       name=$(docker volume ls -q --filter label=baobab.openbot.volume=$v)
       [ -n "$name" ] || { echo "no volume for $v yet: deploy its resource once, then stop it"; continue; }
       docker run --rm -v "$name":/data -v "$PWD/$set":/in:ro alpine \
         sh -c 'rm -rf /data/* /data/..?* /data/.[!.]* 2>/dev/null; tar -xzf "/in/'"$v"'.tar.gz" -C /data'
     done
     ```

  3. In Coolify, start OpenBot, then the other resources.

  On a new server: install Coolify, deploy each resource once (that makes its volumes), stop them,
  then restore as above.
