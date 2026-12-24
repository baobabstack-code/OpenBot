# Video and audio from your Bots

A Bot with Baobab Stack's media tools can make a short video from a description, and turn words into
spoken audio, such as a voiceover or an audio summary. Ask in your own words: "make an 8-second clip
of a crew laying a driveway at sunrise", or "read this quote aloud in a calm voice".

The Bot answers with a link. Open it to watch or listen, and download the file from the same page.
A video takes a few minutes to make: its link says so until the video is ready, then shows it. Ask
the Bot whether it's ready, or keep the page open. Spoken audio is ready at once.

Keep in mind:

- **Anyone with the link can open it**, the way a "share with link" file works, so share it only
  with people who should see it. Nobody can find a link without being given it.
- **Links stop working after a few days** (7 unless your admin changed it), and the files are
  deleted. Download anything you want to keep.
- **Each video and each piece of audio costs money** at the provider your admin chose, and there is a
  daily limit for everyone. If a Bot says a limit is reached, it resets at midnight UTC. An admin can
  set a Bot's video tool to **Ask first** on its Connectors in Bot admin, so you approve each one.
- **Made by an AI model.** Check a video or a voiceover before you share it.

The tools come from a small service of its own, `baobab/media`, which an admin adds to OpenBot with
**Add custom MCP** and gives to Bots like any app. To set it up, follow
[baobab/media/README.md](../baobab/media/README.md).
