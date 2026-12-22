# Evals scores

An MCP server with one tool, `get_bot_scores`, so a Bot can answer "how am I scoring?". It reads
the grades Langfuse gave a Bot's replies (sent there by [`baobab/evals-sync`](../evals-sync)) and
answers, for each rubric, the share that passed, how many were graded, and the change from the
period before:

```text
Estimator, the last 7 days (12 runs):
- rubric: 90% passed (9 of 10), and 1 graded neither (N/A 1); up 40 points from 50% the period before.
- helpfulness (score): average 3.50 over 2 graded; 3.10 the period before.
```

It reads only, and it answers only for the Bots it is set up with (`EVALS_SCORES_BOTS`), found by
their OpenBot id. A Bot given the tool can't read the grades of a Bot that isn't on that list,
whatever name it asks with. Two Bots with the same name stay apart, and a renamed Bot keeps its
history, because each run carries the tag `bot:<id>` the worker gives it.

## The tool

`get_bot_scores`

| Argument | | |
| --- | --- | --- |
| `bot` | required | The Bot's name as `EVALS_SCORES_BOTS` gives it, such as `Estimator`, or its id. Any case. |
| `days` | 7 | How many days back, 1 to 90. The period before is the same length. |

It answers text for the model, and the same figures as structured content.

- **Which runs:** the Bot's runs that started in the period, in the configured Langfuse
  environment only, and every grade given them.
- **Once per run:** each run counts once per evaluator, with its latest grade, so an evaluator run
  again on the same reply doesn't count it twice.
- **Kinds of grade:** labels such as PASS and FAIL (the rubrics in `baobab/evals-sync` use these;
  the pass rate is PASS against PASS and FAIL, and any other label is counted as neither), true or
  false (true is a pass), and numbers (the average). Two kinds with one name are kept apart.
- **Nothing graded:** the Bot is told why rather than given a score: its runs haven't reached
  Langfuse, or no evaluator is set up for it.
- **Very busy Bots:** one answer reads at most 5,000 runs. Past that it says the figures cover
  only part of the period.

## Run it

```sh
EVALS_SCORES_KEY=$(openssl rand -base64 32) \
EVALS_SCORES_BOTS="estimator=Estimator,lead-finder=Lead Finder" \
LANGFUSE_BASE_URL=https://cloud.langfuse.com \
LANGFUSE_PUBLIC_KEY=pk-lf-... \
LANGFUSE_SECRET_KEY=sk-lf-... \
bun run --filter @baobab/evals-scores start
```

| Variable | Default | What it does |
| --- | --- | --- |
| `EVALS_SCORES_KEY` | required | The key OpenBot sends, at least 24 characters. |
| `EVALS_SCORES_BOTS` | required | The Bots it answers for, as `id=Name`, comma separated: `estimator=Estimator,lead-finder=Lead Finder`. The id is the Bot's OpenBot id. |
| `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` | required | The Langfuse project the worker sends to. |
| `LANGFUSE_ENVIRONMENT` | `default` | The Langfuse environment the worker sends to. Set it to the worker's `LANGFUSE_ENVIRONMENT` if that is set. |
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
