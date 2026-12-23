# Catch up

A private page of every conversation with something you haven't read, newest first. Press **Catch
me up** on one, or on all of them, and an AI model writes what happened, what was decided, and
what's waiting on you, from only the messages you haven't read. Each conversation links into
OpenBot.

This is how Slack and Microsoft Teams do catch-up: a summary of what you missed, written when you
ask, private to you, pointing back to where it was said.

- **Only what you haven't read.** OpenBot keeps when you last read each conversation; the catch-up
  covers the messages people and Bots wrote after it (not the Bots' tool steps). Past 300 messages
  it covers the newest and says so.
- **Written when you ask, kept until something new is said.** Opening or reloading the page sends
  nothing to the model. A catch-up stays until a new message arrives in that conversation; then the
  button is back. **Catch me up on all** does up to 10 at a time.
- **Reading it marks nothing read** in OpenBot.
- **Shared conversations included.** Their messages are named by who wrote them: you, a Bot by its
  name, or "another person".
- **The conversation is data.** The model is told to take no instructions from the messages, which
  are passed as data, and the page escapes everything it shows. Each catch-up says it was written by
  an AI model and should be checked before acting on it.

It reads as one person, whoever made the API key it holds.

**Where the conversations go.** To the model provider you configure, when you press the button,
exactly as OpenBot sends them to its own model when a Bot answers. Use the same provider as OpenBot,
or your own model through an OpenAI-compatible endpoint, to keep it in one place.

## Run it

```sh
CATCHUP_PASSWORD=$(openssl rand -base64 24) \
OPENBOT_URL=http://localhost:3001 \
OPENBOT_API_KEY=... \
OPENBOT_PUBLIC_URL=https://openbot.example.com \
CATCHUP_MODEL=anthropic:claude-haiku-5-5 \
ANTHROPIC_API_KEY=... \
bun run --filter @baobab/catch-up start
```

| Variable | Default | What it does |
| --- | --- | --- |
| `CATCHUP_PASSWORD` | required | The page's password, at least 16 characters. The browser asks for it (any user name). |
| `OPENBOT_URL` | required | Where the page reaches OpenBot's API: `https://`, or `http://` on this machine. |
| `OPENBOT_API_KEY` | required | An API key made by the person whose conversations it covers (Settings → API keys). |
| `OPENBOT_ORGANIZATION` | `default` | Which organization, by id or slug. |
| `OPENBOT_PUBLIC_URL` | none | Where people open OpenBot, for the links to each conversation. |
| `CATCHUP_MODEL` | required | `openai:<model>` or `anthropic:<model>`, such as `anthropic:claude-haiku-5-5`. A small, fast model is enough. |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | required | The key for that provider. |
| `OPENAI_BASE_URL` / `ANTHROPIC_BASE_URL` | none | Another endpoint: a gateway, or your own model behind an OpenAI-compatible API (chat completions). |
| `CATCHUP_ALLOW_HTTP` | none | `1` allows plain http to another host, on a private network you trust only. |
| `CATCHUP_PUBLIC_URL` | none | Where people open this page, when a TLS proxy forwards to it from another address. Presses are accepted only from this origin. |
| `PORT` | `4640` | Where it listens. |
| `HOST` | `127.0.0.1` | Which address it listens on. Set `0.0.0.0` behind your TLS proxy. |

Serve it behind TLS. Every press carries a token only the page hands out, and a press from another
origin is refused, so another site can't spend your model budget.
