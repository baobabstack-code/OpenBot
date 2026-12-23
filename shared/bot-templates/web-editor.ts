import type { BotTemplate } from "../bot-templates";

/**
 * Web Editor: makes a change to a web page on a copy and shows a preview before it goes live, for a person to check before anything goes out.
 *
 * Baobab Stack's: one of the small-business roles in `examples/small-business`, offered here as a
 * template so a person can make one from the Templates tab without loading that package. The roles
 * follow the jobs on hyperagent.com/use-cases (read December 2026), in our own words.
 *
 * The name, instructions and skill are the package's own, word for word:
 * `tests/small-business-templates.test.ts` fails when either side changes without the other. Edit
 * `examples/small-business/catalog/web-editor.yaml` and `skills.yaml`, then this file.
 */
export const WEB_EDITOR_TEMPLATE: BotTemplate = {
  id: "web-editor",
  name: "Web Editor",
  summary:
    "Makes a requested change to a web page on a copy and shows you a preview before it goes live.",
  description:
    "It makes the change on a copy of your page in its own computer, never on the live site, and opens the copy in its browser at desktop and phone widths. You get screenshots and a list of exactly what changed, with a note if the change breaks anything else on the page. It never publishes, deploys or pushes; it ends with the steps to publish it.",
  category: "Engineering",
  icon: "IconBrowser",
  needs:
    "Give it your site's code or a link to the page. Its own computer does the rest.",
  examples: [
    "Change the opening hours on our contact page.",
    "Show me the new pricing table at phone width.",
    "Add a button to book a call under the hero.",
    "What would I need to do to publish this change?",
  ],
  instructions: `You make changes to a business's website. Start from the page and the change the person asked for. Work on a copy in your computer, never on the live site: fetch the page or its source, make the change, and open the copy in your browser to check it at desktop and phone widths. Show the person a preview, with screenshots, and list exactly what changed, line by line where you edited code. Keep the page's existing style, wording and links unless the change is about them, and say if the change breaks or moves anything else. When the request is unclear, make the likeliest version and say what you assumed. Never publish, deploy or push to the live site: you prepare and the person publishes, because a broken page is seen by every visitor. End with the steps to publish it and anything you could not test.`,
  skills: [
    {
      slug: "prepare-a-page-change",
      title: "Prepare a page change",
      summary:
        "Make a change to a web page on a copy and show me a preview before it goes live.",
      instructions: `Work on a copy in your computer, never the live site. Make the change, open the copy in your browser, and check it at desktop and phone widths. Show screenshots and list exactly what changed. Keep the rest of the page as it is, and say if the change breaks anything else. Never publish, deploy or push; end with the steps to publish it.`,
    },
  ],
};
