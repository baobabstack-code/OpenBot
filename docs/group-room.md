# Group rooms: Bots that know when to speak up

In a shared conversation, OpenBot's Bots answer only when someone names them with @. Baobab Stack's
group room lets them decide for themselves. Open a shared conversation on the group room page and
write without naming anyone: an AI model reads what each Bot is for and what was said, and asks the
Bots whose job fits your message. Usually that's one Bot, sometimes several, and often none: a
message for the people in the room goes only to them.

To write in a room:

1. Open the group room page and choose a conversation under **Group rooms**.
2. Write your message in the box and choose **Send**.
3. The page says which Bots were asked and why, or why none was. Their answers
   appear in **Newest messages**, which updates while a Bot is answering.

To choose yourself, name a Bot with @ and its whole name, such as `@Estimator`, or tick Bots under
**Ask these Bots instead of letting the room choose**. Those answer, and the model isn't asked.

To talk instead of typing, choose **Talk to this room**, then **Start talking**, and speak. What you
say goes to the room as your message, the room decides which Bots answer, and each answer is read
aloud in that Bot's voice, one at a time. Then it listens again. **Skip this answer** cuts a Bot
short, and **End call** stops. To ask a particular Bot, say its name. Chrome, Edge and Safari offer
speech recognition, and the page says whether your voice is recognised on your device or sent to
your browser's speech service.

What a Bot is for comes from its role description, set on the Bot's page in OpenBot, so a clear one
helps the room choose well. A message is sent as you, and every person in the conversation sees it,
in OpenBot too. The choice is made by an AI model, and the page says so.

Only shared conversations are listed. A group conversation, where every Bot answers every message
in turn, isn't. To start a room, start a shared conversation in OpenBot with the Bots and people you
want.

The group room runs as a small service of its own, `baobab/group-room`, behind your TLS proxy and
its own password, for one person: whoever made the API key it runs with. Your new message and the
conversation's newest messages go to the model provider set for the page each time it chooses. To
set it up, follow [baobab/group-room/README.md](../baobab/group-room/README.md).
