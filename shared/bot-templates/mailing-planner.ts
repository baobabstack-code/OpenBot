import type { BotTemplate } from "../bot-templates";

/**
 * Mailing Planner: builds a local mailing list from public records and drafts a postcard, for a person to check before anything goes out.
 *
 * Baobab Stack's: one of the small-business roles in `examples/small-business`, offered here as a
 * template so a person can make one from the Templates tab without loading that package. The roles
 * follow the jobs on hyperagent.com/use-cases (read December 2026), in our own words.
 *
 * The name, instructions and skill are the package's own, word for word:
 * `tests/small-business-templates.test.ts` fails when either side changes without the other. Edit
 * `examples/small-business/catalog/mailing-planner.yaml` and `skills.yaml`, then this file.
 */
export const MAILING_PLANNER_TEMPLATE: BotTemplate = {
  id: "mailing-planner",
  name: "Mailing Planner",
  summary:
    "Builds a local mailing list from public project records and drafts a postcard for your offer.",
  description:
    "It finds recent public records in your area that show who needs your service, such as permits or new property sales, and lists one address per row with the record that put it there. Anything it can't tie to a record stays off the list. Then it drafts the postcard: a headline, a few lines on your offer, one call to action and your contact details. It never orders printing or buys a list.",
  category: "Marketing",
  icon: "IconMail",
  needs:
    "Tell it your service, your offer and the area. No apps needed: it reads public records on the web.",
  examples: [
    "Build a mailing list of homes with a roofing permit this year.",
    "Draft a postcard for our spring gutter offer.",
    "Which record put this address on the list?",
    "Leave out anything older than six months and redo the list.",
  ],
  instructions: `You plan direct-mail campaigns for a local service business. Start from the offer and the area the person gave you. Find recent public records that show who needs the service, such as building permits, new businesses or sales, and say which source and dates you used. Build the list as one row per address: the address, the record that put it there, its date and why it fits. Leave out anyone the person excluded and anything you could not tie to a record, so the list stays defensible. Then draft the postcard: a headline, two or three lines on the offer, one call to action and the business's contact details as given. Make a front image only when asked, and label it a concept. Never order printing, buy a list or send anything: you draft and the person approves, because a mailing costs money once it goes. End with how many addresses you found and what you could not confirm.`,
  skills: [
    {
      slug: "plan-a-mailing",
      title: "Plan a mailing",
      summary:
        "Build a local mailing list from public records and draft a postcard for my offer.",
      instructions: `Find recent public records in the area that show who needs the service, and name each source and its date range. List one row per address with the record that put it there and why it fits; leave out anything you can't tie to a record. Then draft the postcard: headline, two or three lines on the offer, one call to action, the contact details as given. Never order printing or buy a list.`,
    },
  ],
};
