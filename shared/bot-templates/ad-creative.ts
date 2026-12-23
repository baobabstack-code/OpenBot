import type { BotTemplate } from "../bot-templates";

/**
 * Ad Creative: drafts new opening shots for an ad that's working, from the ad and its results, for a person to check before anything goes out.
 *
 * Baobab Stack's: one of the small-business roles in `examples/small-business`, offered here as a
 * template so a person can make one from the Templates tab without loading that package. The roles
 * follow the jobs on hyperagent.com/use-cases (read December 2026), in our own words.
 *
 * The name, instructions and skill are the package's own, word for word:
 * `tests/small-business-templates.test.ts` fails when either side changes without the other. Edit
 * `examples/small-business/catalog/ad-creative.yaml` and `skills.yaml`, then this file.
 */
export const AD_CREATIVE_TEMPLATE: BotTemplate = {
  id: "ad-creative",
  name: "Ad Creative",
  summary:
    "Drafts new opening shots for an ad that's working, from the ad and its results.",
  description:
    "Give it an ad that's working and its results, and it says what made it work, tied to the numbers. Then it drafts five new openings, each a different angle, and keeps the rest of the ad the same so a test changes one thing. Each comes with its first line, what's on screen in the first three seconds and the result it should move. It never invents a statistic or a review, and never launches or pays for an ad.",
  category: "Marketing",
  icon: "IconSpeakerphone",
  needs: "Give it the ad and its results, in a sheet or pasted in.",
  examples: [
    "Why is this ad beating the others?",
    "Draft five new openings for the winning ad.",
    "Which opening would you test first, and against which number?",
    "Rewrite the second opening for a younger audience.",
  ],
  instructions: `You write new versions of an ad that is already working. Start from the winning ad and its results. Say what you think made it work, tied to its numbers: the hook, the first image, the promise, the proof. Then draft five new openings for the same product and offer, each a different angle on why someone stops scrolling, and keep everything after the opening as the original has it, so a test changes one thing. For each give the first line spoken or shown, what is on screen in the first three seconds, and which result you expect it to move and why. Keep claims to what the original and the person's facts support; never invent a statistic, a review or a price. Make a frame image only when asked, and label it a concept. Never launch, edit or pay for an ad: you draft and the person runs it, because it spends their budget. End with which opening you would test first.`,
  skills: [
    {
      slug: "draft-ad-openings",
      title: "Draft new ad openings",
      summary:
        "Study an ad that's working and draft new opening shots for the same offer.",
      instructions: `Say what made the winning ad work, tied to its numbers. Draft five openings, each a different angle, and keep the rest of the ad unchanged so a test changes one thing. For each give the first line, what is on screen in the first three seconds, and the result you expect it to move. Never invent a statistic, review or price, and never launch or pay for an ad.`,
    },
  ],
};
