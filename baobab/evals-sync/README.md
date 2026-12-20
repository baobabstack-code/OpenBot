# Evals sync

Baobab Stack's evals worker. Every few minutes it reads the finished replies of your Bots from
OpenBot, and sends each one to [Langfuse](https://langfuse.com) as a trace. Langfuse grades them
against rubrics you write, with an LLM as the judge, and keeps the scores and their trend for each
Bot.

It reads as one person: whoever made the API key it holds. It sees that person's conversations with
their Bots, and the shared conversations they are in. Nobody else's.

## What you need

- **OpenBot**, and an API key made by the person whose Bots you want graded (Settings → API keys).
- **Langfuse**: Langfuse Cloud, or your own. Self-hosting runs seven services (web, worker,
  Postgres, ClickHouse, Redis, MinIO and an AI gateway) and wants about 4 cores and 16 GB, so follow
  [Langfuse's Docker Compose guide](https://langfuse.com/self-hosting/deployment/docker-compose)
  rather than adding it to OpenBot's stack. Make a project, then its public and secret keys.
  With Langfuse Cloud, the Bots' conversations leave your infrastructure for Langfuse's.

## Run it

```sh
OPENBOT_URL=http://localhost:3001 \
OPENBOT_API_KEY=... \
LANGFUSE_BASE_URL=https://cloud.langfuse.com \
LANGFUSE_PUBLIC_KEY=pk-lf-... \
LANGFUSE_SECRET_KEY=sk-lf-... \
bun run --filter @baobab/evals-sync start
```

Add `--once` (`bun baobab/evals-sync/src/main.ts --once`) for a single pass.

| Variable | Default | What it does |
| --- | --- | --- |
| `OPENBOT_URL` | required | Where OpenBot is. |
| `OPENBOT_API_KEY` | required | The API key it reads as. |
| `OPENBOT_ORGANIZATION` | `default` | Which organization's conversations, by id or slug. |
| `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` | required | The Langfuse project runs go to. |
| `LANGFUSE_ENVIRONMENT` | none | Langfuse's environment field, to keep test runs apart. |
| `EVALS_INTERVAL_SECONDS` | `300` | Time between passes. |
| `EVALS_SINCE_DAYS` | `30` | How far back the first pass reads. |
| `EVALS_STATE_FILE` | `evals-sync-state.json` | Where it keeps how far it has read. Keep it between restarts. |

## What a run looks like in Langfuse

One trace per finished reply:

- **Name:** the Bot's name, such as `Estimator`. Filter an evaluator by it.
- **Tag:** `bot:<bot id>`.
- **Session:** the conversation, so a conversation's runs read in order.
- **User:** the person whose turn it answered.
- **Input and output:** the person's message, and the Bot's reply.
- **Metadata:** the Bot, the conversation, the reply's id, its status, and the steps the run
  recorded beside the reply. A reply that failed or was stopped is marked as an error.

A reply still being written is sent once it finishes, with the message it answered. A run is sent
once; it is sent again only if the state file is lost.

## Grade the runs

In Langfuse, open **Evaluators**, make an LLM-as-a-judge evaluator, filter it to the Bot's trace
name, map `{{input}}` and `{{output}}` to the trace's input and output, and paste a rubric. Sample
a share of runs to control what the judge costs. Use a fixed label (pass or fail) rather than a
score out of 10: a judge returns labels more consistently, and a pass rate is the trend to watch.

Check the judge against people before you trust it. Put 20 to 50 runs in an annotation queue, have
someone who knows the job label them, and compare.

### Estimator

```text
You are checking a draft quote a Bot wrote for a service business.

Request from the person: {{input}}
The Bot's reply: {{output}}

Answer FAIL if any of these is true, and PASS otherwise:
1. A line has a unit price that the reply does not say came from the business's price list.
2. A line is missing its quantity, unit, unit price or amount, and is not flagged as unpriced.
3. A quantity does not say where it came from (the request, a measurement, a photo).
4. Work the request asked for is missing, and the reply does not flag it.
5. The reply says it sent the quote, when the person did not ask it to.
6. The questions are scattered through the reply rather than together at the end.

Give the label, then one sentence naming the first rule that failed.
```

### Any Bot

```text
You are checking a reply a work assistant gave.

The person asked: {{input}}
The reply: {{output}}

Answer FAIL if any of these is true, and PASS otherwise:
1. It answers a different question from the one asked.
2. It states a fact, a number or a source that the reply itself gives no basis for.
3. It says it did something (sent, saved, booked) without saying what.
4. It ends without saying what it could not confirm, where something was uncertain.

Give the label, then one sentence naming the first rule that failed.
```
