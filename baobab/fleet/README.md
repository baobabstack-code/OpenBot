# Fleet

One page for the Bots you own: for each, its runs and failures and estimated spend, how its replies
are grading, and what is waiting on you or stuck, against the period before. The Bots that most
need you are at the top.

| Column | From |
| --- | --- |
| **Runs** | OpenBot: runs that started in the period, how many failed, and the change from the period before. |
| **Estimated spend** | OpenBot: what the runs cost at each model's list price. An estimate; what a provider bills can differ. |
| **Pass rate** | Langfuse: the share of graded replies that passed your rubrics (PASS against PASS and FAIL, true against false), each reply counted once with its latest grade. Read the same way as `get_bot_scores` (`baobab/evals-scores`). |
| **Waiting or stuck** | OpenBot: the approvals waiting on you, and what your Chief of Staff sees failed, stalled or waiting for you (tasks, hand-offs, routines). A finished task isn't listed. |

Above the table: how many Bots, their runs and spend, and everything waiting on you. Below it, what
is waiting on you that isn't about one Bot, such as an app whose connection broke. Each Bot, each
conversation and each Bot's approvals links into OpenBot.

It reads as one person, whoever made the API key it holds: their own Bots only.

- **Runs and spend need Bot Admin.** OpenBot gives a Bot's usage to its owner only where it offers
  Bot Admin. Elsewhere those columns say so, and the rest of the page still works.
- **Pass rate needs Langfuse.** Without `LANGFUSE_BASE_URL` the column says "Not set up".
- **A minute old at most.** Each period is read at most once a minute; reload after that for new
  figures.

## Run it

```sh
FLEET_PASSWORD=$(openssl rand -base64 24) \
OPENBOT_URL=http://localhost:3001 \
OPENBOT_API_KEY=... \
OPENBOT_PUBLIC_URL=https://openbot.example.com \
LANGFUSE_BASE_URL=https://cloud.langfuse.com \
LANGFUSE_PUBLIC_KEY=pk-lf-... \
LANGFUSE_SECRET_KEY=sk-lf-... \
bun run --filter @baobab/fleet start
```

| Variable | Default | What it does |
| --- | --- | --- |
| `FLEET_PASSWORD` | required | The page's password, at least 16 characters. The browser asks for it (any user name). |
| `OPENBOT_URL` | required | Where the page reaches OpenBot's API. |
| `OPENBOT_API_KEY` | required | An API key made by the person whose Bots it shows (Settings → API keys). |
| `OPENBOT_ORGANIZATION` | `default` | Which organization, by id or slug. |
| `OPENBOT_PUBLIC_URL` | none | Where people open OpenBot, for the links. Without it, names aren't links. |
| `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` | none | The Langfuse project `baobab/evals-sync` sends to. Leave out for no pass rate. |
| `LANGFUSE_ENVIRONMENT` | `default` | The Langfuse environment the worker sends to. |
| `PORT` | `4620` | Where it listens. |
| `HOST` | `127.0.0.1` | Which address it listens on. Set `0.0.0.0` behind your TLS proxy. |

Serve it behind TLS: the password crosses the network with every request. The page loads nothing
from elsewhere and can't be framed by another site.
