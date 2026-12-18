/*
 * Backup - a project's whole .gitx folder, pushed to a private GitHub
 * repository when the user presses a button (t-592ad888f2). Everything in
 * .gitx but the commit graph is git-ignored, so without this a project's
 * thoughts exist on one PC only.
 *
 * WHERE ITS GIT LIVES. In GitX's data folder, backups/<repository key>.git,
 * with .gitx as its work tree - never a .git inside .gitx, which would be a
 * second repository inside the code repository (t-3d03782e91).
 *
 * WHO PUSHES. git, with its own saved login, as ter-manager's Source Control
 * does. The GitHub token stays in ter-manager: the page asks it to list and to
 * create repositories, and only a repository's name comes here.
 *
 * WHAT IT REFUSES (t-1a755b3141), each time it pushes and not only when the
 * repository is picked:
 *   - a repository a stranger can see. GitHub is asked with no login at all;
 *     a private one answers 404. No answer is not a yes: it refuses then too.
 *   - a repository holding anything but a backup of this project. A backup
 *     replaces what is there, so a code repository or another project's record
 *     picked by mistake would lose its files. Thought ids are unique, so the
 *     backup is this project's when at least half its thoughts are here.
 *
 * Single user for now: a backup newer than this PC's is refused by git itself,
 * and said in words. Nothing is ever forced.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { NO_CONSOLE } from './no-console.js';
import { repoKey, localAppData } from './path-recorder.js';

const FULL_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const THOUGHT = /(?:^|\/)(t-[0-9a-f]{6,})\.json$/;
/* GitHub refuses a push holding a file over 100 MB - after the upload. */
const MAX_FILE = 100 * 1024 * 1024;
/* local.json is this PC's own: which project is open, where the data folder
 * is. It changes on every session switch and is wrong on any other PC.
 * Worktrees are checkouts of the code, each with a .git of its own. */
const LEAVE_OUT = '/local.json\n/worktrees/\n';

/* A refusal meant for the user, as against a fault in GitX. */
export class BackupError extends Error {}
const refuse = (message) => { throw new BackupError(message); };

const gitxOf = (repo) => path.join(repo, '.gitx');
export const backupHome = (repo, dataDir) => path.join(dataDir || localAppData(), 'backups', repoKey(repo) + '.git');

function git(repo, dataDir, args, { timeout = 60000, allow = [] } = {}) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) delete env[k];
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['-c', 'core.quotepath=off', '--git-dir', backupHome(repo, dataDir), '--work-tree', gitxOf(repo), ...args],
      { cwd: gitxOf(repo), env, windowsHide: NO_CONSOLE, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [], err = [];
    let late = false;
    const timer = setTimeout(() => { late = true; child.kill(); }, timeout);
    child.stdout.on('data', (b) => out.push(b));
    child.stderr.on('data', (b) => err.push(b));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      const stderr = Buffer.concat(err).toString('utf8');
      if (late) return reject(new BackupError('Git took too long and was stopped. Try again.'));
      if (code && !allow.includes(code)) return reject(Object.assign(new Error(stderr.trim() || 'git ' + args[0] + ' failed'), { stderr }));
      resolve({ code, out: Buffer.concat(out).toString('utf8') });
    });
  });
}
const line = async (...a) => (await git(...a)).out.trim();

/* What git says, in the user's words. Anything not known here keeps git's. */
function inWords(err, full) {
  if (err instanceof BackupError) return err;
  const s = String(err.stderr || err.message || '');
  const say = /non-fast-forward|fetch first|\[rejected\]/i.test(s) ? 'GitHub holds a newer backup than this PC, so nothing was pushed.'
    : /GH013|push protection|secret/i.test(s) ? 'GitHub refused the backup because it found what looks like a password or key in it.'
      : /GH001|file size limit/i.test(s) ? 'GitHub refused the backup because a file in it is over 100 MB.'
        : /Repository not found|does not exist/i.test(s) ? 'GitHub cannot find ' + full + ', or git\'s saved login cannot open it.'
          : /Authentication failed|could not read Username|terminal prompts disabled|403/i.test(s) ? 'Git\'s saved GitHub login was refused. Push once from Source Control to sign in again.'
            : /Could not resolve host|unable to access|timed out/i.test(s) ? 'GitHub could not be reached. Check the connection.'
              : /tell me who you are|empty ident/i.test(s) ? 'Git has no name and email set on this PC, so it cannot commit.'
                : null;
  return say ? new BackupError(say) : err;
}

/* GitHub, asked as a stranger would. */
async function strangerCheck(full) {
  let status;
  try {
    status = (await fetch('https://api.github.com/repos/' + full, {
      headers: { 'User-Agent': 'gitx', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000),
    })).status;
  } catch (_) { refuse('GitHub could not be reached, so it is not known that ' + full + ' is private. Nothing was pushed.'); }
  if (status === 404) return;
  if (status === 200) refuse(full + ' is public. Your thoughts are only backed up to a private repository.');
  refuse('GitHub did not say whether ' + full + ' is private (' + status + '). Nothing was pushed; try again later.');
}

function countJson(dir) {
  try { return fs.readdirSync(dir).filter((f) => THOUGHT.test(f)).length; } catch (_) { return 0; }
}
function localIds(repo) {
  const ids = new Set();
  for (const d of ['thoughts', 'context/thoughts', 'stash', 'context/stash']) {
    let names = [];
    try { names = fs.readdirSync(path.join(gitxOf(repo), d)); } catch (_) { continue; }
    for (const f of names) { const m = THOUGHT.exec(f); if (m) ids.add(m[1]); }
  }
  return ids;
}

/* Is what `ref` holds a backup of this project? */
async function mustBeThisProject(repo, dataDir, ref, full) {
  const there = new Set();
  for (const f of (await git(repo, dataDir, ['ls-tree', '-r', '-z', '--name-only', ref])).out.split('\0')) {
    const m = THOUGHT.exec(f);
    if (m) there.add(m[1]);
  }
  if (!there.size) refuse(full + ' holds files that are not a GitX backup. Pick an empty repository, or create one.');
  const here = localIds(repo);
  const shared = [...there].filter((id) => here.has(id)).length;
  if (!shared) refuse(full + ' holds another project\'s record. Each project needs a repository of its own.');
  if (shared * 2 < there.size) refuse(full + ' holds ' + (there.size - shared) + ' thoughts that are not in this project\'s .gitx. Nothing was pushed, so they are not lost.');
}

/* What changed since the last backup, counted as thoughts where it is thoughts.
 * A thought a commit settled moves from context/thoughts to thoughts: one id,
 * gone from one folder and new in the other. */
export function sortChanges(porcelain) {
  const added = new Map(), removed = new Map(), edited = new Set(), files = [];
  let other = 0;
  for (const e of porcelain.split('\0')) {
    if (!e) continue;
    const xy = e.slice(0, 2), file = e.slice(3), m = THOUGHT.exec(file);
    const what = xy.includes('D') ? 'D' : /[?A]/.test(xy) ? 'A' : 'M';
    if (what !== 'D') files.push(file);
    if (!m) { other++; continue; }
    if (what === 'M') edited.add(m[1]); else (what === 'A' ? added : removed).set(m[1], file);
  }
  let settled = 0, moved = 0;
  for (const [id, file] of added) if (removed.has(id)) { if (/^thoughts\//.test(file)) settled++; else moved++; }
  const both = settled + moved;
  const fresh = added.size - both, gone = removed.size - both;
  return { fresh, settled, edited: edited.size + moved, removed: gone, other, total: fresh + settled + edited.size + moved + gone + other, files };
}

async function changesOf(repo, dataDir) {
  return sortChanges((await git(repo, dataDir, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'])).out);
}

const running = new Map();

export async function backupStatus(repo, dataDir) {
  const hasRecord = localIds(repo).size > 0;
  const view = {
    ok: true, repo, name: path.basename(repo), has_record: hasRecord,
    thoughts: countJson(path.join(gitxOf(repo), 'thoughts')), waiting: countJson(path.join(gitxOf(repo), 'context', 'thoughts')),
    linked: null, running: running.has(repoKey(repo)),
  };
  if (!fs.existsSync(gitxOf(repo)) || !fs.existsSync(path.join(backupHome(repo, dataDir), 'HEAD'))) return view;
  const url = (await git(repo, dataDir, ['config', '--get', 'remote.origin.url'], { allow: [1] })).out.trim();
  if (!url) return view;
  const full = url.replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '');
  const branch = await line(repo, dataDir, ['symbolic-ref', '--short', 'HEAD']);
  const pushed = (await git(repo, dataDir, ['rev-parse', '-q', '--verify', 'refs/remotes/origin/' + branch], { allow: [1] })).out.trim();
  const head = (await git(repo, dataDir, ['rev-parse', '-q', '--verify', 'HEAD'], { allow: [1] })).out.trim();
  const { files, ...changes } = await changesOf(repo, dataDir);
  return {
    ...view, linked: { full_name: full, url: 'https://github.com/' + full }, changes,
    /* Committed here but never arrived: a push that failed. */
    unpushed: !!head && head !== pushed,
    last: pushed ? await line(repo, dataDir, ['log', '-1', '--format=%cI', pushed]) : null,
  };
}

/* One at a time per project: two pushes would race for one index. */
async function alone(repo, work) {
  const key = repoKey(repo);
  if (running.has(key)) refuse('A backup of this project is already running.');
  running.set(key, true);
  try { return await work(); } finally { running.delete(key); }
}

/* Use a repository for this project's backups. An empty one is taken as it is;
 * one that already holds this project's backup is continued from, so its
 * history stays. Nothing is pushed here, and a refusal leaves the repository
 * used before in place. `remoteUrl` and `check` are for the tests. */
export function linkBackup(repo, dataDir, full, { remoteUrl = null, check = strangerCheck } = {}) {
  return alone(repo, async () => {
    if (!FULL_NAME.test(String(full || ''))) refuse('That is not a GitHub repository name.');
    if (!localIds(repo).size) refuse('This project has no thoughts recorded yet, so there is nothing to back up.');
    await check(full);
    const url = remoteUrl || 'https://github.com/' + full + '.git';
    const run = (args, opts) => git(repo, dataDir, args, opts);
    const home = backupHome(repo, dataDir);
    try {
      if (!fs.existsSync(path.join(home, 'HEAD'))) {
        fs.mkdirSync(path.dirname(home), { recursive: true });
        await run(['init', '-q', '-b', 'main']);
        /* Byte for byte: a backup that rewrites line endings restores files
         * that differ from the ones it was given. */
        await run(['config', 'core.autocrlf', 'false']);
        await run(['config', 'commit.gpgsign', 'false']);
      }
      fs.mkdirSync(path.join(home, 'info'), { recursive: true });
      fs.writeFileSync(path.join(home, 'info', 'exclude'), LEAVE_OUT);

      const heads = (await run(['ls-remote', '--symref', url])).out.split('\n');
      const symref = heads.map((l) => /^ref: refs\/heads\/(\S+)\tHEAD$/.exec(l)).find(Boolean);
      const first = heads.map((l) => /^[0-9a-f]{40,}\trefs\/heads\/(\S+)$/.exec(l)).filter(Boolean).map((m) => m[1]);
      const branch = symref && first.includes(symref[1]) ? symref[1] : first[0];
      if (branch) {
        await run(['fetch', '-q', '--no-tags', url, '+refs/heads/' + branch + ':refs/gitx/candidate'], { timeout: 600000 });
        try { await mustBeThisProject(repo, dataDir, 'refs/gitx/candidate', full); }
        catch (err) { await run(['update-ref', '-d', 'refs/gitx/candidate']); throw err; }
        await run(['symbolic-ref', 'HEAD', 'refs/heads/' + branch]);
        await run(['update-ref', 'refs/heads/' + branch, 'refs/gitx/candidate']);
        await run(['update-ref', 'refs/remotes/origin/' + branch, 'refs/gitx/candidate']);
        await run(['update-ref', '-d', 'refs/gitx/candidate']);
        await run(['read-tree', 'HEAD']);
      } else {
        /* Empty: what an earlier repository had received, this one has not. */
        for (const r of (await run(['for-each-ref', '--format=%(refname)', 'refs/remotes/origin'])).out.split('\n').filter(Boolean)) {
          await run(['update-ref', '-d', r]);
        }
      }
      await run(['config', 'remote.origin.url', url]);
      await run(['config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*']);
    } catch (err) { throw inWords(err, full); }
  });
}

/* The button. Commits what changed and pushes it; with nothing changed it
 * still sends a commit an earlier push left behind. */
export function updateBackup(repo, dataDir, { check = strangerCheck } = {}) {
  return alone(repo, async () => {
    const st = await backupStatus(repo, dataDir);
    if (!st.linked) refuse('Pick a repository for this project first.');
    const full = st.linked.full_name;
    if (!st.has_record) refuse('This project\'s .gitx holds no thoughts now, though its backup may. Nothing was pushed, so the backup is as it was.');
    await check(full);
    const run = (args, opts) => git(repo, dataDir, args, opts);
    try {
      const head = (await run(['rev-parse', '-q', '--verify', 'HEAD'], { allow: [1] })).out.trim();
      if (head) await mustBeThisProject(repo, dataDir, 'HEAD', full);
      const c = await changesOf(repo, dataDir);
      for (const f of c.files) {
        let size = 0;
        try { size = fs.statSync(path.join(gitxOf(repo), f)).size; } catch (_) { /* gone since */ }
        if (size > MAX_FILE) refuse('.gitx/' + f + ' is over 100 MB, which GitHub does not take. Nothing was pushed.');
      }
      await run(['add', '-A'], { timeout: 300000 });
      if ((await run(['diff', '--cached', '--quiet'], { allow: [1] })).code) {
        const said = [[c.fresh, 'new'], [c.settled, 'settled'], [c.edited, 'edited'], [c.removed, 'removed']].filter(([n]) => n).map(([n, w]) => n + ' ' + w);
        if (c.other) said.push(c.other + ' other file' + (c.other === 1 ? '' : 's'));
        await run(['commit', '-q', '--no-verify', '-m', 'Back up .gitx: ' + (said.join(', ') || 'changes')], { timeout: 300000 });
      }
      const branch = await line(repo, dataDir, ['symbolic-ref', '--short', 'HEAD']);
      await run(['push', '-q', 'origin', 'HEAD:refs/heads/' + branch], { timeout: 900000 });
    } catch (err) { throw inWords(err, full); }
  });
}
