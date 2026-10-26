---
name: note-the-gap
description: Record a gap between the original Outlive and this port in docs/GAPS.md and commit it. Use when the user says "note the gap", or on your own whenever a task turns up something the original game does that the port lacks or approximates (an unmodelled branch, effect, rule, sprite, sound or limit), even if it is out of the current task's scope. Also use when closing a gap, to remove its entry.
---

# Note the gap

`docs/GAPS.md` is the backlog of known differences between the original game and the port. The user empties it later, one entry at a time, so each entry must let a fresh session start work cold.

## Noting a gap

1. **Dedupe.** Read `docs/GAPS.md`. If an entry already covers this gap, update it with what you learned instead of adding a second one.
2. **Write the entry** under `## Open`, newest first, in this shape:

   ```markdown
   ### <Short name of the missing behaviour>

   - **Original:** what the game does, with the native addresses that prove it (`0x4e9d80`, CONST/STRING ids, payload offsets).
   - **Port:** what the port does instead, or that it does nothing, with `file:line` or function names.
   - **Start here:** the decompile functions to read first and the port functions/files the change will touch.
   - **Notes:** anything already verified, open questions, test ideas, rough size (small / medium / large).
   ```

   Write only what you verified. Mark guesses as guesses. An entry whose evidence is an address and a function name beats a paragraph of description.
3. **Commit immediately**, on its own, `docs/GAPS.md` only: `git add docs/GAPS.md && git commit -m "GAPS: <short name>"` with the attribution trailer. Don't fold it into an unrelated commit, and don't wait for the current task to finish.
4. Tell the user in one line which gap you noted, then carry on with the task.

## Closing a gap

When a change closes a gap, delete its entry in the same commit as the fix. If the fix closes only part of it, rewrite the entry to describe what's left.
