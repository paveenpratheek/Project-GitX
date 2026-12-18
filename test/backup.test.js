/* Backing up .gitx (mcp/tools/backup.js, t-592ad888f2), against a bare
 * repository on disk in GitHub's place. What matters most is what it refuses:
 * a backup replaces what the repository holds. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tempRepo, write } from './helpers.js';
import { backupStatus, linkBackup, updateBackup, backupHome, sortChanges, BackupError } from '../mcp/tools/backup.js';

const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), 'gitx-' + n + '-'));
const bare = () => { const d = tmp('hub'); execFileSync('git', ['init', '-q', '--bare', '-b', 'main', d]); return d; };
const inHub = (hub, ...a) => execFileSync('git', ['--git-dir', hub, ...a], { encoding: 'utf8' }).trim();
const id = (n) => 't-' + String(n).padStart(10, '0');
const thought = (n, text = 'x') => JSON.stringify({ id: id(n), text }) + '\n';
const isPrivate = { check: async () => {} };

/* Git's identity comes from here, so the tests do not need the machine's. */
for (const [k, v] of Object.entries({ GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid' })) process.env[k] = v;

let made = 0;
function project(from = 1, count = 4) {
  const { dir } = tempRepo({ '.gitignore': '.gitx/*\n!.gitx/commits/\n', 'a.js': 'project ' + (++made) + '\n' });
  const files = { '.gitx/decision-record.md': 'line\r\nline\n', '.gitx/local.json': '{}', '.gitx/worktrees/w/a.js': 'x' };
  for (let i = from; i < from + count; i++) files['.gitx/' + (i === from ? 'context/thoughts/' : 'thoughts/') + id(i) + '.json'] = thought(i);
  write(dir, files);
  return { dir, data: tmp('data') };
}
const link = (p, hub, opts = {}) => linkBackup(p.dir, p.data, 'me/x-gitx', { remoteUrl: hub, ...isPrivate, ...opts });
const update = (p, opts = {}) => updateBackup(p.dir, p.data, { ...isPrivate, ...opts });
const refusedWith = (re) => (err) => err instanceof BackupError && re.test(err.message);

test('the whole .gitx goes up, the code does not, and the code repository sees nothing', async () => {
  const p = project(), hub = bare();
  const before = await backupStatus(p.dir, p.data);
  assert.equal(before.linked, null);
  assert.deepEqual([before.thoughts, before.waiting], [3, 1]);

  await link(p, hub);
  assert.equal((await backupStatus(p.dir, p.data)).changes.fresh, 4, 'picked, not pushed yet');
  await update(p);

  const files = inHub(hub, 'ls-tree', '-r', '--name-only', 'main').split('\n');
  assert.equal(files.length, 5, 'four thoughts and the record; not this PC\'s local.json, nor a worktree');
  assert.ok(files.includes('decision-record.md') && !files.includes('a.js'));
  assert.equal(execFileSync('git', ['--git-dir', hub, 'show', 'main:decision-record.md'], { encoding: 'utf8' }), 'line\r\nline\n', 'byte for byte');
  assert.equal(execFileSync('git', ['status', '--short'], { cwd: p.dir, encoding: 'utf8' }), '');
  assert.ok(!fs.existsSync(path.join(p.dir, '.gitx', '.git')));
  const after = await backupStatus(p.dir, p.data);
  assert.deepEqual([after.changes.total, after.unpushed, !!after.last], [0, false, true]);
});

test('what changed is counted as thoughts: new, settled, edited', async () => {
  const p = project(), hub = bare();
  await link(p, hub); await update(p);
  const g = (f) => path.join(p.dir, '.gitx', f);
  fs.renameSync(g('context/thoughts/' + id(1) + '.json'), g('thoughts/' + id(1) + '.json'));
  fs.writeFileSync(g('thoughts/' + id(2) + '.json'), thought(2, 'said better'));
  fs.writeFileSync(g('thoughts/' + id(9) + '.json'), thought(9));
  const { changes } = await backupStatus(p.dir, p.data);
  assert.deepEqual(changes, { fresh: 1, settled: 1, edited: 1, removed: 0, other: 0, total: 3 });
  await update(p);
  assert.equal(inHub(hub, 'log', '-1', '--format=%s', 'main'), 'Back up .gitx: 1 new, 1 settled, 1 edited');
  await update(p);
  assert.equal(inHub(hub, 'rev-list', '--count', 'main'), '2', 'nothing changed, so no empty backup');
});

test('a backup made before, on another branch name, is continued and keeps its history', async () => {
  const p = project(), hub = bare();
  const old = tmp('old') + '/b.git', g = ['--git-dir', old, '--work-tree', path.join(p.dir, '.gitx')];
  for (const a of [['init', '-q', '-b', 'master'], ['config', 'core.autocrlf', 'false'], ['add', '-A'], ['commit', '-q', '-m', 'by hand'], ['push', '-q', hub, 'master']]) execFileSync('git', [...g, ...a]);
  inHub(hub, 'symbolic-ref', 'HEAD', 'refs/heads/master');
  write(p.dir, { ['.gitx/thoughts/' + id(8) + '.json']: thought(8) });
  await link(p, hub);
  assert.equal((await backupStatus(p.dir, p.data)).changes.fresh, 1);
  await update(p);
  assert.equal(inHub(hub, 'rev-list', '--count', 'master'), '2');
  assert.equal(inHub(hub, 'for-each-ref', '--format=%(refname:short)'), 'master');
});

test('a code repository, or another project\'s backup, is refused and left as it was', async () => {
  const p = project(), code = bare(), other = bare(), q = project(50);
  const c = tempRepo({ 'src/app.js': 'code\n' });
  c.git('push', '-q', code, 'main');
  await assert.rejects(link(p, code), refusedWith(/not a GitX backup/));
  await link(q, other); await update(q);
  const was = inHub(other, 'rev-parse', 'main');
  await assert.rejects(link(p, other), refusedWith(/another project/));
  assert.equal(inHub(other, 'rev-parse', 'main'), was);
  assert.equal((await backupStatus(p.dir, p.data)).linked, null, 'a refusal picks nothing');
});

test('a repository that became public is refused at the push, not only when picked', async () => {
  const p = project(), hub = bare();
  await link(p, hub);
  const check = async () => { throw new BackupError('me/x-gitx is public.'); };
  await assert.rejects(update(p, { check }), refusedWith(/public/));
  assert.equal(inHub(hub, 'for-each-ref'), '', 'nothing arrived');
});

test('an emptied .gitx never empties its backup', async () => {
  const p = project(), hub = bare();
  await link(p, hub); await update(p);
  const was = inHub(hub, 'rev-parse', 'main');
  for (let i = 2; i <= 4; i++) fs.rmSync(path.join(p.dir, '.gitx/thoughts/' + id(i) + '.json'));
  await assert.rejects(update(p), refusedWith(/3 thoughts that are not in/));
  fs.rmSync(path.join(p.dir, '.gitx/context/thoughts/' + id(1) + '.json'));
  await assert.rejects(update(p), refusedWith(/holds no thoughts now/));
  assert.equal(inHub(hub, 'rev-parse', 'main'), was);
});

test('a newer backup on GitHub is not overwritten, and a push that failed is sent next time', async () => {
  const p = project(), hub = bare();
  await link(p, hub); await update(p);
  const pc2 = tmp('pc2');
  execFileSync('git', ['clone', '-q', hub, pc2]);
  write(pc2, { ['thoughts/' + id(30) + '.json']: thought(30) });
  execFileSync('git', ['add', '-A'], { cwd: pc2 }); execFileSync('git', ['commit', '-q', '-m', 'newer'], { cwd: pc2 }); execFileSync('git', ['push', '-q'], { cwd: pc2 });
  write(p.dir, { ['.gitx/thoughts/' + id(31) + '.json']: thought(31) });
  await assert.rejects(update(p), refusedWith(/newer backup/));
  assert.equal(inHub(hub, 'log', '-1', '--format=%s', 'main'), 'newer');
  const st = await backupStatus(p.dir, p.data);
  assert.deepEqual([st.changes.total, st.unpushed], [0, true], 'kept here, and said to be waiting');
  inHub(hub, 'update-ref', 'refs/heads/main', inHub(hub, 'rev-parse', 'main~1'));
  await update(p);
  assert.equal((await backupStatus(p.dir, p.data)).unpushed, false);
});

test('only one backup of a project runs at a time, and a name is only a name', async () => {
  const p = project(), hub = bare();
  await link(p, hub);
  const first = update(p);
  await assert.rejects(update(p), refusedWith(/already running/));
  await first;
  for (const bad of ['', 'x', '../x/y', 'a/b/c', '--upload-pack=x/y', 'https://evil/x']) await assert.rejects(linkBackup(p.dir, p.data, bad, isPrivate), refusedWith(/not a GitHub repository name/));
  assert.ok(backupHome(p.dir, p.data).startsWith(p.data));
});

test('a moved thought is settled only when it moved into the thought graph', () => {
  const s = sortChanges(' D context/thoughts/' + id(1) + '.json\0?? thoughts/' + id(1) + '.json\0 D thoughts/' + id(2) + '.json\0 M bench/r.json\0');
  assert.deepEqual([s.settled, s.removed, s.other, s.total], [1, 1, 1, 3]);
});
