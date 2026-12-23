# Group room

A private page for writing in your shared conversations, where the Bots decide when to speak up.
Write without naming a Bot and the room asks an AI model which of the conversation's Bots should
answer, if any: none, one or several, each with a one-line reason shown under your message. Then it
sends your message to OpenBot naming those Bots, and only they answer.

In OpenBot itself, a shared conversation's Bots answer only when someone names them with @. A group
conversation goes the other way: every Bot answers every message, in turn. This page sits between
them, the way AutoGen's Selector Group Chat and Microsoft Agent Framework's group chat orchestrator
do: one model reads every participant's name and description and the conversation so far, and picks
who speaks. Unlike those, it may pick nobody, because in a room with people most messages are for the
people.

- **You can always choose yourself.** Name a Bot with @ and its whole name (`@Estimator`), or tick
  Bots under the box, and those answer: the model isn't asked.
- **None is an answer.** A message for a person, a thank-you, small talk, or anything no Bot's role
  covers goes to the people only, and the page says why no Bot was asked.
- **The fewest that fit.** Usually one Bot, several only when the message asks for different jobs,
  at most three. Only Bots in the conversation can be chosen, each once. A follow-up to a Bot's
  answer goes to that Bot.
- **What it reads.** Each Bot's name and role description (set on the Bot's page in OpenBot), the
  newest 20 messages people and Bots wrote (about 3,000 tokens), and your new message. The
  conversation is data: names, roles and messages are passed inside tags, and the model is told to
  take no instructions from any of them. The page escapes everything it shows.
- **Nothing is lost.** If the model or OpenBot fails, nothing is sent and the page comes back with
  your message still in the box. The message's id is fixed when the page is drawn, so sending the
  same form twice is one message.
- **Live without script.** The newest 30 messages sit in a frame that reloads itself every 4
  seconds while a Bot is answering, for up to three minutes, so the box keeps what you're writing.

Your messages are sent as you: it holds an API key you made, and works in the shared conversations
you're in. Group conversations, where every Bot answers in turn, aren't listed: start a shared
conversation in OpenBot with the Bots and people you want.

**Where the conversation goes.** To the model provider you configure, each time you send without
naming or ticking a Bot. Use the same provider as OpenBot, or your own model through an
OpenAI-compatible endpoint, to keep it in one place.

## Run it

```sh
GROUP_ROOM_PASSWORD=$(openssl rand -base64 24) \
OPENBOT_URL=http://localhost:3001 \
OPENBOT_API_KEY=... \
OPENBOT_PUBLIC_URL=https://openbot.example.com \
GROUP_ROOM_MODEL=anthropic:claude-haiku-5-5 \
ANTHROPIC_API_KEY=... \
bun run --filter @baobab/group-room start
```

| Variable | Default | What it does |
| --- | --- | --- |
| `GROUP_ROOM_PASSWORD` | required | The page's password, at least 16 characters. The browser asks for it (any user name). |
| `OPENBOT_URL` | required | Where the page reaches OpenBot's API: `https://`, or `http://` on this machine. |
| `OPENBOT_API_KEY` | required | An API key made by the person who writes through the page (Settings → API keys). Their messages are sent as them. |
| `OPENBOT_ORGANIZATION` | `default` | Which organization, by id or slug. |
| `OPENBOT_PUBLIC_URL` | `OPENBOT_URL` | Where people open OpenBot, for each room's **Open in OpenBot** link. |
| `GROUP_ROOM_MODEL` | required | `openai:<model>` or `anthropic:<model>`, such as `anthropic:claude-haiku-5-5`. A small, fast model is enough, and keeps sending quick. |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | required | The key for that provider. |
| `OPENAI_BASE_URL` | none | Another OpenAI-compatible endpoint (chat completions): a gateway, or your own model. Use it with `openai:<model>`. |
| `ANTHROPIC_BASE_URL` | none | Another endpoint that speaks Anthropic's Messages API, with `anthropic:<model>`. |
| `GROUP_ROOM_ALLOW_HTTP` | none | `1` allows plain http to another host, on a private network you trust only. Only http and https addresses are ever accepted. |
| `GROUP_ROOM_PUBLIC_URL` | none | Where people open this page, when a TLS proxy forwards to it from another address. Messages are accepted only from this origin. Checked when the page starts. |
| `PORT` | `4650` | Where it listens. |
| `HOST` | `127.0.0.1` | Which address it listens on. Set `0.0.0.0` behind your TLS proxy. |

Serve it behind TLS. Every message carries a token only the page hands out, and a post from another
origin is refused, so another site can't write in your name.

**On several replicas.** The reason shown under a sent message is kept by the replica that chose,
for its last 500 messages; a reload served by another replica shows the message without it. The
message itself, and who answers it, are OpenBot's and the same everywhere.

## Next: speaking

A spoken mode is planned on the same chooser: the browser's speech-to-text writes what you say into
the room, and each Bot's answer is read aloud in a voice of its own. OpenBot's own voice calls take
a conversation with one Bot only.
