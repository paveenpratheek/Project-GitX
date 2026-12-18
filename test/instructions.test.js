/* What an agent is told before it calls anything: the server's instructions,
 * and which tool says it comes first. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isolatedEnv, tempRepo } from './helpers.js';
import { MAX_INSTRUCTIONS, workflowInstructions } from '../mcp/instructions.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function start(env) {
  const { dir } = tempRepo({ 'a.js': 'export const a = 1;\n' });
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(ROOT, 'mcp', 'server.js')], { cwd: dir, env });
    const timer = setTimeout(() => { p.kill(); reject(new Error('the server did not answer in 20 s')); }, 20000);
    let buf = '', init;
    p.stdout.on('data', (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const m = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1);
        if (m.id === 1) { init = m.result; p.stdin.write('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n'); }
        else if (m.id === 2) { clearTimeout(timer); p.kill(); resolve({ init, tools: m.result.tools }); }
      }
    });
    p.on('error', reject);
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } }) + '\n');
  });
}

for (const [label, extra] of [['plain', {}], ['v3.1', { GITX_LENS: '1', GITX_V31: '1' }], ['subjects', { GITX_SUBJECTS: '1' }]]) {
  test('the server sends the role and the workflow: ' + label, async () => {
    const { init, tools } = await start(isolatedEnv({ GITX_LENS: '', GITX_V31: '', GITX_SUBJECTS: '', ...extra }));
    const said = init.instructions;
    assert.match(said, /YOUR ROLE/);
    /* Every tool it names is one the server serves. */
    const served = new Set(tools.map((t) => t.name));
    for (const name of new Set(said.match(/gitx_[a-z_]+/g))) assert.ok(served.has(name), name + ' is served');
    /* Every option in the search example is one the tool takes. */
    const example = said.slice(0, MAX_INSTRUCTIONS).match(/\{"query".*?\}/);
    if (example) {
      const props = tools.find((t) => t.name === 'gitx_search').inputSchema.properties;
      for (const key of Object.keys(JSON.parse(example[0]))) assert.ok(props[key], key + ' is an option of gitx_search');
    }
    assert.equal(!!example, label === 'v3.1');
  });
}

test('the workflow fits the shorter limit, even from a long folder', () => {
  const dir = path.join('E:/', 'a'.repeat(90));
  for (const o of [{}, { v31: true }, { subjects: true }]) assert.ok(workflowInstructions(dir, o).length < MAX_INSTRUCTIONS);
});

test('the files it points to exist', () => {
  for (const f of ['mcp/call.js', 'mcp/tools/promote.js', 'skills/gitx-workflow/SKILL.md']) {
    assert.ok(workflowInstructions(ROOT).includes(f), f);
    assert.ok(fs.existsSync(path.join(ROOT, f)), f);
  }
  const skill = path.join(ROOT, 'skills', 'gitx-workflow');
  for (const ref of fs.readFileSync(path.join(skill, 'SKILL.md'), 'utf8').match(/references\/[a-z-]+\.md/g)) assert.ok(fs.existsSync(path.join(skill, ref)), ref);
});

test('one tool says it comes first', async () => {
  const { tools } = await start(isolatedEnv());
  const first = tools.filter((t) => /start here|at the start of/i.test(t.description)).map((t) => t.name);
  assert.deepEqual(first, ['gitx_thought_catch_up']);
});
