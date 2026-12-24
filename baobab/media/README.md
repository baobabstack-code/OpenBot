# Media

An MCP server that lets every Bot make video and spoken audio. It has three tools:
- `generate_video` makes a short clip from a description, with sound where the model makes it.
- `generate_speech` turns words into a voiceover, an audio summary or a read-aloud.
- `media_status` says whether a video is ready yet.

OpenBot's conversations hold text, pictures and documents, not video or audio files. So this service
keeps each file and the Bot shares a link to it. The link opens a page with a player and a download.
The link is long and random, so nobody can find one without it, and anyone who has it can open it,
like a "share with link" file. Links stop working after 7 days (`MEDIA_TTL_DAYS`), and the files are
deleted.

Add it to OpenBot with **Add custom MCP**, using `MEDIA_PUBLIC_URL` plus `/mcp` and `MEDIA_KEY` as
its key, then give its tools to Bots like any app's. A Bot connected over AG-UI gets them exactly as
a built-in Bot does. Each call costs money at the provider, so set `generate_video` to **Ask first**
on a Bot's Connectors in Bot admin if you want to approve each one.

## The tools

**`generate_video`**

| Argument | | |
| --- | --- | --- |
| `prompt` | required | What the video shows and sounds like, up to 2,000 characters. |
| `seconds` | 8 | How long, up to `MEDIA_MAX_VIDEO_SECONDS`. |
| `aspect` | `landscape` | `landscape` (16:9), `portrait` (9:16) or `square`. |

Making a video takes minutes, so the tool answers at once with the link. The link's page says the
video is being made and checks again every few seconds until the player appears. The Bot uses
`media_status` to find out when it's ready. If the provider refuses or fails, the page and
`media_status` say why, with anything that looks like a key removed.

**`generate_speech`**

| Argument | | |
| --- | --- | --- |
| `text` | required | The words, up to `MEDIA_MAX_SPEECH_CHARS`. |
| `voice` | `MEDIA_SPEECH_VOICE` | A voice the provider has. |
| `style` | none | How to say it (calm, upbeat), where the model supports it. |

Speech is quick, so this answers with a finished link.

**`media_status`** takes a link or id and says whether it is ready, still being made, or failed and
why.

## Limits

These keep spending in check across every Bot that uses the service:

- **Per video:** at most `MEDIA_MAX_VIDEO_SECONDS` seconds (8).
- **Per day:** at most `MEDIA_DAILY_VIDEO_SECONDS` seconds of video (120) and
  `MEDIA_DAILY_SPEECH_CHARS` characters of speech (100,000), counted from midnight UTC. Everything
  started counts, finished or not, since a provider may bill a video that fails partway.
- **At once:** at most `MEDIA_MAX_MAKING` videos (2) and `MEDIA_MAX_SPEAKING` pieces of speech (4)
  being made, so a burst of small asks can't swamp the provider.
- **Repeats:** the same ask again within two minutes, as when an answer was lost and the call
  retried, gets the same link and costs nothing more. Asked differently (another length, shape,
  voice or style), it's new.

A call past a limit makes nothing and tells the Bot which limit, and when it resets. Calls are
checked one after another through a lock in `MEDIA_DIR`, so calls that arrive at the same moment,
on one replica or several, can't jointly go past a limit. If the folder can't be read, nothing is
made, rather than the limits reading as unused. A video still "making" after 15 minutes was lost to
a restart: it reads as failed and frees its place.

## Providers

Pick a provider and model for each kind, as `provider:model`. Every provider goes through the AI
SDK's own package, and reads its key from its usual setting.

| Kind | Providers | Key |
| --- | --- | --- |
| Video (`MEDIA_VIDEO_MODEL`) | `google` (Veo), `fal`, `klingai`, `replicate`, `xai` | `GOOGLE_GENERATIVE_AI_API_KEY`, `FAL_API_KEY`, `KLINGAI_ACCESS_KEY` and `KLINGAI_SECRET_KEY`, `REPLICATE_API_TOKEN`, `XAI_API_KEY` |
| Speech (`MEDIA_SPEECH_MODEL`) | `openai`, `elevenlabs`, `google` (Gemini), `fal`, `lmnt`, `hume` | `OPENAI_API_KEY`, `ELEVENLABS_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `FAL_API_KEY`, `LMNT_API_KEY`, `HUME_API_KEY` |

For example, `google:veo-3.1-fast-generate-preview` for video and `openai:gpt-4o-mini-tts` for
speech. Use the model names your provider lists. Set only one kind to offer only that tool. OpenAI's
Sora API was shut down in September 2026, so it isn't here.

The finished video is downloaded with the AI SDK's own download, which refuses private and local
addresses. A provider's answer therefore can't point it at something inside your network.

## Run it

```sh
MEDIA_KEY=$(openssl rand -base64 32) \
MEDIA_PUBLIC_URL=https://media.example.com \
MEDIA_VIDEO_MODEL=google:veo-3.1-fast-generate-preview \
GOOGLE_GENERATIVE_AI_API_KEY=... \
MEDIA_SPEECH_MODEL=openai:gpt-4o-mini-tts \
OPENAI_API_KEY=... \
bun run --filter @baobab/media start
```

| Variable | Default | What it does |
| --- | --- | --- |
| `MEDIA_KEY` | required | The key OpenBot sends to `/mcp`, at least 24 characters. |
| `MEDIA_PUBLIC_URL` | required | Where people open the links: `https://`, or `http://` on this machine. It may have a path, such as `https://example.com/media`; links keep it, and the service answers with or without it, so your proxy may forward or strip it. No query or fragment. |
| `MEDIA_VIDEO_MODEL`, `MEDIA_SPEECH_MODEL` | at least one | `provider:model`, as above. |
| `MEDIA_SPEECH_VOICE` | the provider's | The voice when the Bot names none, such as `alloy`. |
| `MEDIA_DIR` | `./media-files` | Where the files are kept, readable by this service's account only. Several replicas need the same folder (a shared volume). |
| `MEDIA_TTL_DAYS` | `7` | How long a link works, 1 to 90 days. |
| `MEDIA_MAX_VIDEO_SECONDS` | `8` | The longest video, 1 to 60. |
| `MEDIA_DAILY_VIDEO_SECONDS` | `120` | Seconds of video a day. |
| `MEDIA_MAX_MAKING` | `2` | Videos being made at once. |
| `MEDIA_MAX_SPEECH_CHARS` | `4000` | The most characters one call speaks. |
| `MEDIA_DAILY_SPEECH_CHARS` | `100000` | Characters of speech a day. |
| `MEDIA_MAX_SPEAKING` | `4` | Pieces of speech being made at once. |
| `PORT` | `4660` | Where it listens. |
| `HOST` | `127.0.0.1` | Which address it listens on. Set `0.0.0.0` behind your TLS proxy. |

Serve it behind TLS. The pages run no script, can't be framed, aren't indexed (`noindex`) and send
no referrer. Each file is served as the audio or video type it is, inside a sandbox. Anything else is
served only as a download.

**On several replicas.** The files and their records live in `MEDIA_DIR`, so give every replica the
same folder and a link made by one opens on another. The limits are read from that folder, under a
lock kept in it, so replicas take turns. The lock is a directory made atomically. It needs a shared
filesystem that makes directories atomically, as local disks, NFS and SMB do. A lock left by a
replica that stopped is taken over after 30 seconds.

**Files written partway.** Each file and record is written under a name of its own, then put in
place in one step. A finished file whose record wasn't updated before a crash is found with its
record on the next read. Anything left half-written by a stopped process is swept after an hour.
