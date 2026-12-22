# Evals scores

An MCP server with one tool, `get_bot_scores`, so a Bot can answer "how am I scoring?". It reads
the grades Langfuse gave a Bot's replies (sent there by [`baobab/evals-sync`](../evals-sync)) and
answers, for each rubric, the share that passed, how many were graded, and the change from the
period before:

```text
Estimator, the last 7 days:
- rubric: 90% passed (9 of 10 graded), up 40 points from 50% the period before.
- helpfulness: average 3.50 over 2 graded, against 3.10 the period before.
```

It reads only. It reads grades in one Langfuse project, so any Bot given the tool can ask about any
Bot graded there: give it to the Bots of the person whose Bots the worker grades.

## The tool

`get_bot_scores`

| Argument | | |
| --- | --- | --- |
| `bot` | required | The Bot's name as OpenBot shows it, such as `Estimator`: the trace name the worker gives its runs. |
| `days` | 7 | How many days back, 1 to 90. The period before is the same length. |

It answers text for the model, and the same figures as structured content. Grades are read by
kind: labels such as PASS and FAIL (the rubrics in `baobab/evals-sync` use these; the pass rate
counts PASS against FAIL), true or false (true is a pass), and numbers (the average). A Bot with
nothing graded is told why rather than given a score: the worker isn't sending its runs, or no
evaluator is set up for its name.

## Run it

```sh
EVALS_SCORES_KEY=$(openssl rand -base64 32) \
LANGFUSE_BASE_URL=https://cloud.langfuse.com \
LANGFUSE_PUBLIC_KEY=pk-lf-... \
LANGFUSE_SECRET_KEY=sk-lf-... \
bun run --filter @baobab/evals-scores start
```

| Variable | Default | What it does |
| --- | --- | --- |
| `EVALS_SCORES_KEY` | required | The key OpenBot sends, at least 24 characters. |
| `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` | required | The Langfuse project the worker sends to. |
| `PORT` | `4610` | Where it listens. |
| `HOST` | `127.0.0.1` | Which address it listens on. Set `0.0.0.0` behind your TLS proxy. |

It serves MCP at `/mcp`, and `/healthz` for a health check.

## Give it to your Bots

OpenBot adds an MCP server only at a public **https** address: no `http`, no `localhost`, no
internal names. So serve it behind the same TLS proxy as OpenBot, for example at
`https://openbot.example.com/evals-scores/mcp`.

1. In OpenBot, open **Apps**, choose **Add custom MCP**, and give the address. In the team edition,
   only an admin can give the key, and **Just me** keeps it to your own Bots.
2. OpenBot gets a 401 with no sign-in to follow, so it asks for a key: paste `EVALS_SCORES_KEY`.
3. Give `get_bot_scores` to the Bots that should use it, on each Bot's **Apps**.

Then ask a Bot "how have you been scoring this week?" or "how is the Estimator doing?".

For development only, OpenBot admits `http://127.0.0.1:<port>` when `OPENBOT_ALLOW_LOOPBACK_MCP=1`.
Never set it where people use OpenBot.
