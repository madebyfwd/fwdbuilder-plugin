#!/bin/sh
# Waits, next to a session that stopped or was just opened, for a message the person types on fwdbuilder's Sessions page (D-111). Claude Code runs it in the
# background (asyncRewake): exit 2 wakes the session with what is on stderr. Plain sh, so a session left open all day costs next to nothing.
# Only in a session a person has open: `claude -p` would wait for it, and a cloud computer sleeps.
[ "$CLAUDE_CODE_ENTRYPOINT" = "cli" ] || exit 0
[ "$CLAUDE_CODE_REMOTE" = "true" ] && exit 0
[ "$FWDBUILDER_EXTRACTING" = "1" ] && exit 0
# Git Bash can't see whether Claude Code still runs, so Windows waits for another way.
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) exit 0 ;; esac
# A `claude -p` that a session starts itself looks like a session a person has open.
case " $(ps -o args= -p "$PPID" 2>/dev/null) " in *" -p "*|*" --print "*) exit 0 ;; esac
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 0
# Reads the hook's input, and prints the session's mailbox and this waiter's own mark; nothing when there is nothing to wait for.
out=$(node "$here/wait-start.ts") || exit 0
[ -n "$out" ] || exit 0
box=$(printf '%s\n' "$out" | sed -n 1p)
mark=$(printf '%s\n' "$out" | sed -n 2p)
n=0
# Two days at most: Claude Code ends a hook that takes longer.
while [ "$n" -lt 57000 ]; do
  # Another waiter took over, the person wrote in the terminal, or the session ended.
  [ "$(cat "$box/waiting" 2>/dev/null)" = "$mark" ] || exit 0
  # Says it is still here: a waiter killed with its Claude Code can't take its mark away.
  printf . > "$box/alive"
  # Claude Code is gone without saying so.
  kill -0 "$PPID" 2>/dev/null || { rm -f "$box/waiting"; exit 0; }
  for f in "$box"/*.msg; do
    [ -f "$f" ] || continue
    # Taken by moving it, so one message wakes one session once.
    mv "$f" "${f%.msg}.read" 2>/dev/null || continue
    rm -f "$box/waiting"
    printf . >> "$box/wakes"
    cat "${f%.msg}.read" >&2
    exit 2
  done
  # The process that asks fwdbuilder may have stopped: every minute, start it again when it left no sign for one.
  n=$((n + 1))
  [ $((n % 20)) -eq 0 ] && [ -z "$(find "$box/../../locks/mail.lock" -mmin -1 2>/dev/null)" ] && node "$here/mail.ts" --start >/dev/null 2>&1
  sleep 3
done
rm -f "$box/waiting"
