# First plan

When you get a new Bot, it plans its own work before you ask it for anything. This worker notices
each new Bot you own, opens a conversation with it, and asks it to propose two to four standing
jobs it could do without being asked (routines on a schedule, or things to watch and tell you
about), each with what, when, where it posts and why. The Bot asks which ones to set up, and sets up
only the ones you say yes to.

The ask is an ordinary message from you, sent through OpenBot's public API, so every Bot answers it
the same way, built in or connected over AG-UI. It says it was sent by this worker. The Bot makes
nothing on its own: a routine runs as you, with your accounts, so it waits for your choice.

## Who gets asked

A Bot is asked once, when all of these hold:

- you own it now (as the fleet page decides: your role on it is owner, hidden Bots included);
- it was made after the worker first ran, so starting the worker doesn't message every Bot you
  already have;
- it has no routine or proactive check yet.

It reads as one person, whoever made the API key it holds.

## Run it

```sh
OPENBOT_URL=http://localhost:3001 \
OPENBOT_API_KEY=... \
bun run --filter @baobab/first-plan start
```

Add `--once` (`bun baobab/first-plan/src/main.ts --once`) for one pass; it exits 1 if a Bot couldn't
be asked.

| Variable | Default | What it does |
| --- | --- | --- |
| `OPENBOT_URL` | required | Where the worker reaches OpenBot's API. |
| `OPENBOT_API_KEY` | required | An API key made by the person whose Bots it watches (Settings → API keys). |
| `OPENBOT_ORGANIZATION` | `default` | Which organization, by id or slug. |
| `FIRST_PLAN_INTERVAL_SECONDS` | `120` | Time between looks for new Bots. |
| `FIRST_PLAN_STATE_FILE` | `first-plan-state.json` | When it first ran and which Bots it has asked. Keep it between restarts. One worker per file. |

## Sent once

The conversation is recorded the moment it's made, so a message that fails to send is sent again in
that same conversation on the next look. Both writes carry idempotency keys derived from the Bot,
so a retry never makes a second conversation or a second message. A worker whose state file is lost
starts again from that moment, so it asks no Bot that already exists.

## Asking again

Any of the small-business Bots can plan again whenever you like: type `/plan-my-work`, or ask it to
plan its work. The skill is in `examples/small-business/skills.yaml`.
