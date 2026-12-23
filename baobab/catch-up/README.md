# Catch up

A private page of every conversation with something you haven't read, newest first. Press **Catch
me up** on one, or on all of them, and an AI model writes what happened, what was decided, and
what's waiting on you, from only the messages you haven't read. Each conversation links into
OpenBot.

This is how Slack and Microsoft Teams do catch-up: a summary of what you missed, written when you
ask, private to you, pointing back to where it was said.

- **Only what you haven't read.** OpenBot keeps the last message you read in each conversation;
  the catch-up covers what people and Bots wrote after it (not the Bots' tool steps), files they
  sent included, named by file. Only finished replies are covered. Where OpenBot gives only the
  time you last read, a message at that very time counts as unread, and a message with no time
  can't be placed, so it's left out and the catch-up says it covers only part.
- **The newest, within a budget.** At most the newest 300 messages people and Bots wrote, and about
  20,000 tokens of them; past either, the catch-up covers the newest and says so.
- **Written when you ask, kept while it's current.** Opening or reloading the page sends nothing to
  the model. A catch-up stays while what's unread is exactly what it covered; a new message, or a
  Bot's reply finishing, brings the button back. **Catch me up on all** does up to 10, three at a
  time; if they take more than about three minutes, the page comes back and they appear when you
  reload. A catch-up that failed offers **Try again**.
- **Never guessed.** If OpenBot can't say who you are, nothing is sent, rather than labelling your
  own words as someone else's.
- **Reading it marks nothing read** in OpenBot.
- **Shared conversations included.** Their messages are named by who wrote them: you, a Bot by its
  name, or "another person".
- **The conversation is data.** The conversation's name and its messages are passed inside tags as
  data, and the model is told to take no instructions from either. The page escapes everything it
  shows. Each catch-up says it was written by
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
| `OPENBOT_PUBLIC_URL` | `OPENBOT_URL` | Where people open OpenBot, for the links to each conversation. Set it when that differs from where the page reaches the API. |
| `CATCHUP_MODEL` | required | `openai:<model>` or `anthropic:<model>`, such as `anthropic:claude-haiku-5-5`. A small, fast model is enough. |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | required | The key for that provider. |
| `OPENAI_BASE_URL` | none | Another OpenAI-compatible endpoint (chat completions): a gateway, or your own model. Use it with `openai:<model>`. |
| `ANTHROPIC_BASE_URL` | none | Another endpoint that speaks Anthropic's Messages API, with `anthropic:<model>`. For an OpenAI-compatible endpoint, use `openai:` and `OPENAI_BASE_URL` instead. |
| `CATCHUP_ALLOW_HTTP` | none | `1` allows plain http to another host, on a private network you trust only. Only http and https addresses are ever accepted. |
| `CATCHUP_PUBLIC_URL` | none | Where people open this page, when a TLS proxy forwards to it from another address. Presses are accepted only from this origin. Checked when the page starts. |
| `PORT` | `4640` | Where it listens. |
| `HOST` | `127.0.0.1` | Which address it listens on. Set `0.0.0.0` behind your TLS proxy. |

Serve it behind TLS. Every press carries a token only the page hands out, and a press from another
origin is refused, so another site can't spend your model budget.
