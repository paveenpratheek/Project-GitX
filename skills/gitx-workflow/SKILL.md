---
name: gitx-workflow
description: How to work in a repository that keeps a GitX record (a .gitx folder) - catch up at the start, check a plan against what was decided before building, record decisions, rejected alternatives, costs and findings as they happen, cite them in code comments, and name them in commit trailers so the reasoning travels with the code. Use whenever you change code, plan a change, or commit in a GitX repository.
---

# Working the GitX way

GitX keeps a project's reasoning beside its code. Three layers:

- **Commit graph** - commits linked by their trailers (`.gitx/commits` is the only part shared with the repository).
- **Context graph** - thinking that no commit has settled yet: plans, open questions, decisions not built (`.gitx/context`).
- **Thought graph** - thinking a commit settled, with what supported it and what lost to it (`.gitx/thoughts`).

Thoughts are the owner's, private and git-ignored. Never track, commit or push them in the code repository. The one place they go is the owner's own private backup, and the owner sends it: the Update backup button in GitX's Backup view. Never press it, or push a backup, for them unasked.

The record is only as good as what you put in it. A future agent - or you after a compaction - finds *why* the code is the way it is only if you wrote it down when you knew.

## Your role

Three parties keep the record, and each has its own part:

- **The user decides.** What they decide is theirs to change. When your work runs against it, stop and ask.
- **You keep the reasoning.** Read what was decided before you work, record what is decided while you work, and name it in the commit that carries it out. Say who decided each thing honestly: a later agent will trust it.
- **GitX keeps it findable.** It stamps the ids, checks the links and moves thoughts when a commit settles them. It returns the record; it does not decide or answer for you.

## The life of a thought

```
decided in the conversation
   -> gitx_thought_record         waiting, in the context graph        (id: t-...)
   -> git commit naming the id    GitX-Thoughts: t-...
   -> settled                     in the thought graph, tied to that commit
   -> gitx_thought commit=<hash>  any later agent reads what, who and why
```

A thought never named in a commit stays waiting: it reads as decided but not built.

## The loop

1. **Catch up.** At the start of a session in the repository, before changing anything: `gitx_thought_catch_up`. Follow the rules it lists - they were learned from corrections.
2. **Search before working it out.** Ask `gitx_search` for one subject at a time, in the project's names, with a `lens` - never the user's prompt as they wrote it. A question that asks only *why* brings no code: use `lens: ["why", "where"]`. Read what it gives before opening files, and open a thought or a commit's thoughts with `gitx_thought`. See `references/search.md`.
3. **Check the plan.** Before the first edit of anything designed in conversation, write the plan and check each part: `gitx_search` with `lens: ["why"]`, `include: ["rejected", "decided"]`. Read any decision it surfaces by id with `gitx_thought`. A first search can miss: try a second wording and follow SUPERSEDED links before concluding nothing is on record. **A decision made by the user is the user's to change - ask, never override it.**
4. **Record as you go.** Every decision, alternative turned down, cost accepted, finding or rule learned from a correction goes in with `gitx_thought_record` when it happens - not at the end, when the reasons are gone. See `references/thoughts.md`.
5. **Cite in code.** A comment that exists because of a decision says why in plain words and cites the thought: `(t-4629c7c9a0)`. See `references/comments.md`.
6. **Commit with the record.** Stage, run `gitx_find_related`, then write the message with the trailer block. See `references/commits.md`.
7. **Check it landed.** `gitx_thought` with the new commit should list the thoughts it named. If not, `references/remedies.md`.

**GitX's tools are not in your list?** The loop is the same, run from the command line: `references/without-mcp.md`.

## Order matters

- **Record first, then commit - one after the other, never in parallel.** Ids are minted by `gitx_thought_record`; an id typed before the call returns is invented.
- **Run `gitx_find_related` before writing the message**, never guess the parent.
- **Plan check before the first edit**, not after the code exists.
- **Get the commit right before making it.** Amending, rebasing or squashing it afterwards cuts it off from its thoughts. See *Keep the trailers true* in `references/commits.md`.

## What not to do

- Do not write thoughts at the end of a session as a summary of the work - the record is reasoning, not a changelog.
- Do not record noise: a rename, a typo fix, a step that changed nothing. If nothing was decided, there is nothing to record.
- Do not delete a thought you disagree with. Turn it down: a new thought with `outcome: "rejected"` and its reason, or a `supersedes` link from the one that replaces it. Delete only noise.
- Do not rewrite history to fix a commit message. `references/remedies.md` has the fixes that leave the commit alone.

## The hook

`mcp/workflow-hook.js` (Claude Code) watches the three moments this loop is usually dropped - an id cited that is not on record, a commit without its trailers, a session that changed code and recorded nothing - and tells you what is missing. It never refuses: it says, with the fix. When it sends you back at the end of a session and nothing was decided, say so in one line.
