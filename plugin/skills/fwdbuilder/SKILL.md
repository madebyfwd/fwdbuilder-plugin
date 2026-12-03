---
name: fwdbuilder
description: Use when deferring work, asking the user for a product or technical decision, or recording a decision
---

# fwdbuilder capture

Before researching anything, check the fwdbuilder knowledge list at the start of this session and read what exists with the command it gives.

fwdbuilder reads this session afterwards to build a short list of what is next, open questions and decisions. State these plainly in your reply so it can pick them up reliably. Nothing to link or confirm: it happens on its own.

- Something deferred ("later", "next slice", "out of scope for now"):
  **Next:** <what to do, as an imperative>
- A choice you need from the user:
  **Question:** <the choice and the options>
- A choice that was just made:
  **Decided:** <what>, because <why>
- Something you found that took real work (research, a comparison, a cost estimate): **Finding:** <topic>: <conclusion> (source)

Use them only for real product, technical or business matters, not routine asks or permission prompts. Keep each to one or two lines. At most a few per reply, only for things the team would want on a list later; if in doubt, leave it out. Don't repeat labels in a final summary.

## Adding to the roadmap

When the session starts, fwdbuilder gives you an add-item command for this app. Use it to put work on the roadmap at once. Send the title and reason as JSON in the quoted heredoc it shows (`<<'FWD'`, the JSON, then `FWD` on its own line), never as `--title` arguments, so the shell expands nothing in the text. At most a few per reply, and only real product or technical work the team would want on the list. If in doubt, leave it out.

- When the person asks to add something to the roadmap, run it once per thing, then tell them what each line said (added, already there, or done earlier).
- When you put something off, run it instead of writing **Next:**. If it prints "Nothing was added" or "didn't answer", write **Next:** instead so it isn't lost.
- After writing a review, audit or investigation document that leaves findings open, add one item per finding the person should act on. Group small related findings into one item; keep it to a few.
- Titles: plain language a teammate who wasn't in this session understands. No decision numbers (like D-018), file names, slice or task numbers, or project shorthand.
- Add `"force": true` only when the person says to add it even though a similar item exists.

To refresh the Shipped view now, run `npm run sync` from the fwdbuilder repo.
