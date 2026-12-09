#!/usr/bin/env node
/*
 * The decision record (GitX Build Plan box 1 on the New GitX canvas): a page that
 * shows how a person works with AI agents, decision by decision. When an agent
 * writes the code, the code no longer shows what the person did; the person's
 * part is the decisions - what they asked for, turned down, corrected and
 * measured - and GitX records them, with who decided each.
 *
 *   node mcp/decision-record.js <repo> [--out file] [--claude dir] [--gemini dir ...]
 *
 * For one repository it lists every decision the user made (decided_by user),
 * each with what it beat, its reasons, the commit that built it and the user's
 * own words; the user's corrections; and the measurements behind claims. The
 * agent's own decisions are counted, never shown as the user's.
 *
 * The user's words are the evidence that decided_by user - which the agent
 * writes - is true: found in the agents' own transcripts, read only - Claude
 * Code's (~/.claude/projects) and Antigravity's conversations
 * (~/.gemini/antigravity*\/conversations) - as the call that recorded the
 * decision and the user's last messages before it. A decision whose words are
 * not found is said so, never dropped.
 *
 * The page is a draft, private to this PC: it is written into the repository's
 * .gitx folder, which git ignores, and it opens with what to review before
 * sharing - anything that looks personal. Phrases in .gitx/keep-out.txt, one a
 * line, keep a decision out of the page altogether.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadThoughts } from './tools/thoughts.js';

const WORDS = 3;            // the user's last messages quoted before a decision
const QUOTE = 400;          // characters of each
const DIGEST = 10;

/* A run of a thought's own words that survives JSON escaping and protobuf bytes. */
export const norm = (s) => String(s || '').replace(/[^A-Za-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).join(' ');
export const keyOf = (text) => norm(text).split(' ').slice(0, 9).join(' ');

/* A user's message as said: no system reminders, no image-only lines, no note that
 * the user interrupted; none for what the harness wrote in the user's place. */
export function userWords(text) {
  let t = String(text || '').replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '');
  t = t.split(/\r?\n/).filter((l) => !/^\s*\[(Image|Request interrupted)[^\]]*\]\s*$/.test(l)).join('\n').trim();
  if (!t || t.startsWith('<') || t.startsWith('This session is being continued')) return '';
  return t;
}

export function allThoughts(repoDir) {
  const byId = new Map();
  for (const store of ['thought', 'context'])
    for (const t of loadThoughts(repoDir, { store }).thoughts) if (!byId.has(t.id)) byId.set(t.id, { ...t, store });
  return [...byId.values()];
}

/* ---------------------------------------------------------------- the user's words */

function* filesUnder(dir, ext, depth = 0) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < 4) yield* filesUnder(p, ext, depth + 1);
    else if (e.isFile() && p.endsWith(ext)) yield p;
  }
}

/* Claude Code: the call that recorded each thought (a gitx_thought_record tool
 * use) and the user's last messages before it, streamed - a transcript can pass
 * 500 MB. */
async function claudeEvidence(dir, wanted, found) {
  for (const file of filesUnder(dir, '.jsonl')) {
    const recent = [];
    const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (line.includes('"type":"user"') && !line.includes('"tool_use_id"')) {
        let d; try { d = JSON.parse(line); } catch { continue; }
        const c = d.message && d.message.content;
        const said = userWords(typeof c === 'string' ? c : (c || []).filter((x) => x && x.type === 'text').map((x) => x.text).join(' '));
        if (said) { recent.push({ text: said, at: d.timestamp || '' }); if (recent.length > WORDS) recent.shift(); }
      } else if (line.includes('thought_record') && line.includes('"tool_use"')) {
        const flat = norm(line);
        let at = ''; try { at = JSON.parse(line).timestamp || ''; } catch { /* the time is only a help */ }
        for (const [k, ids] of wanted) {
          if (!flat.includes(k)) continue;
          for (const id of ids) if (!found.has(id) && recent.length)
            found.set(id, { source: 'Claude Code', conversation: path.basename(file, '.jsonl'), recorded: at, words: [...recent] });
        }
      }
    }
  }
}

/* Antigravity: its conversations are SQLite, each step a protobuf; a user's
 * message is a step of type 14 and the text in it, a tool call carries its
 * arguments as written. */
async function antigravityEvidence(dirs, wanted, found) {
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); } catch { return; }
  const TEXT = /[\x20-\x7e -￿\n]{3,}/g;
  for (const dir of dirs) {
    for (const file of filesUnder(dir, '.db')) {
      let db; try { db = new DatabaseSync(file, { readOnly: true }); } catch { continue; }
      try {
        const recent = [];
        for (const { step_type: type, step_payload: payload } of db.prepare('select step_type, step_payload from steps order by idx').all()) {
          if (!payload) continue;
          const text = Buffer.from(payload).toString('utf8');
          if (type === 14) {
            const parts = (text.match(TEXT) || []).map((s) => s.replace(/^[\s*",]+|[\s*",]+$/g, '')).filter((s) => / /.test(s));
            const said = parts.length ? userWords(parts.reduce((a, b) => (b.length > a.length ? b : a))) : '';
            if (said) { recent.push({ text: said, at: '' }); if (recent.length > WORDS) recent.shift(); }
          } else if (text.includes('thought_record')) {
            const flat = norm(text);
            for (const [k, ids] of wanted) {
              if (!flat.includes(k)) continue;
              for (const id of ids) if (!found.has(id) && recent.length)
                found.set(id, { source: 'Antigravity', conversation: path.basename(file, '.db'), recorded: '', words: [...recent] });
            }
          }
        }
      } catch { /* a conversation that cannot be read is passed over */ } finally { db.close(); }
    }
  }
}

export async function findWords(thoughts, { claude, gemini } = {}) {
  const wanted = new Map();
  for (const t of thoughts) { const k = keyOf(t.text); if (k.split(' ').length >= 5) wanted.set(k, [...(wanted.get(k) || []), t.id]); }
  const found = new Map();
  if (claude) await claudeEvidence(claude, wanted, found);
  if (gemini) await antigravityEvidence(gemini, wanted, found);
  return found;
}

/* ---------------------------------------------------------------- what to review */

const PERSONAL = [
  [/[\w.+-]+@[\w-]+\.[\w.]+/, 'an email address'],
  [/\+?\d[\d -]{9,}\d/, 'a phone-like number'],
  [/Users[\\/][^\\/\s]+/i, 'a user folder path'],
  [/\b(r[ée]sum[ée]|cv|job posting|posting|interview|salary|recruiter|application|applied|hiring)\b/i, 'job-hunting words'],
];

export function flagsOf(t) {
  const all = [t.text, ...(t.forces || []).map((f) => f.text)].join(' ');
  return PERSONAL.filter(([re]) => re.test(all)).map(([, why]) => why);
}

export function keptOut(repoDir) {
  try {
    return fs.readFileSync(path.join(repoDir, '.gitx', 'keep-out.txt'), 'utf8').split(/\r?\n/)
      .map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.toLowerCase());
  } catch { return []; }
}

/* ---------------------------------------------------------------- the page */

const short = (h) => String(h || '').slice(0, 7);
const day = (iso) => String(iso || '').slice(0, 10);
const quote = (s) => (s.length > QUOTE ? s.slice(0, QUOTE).trimEnd() + ' ...' : s).replace(/\n+/g, ' / ');

function commitSubjects(repoDir, hashes) {
  const out = new Map();
  const list = [...new Set(hashes.filter(Boolean))];
  for (let i = 0; i < list.length; i += 200) {
    try {
      const text = execFileSync('git', ['show', '-s', '--format=%H%x09%s', ...list.slice(i, i + 200)], { cwd: repoDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      for (const line of text.split('\n')) { const [h, s] = line.split('\t'); if (h && s) out.set(h, s); }
    } catch { /* a commit not in this clone keeps only its hash */ }
  }
  return out;
}

export function render(repoDir, thoughts, words, { name, head, now = new Date() } = {}) {
  const keep = keptOut(repoDir);
  const isOut = (t) => keep.some((k) => [t.text, ...(t.forces || []).map((f) => f.text)].join(' ').toLowerCase().includes(k));
  const decisions = thoughts.filter((t) => t.kind === 'decision');
  const mine = decisions.filter((t) => t.decided_by === 'user' && (t.outcome === 'accepted' || t.outcome === 'rejected'));
  const shown = mine.filter((t) => !isOut(t));
  const byId = new Map(thoughts.map((t) => [t.id, t]));
  const incoming = new Map();
  for (const t of thoughts) for (const l of t.links || []) {
    if (!incoming.has(l.to)) incoming.set(l.to, []);
    incoming.get(l.to).push({ from: t.id, type: l.type });
  }
  const weight = (t) => (incoming.get(t.id) || []).length + (t.resulted_in ? 1 : 0);
  const subjects = commitSubjects(repoDir, shown.map((t) => t.resulted_in && t.resulted_in.commit));
  const withWords = shown.filter((t) => words.has(t.id)).length;
  const agent = decisions.filter((t) => t.decided_by === 'agent');
  const delegated = decisions.filter((t) => t.decided_by === 'agent-delegated');

  const lines = [];
  const p = (...l) => lines.push(...l);
  p(`# Decision record: ${name}`, '',
    `How the decisions behind ${name} were made, as GitX recorded them${head ? ` up to ${short(head)}` : ''}, made ${day(now.toISOString())}.`,
    'A draft, private to this PC until its owner chooses to share it.', '',
    '## In numbers', '',
    `- **${shown.length} decisions made by the person** (${shown.filter((t) => t.outcome === 'accepted').length} taken, ${shown.filter((t) => t.outcome === 'rejected').length} turned down)` +
      (mine.length > shown.length ? `; ${mine.length - shown.length} more kept out by the owner` : ''),
    `- **Their own words found for ${withWords} of ${shown.length}**, in the agents' transcripts`,
    `- ${agent.filter((t) => t.outcome === 'accepted').length} decisions taken by the agent itself and ${delegated.length} the person handed to it, ` +
      `${agent.filter((t) => t.outcome === 'rejected').length} ideas the agent turned down: counted here, never shown as the person's`,
    `- ${thoughts.filter((t) => t.kind === 'finding').length} findings and ${thoughts.filter((t) => t.kind === 'learned').length} lessons from corrections`, '');

  const flagged = shown.map((t) => [t, flagsOf(t)]).filter(([, f]) => f.length);
  if (flagged.length) {
    p('## Review before sharing', '',
      'These decisions hold what may be personal. Leave this section out of anything shared, and add a phrase to `.gitx/keep-out.txt` to keep a decision out of the page.', '');
    for (const [t, f] of flagged) p(`- ${t.id}: ${f.join(', ')} - "${quote(t.text).slice(0, 120)}"`);
    p('');
  }

  p('## The decisions that mattered most', '', 'By how many later thoughts rest on each, and whether a commit carried it out.', '');
  for (const t of [...shown].filter((t) => t.outcome === 'accepted').sort((a, b) => weight(b) - weight(a)).slice(0, DIGEST))
    p(`- ${quote(t.text)} (${t.id}${t.resulted_in ? `, built in ${short(t.resulted_in.commit)}` : ''})`);
  p('');

  p('## The person\'s decisions', '', 'Newest first. Each with what it beat, why, the commit that built it and the person\'s words before the agent recorded it.', '');
  for (const t of [...shown].sort((a, b) => String(b.created).localeCompare(String(a.created)))) {
    p(`### ${t.outcome === 'rejected' ? 'Turned down: ' : ''}${quote(t.text)}`, '');
    const commit = t.resulted_in && t.resulted_in.commit;
    p(`- ${t.id}, ${day(t.created)}: ` + (t.outcome === 'rejected' ? 'turned down'
      : commit ? `built in ${short(commit)}${subjects.get(commit) ? ` - ${subjects.get(commit)}` : ''}` : 'taken, not built yet'));
    const beat = (incoming.get(t.id) || []).filter((l) => l.type === 'lost-to').map((l) => byId.get(l.from)).filter(Boolean);
    for (const b of beat) {
      const held = (b.forces || []).filter((f) => f.direction === 'backward').map((f) => f.text);
      p(`- It beat: ${quote(b.text)}${held.length ? ` - held back: ${quote(held.join('; '))}` : ''}`);
    }
    for (const f of (t.forces || []).filter((f) => f.direction === 'forward')) p(`- Why: ${quote(f.text)}`);
    for (const f of (t.forces || []).filter((f) => f.direction === 'backward')) p(`- Against it: ${quote(f.text)}`);
    const w = words.get(t.id);
    if (w) {
      p(`- The person's words, in ${w.source}${w.recorded ? `, before the agent recorded it at ${w.recorded.slice(0, 16).replace('T', ' ')} UTC` : ''}:`);
      for (const m of w.words) p(`  > ${quote(m.text)}`);
    } else p('- The person\'s words: not found in the transcripts on this PC');
    p('');
  }

  const learned = thoughts.filter((t) => t.kind === 'learned' && !isOut(t));
  if (learned.length) {
    p('## Corrections', '', 'Rules learned when the person corrected the agent.', '');
    for (const t of learned) p(`- ${quote(t.text)} (${t.id})`);
    p('');
  }
  const measured = thoughts.filter((t) => t.kind === 'finding' && !isOut(t) && /\d+(\.\d+)?\s*(%|ms|s\b|tokens|\$)|\$\d|\d+ of \d+|\d+\/\d+/.test(t.text));
  if (measured.length) {
    p('## What was measured', '', 'Findings that carry numbers - what claims rest on.', '');
    for (const t of measured.sort((a, b) => String(b.created).localeCompare(String(a.created))).slice(0, 25)) p(`- ${quote(t.text)} (${t.id}, ${day(t.created)})`);
    p('');
  }
  return { text: lines.join('\n') + '\n', counts: { mine: mine.length, shown: shown.length, withWords, flagged: flagged.length, kept: mine.length - shown.length } };
}

/* ---------------------------------------------------------------- run */

async function main(argv) {
  const args = { gemini: [] };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--claude') args.claude = argv[++i];
    else if (argv[i] === '--gemini') args.gemini.push(argv[++i]);
    else rest.push(argv[i]);
  }
  const repoDir = path.resolve(rest[0] || '.');
  const claude = args.claude || path.join(os.homedir(), '.claude', 'projects');
  const gemini = args.gemini.length ? args.gemini
    : ['antigravity', 'antigravity-cli'].map((d) => path.join(os.homedir(), '.gemini', d, 'conversations'));
  const thoughts = allThoughts(repoDir);
  const mine = thoughts.filter((t) => t.kind === 'decision' && t.decided_by === 'user');
  const words = await findWords(mine, { claude, gemini });
  let head = ''; try { head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim(); } catch { /* no git */ }
  const { text, counts } = render(repoDir, thoughts, words, { name: path.basename(repoDir).replace(/^Project /, ''), head });
  const out = args.out || path.join(repoDir, '.gitx', 'decision-record.md');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, text);
  process.stderr.write(`${counts.shown} decisions of the person's (${counts.kept} kept out), their words found for ${counts.withWords}, ` +
    `${counts.flagged} to review before sharing - written to ${out}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(String(e.stack || e) + '\n'); process.exit(1); });
}
