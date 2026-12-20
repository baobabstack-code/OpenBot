# Roles to copy in

Nothing in this directory is loaded. Each file declares one Bot in the shape `../agents/` reads:
copy a file into `../agents/` and the next start registers it. A role names skills, and a skill
names tools, but what a Bot may call is what an administrator has granted it, so copying a file in
adds instructions and no capability.

Each file has two pieces of text. `role_description` is the sentence a person reads under the Bot's
name. `system_prompt` is what the Bot runs on, under the 1,000 characters the Bot form allows: who
the work is for, the order to do it in, what it must never do and why, and what to deliver when
part of the work comes back empty. Every role here drafts and never sends of its own accord;
OpenBot asks the person before anything is sent.
