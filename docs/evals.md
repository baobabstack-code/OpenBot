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
