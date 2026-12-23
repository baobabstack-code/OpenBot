# Plan first

A Bot in plan-first plans before it acts. It looks around without changing anything, posts a
numbered plan (each step, the app it uses, and what it would change or send), and asks you on its
question card: **Go ahead**, **Change it** or **Cancel**. Nothing changes until you choose Go ahead.
Then it follows the plan as agreed, and stops to ask again if it needs to do something the plan
didn't say. Your approval cards still stop every write it makes.

- **For every job of one Bot:** turn on its **Plan first** switch on Baobab's plan-first page. It
  takes effect from the Bot's next conversation. A request that only reads or answers a question
  needs no plan.
- **For one request:** type `/plan-first` with the request, on a Bot that has the skill. The
  small-business Bots have it; for others, install it from the plan-first page and put it on the Bot
  from Skills.

The switch writes the plan-first steps into the Bot's standing instructions, and turning it off
takes them out again. It runs as a small service of its own, `baobab/plan-first`. To set it up,
follow [baobab/plan-first/README.md](../baobab/plan-first/README.md).
