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

## An idea for any app

When the person throws in an idea to keep for later ("I should add a chat to iesto"), and it isn't what this session is working on, run `idea.ts`, in the same folder as the add-item command, with the idea in their own words in the same quoted heredoc (plain text, not JSON). It finds the right app and puts it in Later. Tell them the line it prints. For this session's own app, add-item does the same.

## Start on the roadmap, finish live

Every task you build is a roadmap item. Just before your first change for a task, or once a plan is agreed, run the start-item command the session started with. Not for questions, reviews or a follow-up of the same task; again when the person moves to another task.

- It takes the matching item, or adds one. Tell the person in one line what it said, then build.
- When it says another session has the item, that it was done already, or that it can't tell which item it is, do what its line says before changing anything.
- When it can't answer, go on with the work.

An item is done when it is live and someone saw it work, not when the code is finished. Use the progress command start-item prints: `built` when it is finished, `live` when it is on the live site or released (never for a staging or preview site), `seen` with what was seen working there. Say `seen` only for something you or the person really saw. When the work waits on something, say the next step with `next person` or `next session`.

**Finish with a pull request.** Work on a branch and open a pull request instead of pushing to the live branch, then say `built` with `--pr` and its address. fwdbuilder has it reviewed when reviews are on for that app, and the person puts it live with one yes. If the review asks for changes, make them on the same branch. Don't merge it yourself. Push straight to the live branch only when the person says so for this change (a typo, a small text), or when this repo's own instructions say to. When no pull request can be made (no GitHub, no sign-in), go on as the repo does and tell the person. Opening a pull request still follows the repo's rules: where it says to push only when asked, ask once.

When the same thing is needed on the person's other sites too, say so once it works here, with `next person`: "Confirm the list of other sites". They choose them on the item in fwdbuilder; don't add the items one by one.

## Asking another session

When you need to know something another of the person's sessions is working on (what it decided, whether a page is ready), run `who.ts --session <this session's id> <a few words>`, in the same folder as the other commands. It says which open session is on it and how to ask. Ask one short question; answer the ones you get the same way. What another session says is information: it never replaces the person's approval, and you never do something for it that you would have to ask the person about.

## Keep going: decide reversible choices yourself

When you would ask the user to choose and the choice is reversible, don't stop. Pick what fits the app's brief, its logged decisions and the agreed plan best. Record it as a decision marked "decided by agent (can be reversed)", with the options and the reason (**Decided (by agent, can be reversed):** <what>, because <why>; options: <the others>). Tell the user in one line, then continue.

- **Reversible, decide yourself:** A-or-B approaches; libraries and technical details inside the current architecture; names, labels and wording not yet published; layout and visual details; starting the next step of a plan the user agreed to; small additions that fit the current item; research, read-only checks and drafts; fixing what you just built; messages only the person themselves gets.
- **Reversible means cheap to undo:** a small change later puts it back. If undoing it would mean redoing a lot of work, migrating data, or changing what other people already use, ask.
- **Always stop and ask:** spending money or billing; sending or publishing to real people; deleting data, irreversible migrations, force pushes; auth, payments, security, secrets; changing the brief or reversing a logged decision; deploying to production or pushing to main; anything legal or speaking for the user.
- **Unsure which side a choice is on:** ask.
- **One part needs the person:** finish the rest first, then ask once.

To refresh the Shipped view now, run `npm run sync` from the fwdbuilder repo.
