# Evals: grading what your Bots do

Baobab Stack grades your Bots' work with [Langfuse](https://langfuse.com), an open-source tool for
checking AI output. A small worker, `baobab/evals-sync`, sends each finished reply of your Bots to
Langfuse. There, a second model grades it against a rubric you write, such as "every quote line
names where its price came from", and Langfuse keeps the pass rate for each Bot over time.

- **What is graded:** the replies of the Bots of one person, whoever made the API key the worker
  uses, and the shared conversations that person is in. A private answer, worked out with somebody's own apps,
  is graded only once its person shares it.
- **Where you see it:** in Langfuse, not in OpenBot. Each reply is a trace named for its Bot, with
  the person's message as input and the reply as output.
- **Where your data goes:** to the Langfuse you point it at. Your own Langfuse keeps it on your
  infrastructure; Langfuse Cloud sends it to Langfuse.

To set it up, write a rubric, and check the judge against people, follow
[baobab/evals-sync/README.md](../baobab/evals-sync/README.md). It has rubrics to start from for the
Estimator and for any Bot.

## Ask a Bot how it's scoring

A Bot can tell you how its work has been graded: ask "how have you been scoring this week?" or
"how is the Estimator doing?". It answers, for each rubric, the share of its replies that passed,
how many were graded, and the change from the period before. A Bot nothing has graded says why: the
worker isn't sending its runs, or no evaluator is set up for its name.

This comes from a small MCP server, `baobab/evals-scores`, with one read-only tool,
`get_bot_scores`. To give it to your Bots:

1. Serve it at an https address behind your TLS proxy (OpenBot adds MCP servers only at public
   https addresses).
2. In **Apps**, choose **Add custom MCP**, give its address, and paste its key when OpenBot asks.
3. On each Bot's **Apps**, give it `get_bot_scores`.

Any Bot given the tool, built in or connected over AG-UI, can use it. It answers only for the Bots
it is set up with, by their OpenBot id, so a Bot can't read the grades of a Bot that isn't on its
list. Each reply counts once per rubric, with its latest grade.
Setup details: [baobab/evals-scores/README.md](../baobab/evals-scores/README.md).
