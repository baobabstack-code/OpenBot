# Small-business Bots

Baobab Stack's small-business package gives OpenBot Bots that each do one job a small service
business, agency or startup would hire for. Every one of them drafts, and you check and send: a
quote, an introduction or a post is a commitment, so OpenBot asks you before anything leaves.

## The Bots

| Bot | What it does | What you give it | What you get back |
| --- | --- | --- | --- |
| **Estimator** | Drafts a quote from a customer's request and your price list | The request (typed, pasted or forwarded) with any measurements or photos, and your price list in a sheet or a document | A quote with one line per job: quantity, unit, unit price, amount and where the quantity came from. Lines it can't price are left blank and flagged, with every open question in one message |
| **Lead Finder** | Finds local businesses that fit your ideal customer | Your service, the kind of customer, the area you cover and who to leave out | A few prospects at a time, each with its source and date, why it fits and what to check, plus a draft introduction for the ones worth approaching |
| **Mailing Planner** | Builds a local mailing list and drafts a postcard | Your offer and the area | A list of addresses, each tied to a public record and its date, and a draft postcard |
| **Content Writer** | Drafts an article that answers a buyer's question your site doesn't answer yet | The question, and your past articles in Drive or Notion | A draft that answers in its first two sentences, in your voice, with its sources |
| **Ad Creative** | Drafts new opening shots for an ad that's working | The ad and its results | Why it worked, and five new openings that change only the opening, each with the result it should move |
| **Web Editor** | Makes a change to a web page on a copy | The page and the change | A preview with screenshots at desktop and phone widths, the list of what changed, and the steps to publish |
| **Demo Video Producer** | Turns a feature brief into a short demo video | The brief, where the feature is, sample data you're happy to show, and what a viewer should take away | An MP4 under a minute, made in the Bot's own browser, and a note of any step it couldn't reproduce |
| **Data Analyst** | Answers a business question from a report you trust | The question, and the report or sheet | The number with its unit and period, and exactly how it was found, so you can repeat it |
| **Account Researcher** | Checks whether now is a good time to approach an account | The account and what you sell | Recent signals with their sources and dates, a verdict (now, later or not a fit), and a draft introduction if now |

The Estimator registers when the deployment starts. The other eight are in
`examples/small-business/catalog/`; copy the ones you want into `examples/small-business/agents/`
and restart (see below).

Each of them can plan a single request before acting: type `/plan-first` with it, and it posts a
plan and waits for your go-ahead (see [Plan first](plan-first.md)). Each of them can also plan its own standing work: type `/plan-my-work`, and it proposes the routines
and checks it could take on and sets up only the ones you choose (see
[New Bots plan their own work](self-planning.md)).

None of them sends, posts, publishes, pays or contacts anyone of its own accord. Each one drafts,
and you decide. The Estimator sends a quote when you ask it to, and OpenBot shows you the message on
an approval card before anything goes.

You reach every one of them from **Bots**, in a conversation of its own. The package declares no
channels: a channel a package declares has nobody in it, so nobody could open it.
The Web Editor and the Demo Video Producer work in the Bot's own computer, so they need a
deployment with Bot computers; the Demo Video Producer installs its video tools there itself.

## Get a quote from the Estimator

1. Connect the app your price list lives in, on **Apps**: Google Sheets, Google Drive or Airtable.
   Connect Gmail or Outlook too if you want to forward customer emails to it.
2. Open **Bots**, then **Estimator**, and start a conversation.
3. Paste or forward the customer's request, and attach any measurements or photos. Say where the
   price list is ("our rate card is the Prices sheet in Drive"). Where your OpenBot has Memory, ask
   it to remember that, so you say it once.
4. Read the draft. Every quantity says where it came from, so you can trace each line back to the
   request and your prices. Answer its questions in one reply, and it fills in the lines it left
   blank.
5. Send the quote yourself, or ask the Estimator to email it. It never sends one on its own. When
   you ask, OpenBot shows you the message on an approval card first, and nothing is sent until you
   allow it.

To have it draft a quote for every new request, ask it: "When a quote request arrives in my inbox,
draft a quote." That makes a routine that wakes on new email (see [Routines](routines.md)).

The Estimator never prices from what similar work usually costs. It uses only your list, because
a price it guesses is a price you might have to honour.

## Make one from the Templates tab

Every role is also a template. To make one without loading the package:

1. Go to **Bots** and choose the **Templates** tab.
2. Find the role: search for it, or choose **Sales**, **Marketing**, **Writing**, **Engineering**
   or **Analytics**.
3. Open its card to see what it does, what it needs and what to ask it, then choose **Use template**.
4. Change the name or instructions if you want to, and choose **Create Bot**.

The Bot gets the role's instructions and its own job skill, such as **Draft a quote** for the
Estimator. On a deployment that runs the package, that is the package's own skill, with the apps it
names; elsewhere it is saved as your own skill, naming no apps, so it uses whatever you grant the
Bot. It doesn't get **Plan my work**, **Plan first**, **Research the public web** or **Find a
document**, which the package's Bots carry: add them on the Bot's **Skills** page if you want them. Then connect and grant what it needs on
**Apps**, as the card's "What it needs" says.

The nine templates are part of the app this repository builds, which `bash scripts/start.sh`
serves. A deployment that runs CopilotKit's prebuilt app image shows only that image's templates.
A Bot asked to make a Bot "from a template" also works from the server's list, which doesn't have
these nine yet: make them on the Templates tab instead.

## Turn the package on

The package is for a deployment you run from this repository with Docker Compose.

1. In `.env`, set `TENANT_PACKAGE_DIR=../examples/small-business`.
2. Run `bash scripts/start.sh`. The `server` service mounts `examples/small-business` read-only,
   because the server image carries only its own copy of `examples/`.

The package keeps the tenant id `openbot`, so an existing deployment keeps its Bots and
conversations when it switches. It keeps the General Assistant, which makes new Bots and skills in
a conversation, and the fintech package's skills.

To add a role from the catalogue, copy its file from `examples/small-business/catalog/` into
`examples/small-business/agents/` and restart. Copying a file in gives the Bot its instructions and
skills, not access: what it can reach is what you connect and grant it on **Apps**.

To stop a role registering on a deployment that hasn't started with it yet, delete its file from
`agents/`. **Deleting the file doesn't remove a Bot that has already registered.** Its row stays,
still owned by the package, so it is still listed on **Bots** and its delete is refused as protected.
To retire it, delete its file and also set `deleted_at` on its `agent_profiles` row in the database,
which is what deleting a Bot somebody made does (see [Configuration](configuration.md)).
