/* Python imports in the import graph (t-8e4c881cb6), on a throwaway
 * repository in the temp folder - nothing of the user's is read or written. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { codeGraph } from './code-find.js';

function repo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gitx-imports-'));
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.join(dir, path.dirname(f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  const git = (...a) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...a], { cwd: dir, windowsHide: true });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'files');
  return dir;
}

test('a Python import from a sub-package, a parent package or an absolute module resolves to its file', () => {
  const dir = repo({
    'pkg/__init__.py': '"""The package."""\nVERSION = 1\n',
    'pkg/sources/__init__.py': '"""Readers."""\nNAME = "sources"\n',
    'pkg/sources/gitx.py': 'def read_repo(dir):\n    """Read it."""\n    return dir\n',
    'pkg/store.py': 'def db():\n    """The store."""\n    return None\n',
    'pkg/maps.py': 'from .sources.gitx import read_repo\n\n\ndef make_map(dir):\n    """A map."""\n    return read_repo(dir)\n',
    'pkg/sources/deep/walk.py': 'from ...store import db\n\n\ndef walk():\n    """Walk."""\n    return db()\n',
    'pkg/views.py': 'from pkg.store import (db)  # the store\n\n\ndef view():\n    """A view."""\n    return db()\n',
  });
  try {
    const g = codeGraph(dir);
    const imports = (f) => g.files.get(f).imports.map((i) => i.target + ':' + i.names.join(','));
    assert.deepEqual(imports('pkg/maps.py'), ['pkg/sources/gitx.py:read_repo'], 'from a sub-package');
    assert.deepEqual(imports('pkg/sources/deep/walk.py'), ['pkg/store.py:db'], 'from two packages up');
    assert.deepEqual(imports('pkg/views.py'), ['pkg/store.py:db'], 'absolute, names in parentheses');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
