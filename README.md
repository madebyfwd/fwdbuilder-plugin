# fwdbuilder plugin for Claude Code

fwdbuilder is a shared home for building apps with AI: [fwdbuilder.com](https://fwdbuilder.com).

This plugin watches your Claude Code sessions and picks out what matters: what's next, open questions and decisions. It sends those short records to your fwdbuilder space, so everyone on the app can see them.

**Transcripts never leave your computer.** The plugin reads them on your computer, with your own Claude login, and sends only the records it extracts: short quotes with secrets removed, repo names and folders, branch names and commit subjects. See exactly what is sent: https://fwdbuilder.com/what-we-send

**Roadmap check.** After a session, when something changed (a goal, your focus or the roadmap) and at most every 10 minutes, the plugin asks Claude Haiku, on your computer and with your own Claude login, to check your goals against your focus and the app's roadmap, and to keep each app's Next short. Only its short answer is sent back.

## Install

Works on a Mac and on Windows. You need Claude Code and Node.js 22.18 or later; on Windows, install Claude Code with its Windows installer (`irm https://claude.ai/install.ps1 | iex` in PowerShell), not npm.

In a terminal (Terminal on a Mac, PowerShell on Windows), run:

```
claude plugin marketplace add madebyfwd/fwdbuilder-plugin
claude plugin install fwdbuilder@fwdbuilder
```

Install only from `madebyfwd/fwdbuilder-plugin`. This plugin runs on your computer, so don't install a copy from anywhere else.

## Connect your computer

In Claude Code, run:

```
/fwdbuilder:connect
```

It opens app.fwdbuilder.com in your browser. Check that the page shows this computer's name, then click Approve. Your sessions start showing up in your space.

## Claude Code in the cloud

Sessions you start from the Claude app or claude.ai run in a fresh container each time, so they can't run `/fwdbuilder:connect`. Two steps instead:

1. Add the plugin to your Claude account, once for all your repos: on [claude.ai/customize/plugins](https://claude.ai/customize/plugins), choose Add, then Add marketplace, enter `madebyfwd/fwdbuilder-plugin`, and add fwdbuilder. (Cloud sessions don't load a marketplace named in a repo's `.claude/settings.json`.)
2. In fwdbuilder, open Settings, then Connected Macs, and click Add a cloud key. Save the key as a network secret on your Claude cloud environment: host `app.fwdbuilder.com`, sent as `Authorization: Bearer`. You can also ask Claude, in a cloud session, to save your fwdbuilder cloud key: it opens a form where you paste it. The key never goes in your repo.

Until fwdbuilder accepts your key, a cloud session sends only an empty check, so someone who has the plugin but no fwdbuilder key sends nothing about their session. A key saved mid-session is picked up within about a minute of use. A plugin added mid-session needs a new session.

What shipped, and work you ask for on the Competitors and Design pages, still come from your own computer, not from cloud sessions.

Use a personal environment for this: every session on an environment sends its secrets, so on a shared one your teammates' sessions would post under your key.

## Update

```
claude plugin marketplace update fwdbuilder
claude plugin update fwdbuilder@fwdbuilder --scope user
```

Then restart your Claude Code sessions.

## Changes

This repo is published from fwdbuilder's own source; pull requests here are not merged. Questions or problems: open an issue.
