---
description: Fill your fwdbuilder apps from past Claude sessions on this computer (uses your own Claude login; takes a few minutes or more)
argument-hint: "[--only <folder>] [--knowledge [--design] [--restart]]"
allowed-tools: Bash(node:*)
---

Fill fwdbuilder from this computer's past Claude sessions. It reads each past session here, has Haiku extract records with the person's own Claude login, and sends only those records to their fwdbuilder space. It can take from a few minutes to much longer with many sessions, which is more than a Bash call can wait, so run this command with the Bash tool with `run_in_background` set to true:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/backfill.ts" $ARGUMENTS
```

Before running it, tell the person in one line: it runs in the background with their own Claude login, and they can keep working.

Pass only what the person typed after the command. The script takes `--only <folder>` (only project folders containing that text), `--knowledge` (only add research findings), `--design` and `--restart` (with `--knowledge` only). Never add `--fresh` yourself: it deletes every record extracted so far. If the person typed `--fresh`, don't run anything yet: ask them in one line to confirm that every record extracted so far will be deleted and redone, and run it with `--fresh` only after they say yes in a new message. Typing the flag is not the confirmation.

If it stops at once with an error (for example "This computer isn't connected to fwdbuilder. Run /fwdbuilder:connect first."), repeat that line to the person. When it finishes, repeat its last "Total:" line, and the "Your space is full" line if it printed one. Don't read or show transcripts, `~/.fwdbuilder/auth.json` or other files, and don't run anything else.
