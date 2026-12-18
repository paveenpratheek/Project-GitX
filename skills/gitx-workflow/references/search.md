# Search - asking GitX so the code comes back too

`gitx_search` is for finding by words. When you already have a thought id or a commit hash, skip it and use `gitx_thought`.

## Never forward the user's prompt

The user's message is written for you, not for a search (t-2784bda7c5). It can hold several subjects at once, words the project never uses, and words like *why* that change what GitX sends back. Split the task first, then ask once per part, in the project's own names.

| The user said | Ask |
|---|---|
| "when I switch the session the backup message shows in the wrong project, check how it was done and fix it" | `"query": "backup view message"`, then `"query": "session switch"` |

## Ask for code and reasons together

**A question that asks only *why* is answered with reasons and no code map.** This is the usual cause of "I got thoughts but no code" (t-1118c1e5e8). Say what you want with `lens` instead of in the sentence:

```json
{ "cwd": "E:/work/app", "query": "backup view", "lens": ["why", "where"], "include": ["decided", "rejected", "code"], "new": true }
```

| You need | Give |
|---|---|
| What was decided, and where it lives in the code | `lens: ["why", "where"]`, `include: ["decided", "rejected", "code"]` |
| The code itself, with the commits and rules on it | `lens: ["how"]` |
| Only file and function names | `lens: ["where"]` |
| What an unfamiliar part is | `lens: ["what"]`, `effort: "brief"` |
| Its history, in order | `lens: ["when"]` |
| A plan checked against the record | `lens: ["why"]`, `include: ["rejected", "decided"]` |
| An exact name or value | `find: "text"` or `find: "/regex/"`, instead of `query` |
| One function in full | `expand: "file.js · functionName"`, as the map wrote it |

- `new: true` when the subject changes. Without it GitX may read your question as a follow-up and mix in the words of the last one.
- `paths` when you know which files you work in.
- `budget` (in tokens) for a quick check.

If `lens` takes one value and there is no `include`, this server runs without those options: ask once as you are, and once with `focus: "code"`.

## The code did not come back

Go down this list before deciding there is none:

1. **`lens` was only `why`,** or the question opened with "why" - add `where` or `how`.
2. **`focus` was `thinking`** - leave it out.
3. **GitX took the wrong subject.** The answer says what it understood in `lens.subject` and `words`. If that is not your subject, ask again with a name the project uses.
4. **`question` says `follow-up`** but you changed subject - ask again with `new: true`.
5. **The wrong repository** - check `repo` in the answer, and pass `cwd`.
6. **`no_code`, or a `walk` hint** - GitX knows of no code in those words. Search the files yourself, then leave what you found with `gitx_mark` so the next agent starts there.

An empty answer is not proof that nothing was decided. Try a second wording first.

## Reading a thought

| You have | Call | You get |
|---|---|---|
| A commit | `gitx_thought` with `commit` | Every thought behind it: what was decided, `decided_by`, what was turned down and what held it back |
| A thought id | `gitx_thought` with `id` | That thought in full, with every reason and link |
| A topic id | `gitx_thought` with `topic` | What that part does today, its commits and open questions |
| Nothing but "which ideas can come back?" | `gitx_thought` with `reopenable: true` | Rejected ideas, each with `revisit_if` |
| A change you want the history of | `gitx_thought_history` with `id` | What the thought used to say |

**For a feature:** search it, take the commits and ids from the answer, then open them with `gitx_thought`. Search gives one line per thought and does not say who decided; `gitx_thought` does.

**`gitx_graph_commit` gives the message and the code, not the thoughts.** Use it for what changed, `gitx_thought` for why.

Read the status before the sentence:

- **SETTLED in a commit** - decided and built.
- **ACCEPTED - NOT BUILT** - decided only. Do not describe it as working.
- **OPEN QUESTION / PROPOSED** - nobody has decided. Do not settle it silently.
- **REJECTED** - turned down. Answer what held it back before proposing it again.
- **SUPERSEDED** - follow the link to the one that replaced it.

When you answer the user, cite the thought id or the commit, and say whose decision it was.
