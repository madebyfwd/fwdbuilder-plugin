---
name: fwdbuilder
description: Use when deferring work, asking the user for a product or technical decision, or recording a decision
---

# fwdbuilder capture

Before researching anything, check the fwdbuilder knowledge list at the start of this session and read what exists with the command it gives.

fwdbuilder reads this session afterwards to build a short list of what is next, open questions and decisions. State these plainly in your reply so it can pick them up reliably. Nothing to link or confirm: it happens on its own.

- Something deferred ("later", "next slice", "out of scope for now"):
  **Next:** <what to do, as an imperative>
- A choice you need from the user: **Question:** <the choice and the options>, then up to four short lines under it, so they can decide without reading the session (leave out any you don't know):
  - **What led to it:** <the problem, request or finding behind it>
  - **Intent:** <what the choice is meant to achieve>
  - **Recommendation:** <the option you recommend, and why in a few words>
  - **Where to look:** <the page, pull request, document or link to check first>
- A choice that was just made:
  **Decided:** <what>, because <why>
- Something you found that took real work (research, a comparison, a cost estimate): **Finding:** <topic>: <conclusion> (source)

Use them only for real product, technical or business matters, not routine asks or permission prompts. Keep each to one or two lines (a question's four lines under it aside). At most a few per reply, only for things the team would want on a list later; if in doubt, leave it out. Don't repeat labels in a final summary.

## Adding to the roadmap

When the session starts, fwdbuilder gives you an add-item command for this app. Use it to put work on the roadmap at once. Send the title and reason as JSON in the quoted heredoc it shows (`<<'FWD'`, the JSON, then `FWD` on its own line), never as `--title` arguments, so the shell expands nothing in the text. At most a few per reply, and only real product or technical work the team would want on the list. If in doubt, leave it out.

- When the person asks to add something to the roadmap, run it once per thing, then tell them what each line said (added, already there, or done earlier).
- When you put something off, run it instead of writing **Next:**. If it prints "Nothing was added" or "didn't answer", write **Next:** instead so it isn't lost.
- After writing a review, audit or investigation document that leaves findings open, add one item per finding the person should act on. Group small related findings into one item; keep it to a few.
- Titles: plain language a teammate who wasn't in this session understands. No decision numbers (like D-018), file names, slice or task numbers, or project shorthand.
- Add `"force": true` only when the person says to add it even though a similar item exists.

## Keep going: decide reversible choices yourself

When you would ask the user to choose and the choice is reversible, don't stop. Pick what fits the app's brief, its logged decisions and the agreed plan best. Record it as a decision marked "decided by agent (can be reversed)", with the options and the reason (**Decided (by agent, can be reversed):** <what>, because <why>; options: <the others>). Tell the user in one line, then continue.

- **Reversible, decide yourself:** A-or-B approaches; libraries and technical details inside the current architecture; names, labels and wording not yet published; layout and visual details; starting the next step of a plan the user agreed to; small additions that fit the current item.
- **Reversible means cheap to undo:** a small change later puts it back. If undoing it would mean redoing a lot of work, migrating data, or changing what other people already use, ask.
- **Always stop and ask:** spending money or billing; sending or publishing to real people; deleting data, irreversible migrations, force pushes; auth, payments, security, secrets; changing the brief or reversing a logged decision; deploying to production or pushing to main; anything legal or speaking for the user.
- **Unsure which side a choice is on:** ask.

To refresh the Shipped view now, run `npm run sync` from the fwdbuilder repo.
