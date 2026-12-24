/**
 * The call page's script: talk to a room. It listens with the browser's speech recognition, sends
 * what was said through the room like a typed message (so the same Bots answer, the same way), and
 * reads each Bot's answer aloud in a voice of its own. Then it listens again.
 *
 * One turn at a time, as voice assistants do it: it doesn't listen while a Bot is speaking, so the
 * microphone never hears the Bot and sends it back as the person. Skip cuts a Bot short.
 *
 * Everything the browser provides comes in through `CallEnv`, so a test can run this with its own
 * speech and the real server. Served compiled, as a module, by the page's own origin.
 */

/** The browser's speech recognition, as much of it as this uses. */
export type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  onresult:
    | ((e: {
        resultIndex: number;
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void)
    | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
};
export type RecognitionCtor = {
  new (): Recognition;
  /** Chrome and Edge 139+: whether speech can be recognised on this device for these languages. */
  available?: (o: {
    langs: string[];
    processLocally: boolean;
  }) => Promise<string>;
};
export type Voice = { name: string; lang: string };
export type Utterance = {
  text: string;
  voice: Voice | null;
  pitch: number;
  lang: string;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};
export type Synth = {
  getVoices(): Voice[];
  speak(u: Utterance): void;
  cancel(): void;
};

export type CallEnv = {
  doc: Document;
  Recognition?: RecognitionCtor;
  synth?: Synth;
  Utterance?: new (text: string) => Utterance;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  newId: () => string;
  lang: string;
  /** Between looks for answers. */
  pollMs?: number;
  /** Before listening again after silence. */
  restartMs?: number;
};

/** Looks for answers to one message: about three minutes at the default pace. */
export const MAX_POLLS = 90;
/** The most of one answer read aloud; the rest is in the room. */
export const MAX_SPOKEN = 1200;

type Answer = {
  id: string;
  botId: string | null;
  name: string;
  text: string;
  final: boolean;
  failed: boolean;
};
type Decision = {
  asked: { id: string; name: string; why?: string }[];
  because?: string;
  yours: boolean;
};

/** An answer as it is read aloud: no markdown, no addresses, no code, and not too long. */
export function forSpeech(text: string): string {
  let t = text
    .replace(/```[\s\S]*?```/g, " (There's code in the room.) ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "a link")
    .replace(/[*_`#>|~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > MAX_SPOKEN) {
    const cut = t.slice(0, MAX_SPOKEN);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "));
    t = `${end > MAX_SPOKEN / 2 ? cut.slice(0, end + 1) : cut} The rest is in the room.`;
  }
  return t;
}

/**
 * Each Bot's voice: the voices for the page's language, one per Bot in the room's order, and when
 * there are more Bots than voices, the same voice higher or lower.
 */
export function voiceFor(
  botId: string | null,
  bots: { id: string }[],
  voices: Voice[],
  lang: string,
): { voice: Voice | null; pitch: number } {
  const base = lang.toLowerCase().split("-")[0] ?? "";
  const mine = voices.filter((v) => v.lang.toLowerCase().startsWith(base));
  const pool = mine.length ? mine : voices;
  const i = Math.max(
    0,
    bots.findIndex((b) => b.id === botId),
  );
  if (!pool.length) return { voice: null, pitch: 1 };
  const round = Math.floor(i / pool.length);
  return {
    voice: pool[i % pool.length] ?? null,
    pitch: [1, 1.2, 0.85][round % 3] ?? 1,
  };
}

export function startCall(env: CallEnv) {
  const { doc } = env;
  const root = doc.getElementById("call");
  if (!root) throw new Error("not the call page");
  const room = root.dataset.room ?? "";
  const csrf = root.dataset.csrf ?? "";
  const bots = JSON.parse(root.dataset.bots ?? "[]") as {
    id: string;
    name: string;
  }[];
  const el = (id: string) => doc.getElementById(id) as HTMLElement;
  const startButton = el("start") as HTMLButtonElement;
  const stopButton = el("stop") as HTMLButtonElement;
  const skipButton = el("skip") as HTMLButtonElement;
  const status = el("status");
  const heard = el("heard");
  const log = el("log");
  const pollMs = env.pollMs ?? 2000;
  const restartMs = env.restartMs ?? 300;
  const base = `/r/${encodeURIComponent(room)}`;

  let active = false;
  let recognition: Recognition | undefined;
  let local = false;
  let queue: Answer[] = [];
  let speaking = false;
  let waiting = false;
  let listening = false;
  /** Each call's turns, so a turn from an ended call does nothing. */
  let call = 0;

  const say = (text: string) => {
    status.textContent = text;
  };
  const note = (who: string, text: string, kind = "") => {
    const li = doc.createElement("li");
    if (kind) li.className = kind;
    const name = doc.createElement("span");
    name.className = "who";
    name.textContent = who;
    const body = doc.createElement("p");
    body.className = "text";
    body.textContent = text;
    li.append(name, body);
    log.prepend(li);
  };
  const buttons = () => {
    startButton.hidden = active;
    stopButton.hidden = !active;
    skipButton.hidden = !speaking;
  };

  if (!env.Recognition) {
    say(
      "This browser can't listen. Use Chrome, Edge or Safari, or write in the room.",
    );
    startButton.disabled = true;
    return { end: () => {} };
  }
  const Recognition = env.Recognition;

  function listen() {
    if (!active || speaking || waiting || listening) return;
    listening = true;
    const mine = call;
    const r = new Recognition();
    recognition = r;
    r.lang = env.lang;
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    if (local) r.processLocally = true;
    let final = "";
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        if (!result) continue;
        if (result.isFinal) final += result[0].transcript;
        else interim += result[0].transcript;
      }
      heard.textContent = (final + interim).trim();
    };
    r.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        end("Allow this page to use the microphone, then start again.");
        return;
      }
      end(`Listening stopped: ${e.error}. Start again, or write in the room.`);
    };
    r.onend = () => {
      listening = false;
      if (mine !== call || !active) return;
      heard.textContent = "";
      const text = final.trim();
      if (text) void send(text, mine);
      // Silence: listen again.
      else setTimeout(listen, restartMs);
    };
    say(local ? "Listening, on this device." : "Listening.");
    r.start();
  }

  async function send(text: string, mine: number) {
    waiting = true;
    note("You", text, "you");
    say("Deciding who answers…");
    const form = new FormData();
    form.set("csrf", csrf);
    form.set("id", env.newId());
    form.set("text", text);
    let reply: {
      ok: boolean;
      id?: string;
      wait?: boolean;
      decision?: Decision;
      notice?: string;
    };
    try {
      const res = await env.fetch(`${base}/say`, {
        method: "POST",
        body: form,
      });
      reply = await res.json();
    } catch {
      reply = { ok: false, notice: "Couldn't reach the room. Try again." };
    }
    if (mine !== call) return;
    if (!reply.ok || !reply.id || !reply.decision) {
      note("Not sent", reply.notice ?? "Something went wrong.", "error");
      waiting = false;
      listen();
      return;
    }
    const d = reply.decision;
    if (d.asked.length)
      note(
        `Asked ${d.asked.map((a) => a.name).join(", ")}`,
        d.yours
          ? "As you named."
          : d.asked.map((a) => `${a.name}: ${a.why ?? ""}`).join(" "),
        "chose",
      );
    else note("No Bot was asked", d.because ?? "", "chose");
    if (!reply.wait) {
      waiting = false;
      listen();
      return;
    }
    say("Waiting for an answer…");
    await follow(reply.id, mine);
  }

  /** Looks for the answers to one message, reading each aloud once it's finished. */
  async function follow(sent: string, mine: number) {
    const heardFrom = new Set<string>();
    for (let n = 0; n < MAX_POLLS; n++) {
      await new Promise((r) => setTimeout(r, pollMs));
      if (mine !== call) return;
      let answers: Answer[] = [];
      let pending = true;
      try {
        const res = await env.fetch(
          `${base}/answers?sent=${encodeURIComponent(sent)}`,
        );
        if (!res.ok) throw new Error(String(res.status));
        ({ answers, pending } = await res.json());
      } catch {
        continue;
      }
      if (mine !== call) return;
      for (const a of answers)
        if (a.final && !heardFrom.has(a.id)) {
          heardFrom.add(a.id);
          if (a.failed) note(a.name, "Couldn't answer.", "error");
          else {
            note(a.name, a.text, "bot");
            queue.push(a);
          }
        }
      const working = answers.filter((a) => !a.final).map((a) => a.name);
      if (!speaking && working.length) say(`${working.join(", ")} answering…`);
      speakNext();
      if (!pending) break;
    }
    if (mine !== call) return;
    waiting = false;
    if (!speaking) listen();
  }

  function speakNext() {
    if (speaking) return;
    const next = queue.shift();
    if (!next) {
      buttons();
      if (!waiting) listen();
      return;
    }
    if (!env.synth || !env.Utterance) {
      // No voice here: the answer is on the page.
      speakNext();
      return;
    }
    speaking = true;
    buttons();
    const u = new env.Utterance(forSpeech(next.text));
    const v = voiceFor(next.botId, bots, env.synth.getVoices(), env.lang);
    u.voice = v.voice;
    u.pitch = v.pitch;
    u.lang = env.lang;
    let over = false;
    const done = () => {
      if (over) return;
      over = true;
      speaking = false;
      speakNext();
    };
    u.onend = done;
    u.onerror = done;
    say(`${next.name} is speaking.`);
    env.synth.speak(u);
  }

  async function begin() {
    active = true;
    call++;
    queue = [];
    waiting = false;
    speaking = false;
    buttons();
    // On this device when the browser can; otherwise its own speech service, and the page says so.
    try {
      local =
        (await Recognition.available?.({
          langs: [env.lang],
          processLocally: true,
        })) === "available";
    } catch {
      local = false;
    }
    el("where").textContent = local
      ? "Your voice is recognised on this device."
      : "Your browser sends your voice to its maker's speech service to turn it into words.";
    listen();
  }

  function end(message = "Call ended.") {
    active = false;
    call++;
    queue = [];
    waiting = false;
    recognition?.abort();
    recognition = undefined;
    listening = false;
    if (speaking) env.synth?.cancel();
    speaking = false;
    heard.textContent = "";
    say(message);
    buttons();
  }

  startButton.addEventListener("click", () => void begin());
  stopButton.addEventListener("click", () => end());
  // Cancelling ends the utterance, which moves on to the next answer.
  skipButton.addEventListener("click", () => env.synth?.cancel());
  buttons();
  say("Press Start talking, then speak. The room decides which Bots answer.");
  return { end };
}

// In the browser, start on the call page. Anywhere else (a test importing this), do nothing.
const w = globalThis as unknown as Window & Record<string, unknown>;
if (w.document?.getElementById("call")) {
  startCall({
    doc: w.document,
    Recognition: (w.SpeechRecognition ?? w.webkitSpeechRecognition) as
      | RecognitionCtor
      | undefined,
    synth: w.speechSynthesis as Synth | undefined,
    Utterance: w.SpeechSynthesisUtterance as
      | (new (
          text: string,
        ) => Utterance)
      | undefined,
    fetch: (url, init) => w.fetch(url, init),
    newId: () => w.crypto.randomUUID(),
    lang: w.navigator.language || w.document.documentElement.lang || "en-US",
  });
}
