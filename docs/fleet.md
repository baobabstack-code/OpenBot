# Your Bots, on one page

Baobab Stack's fleet page shows every Bot you own in one table: how many times each ran and how
many of those failed, what it cost (OpenBot's estimate), how its replies are grading against your
rubrics, and what is waiting on you or stuck, each against the period before. The Bots that most
need you come first.

- **Choose the period:** 7, 30 or 90 days, at the top of the page.
- **What "waiting or stuck" means:** approvals waiting on you, and what your Chief of Staff sees
  failed, stalled or waiting for you, such as a task that needs your input or a routine that
  failed. Each one links to where you deal with it in OpenBot. Something waiting on you that isn't
  about one Bot, such as an app whose connection broke, is listed under the table.
- **Pass rate** comes from Langfuse, the same figures a Bot gives when you ask it how it's scoring
  (see [Evals](evals.md)). Without Langfuse set up, the column says so.
- **Runs and spend** need an OpenBot that offers Bot Admin. Where it doesn't, those columns say so
  and the rest of the page still works.

It shows one person's Bots: whoever made the API key it runs with. It runs as a small service of
its own, `baobab/fleet`, behind your TLS proxy and its own password. To set it up, follow
[baobab/fleet/README.md](../baobab/fleet/README.md).
