# First plan

When you get a new Bot, it plans its own work before you ask it for anything. This worker notices
each new Bot you own, opens a conversation with it, and asks it to propose two to four standing
jobs it could do without being asked (routines on a schedule, or things to watch and tell you
about), each with what, when, where it posts and why. The Bot asks which ones to set up, and sets up
only the ones you say yes to.

The ask is an ordinary message from you, sent through OpenBot's public API, so every Bot answers it
the same way, built in or connected over AG-UI. It says it was sent by this worker.

**Nothing runs before you choose.** The message asks the Bot to propose and wait. In case a Bot sets
something up anyway, the worker watches the planning conversation until you answer: any routine,
goal or proactive check the Bot made there after the ask and before your answer is switched off
(paused, not deleted; switch it back on from its page if you want it). What it sets up after your
answer is left alone. For the first 15 minutes after the ask (OpenBot's shortest routine interval)
it looks every 15 seconds, so anything set up early is switched off within seconds. OpenBot can't
withhold a Bot's tools for one conversation, so this can't be made instant. The watch ends at your
first answer, or after 7 days.

## Who gets asked

A Bot is asked once, when all of these hold:

- you own it now (as the fleet page decides: your role on it is owner, hidden Bots included);
- it was made after the worker first ran, so starting the worker doesn't message every Bot you
  already have;
- nothing starts it on its own yet: no routine, goal, proactive check, goal trigger or event
  wake-up, set up by anyone (read from Bot Admin's list where OpenBot offers Bot Admin, and from
  your own routines, goals and checks where it doesn't). This is checked again just before the
  message goes.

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
| `OPENBOT_URL` | required | Where the worker reaches OpenBot's API: `https://`, or `http://` on this machine (`localhost`, `127.0.0.1`). The key travels with every request, so plain http elsewhere is refused. |
| `FIRST_PLAN_ALLOW_HTTP` | none | `1` allows plain http to another host. Only on a private network you trust, such as two containers on one Compose network. |
| `OPENBOT_API_KEY` | required | An API key made by the person whose Bots it watches (Settings → API keys). |
| `OPENBOT_ORGANIZATION` | `default` | Which organization, by id or slug. |
| `FIRST_PLAN_INTERVAL_SECONDS` | `120` | Time between looks for new Bots. |
| `FIRST_PLAN_STATE_FILE` | `first-plan-state.json` | When it first ran and which Bots it has asked. Keep it between restarts. One worker per file. |

## Sent once

- **Each step is saved as it happens.** The conversation is written to the state file the moment
  it's made, before the message is sent, so a send that fails is retried in that same conversation.
- **No duplicates.** Both writes carry idempotency keys derived from the Bot, at most 128
  characters whatever its id. The message has a fixed id, so sending it again is the same message,
  however late. A conversation whose answer was lost is found again (an empty conversation with
  that Bot) instead of making a second one.
- **New is judged by OpenBot's clock.** The first run takes its start time from OpenBot's own clock,
  ten minutes early, and saves it before doing anything else, so a Bot made as the worker starts
  isn't missed.
- **A state file it can't read is an error.** The worker stops and leaves the file as it is,
  rather than starting over and forgetting which Bots were asked. A missing file is a first run.
- **One worker per state file,** taken with an exclusive create. The state is written to a new file
  of its own and renamed into place.
- **A Bot list too long to read whole** fails the pass and says so, rather than leaving some Bots
  unasked.

## Asking again

Any of the small-business Bots can plan again whenever you like: type `/plan-my-work`, or ask it to
plan its work. The skill is in `examples/small-business/skills.yaml`.
