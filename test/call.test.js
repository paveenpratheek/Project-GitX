/* mcp/call.js: GitX from the command line, for an agent with no MCP
 * connection. The whole life of a thought, without one. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isolatedEnv, tempRepo, write } from './helpers.js';

const MCP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mcp');
const env = isolatedEnv();
const run = (cwd, args, input) => spawnSync(process.execPath, [path.join(MCP, 'call.js'), ...args], { cwd, env, input, encoding: 'utf8' });
const DECISION = { thoughts: [{ kind: 'decision', outcome: 'accepted', decided_by: 'user', text: 'The greeting is spoken in the language of the person who reads it.', forces: [{ direction: 'forward', text: 'The user asked for it.' }] }] };

test('a thought is recorded, committed, settled and read by its commit', () => {
  const { dir, git } = tempRepo({ 'a.js': 'export const a = 1;\n', '.gitignore': '.gitx/\n' });
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gitx-args-')), 'thoughts.json');
  fs.writeFileSync(file, '\uFEFF' + JSON.stringify(DECISION));            // as PowerShell writes it
  const recorded = run(dir, ['gitx_thought_record', file]);
  assert.equal(recorded.status, 0, recorded.stderr);
  const id = JSON.parse(recorded.stdout).thoughts[0].id;
  write(dir, { 'a.js': 'export const a = 2;\n' });
  git('commit', '-qam', 'feat(a): greet\n\nWhy.\n\nGitX-Thoughts: ' + id);
  assert.match(spawnSync(process.execPath, [path.join(MCP, 'tools', 'promote.js'), dir], { encoding: 'utf8' }).stdout, new RegExp('settled ' + id));
  const read = JSON.parse(run(dir, ['gitx_thought', 'commit=' + git('rev-parse', 'HEAD').trim()]).stdout);
  assert.equal(read.results[0].id, id);
  assert.equal(read.results[0].decided_by, 'user');
});

test('arguments come from stdin too, and key=value becomes what the tool takes', () => {
  const { dir } = tempRepo({ 'a.js': 'export function greet() { return 1; }\n' });
  assert.equal(JSON.parse(run(dir, ['gitx_thought_record', '-'], JSON.stringify(DECISION)).stdout).recorded, 1);
  const found = JSON.parse(run(dir, ['gitx_search', 'query=greeting language', 'lens=why,where', 'include=decided', 'new=true', 'budget=800']).stdout);
  assert.ok(!found.error, found.error);
});

test('a wrong tool or option is refused, with what there is', () => {
  const { dir } = tempRepo({ 'a.js': '1\n' });
  const option = run(dir, ['gitx_search', 'quary=x']);
  assert.equal(option.status, 2);
  assert.match(option.stderr, /It takes: query/);
  assert.equal(run(dir, ['gitx_nope']).status, 2);
  assert.match(run(dir, []).stdout, /gitx_search - /);
});
