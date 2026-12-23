import type { BotTemplate } from "../bot-templates";
import { ACCOUNT_RESEARCHER_TEMPLATE } from "./account-researcher";
import { AD_CREATIVE_TEMPLATE } from "./ad-creative";
import { CONTENT_WRITER_TEMPLATE } from "./content-writer";
import { DATA_ANALYST_TEMPLATE } from "./data-analyst";
import { DEMO_VIDEO_PRODUCER_TEMPLATE } from "./demo-video-producer";
import { ESTIMATOR_TEMPLATE } from "./estimator";
import { LEAD_FINDER_TEMPLATE } from "./lead-finder";
import { MAILING_PLANNER_TEMPLATE } from "./mailing-planner";
import { WEB_EDITOR_TEMPLATE } from "./web-editor";

/**
 * Baobab Stack's role gallery: the nine small-business roles of `examples/small-business`, as
 * templates on the Templates tab. Kept in one list, added to `BOT_TEMPLATES` with one line, so the
 * fork's change to CopilotKit's `shared/bot-templates.ts` stays two lines when upstream releases are
 * merged.
 */
export const SMALL_BUSINESS_TEMPLATES: readonly BotTemplate[] = [
  ESTIMATOR_TEMPLATE,
  LEAD_FINDER_TEMPLATE,
  ACCOUNT_RESEARCHER_TEMPLATE,
  MAILING_PLANNER_TEMPLATE,
  CONTENT_WRITER_TEMPLATE,
  AD_CREATIVE_TEMPLATE,
  DEMO_VIDEO_PRODUCER_TEMPLATE,
  WEB_EDITOR_TEMPLATE,
  DATA_ANALYST_TEMPLATE,
];
