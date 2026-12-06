/* A rejected idea comes back from search with what held it back and what
 * would bring it back - not "REJECTED" and its sentence alone. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempRepo, write } from './helpers.js';
import { buildRankIndex } from '../mcp/tools/rank.js';
import { heldOf } from '../mcp/tools/code-find.js';

const thought = (id, outcome, anchor, extra = {}) => JSON.stringify({
  schema: 'gitx.thought/0', id, kind: 'decision', outcome, text: 'Idea ' + id + ' about caching the map.', anchor: { commit: anchor, branch: 'main' },
  links: [], forces: [], created: '2026-12-06T00:00:00.000Z', ...extra
});

test('a rejected idea in the index keeps what held it back and what would bring it back', () => {
  const { dir, git } = tempRepo({ 'a.js': 'export const a = 1;\n' });
  const head = git('rev-parse', 'HEAD').trim();
  write(dir, {
    '.gitx/thoughts/t-aaaaaaaaaa.json': thought('t-aaaaaaaaaa', 'accepted', head),
    '.gitx/thoughts/t-bbbbbbbbbb.json': thought('t-bbbbbbbbbb', 'rejected', head, {
      links: [{ type: 'lost-to', to: 't-aaaaaaaaaa' }],
      forces: [{ direction: 'backward', kind: 'contingent', text: 'The cache goes stale when a canvas changes.', revisit_if: 'Canvases say when they change.' }]
    })
  });
  const ix = buildRankIndex(dir);
  assert.equal(ix.nodes.get('t-bbbbbbbbbb').revisit, 'Canvases say when they change.');
  assert.deepEqual(heldOf(ix, 't-bbbbbbbbbb'), {
    held_back_by: ['The cache goes stale when a canvas changes.'], revisit_if: 'Canvases say when they change.'
  });
  assert.deepEqual(heldOf(ix, 't-aaaaaaaaaa'), {}, 'an accepted thought gets nothing added');
  assert.deepEqual(heldOf(ix, 't-cccccccccc'), {}, 'nor does an id the index does not hold');
});
