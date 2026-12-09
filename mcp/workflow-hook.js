#!/usr/bin/env node
/*
 * The GitX workflow, checked where it fades. skills/gitx-workflow teaches how
 * an agent records its thinking, cites it in code and names it in commits; a
 * guide is read at the start of a session and dropped as the work grows - on
 * ter-manager only 2 of 138 commits carry GitX-Thoughts, though every agent
 * there had the tools. This hook looks at the three moments the record is
 * lost and tells the agent what is missing, with the fix:
 *
 *   PostToolUse Edit|Write|MultiEdit  a thought id written into a file that is
 *                                     on record in neither graph - an invented
 *                                     id, or one cited before it was recorded
 *   PostToolUse Bash (git commit)     the commit just made: no relation trailer,
 *                                     GitX lines outside the last paragraph
 *                                     (git reads trailers only from there), ids
 *                                     not on record, and decisions this session
 *                                     recorded that are still waiting and that
 *                                     the commit did not name
 *   Stop                              code changed in a GitX repository since
 *                                     the last gitx_thought_record call - sent
 *                                     back once per batch of edits to record
 *                                     what was decided, or say there was nothing
 *
 * It TELLS; it never refuses. The edit is written and the commit is made by
 * the time it runs, and its fixes never rewrite history: a commit's relation
 * goes in .gitx/commits/<hash>.txt (tools/project-graph.js reads it instead of
 * git's message) and its thoughts are settled with promote(). A git hook that
 * rejects commits without a trailer is stashed by the owner (t-51b2497b00),
 * and the plan check before building has no hook at all - the owner chose the
 * agent's own check over a hook or a watcher (t-4098981e8c, t-203af51dd9).
 *
 * Claude Code only: Antigravity's PostToolUse cannot speak to the agent
 * (t-b6c3c6831d). Set it up in .claude/settings.json:
 *
 *   { "hooks": {
 *       "PostToolUse": [ { "matcher": "Edit|Write|MultiEdit|Bash", "hooks": [ { "type": "command",
 *           "command": "node \"<GitX>/mcp/workflow-hook.js\"" } ] } ],
 *       "Stop": [ { "hooks": [ { "type": "command",
 *           "command": "node \"<GitX>/mcp/workflow-hook.js\"" } ] } ] } }
 *
 * Only repositories with a .gitx folder are checked. Every failure is
 * swallowed and it always exits 0: a broken check must never stop the work.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseMessage } from './tools/git-extract.js';
import { NO_CONSOLE } from './tools/no-console.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ID = /\bt-[0-9a-f]{10}\b/g;
const FRESH = 300;          // seconds: a HEAD older than this was not made by the command just run
const STOP_ROUNDS = 3;      // times a session is sent back to record, at most
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/* Git Bash hands C:\ over as /c/ when a path came through it. */
const win = (p) => String(p || '').replace(/^\/([a-z])\//i, (_, d) => d + ':/');

const git = (cwd, args) => execFileSync('git', args, { windowsHide: NO_CONSOLE, cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

/* The GitX repository a folder or file is in - one with a .gitx folder - or null. */
function repoOf(p) {
  if (!p) return null;
  let dir = path.resolve(win(p));
  try { if (!fs.statSync(dir).isDirectory()) dir = path.dirname(dir); } catch (_) { dir = path.dirname(dir); }
  let root;
  try { root = path.resolve(win(git(dir, ['rev-parse', '--show-toplevel']).trim())); } catch (_) { return null; }
  return fs.existsSync(path.join(root, '.gitx')) ? root : null;
}

/* Thought ids on record: a thought's file is named by its id, in either graph. */
function idsIn(dir, out = new Set(), depth = 0) {
  let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of entries) {
    if (e.isDirectory() && depth < 3) idsIn(path.join(dir, e.name), out, depth + 1);
    else if (/^t-[0-9a-f]{10}\.json$/.test(e.name)) out.add(e.name.slice(0, -5));
  }
  return out;
}
const settled = (root) => idsIn(path.join(root, '.gitx', 'thoughts'), idsIn(path.join(root, '.gitx', 'drafts')));
const waiting = (root) => idsIn(path.join(root, '.gitx', 'context', 'thoughts'));
function known(root) { const s = settled(root); for (const id of waiting(root)) s.add(id); return s; }

/* Per-session memory, outside the repository: what was already said. */
function stateFile(session) { return path.join(os.tmpdir(), 'gitx-workflow', String(session || 'none').replace(/[^\w.-]/g, '_') + '.json'); }
function loadState(session) { try { return JSON.parse(fs.readFileSync(stateFile(session), 'utf8')); } catch (_) { return { told: [], commits: [], stops: 0, asked_at: 0 }; } }
function saveState(session, s) { try { fs.mkdirSync(path.dirname(stateFile(session)), { recursive: true }); fs.writeFileSync(stateFile(session), JSON.stringify(s) + '\n'); } catch (_) { /* said again next time */ } }

/* The session's tool calls in order: edits in GitX repositories, and the
 * gitx_thought_record calls that recorded something - with the ids that
 * settle a commit (record.js marks them settle_with). */
function walk(transcript) {
  const calls = new Map(), steps = [];
  let lines; try { lines = fs.readFileSync(transcript, 'utf8').split('\n'); } catch (_) { return steps; }
  for (const l of lines) {
    let m; try { m = JSON.parse(l); } catch (_) { continue; }
    const content = m.message && Array.isArray(m.message.content) ? m.message.content : [];
    for (const b of content) {
      if (b.type === 'tool_use') {
        if (EDITS.has(b.name)) {
          const file = b.input && (b.input.file_path || b.input.notebook_path);
          if (file && !/[\\/]\.gitx[\\/]/.test(file)) steps.push({ edit: file });
        } else if (/gitx_thought_record$/.test(b.name || '')) calls.set(b.id, true);
      } else if (b.type === 'tool_result' && calls.has(b.tool_use_id)) {
        const text = typeof b.content === 'string' ? b.content : (b.content || []).map((c) => c.text || '').join('');
        let r; try { r = JSON.parse(text); } catch (_) { continue; }
        if (r && r.ok && r.recorded) steps.push({ record: (r.thoughts || []).filter((t) => t.settle_with).map((t) => t.id) });
      }
    }
  }
  return steps;
}

/* Where a git commit in a shell command ran: git -C <dir>, else the last
 * cd before it, else the hook's cwd. */
function commitDir(command, cwd) {
  const unq = (s) => s.replace(/^["']|["']$/g, '');
  const c = command.match(/\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)[^;&|]*?\bcommit\b/);
  if (c) return path.resolve(win(cwd || '.'), win(unq(c[1])));
  const at = command.search(/\bgit\b[^;&|]*\bcommit\b/);
  const cds = [...command.slice(0, at).matchAll(/\bcd\s+("[^"]+"|'[^']+'|[^\s;&|]+)/g)];
  return cds.length ? path.resolve(win(cwd || '.'), win(unq(cds[cds.length - 1][1]))) : cwd;
}

function afterEdit(e) {
  const i = e.tool_input || {};
  const file = i.file_path || i.notebook_path;
  if (!file || /[\\/]\.gitx[\\/]/.test(file)) return null;   // thought files name ids by design
  const text = [i.new_string, i.content, i.new_source, ...(i.edits || []).map((x) => x.new_string)].filter(Boolean).join('\n');
  const cited = [...new Set(text.match(ID) || [])];
  if (!cited.length) return null;
  const root = repoOf(file);
  if (!root) return null;
  const on = known(root);
  const off = cited.filter((id) => !on.has(id));
  if (!off.length) return null;
  return 'GitX: ' + path.basename(file) + ' now cites ' + off.join(', ') + ', which ' + (off.length > 1 ? 'are' : 'is') + ' on record in neither graph of ' + root + '. A comment cites a thought by the id gitx_thought_record returned - record the thought first, or correct the id (gitx_search finds it by its words).';
}

function afterCommit(e, s) {
  const command = String((e.tool_input || {}).command || '');
  if (!/\bgit\b[^;&|]*\bcommit\b/.test(command)) return null;
  const root = repoOf(commitDir(command, e.cwd));
  if (!root) return null;
  let rec; try { rec = git(root, ['log', '-1', '--format=%H%x1f%ct%x1f%s%x1f%B']); } catch (_) { return null; }
  const [hash, ct, subject, body] = rec.split('\x1f');
  if (Date.now() / 1000 - Number(ct) > FRESH || s.commits.includes(hash)) return null;
  s.commits.push(hash);
  const short = hash.slice(0, 7), said = [];
  const msg = parseMessage(subject, body);

  /* A GitX line the parser did not take is outside the final paragraph. */
  const lines = body.replace(/\s+$/, '').split(/\r?\n/);
  let last = lines.length; while (last > 0 && lines[last - 1].trim()) last--;
  const stray = lines.slice(0, last).filter((l) => /^GitX-[A-Za-z-]+:\s*\S/i.test(l.trim()));
  if (stray.length) said.push('These lines are not in the message\'s last paragraph, so git and GitX do not read them as trailers: ' + stray.map((l) => l.trim()).join(' | ') + '. The GitX lines and Co-Authored-By go together as one final block, with no blank line between them.');

  if (!msg.root && !msg.trailers.length) said.push('It names no relation (GitX-Builds-On, GitX-Relates-To, GitX-Fixes, ..., or GitX-Root for genuinely new work), so the commit graph cannot place it. Run gitx_find_related with the paths you changed and a one-line description, read each result\'s why, then write the full message with the right trailer block to ' + path.join('.gitx', 'commits', hash + '.txt') + ' - the graph reads that instead of git\'s message, and history is not rewritten.');

  const on = known(root);
  const named = msg.thoughts.concat(stray.join(' ').match(ID) || []);
  const off = [...new Set(named)].filter((id) => !on.has(id));
  if (off.length) said.push('It names ' + off.join(', ') + ', on record in neither graph. Ids are minted by gitx_thought_record: record first, then commit.');

  /* Decisions recorded in this session, still waiting, not named here. */
  const mine = new Set();
  for (const st of walk(e.transcript_path)) for (const id of st.record || []) mine.add(id);
  const wait = waiting(root);
  const open = [...mine].filter((id) => wait.has(id) && !named.includes(id) && !s.told.includes(id));
  if (open.length) {
    s.told.push(...open);
    /* A file URL, not a path: on Windows import() reads "E:/..." as a URL
     * with scheme e: and refuses it (ERR_UNSUPPORTED_ESM_URL_SCHEME). */
    said.push('Recorded in this session and still waiting: ' + open.join(', ') + '. If this commit carried any of them out, settle them without touching the commit: node --input-type=module -e "import { promote } from \'' + pathToFileURL(path.join(HERE, 'tools', 'promote.js')).href + '\'; console.log(JSON.stringify(promote(\'' + root.replace(/\\/g, '/') + '\', \'' + hash + '\', [<ids>])))". If they are for later work, leave them waiting.');
  }
  return said.length ? 'GitX, on commit ' + short + ': ' + said.join(' ') : null;
}

function atStop(e, s) {
  if (e.stop_hook_active || s.stops >= STOP_ROUNDS) return null;
  const steps = walk(e.transcript_path);
  let edits = 0, since = [];
  for (const st of steps) {
    if (st.edit) { edits++; since.push(st.edit); } else since = [];
  }
  if (!since.length || edits <= s.asked_at) return null;
  const rootOf = new Map();
  for (const f of since) { const d = path.dirname(path.resolve(win(f))); if (!rootOf.has(d)) rootOf.set(d, repoOf(d)); }
  const ours = since.filter((f) => rootOf.get(path.dirname(path.resolve(win(f)))));
  if (!ours.length) return null;
  const repos = [...new Set(ours.map((f) => rootOf.get(path.dirname(path.resolve(win(f))))))];
  const files = [...new Set(ours.map((f) => path.basename(f)))];
  s.stops++; s.asked_at = edits;
  return 'GitX: you changed ' + files.slice(0, 8).join(', ') + (files.length > 8 ? ' and ' + (files.length - 8) + ' more' : '') + ' in ' + repos.join(', ') + ' and recorded no thinking since. If you made a decision, turned an alternative down, accepted a cost, found something or learned a rule from a correction, record it now with gitx_thought_record (cwd set) - one sentence each, the forces behind it, lost-to links from what lost. If nothing was decided - a typo, a rename - say so in one line and stop.';
}

async function main() {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  let e; try { e = JSON.parse(input); } catch (_) { return; }
  const s = loadState(e.session_id);
  let out;
  if (e.hook_event_name === 'Stop') {
    const reason = atStop(e, s);
    if (reason) out = { decision: 'block', reason };
  } else if (e.hook_event_name === 'PostToolUse') {
    const said = EDITS.has(e.tool_name) ? afterEdit(e) : e.tool_name === 'Bash' ? afterCommit(e, s) : null;
    if (said) out = { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: said } };
  }
  saveState(e.session_id, s);
  if (out) process.stdout.write(JSON.stringify(out));
}

/* No process.exit: it can cut a write to a pipe short. */
main().catch(() => {});
