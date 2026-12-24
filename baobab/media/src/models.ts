/**
 * The models that make the media, chosen per deployment as `provider:model`, through the AI SDK's
 * own providers. Each provider reads its key from its usual setting (OPENAI_API_KEY,
 * GOOGLE_GENERATIVE_AI_API_KEY and so on) unless one is passed.
 *
 *   MEDIA_VIDEO_MODEL=google:veo-3.1-fast-generate-preview
 *   MEDIA_SPEECH_MODEL=openai:gpt-4o-mini-tts
 */
import { createElevenLabs } from "@ai-sdk/elevenlabs";
import { createFal } from "@ai-sdk/fal";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createHume } from "@ai-sdk/hume";
import { createKlingAI } from "@ai-sdk/klingai";
import { createLMNT } from "@ai-sdk/lmnt";
import { createOpenAI } from "@ai-sdk/openai";
import { createReplicate } from "@ai-sdk/replicate";
import { createXai } from "@ai-sdk/xai";
import type { experimental_generateVideo, generateSpeech } from "ai";

export type VideoModel = Parameters<
  typeof experimental_generateVideo
>[0]["model"];
export type SpeechModel = Parameters<typeof generateSpeech>[0]["model"];

/** Where a provider is reached, when not its own address: a gateway, or a test. */
export type Reach = { baseURL?: string; apiKey?: string };

const VIDEO: Record<string, (id: string, r: Reach) => VideoModel> = {
  google: (id, r) => createGoogleGenerativeAI(r).video(id),
  fal: (id, r) => createFal(r).video(id),
  klingai: (id, r) => createKlingAI(r).video(id),
  replicate: (id, { baseURL, apiKey }) =>
    createReplicate({ baseURL, apiToken: apiKey }).video(id),
  xai: (id, r) => createXai(r).video(id),
};

const SPEECH: Record<string, (id: string, r: Reach) => SpeechModel> = {
  openai: (id, r) => createOpenAI(r).speech(id),
  elevenlabs: (id, r) => createElevenLabs(r).speech(id),
  google: (id, r) => createGoogleGenerativeAI(r).speech(id),
  fal: (id, r) => createFal(r).speech(id),
  lmnt: (id, r) => createLMNT(r).speech(id),
  hume: (_id, r) => createHume(r).speech(),
};

export const VIDEO_PROVIDERS = Object.keys(VIDEO);
export const SPEECH_PROVIDERS = Object.keys(SPEECH);

/** `provider:model` → its parts, or why it can't be used. */
export function parseModel(
  spec: string,
  known: string[],
): { provider: string; model: string } | { error: string } {
  const at = spec.indexOf(":");
  const provider = at > 0 ? spec.slice(0, at).trim().toLowerCase() : "";
  const model = at > 0 ? spec.slice(at + 1).trim() : "";
  if (!provider || !model)
    return {
      error: `"${spec}" isn't provider:model, such as ${known[0]}:<model>.`,
    };
  if (!known.includes(provider))
    return {
      error: `${provider} isn't one of the providers this supports: ${known.join(", ")}.`,
    };
  return { provider, model };
}

export function videoModel(spec: string, reach: Reach = {}): VideoModel {
  const p = parseModel(spec, VIDEO_PROVIDERS);
  if ("error" in p) throw new Error(p.error);
  return (VIDEO[p.provider] as (id: string, r: Reach) => VideoModel)(
    p.model,
    reach,
  );
}

export function speechModel(spec: string, reach: Reach = {}): SpeechModel {
  const p = parseModel(spec, SPEECH_PROVIDERS);
  if ("error" in p) throw new Error(p.error);
  return (SPEECH[p.provider] as (id: string, r: Reach) => SpeechModel)(
    p.model,
    reach,
  );
}
