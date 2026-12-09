/* The decision record (mcp/decision-record.js): the person's decisions with what
 * they beat, why, their commit and the person's own words found in the agents'
 * transcripts; the agent's counted, never shown as the person's; what looks
 * personal flagged; a keep-out list honoured. On made-up thoughts, a made-up
 * Claude Code transcript and a made-up Antigravity conversation, in temp folders. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { allThoughts, findWords, flagsOf, keyOf, render, userWords } from '../mcp/decision-record.js';
import { tempRepo } from './helpers.js';

const anchor = { commit: 'a'.repeat(40), patch_id: 'b'.repeat(40) };
const thought = (id, kind, text, more = {}) => ({ schema: 'gitx.thought/0', id, kind, text, outcome: 'accepted', decided_by: 'user', anchor,
  resulted_in: null, links: [], forces: [], created: '2026-11-1' + id.slice(-1) + 'T10:00:00Z', ...more });

function repoWith(thoughts) {
  const { dir, git } = tempRepo({ 'a.js': 'export const a = 1;\n' }, 'feat(a): the start');
  const head = git('rev-parse', 'HEAD').trim();
  fs.mkdirSync(path.join(dir, '.gitx', 'thoughts'), { recursive: true });
  for (const t of thoughts(head)) fs.writeFileSync(path.join(dir, '.gitx', 'thoughts', t.id + '.json'), JSON.stringify(t));
  return { dir, head };
}

const THOUGHTS = (head) => [
  thought('t-0000000001', 'decision', 'GitX gets automated tests and CI run by GitHub Actions on every push to master',
    { resulted_in: { commit: head }, forces: [{ direction: 'forward', text: 'Nothing checked a push before it reached master.' },
      { direction: 'backward', text: 'Search quality is not what these tests measure.' }] }),
  thought('t-0000000002', 'decision', 'Run the tests only by hand before each commit, with no CI at all',
    { outcome: 'rejected', links: [{ type: 'lost-to', to: 't-0000000001' }], forces: [{ direction: 'backward', text: 'A push could reach master untested.' }] }),
  thought('t-0000000003', 'decision', 'Each test makes its own git repository and data folder and points the server at no broker',
    { decided_by: 'agent', links: [{ type: 'refines', to: 't-0000000001' }] }),
  thought('t-0000000004', 'finding', 'The server serves 16 tools by default and 17 with GITX_SUBJECTS set, 12 of 12 tests pass'),
  thought('t-0000000005', 'learned', 'Ask the server itself for its tools instead of counting their names in the code'),
  thought('t-0000000006', 'decision', 'Send my resume to the IBM posting before the interview on Friday morning'),
  thought('t-0000000007', 'decision', 'The family budget sheet stays out of every public page we make'),
];

test('the person\'s words are found in a Claude Code transcript before the call that recorded the decision', async () => {
  const { dir } = repoWith(THOUGHTS);
  const claude = fs.mkdtempSync(path.join(os.tmpdir(), 'gitx-claude-'));
  const user = (text, at) => JSON.stringify({ type: 'user', timestamp: at, message: { role: 'user', content: text } });
  const lines = [
    user('what tests does GitX have?', '2026-11-14T18:10:00Z'),
    user('[Image: source: C:\\shot.png]', '2026-11-14T18:11:00Z'),
    user('<system-reminder>noise</system-reminder>ok do same for GitX also, setup CI for GitX', '2026-11-14T18:18:00Z'),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'a tool said this' }] } }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-11-14T18:21:53Z', message: { content: [{ type: 'tool_use', name: 'mcp__gitx__gitx_thought_record',
      input: { thoughts: [{ kind: 'decision', text: 'GitX gets automated tests and CI run by GitHub Actions on every push to master' }] } }] } }),
  ];
  fs.mkdirSync(path.join(claude, 'proj'));
  fs.writeFileSync(path.join(claude, 'proj', 's1.jsonl'), lines.join('\n') + '\n');
  const words = await findWords(allThoughts(dir).filter((t) => t.decided_by === 'user'), { claude });
  const w = words.get('t-0000000001');
  assert.equal(w.source, 'Claude Code');
  assert.equal(w.recorded, '2026-11-14T18:21:53Z');
  assert.deepEqual(w.words.map((m) => m.text), ['what tests does GitX have?', 'ok do same for GitX also, setup CI for GitX'],
    'the last messages, an image-only line and a tool result left out');
  assert.equal(words.has('t-0000000002'), false, 'a decision no call recorded has no words');
});

test('in an Antigravity conversation too: the user step before the tool call that recorded it', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { dir } = repoWith(THOUGHTS);
  const gem = fs.mkdtempSync(path.join(os.tmpdir(), 'gitx-agy-'));
  const db = new DatabaseSync(path.join(gem, 'c1.db'));
  db.exec('create table steps (idx integer, step_type integer, step_payload blob)');
  const ins = db.prepare('insert into steps values (?, ?, ?)');
  // as real steps are: ids and the message in fields apart, joined by protobuf's own bytes
  ins.run(0, 14, Buffer.concat([Buffer.from('\n$11dedf18-2a1c'), Buffer.from([0x1a, 0x02]), Buffer.from('*keep the family budget sheet out of anything public"')]));
  ins.run(1, 132, Buffer.from('call_1 call_mcp_tool {"ServerName":"gitx","ToolName":"gitx_thought_record","text":"The family budget sheet stays out of every public page we make"}'));
  db.close();
  const words = await findWords(allThoughts(dir).filter((t) => t.decided_by === 'user'), { gemini: [gem] });
  assert.equal(words.get('t-0000000007').source, 'Antigravity');
  assert.equal(words.get('t-0000000007').words[0].text, 'keep the family budget sheet out of anything public');
});

test('the page: the person\'s decisions with what they beat and why, the agent\'s only counted, personal items flagged, keep-out honoured', () => {
  const { dir, head } = repoWith(THOUGHTS);
  fs.writeFileSync(path.join(dir, '.gitx', 'keep-out.txt'), '# never shown\nfamily budget\n');
  const words = new Map([['t-0000000001', { source: 'Claude Code', recorded: '2026-11-14T18:21:53Z', words: [{ text: 'ok do same for GitX also, setup CI for GitX' }] }]]);
  const { text, counts } = render(dir, allThoughts(dir), words, { name: 'GitX', head });
  assert.deepEqual(counts, { mine: 4, shown: 3, withWords: 1, flagged: 1, kept: 1 });
  assert.match(text, /\*\*3 decisions made by the person\*\* \(2 taken, 1 turned down\); 1 more kept out by the owner/);
  assert.match(text, /1 decisions taken by the agent itself and 0 the person handed to it/);
  assert.doesNotMatch(text, /family budget/i, 'kept out entirely');
  assert.doesNotMatch(text, /### Each test makes its own git repository/, 'the agent\'s decision is not shown as the person\'s');
  assert.match(text, /## Review before sharing[\s\S]*t-0000000006: job-hunting words/);
  assert.match(text, new RegExp(`### GitX gets automated tests and CI[^\\n]*\\n\\n- t-0000000001, 2026-11-11: built in ${head.slice(0, 7)} - feat\\(a\\): the start`));
  assert.match(text, /- It beat: Run the tests only by hand before each commit, with no CI at all - held back: A push could reach master untested\./);
  assert.match(text, /- Why: Nothing checked a push before it reached master\.\n- Against it: Search quality is not what these tests measure\./);
  assert.match(text, /The person's words, in Claude Code, before the agent recorded it at 2026-11-14 18:21 UTC:\n  > ok do same for GitX also, setup CI for GitX/);
  assert.match(text, /### Turned down: Run the tests only by hand[\s\S]*?The person's words: not found in the transcripts on this PC/);
  assert.match(text, /## Corrections[\s\S]*Ask the server itself for its tools/);
  assert.match(text, /## What was measured[\s\S]*16 tools by default/);
});

test('words are read as said, and a key is a thought\'s own words', () => {
  assert.equal(userWords('<system-reminder>x</system-reminder>  go  '), 'go');
  assert.equal(userWords('[Request interrupted by user]'), '');
  assert.equal(userWords('[Request interrupted by user]\ngo on'), 'go on');
  assert.equal(userWords('[Image: source: a.png]'), '');
  assert.equal(userWords('This session is being continued from a previous conversation'), '');
  assert.equal(keyOf('GitX\'s "first" tests - run by CI, on every push!'), 'GitX s first tests run by CI on every', 'its first nine words');
  assert.deepEqual(flagsOf({ text: 'mail me at someone@example.com', forces: [] }), ['an email address']);
  assert.deepEqual(flagsOf({ text: 'the ranking beat BM25', forces: [] }), []);
});
