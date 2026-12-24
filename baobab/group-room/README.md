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
  Bots under the box, and those answer, all of them: the model isn't asked. An @ counts at the start
  of a word only, and where two names fit (`@Lead Finder` and a Bot called Lead), the longer one is
  meant. At most 20 Bots at once, OpenBot's limit.
- **None is an answer.** A message for a person, a thank-you, small talk, or anything no Bot's role
  covers goes to the people only, and the page says why no Bot was asked.
- **The fewest that fit.** Usually one Bot, several only when the message asks for different jobs,
  at most three. Only Bots in the conversation can be chosen, each once. A follow-up to a Bot's
  answer goes to that Bot.
- **What it reads.** Each Bot's name and role description (set on the Bot's page in OpenBot), the
  newest 20 messages people and Bots wrote (about 3,000 tokens; one longer than that keeps its end),
  each by who wrote it, and your new message. The conversation is data: all of it goes to the model
  as one JSON document, every < and > escaped so nothing written can close its tag or open one, and
  the model is told to take no instructions from any of it. If OpenBot can't give the Bots' roles,
  nothing is sent rather than chosen blind. The page escapes everything it shows.
- **Nothing is lost.** If the model or OpenBot fails, nothing is sent and the page comes back with
  your message still in the box. The message's id is fixed when the page is drawn, so pressing Send
  twice is one message, sent as it was the first time.
- **Read-only members** of a conversation see it, with no box to write in.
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
| `OPENBOT_PUBLIC_URL` | `OPENBOT_URL` | Where people open OpenBot, for each room's **Open in OpenBot** link. Without it the link keeps `OPENBOT_URL`'s whole address, path included. |
| `GROUP_ROOM_MODEL` | required | `openai:<model>` or `anthropic:<model>`, such as `anthropic:claude-haiku-5-5`. A small, fast model is enough, and keeps sending quick. |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | required | The key for that provider. |
| `OPENAI_BASE_URL` | none | Another OpenAI-compatible endpoint (chat completions): a gateway, or your own model. Use it with `openai:<model>`. |
| `ANTHROPIC_BASE_URL` | none | Another endpoint that speaks Anthropic's Messages API, with `anthropic:<model>`. |
| `GROUP_ROOM_ALLOW_HTTP` | none | `1` allows plain http to another host, on a private network you trust only. Only http and https addresses are ever accepted. |
| `GROUP_ROOM_PUBLIC_URL` | none | Where people open this page, when a TLS proxy forwards to it from another address. Messages are accepted only from this origin. Checked when the page starts. |
| `PORT` | `4650` | Where it listens. |
| `HOST` | `127.0.0.1` | Which address it listens on. Set `0.0.0.0` behind your TLS proxy. |

Serve it behind TLS. Every message carries a token only the page hands out, and a post from another
origin is refused, so another site can't write in your name. The token is made from the password,
so every replica with the same password accepts the others' forms, and changing the password
changes it.

**On several replicas.** The reason shown under a sent message is kept by the replica that chose,
for its last 500 messages; a reload served by another replica shows the message without it, and a
second press of the same form there is sent again with the same id, which OpenBot takes as the same
message or, if the words or Bots differ, refuses, and the page offers it as a new one. The message
itself, and who answers it, are OpenBot's and the same everywhere.

## Talk to a room

**Talk to this room**, on a room you can write in, opens a call page. Press **Start talking** and
speak: the browser turns what you say into words, and they go to the room exactly as a typed
message does, as you, with the same choice of Bots. Each Bot's answer is read aloud when it's
finished, in a voice of its own, then the page listens again. **Skip this answer** cuts a Bot short;
**End call** stops listening. Everything said is also written on the page and is in the room.

- **One turn at a time.** It doesn't listen while a Bot is speaking or while it waits for an
  answer, so the microphone never hears a Bot and sends it back as you. That's the usual way voice
  assistants avoid hearing themselves. Anything left over from a call you ended (a late "finished"
  from the browser's voice, a timer) is ignored by the next one.
- **Your answer, not someone else's.** It reads out only the answers of the Bots it asked: for each,
  that Bot's first turn after your message. A shared conversation runs each Bot's turns one at a
  time, in the order messages arrive, so that turn is the answer to you, even if other people and
  Bots talk in between. It finds your message however far back the room has moved on.
- **When things are slow.** It looks for answers every 2 seconds for up to 3 minutes, then says no
  answer came yet (it will be in the room) and listens again. A request that takes longer than 45
  seconds counts as failed. If sending what you said fails or its answer is lost, it tries once more
  under the same id, so the room gets one message, not two.
- **Voices.** Each Bot gets one of the browser's voices for your language, in the room's order; with
  more Bots than voices, the same voice is used higher or lower. Browsers that load their voices
  after the page get a moment to do so before the first answer. Answers are read without markdown or
  code ("code"), and web and email addresses are said as "a link" and "an email address". A long one
  stops after about 1,200 characters with "The rest is in the room."
- **Where your voice goes.** Chrome and Edge 139 and later can recognise speech on your device, and
  the page uses that when the browser says it's available. Otherwise your browser sends the audio to
  its maker's speech service (Google for Chrome, Apple for Safari, Microsoft for Edge), and the page
  says so before you speak. Answers are read aloud by the browser itself.
- **Browsers.** Chrome, Edge and Safari offer speech recognition, by their own documentation; this
  page has been run in Edge, with a stand-in for the microphone. Try it in your browser, with your
  microphone, before relying on it. A browser that can't listen (Firefox, for now) says so, and you
  can write in the room instead. Allow the microphone when the browser asks.
- **Safe by default.** The call page runs one script, served by this page and compiled from
  `src/call-client.ts`, with no inline code: its policy allows scripts and requests from its own
  origin only. Spoken messages carry the same form token and origin check as typed ones. Every other
  page still runs no script.

OpenBot's own voice calls take a conversation with one Bot only; this is how several Bots share one.
