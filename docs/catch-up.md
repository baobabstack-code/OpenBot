# Catch up on what you missed

Baobab Stack's catch-up page lists every conversation with something you haven't read, newest
first. Press **Catch me up** on one, or **Catch me up on all**, and an AI model writes three short
lists from only the messages you haven't read:

- **Waiting on you:** questions put to you, approvals, choices, things you said you'd do.
- **What happened:** in order, who did what.
- **Decided:** what was agreed.

Each conversation links to open it in OpenBot. The page is private to you, and reading it doesn't
mark anything read in OpenBot. A catch-up stays until something new is said in that conversation.
Catch-ups are written by an AI model, so check the conversation before acting on one.

It covers one person's conversations, whoever made the API key it runs with, shared ones included.
The unread messages go to the model provider set for the page when you press the button. It runs as
a small service of its own, `baobab/catch-up`, behind your TLS proxy and its own password. To set it
up, follow [baobab/catch-up/README.md](../baobab/catch-up/README.md).
