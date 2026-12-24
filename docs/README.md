# OpenBot docs

Start with [How OpenBot works](how-openbot-works.md): what a Bot has, and where you set each part for one Bot, every Bot or everyone. Then the root [README](../README.md), and these references:

- [Using OpenBot](using-openbot.md): Home, writing to a Bot while it works, signing a Bot in to a site and signing it out, getting a Windows computer, a Windows computer that's asleep and waking it, Back and the keyboard shortcuts, reporting a bug, saving code changes to GitHub, importing from another assistant, and deleting your account.
- [Proactivity and the Chief of Staff](proactivity.md): Bots that tell you when something needs you, and one Bot that hears from all of them and brings you what needs you: a morning brief at 8:00 your time on weekdays, then every 4 hours, or on the schedule you choose. What your Bots looked at, and how many looks a day.

- [Architecture](architecture.md): services, ports, browser governance, computers, components, plugins, knowledge, and security boundaries.
- [Configuration](configuration.md): environment variables and tenant package YAML.
- [Personal edition](personal-edition.md): OpenBot for one person, with no sign-in.
- [Development](development.md): local setup, migrations, ports, and quality checks.
- [Don't break the API or the database](api-and-migrations.md): the hard rules every change to the API, an app's requests or the database keeps. Read it first.
- [App guidelines](app-guidelines.md): the one color scheme every app keeps to, what OpenBot Mobile covers at launch, and the stack it is built with.
- [The design system](design-system.md): tokens, primitives, fonts, icons and pictures, building a screen from Figma, and the rules for changing them. Read it before you change one.
- [The API spec](../api/README.md): the REST API in OpenAPI and the live channels in AsyncAPI, the client generated from them, and how to change them.
- [API versions and compatibility](api-versioning.md): what counts as breaking, deprecation, the 12-month support window, minimum app versions, the launcher contract, the security floor, and what CI stops.
- [Small-business Bots](small-business-bots.md): Baobab Stack's package of nine Bots that each do one job (quotes, prospects, direct mail, articles, ads, website changes, demo videos, report answers and account timing), each drafting for you to check and send; how to make one from the Templates tab, and how to turn the package on.
- [Evals](evals.md): Baobab Stack grades your Bots' replies against rubrics you write, in Langfuse, through the `baobab/evals-sync` worker: what is graded, where you see it, where the data goes, and asking a Bot how it's scoring.
- [Your Bots, on one page](fleet.md): Baobab Stack's fleet page, every Bot you own with its runs, failures, spend, pass rate and what's waiting on you, and how to set it up.
- [New Bots plan their own work](self-planning.md): each new Bot you own proposes the routines and proactive checks it could take on, and sets up only the ones you choose; how to ask again with `/plan-my-work`.
- [What your Bots know, on one page](knowledge.md): Baobab Stack's knowledge page, what your Bots recall about you and your business and how they do their jobs, with Accept, Correct, Pause and Forget on each fact.
- [Catch up on what you missed](catch-up.md): Baobab Stack's catch-up page, every conversation with something unread and, when you ask, what happened, what was decided and what's waiting on you.
- [Plan first](plan-first.md): a Bot that plans and asks Go ahead, Change it or Cancel before it acts, switched on per Bot or used for one request with `/plan-first`.
- [Group rooms: Bots that know when to speak up](group-room.md): Baobab Stack's group room page, where you write in a shared conversation without naming a Bot and an AI model asks the Bots whose job fits, or none, and says why; or talk to the room and hear each Bot answer in its own voice.
- [Video and audio from your Bots](media.md): Baobab Stack's media tools, a short video from a description or spoken audio from words, shared as a link that expires, and the daily limits on what they cost.
- [Run Baobab Stack on one server](../deploy/baobab/README.md): OpenBot with the fork's app and the small-business Bots, all nine Baobab services and HTTPS on one low-cost VPS with Docker Compose, step by step, with free accounts for everything else. [Under Coolify](../deploy/baobab/coolify/README.md) on a server that runs other apps too.
- [Bots](coworkers.md): durable Bot profiles, conversations, visibility, deletion, and external AG-UI registration.
- [Connect your agent's framework](agent-frameworks.md): the few lines a LangGraph, Pydantic AI, Mastra, CrewAI, Claude Agent SDK, Agno, CopilotKit, AWS Strands or A2A agent needs so its model is told the Bot's role and tool guidance.
- [Approvals](approvals.md): which actions a Bot asks before, the order that decides it, what an admin can close, a Bot's Connectors in Bot admin (Allowed, Ask first or Off per action), and app requests.
- [Routines](routines.md): the one list of routines, goals and proactive checks, how the server fires them, and who they run as.
- [Automatic Learning](automatic-learning.md): which Bots contribute conversations to a Learning container, and receive its published skills.
- [Public-web research](web-research.md): search and page reading through Parallel, Exa or Firecrawl.
- Plugins, one connector per page — what an administrator registers, what each person consents to, and what the failures mean:
  - [Composio](plugins/composio.md): a broker, and so a catalogue of apps rather than a single connector.
  - [Arcade](plugins/arcade.md): the other broker, and the setup an Arcade project needs that Composio does not.
  - [Google Drive](plugins/google-drive.md)
  - [Notion](plugins/notion.md)
  - [MCP servers added by URL](plugins/mcp-by-url.md)
- [Deployment](deployment.md): the container, what is in the image, minimum sizes, updating to a newer release with Helm or Docker Compose, and the platform notes.
- Kubernetes: the Helm charts published with each release, `openbot-bundle` (OpenBot and Intelligence together, on one PostgreSQL server) and `openbot` (OpenBot alone, pointed at an Intelligence that already runs), plus the optional `openbot-agent`, installed beside either to let CopilotKit run your upgrades. Each chart's guide (`helm show readme`) covers what a cluster needs before it and the values that differ per cloud. From the release after v1.1.2, both connect a team install to CopilotKit's management service by default; see [CopilotKit management on Kubernetes](managed-upgrades.md).
- [Releasing](releasing.md): how a release is proposed, reviewed and published.
- [Releases and upstream integration](upstream-upgrades.md): integrating upstream into customer source, kept separate from deploying an accepted release.
- [Explicit local updates](local-updates.md): `bun scripts/update.ts local`, which updates a known source checkout at a maintenance boundary.
- [Kubernetes release promotion](kubernetes-upgrades.md): `bun scripts/update.ts kubernetes`, which promotes a release through the `openbot` Helm chart.
- [CopilotKit management on Kubernetes](managed-upgrades.md): the management agent both charts install by default, exactly what it sends to CopilotKit, how to turn it off, the Admin → Managed updates screen, and how to let CopilotKit run your upgrades.
- [Installer runbook](installer-runbook.md): build an installer, release it, install it on a clean machine, and check that it is the build you meant.
- [Windows desktop signing](windows-signing.md): protected Azure Key Vault signing and verification of the app and NSIS installer.
- [Desktop install](desktop-install.md): the desktop app's setup flow, who owns each step, and the decisions behind it.
- [Desktop updates](desktop-updates.md): how OpenBot Desktop updates itself, and how the installation follows it.
- [Desktop provider OAuth](../desktop/PROVIDER_OAUTH.md): xAI and Cloudflare model sign-in and what a distributor configures for it in a desktop build.
- [Desktop telemetry](../desktop/TELEMETRY.md): every event the desktop app sends, and what it carries.
- [Product telemetry](TELEMETRY.md): the server's usage events, what they carry, and how to turn them off, with example PostHog queries in [telemetry-queries.sql](telemetry-queries.sql). It also notes the management connection a Kubernetes team install makes by default.
- [First-use starter tasks](testing/first-use-tour.md): the starter tour offered before a first conversation, and how it was tested.

Do not include credential values, customer data, transcripts, or local-only notes in public docs.
