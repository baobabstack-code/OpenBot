# What your Bots know, on one page

Baobab Stack's knowledge page is a handbook of what your Bots know: about you, your work and your
business, and how they do their jobs. You can read it top to bottom and correct anything that's
wrong.

- **Waiting for you:** facts your Bots noticed while working, or read in from your apps. No Bot uses
  one until you press **Accept** (or **Correct** it first).
- **What all your Bots know:** what you told them and what you accepted. Every Bot of yours recalls
  these.
- **What one Bot has learned:** facts a Bot picked up while working. Only that Bot recalls them.
- **How your Bots do their jobs:** the skills they follow, which Bots use each, and its steps.

Each fact has **Correct**, **Pause** (no Bot recalls it until you resume it), and **Forget** (no Bot
recalls it again; this can't be undone). A change takes effect from each Bot's next message. Search
at the top finds facts and skills alike.

The facts are your OpenBot Memory and the skills are OpenBot's Skills: the page shows them together
and changes them there. Where OpenBot doesn't offer Memory, the page says so and shows the skills.

It shows one person's knowledge, whoever made the API key it runs with, because memories are private
to the person they're about. It runs as a small service of its own, `baobab/knowledge`, behind your
TLS proxy and its own password. To set it up, follow
[baobab/knowledge/README.md](../baobab/knowledge/README.md).
