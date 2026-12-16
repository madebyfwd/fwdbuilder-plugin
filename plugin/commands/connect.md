---
description: Connect this computer to your fwdbuilder space (opens a browser page to approve it)
argument-hint: "[--url <address>] [--local]"
allowed-tools: Bash(node:*)
---

Connect this computer to fwdbuilder. Run this command with the Bash tool, with a timeout of 600000 ms (it waits about 9.5 minutes for the person to approve, so it always ends inside that timeout):

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/connect.ts" $ARGUMENTS
```

Before running it, tell the person in one line: a browser page will open on fwdbuilder; check that it shows this computer's name, then click Approve.

When it finishes, repeat its last line to the person (for example "Connected to Alex's apps."). If it printed a code and a link, and the page didn't open, give them the link. If it says it can't save the connection and prints a line starting with `! node`, the sandbox blocked it: don't retry it yourself, in or out of the sandbox. Give the person that `! node …` line exactly as printed and tell them to type it here to connect. Never show or repeat the contents of `~/.fwdbuilder/auth.json`. Don't run anything else.
