---
description: Show the last thing this computer sent to fwdbuilder, and where the rest are kept
allowed-tools: Bash(node:*)
---

Show what this computer last sent to fwdbuilder. Run this command with the Bash tool:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/sent.ts"
```

Show the person its output as it is, in a code block. Then, in one line, say where the other recent posts are kept (the folder it printed) and that every field is explained at https://fwdbuilder.com/what-we-send. Don't open, summarize or change the files in that folder, never show `~/.fwdbuilder/auth.json`, and don't run anything else.
