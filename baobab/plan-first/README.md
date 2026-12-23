# Plan first

Make a Bot plan before it acts. A Bot in plan-first looks around without changing anything, posts a
numbered plan (each step, the app it uses, what it would change or send), and asks on its question
card: **Go ahead**, **Change it** or **Cancel**. It changes nothing until you choose Go ahead, then
follows the plan as agreed, and stops to ask again if it needs to do something the plan didn't say.

This is how Claude Code's plan mode works: read-only exploration, a plan, your approval, then the
work. As there, the plan step is kept by the Bot's instructions; OpenBot's approval cards remain the
hard stop on every write the Bot then makes (Settings → Approvals).

Two ways to use it:

- **Always, for one Bot.** The page lists the Bots you own, each with a **Plan first** switch.
  Turning it on writes the plan-first steps into the Bot's standing instructions, between two
  markers; turning it off takes out exactly that block and nothing else. It is written where the
  Bot reads its instructions: its INSTRUCTIONS.md if someone has edited that (Bot Admin), otherwise
  its description, or the starter Bot's own instructions, so it never moves a Bot from one to the
  other. Turning it off gives back the very same text, whitespace included.

  It leaves a Bot alone, and says why, when:
  - its instructions come from the deployment's package, or it keeps them on a screen of its own
    (the Chief of Staff);
  - its instructions are empty (OpenBot accepts no empty instructions, so plan-first couldn't come
    off again): write what it should do first;
  - they hold a damaged plan-first block (a marker missing or repeated), so no text between stray
    markers can be lost;
  - they changed between the switch reading them and writing (someone edited them meanwhile): the
    edit is kept, and you switch again if you still want to.

  Each Bot's ownership is checked on its own, so a Bot that can't be checked says so in its row and
  the others keep their switches.
- **For one request: `/plan-first`.** Install it from the page as your own skill, put it on the Bots
  you want it on (Skills in OpenBot), and type `/plan-first` with a request. The small-business
  package already has it on all its roles.

It reads and changes as one person, whoever made the API key it holds: only Bots they own.

## Run it

```sh
PLANFIRST_PASSWORD=$(openssl rand -base64 24) \
OPENBOT_URL=http://localhost:3001 \
OPENBOT_API_KEY=... \
bun run --filter @baobab/plan-first start
```

| Variable | Default | What it does |
| --- | --- | --- |
| `PLANFIRST_PASSWORD` | required | The page's password, at least 16 characters. The browser asks for it (any user name). |
| `OPENBOT_URL` | required | Where the page reaches OpenBot's API: `https://`, or `http://` on this machine. |
| `OPENBOT_API_KEY` | required | An API key made by the person whose Bots it lists (Settings → API keys). |
| `OPENBOT_ORGANIZATION` | `default` | Which organization, by id or slug. |
| `OPENBOT_PUBLIC_URL` | `OPENBOT_URL` | Where people open OpenBot, for the links to each Bot and the skill. Any path it's served under is kept. |
| `PLANFIRST_PUBLIC_URL` | none | Where people open this page, when a TLS proxy forwards to it from another address. |
| `PLANFIRST_ALLOW_HTTP` | none | `1` allows plain http to another host, on a private network you trust only. |
| `PORT` | `4650` | Where it listens. |
| `HOST` | `127.0.0.1` | Which address it listens on. Set `0.0.0.0` behind your TLS proxy. |

Serve it behind TLS. Every switch carries a token only the page hands out, and a switch from another
origin is refused.

Installing `/plan-first` never replaces a skill of that name someone else owns: it checks, and
checks again just before writing. OpenBot has no create-only-if-missing for skills, so a skill
someone else creates in the moment between those two checks is the one case it can't rule out.
