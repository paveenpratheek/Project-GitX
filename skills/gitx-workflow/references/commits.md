# Commits - the message GitX builds the graph from

## Steps

1. Stage the work.
2. Run `gitx_find_related` with a one-line description of what you built (it reads the staged diff itself - do not paste it). With nothing staged, pass `paths` - `"file.js::function name"`, a file, or a folder - or it loses most of its accuracy.
3. Read each result's `why`. Cite only results whose shared regions or words match the work. The right parent is often inside a result's `thread`, not at the top of the list: a small edit in a shared file can outrank the commit the work truly continues.
4. Write the message.

## The message

```
feat(scope): what changed, in the project's words

Why it changed, what it replaces, what was weighed. Numbers if
anything was measured. What is still open.

GitX-Builds-On: f7a0591
GitX-Relates-To: 5465ee2
GitX-Thoughts: t-d906ad90c4, t-06de59f577
Co-Authored-By: ...
```

- **Subject** - `type(scope): ...` (feat, fix, refactor, docs, chore, merge, ...). GitX reads the type and scope.
- **Body** - the why. The diff already says what.
- **The trailer block is the LAST paragraph, one block, no blank line inside it.** Git reads trailers only from the final paragraph. GitX forgives a separate paragraph made only of `GitX-` lines; git, and every other tool that reads trailers, does not.
- **Hashes** need at least 7 characters. **Thought ids** are copied whole from what `gitx_thought_record` returned.

## The trailers

| Trailer | When |
|---|---|
| `GitX-Builds-On: <hash>` | The work continues that commit. The usual case. |
| `GitX-Fixes` / `GitX-Extends` / `GitX-Refactors` / `GitX-Supersedes: <hash>` | The relation is more exact than builds-on |
| `GitX-Relates-To: <hash>` | Related, not continued |
| `GitX-Root: <feature name>` | **Only** for work that genuinely starts something new. Not because the parent was hard to find - find it. |
| `GitX-Thoughts: <ids>` | The waiting thoughts this commit carries out - the `settle_with` lines from `gitx_thought_record`. Accepted decisions and costs; findings and rejections move with the decision that rests on them. |

Every commit gets a relation trailer. A missing one breaks the chain for everyone reading the shared commit graph.

## Before you commit, check

- Every decision and cost this commit carries out is named, and nothing it does not carry out.
- Every hash and id came from a tool's answer, not from memory.

## After the commit

1. `git log -1 --format="%(trailers)"` prints every trailer. Nothing printed means the block is not the last paragraph.
2. The thoughts named in `GitX-Thoughts` move from the context graph (`.gitx/context/thoughts`) to the thought graph (`.gitx/thoughts`). The broker does this only for the repository it is watching, so check: `gitx_thought` with the new commit lists them. If not, see `remedies.md`.

## Working on a branch in its own worktree

The thoughts are git-ignored, so they live only in the main folder of the repository, not in a worktree.

- **Search, read and record** with `cwd` set to the main folder. **Stage, `gitx_find_related` and commit** in the worktree.
- **Settle by hand** from there: `node "<GitX>/mcp/tools/promote.js" "<main folder>" <commit> t-... t-...`. The broker sees the commit only once it is merged.
- **Until the merge, `gitx_thought` by the commit finds nothing** - it reads the history of the branch the main folder is on. Check with `id` instead: `led_to` names the commit.

## Keep the trailers true

A trailer points at a hash, and a settled thought points back at its commit. **Anything that gives a commit a new hash breaks both** (t-61b60ff9ed): asked about the new commit, GitX finds no thoughts, and promoting again does not help, because they are already settled.

| You want to | Do |
|---|---|
| Correct or extend a message | Leave the commit. Write the full message to `.gitx/commits/<full hash>.txt`; GitX reads it instead of git's |
| Add a forgotten change | A new commit with `GitX-Builds-On` or `GitX-Fixes` |
| Bring a branch in | A merge commit (`git merge --no-ff`). Not squash, not rebase |
| Catch up with the main branch | Merge it into yours. Rebase only commits that name no thoughts and that no other commit names |
| Cherry-pick | The copied trailers stay true, but the thoughts remain with the original. Add `GitX-Relates-To: <original>` |
| Undo a commit | `git revert`, and record why as a decision that `supersedes` the old one |

A merge commit needs no `GitX-Thoughts`; the commits it brings in have theirs. If resolving a conflict meant deciding something, record that and name it in the merge.
