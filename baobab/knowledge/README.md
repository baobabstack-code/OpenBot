# Knowledge

One page that reads like a handbook: everything your Bots know about you and your work, and how
they do their jobs, with a way to correct anything that's wrong.

| Section | What's in it |
| --- | --- |
| **Waiting for you** | Facts a Bot noticed while working, or read in from one of your apps. No Bot recalls one until you accept it. A paused one can be resumed. |
| **What all your Bots know** | About you, your work and your business: what you wrote, and what you accepted. Every Bot of yours recalls these. Paused ones are marked. |
| **What one Bot has learned** | Facts a Bot picked up while working, by Bot. Only that Bot recalls them. |
| **Kept in OpenBot's memory service** | Facts the memory backend holds for you with no record of which Bot formed them. They can be corrected or forgotten, not paused. |
| **How your Bots do their jobs** | The skills your Bots follow: yours, your organization's, and ones shared with a team you're in, which Bots use each, and its steps. Yours link to their page in OpenBot; the organization's link to Admin for an admin. |

Each fact says where it came from in OpenBot's own words, and who recalls it: a fact one Bot
formed says only that Bot recalls it, and the line after a change says the same.

Search narrows facts and skills alike.

**Change anything, right there.** Each fact has **Correct** (new words, up to OpenBot's 6,000
characters), **Accept** (for one waiting for you), **Pause** or **Resume** (except the memory
service's), and **Forget**, which asks once more because it can't be undone. Every change goes into
OpenBot's Memory as you, so the Bots that recall it use the corrected version from their next
message. The facts and skills are OpenBot's own; this page holds nothing.

- **No lost corrections.** A correction made on an older copy of a fact (another tab changed it
  first) isn't saved over the newer one; the page says so and shows it as it is now.
- **Sent twice, done once.** Each form carries its own id, so a double click or a resubmitted form
  is the same change. A fact already forgotten counts as forgotten.
- **Failures are logged** for whoever runs the page, with the operation and OpenBot's answer; the
  person is told only that the change didn't go through.

It reads as one person, whoever made the API key it holds: their own memories, which only they may
read. Where OpenBot doesn't offer Memory (the personal edition, for now), the page says so and still
shows the skills.

## Run it

```sh
KNOWLEDGE_PASSWORD=$(openssl rand -base64 24) \
OPENBOT_URL=http://localhost:3001 \
OPENBOT_API_KEY=... \
OPENBOT_PUBLIC_URL=https://openbot.example.com \
bun run --filter @baobab/knowledge start
```

| Variable | Default | What it does |
| --- | --- | --- |
| `KNOWLEDGE_PASSWORD` | required | The page's password, at least 16 characters. The browser asks for it (any user name). |
| `OPENBOT_URL` | required | Where the page reaches OpenBot's API: `https://`, or `http://` on this machine. |
| `KNOWLEDGE_ALLOW_HTTP` | none | `1` allows plain http to another host, on a private network you trust only. |
| `OPENBOT_API_KEY` | required | An API key made by the person whose knowledge it shows (Settings → API keys). |
| `OPENBOT_ORGANIZATION` | `default` | Which organization, by id or slug. |
| `OPENBOT_PUBLIC_URL` | none | Where people open OpenBot, for the links to change a skill. |
| `KNOWLEDGE_PUBLIC_URL` | none | Where people open this page, when a TLS proxy forwards to it from another address (`https://knowledge.example.com`). Changes are accepted only from this origin; without it, from the address the request arrived at. |
| `PORT` | `4630` | Where it listens. |
| `HOST` | `127.0.0.1` | Which address it listens on. Set `0.0.0.0` behind your TLS proxy. |

## Safety

- **Behind TLS and a password.** The password crosses the network with every request.
- **No forged changes.** The browser sends the password with every request, so a page on another
  site could try to post a change. Every form carries a token only this page hands out, and a post
  from another origin, or without the token, is refused. Behind a TLS proxy, set
  `KNOWLEDGE_PUBLIC_URL` so the page's own origin is its public address.
- **Any password.** The password is compared as the bytes the browser sends (UTF-8), so it may use
  letters beyond English.
- **Nothing runs from a fact.** The page has no script, every fact is escaped, and it is served
  with a content security policy that loads nothing from elsewhere, posts only to itself and can't
  be framed.
