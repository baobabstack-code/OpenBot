# Knowledge

One page that reads like a handbook: everything your Bots know about you and your work, and how
they do their jobs, with a way to correct anything that's wrong.

| Section | What's in it |
| --- | --- |
| **Waiting for you** | Facts a Bot noticed while working, or read in from one of your apps. No Bot recalls one until you accept it. |
| **What all your Bots know** | About you, your work and your business: what you wrote, and what you accepted. Every Bot of yours recalls these. Paused ones are marked. |
| **What one Bot has learned** | Facts a Bot picked up while working, by Bot. Only that Bot recalls them. |
| **How your Bots do their jobs** | The skills your Bots follow: yours and your organization's, which Bots use each, and its steps. Each links to change it in OpenBot. |

Search narrows facts and skills alike.

**Change anything, right there.** Each fact has **Correct** (new words), **Accept** (for one waiting
for you), **Pause** or **Resume**, and **Forget**, which asks once more because it can't be undone.
Every change goes into OpenBot's Memory as you, so every Bot recalls the corrected version from its
next message. The facts and skills are OpenBot's own; this page holds nothing.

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
| `PORT` | `4630` | Where it listens. |
| `HOST` | `127.0.0.1` | Which address it listens on. Set `0.0.0.0` behind your TLS proxy. |

## Safety

- **Behind TLS and a password.** The password crosses the network with every request.
- **No forged changes.** The browser sends the password with every request, so a page on another
  site could try to post a change. Every form carries a token only this page hands out, and a post
  from another origin, or without the token, is refused.
- **Nothing runs from a fact.** The page has no script, every fact is escaped, and it is served
  with a content security policy that loads nothing from elsewhere, posts only to itself and can't
  be framed.
