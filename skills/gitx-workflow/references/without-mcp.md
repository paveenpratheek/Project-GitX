# When the GitX tools are missing

The tools not being in your list does not mean the record is gone. It is files in `.gitx`, and the server is a program that needs nothing already running.

## 1. Find GitX

You need the folder GitX is installed in, written `<GitX>` below. It is in the path of the `gitx` server in the agent's MCP settings: `~/.claude.json` for Claude Code, `~/.gemini/config/mcp_config.json` for agy. If this skill is linked from GitX, it is two folders above the skill.

## 2. Run the tool from the command line

`mcp/call.js` starts the server, makes one call and stops it. Same tools, same answers, same checks (t-bb78da7724). Run it in the repository, or pass `cwd=`.

```
node "<GitX>/mcp/call.js"                                  the tools
node "<GitX>/mcp/call.js" gitx_thought_record              what one takes
node "<GitX>/mcp/call.js" gitx_thought_catch_up cwd="E:/work/app"
node "<GitX>/mcp/call.js" gitx_search query="backup view" lens=why,where include=decided,rejected,code
node "<GitX>/mcp/call.js" gitx_thought commit=84141e1
```

To record, put the arguments in a JSON file **outside the repository** and name it:

```
node "<GitX>/mcp/call.js" gitx_thought_record thoughts.json
```

Each run is a session of its own, so `add` and `drop` have no earlier question to refine.

## 3. Settle the commit yourself

Promotion is done by GitX's broker, which may not be running either. After the commit:

```
node "<GitX>/mcp/tools/promote.js" "<repo>"
```

It reads the last 50 commits and settles every waiting thought they name. Running it twice changes nothing.

## 4. No Node, or no GitX folder

You can still read:

- `.gitx/thoughts/*.json` - settled thoughts; `.gitx/context/thoughts/*.json` - waiting ones. Search them as text. `resulted_in.commit` is the commit a decision led to.
- `git log --grep "GitX-Thoughts"` - the commits that name thoughts.
- `.gitx/commits/<hash>.txt` - a fuller message for a commit, where there is one.

**Do not write thought files by hand.** A wrong shape is skipped without a word (t-b6dac8849d). Keep what you would have recorded in your reply, tell the user it is not recorded yet, and leave `GitX-Thoughts` out of the commit: an id you made up points at nothing. Record and settle it when GitX is back, as `remedies.md` says.

## 5. Tell the user

Say once that GitX is not connected and how you are working around it. Do not change their MCP settings unasked.
