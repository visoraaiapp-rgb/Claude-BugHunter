import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, mergeState, mergeProfileData } from '../js/store.js';

test('fusion des données de profil', () => {
  const a = { list: [{ id: 'x' }], progress: { 'x#0': { t: 10, at: 5 } }, history: [{ id: 'x', ep: 0, at: 5 }], ratings: { x: 1 }, searches: ['a'] };
  const b = { list: [{ id: 'x' }, { id: 'y' }], progress: { 'x#0': { t: 50, at: 9 }, 'y#0': { t: 3, at: 1 } }, history: [{ id: 'y', ep: 0, at: 8 }, { id: 'x', ep: 0, at: 2 }], ratings: { x: -1, y: 1 }, searches: ['b', 'a'] };
  const m = mergeProfileData(a, b);
  assert.deepEqual(m.list.map((x) => x.id), ['x', 'y']);
  assert.equal(m.progress['x#0'].t, 50, 'la progression la plus récente gagne');
  assert.deepEqual(m.history.map((h) => h.id), ['y', 'x']);
  assert.deepEqual(m.ratings, { x: 1, y: 1 });
  assert.deepEqual(m.searches, ['a', 'b']);
});

test('l\'état invité fusionne dans le compte', () => {
  const remote = emptyState('Alex');
  const guest = emptyState();
  guest.data[guest.activeProfile].list.push({ id: 'z' });
  const m = mergeState(remote, guest);
  assert.equal(m.profiles.length, 1);
  assert.deepEqual(m.data[remote.profiles[0].id].list.map((x) => x.id), ['z']);
  assert.equal(mergeState(null, guest), guest);
});
