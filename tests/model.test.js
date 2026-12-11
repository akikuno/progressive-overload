import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../js/model.js';

const chain = (depth) => {
  const d = m.emptyData();
  let parent = null;
  for (let i = 0; i < depth; i++) parent = m.addNode(d, parent, `L${i}`).id;
  return [d, parent];
};

test('階層は何段でも作れる', () => {
  const [d, leaf] = chain(300);
  assert.equal(m.pathOf(d, leaf).length, 300);
  assert.equal(m.subtree(d, d.nodes[0].id).length, 300);
  assert.equal(m.parseData(JSON.parse(JSON.stringify(d))).nodes.length, 300);
});

test('設定は近い祖先を優先して継承する', () => {
  const d = m.emptyData();
  const a = m.addNode(d, null, 'A', { step: 5, repMax: 10 });
  const b = m.addNode(d, a.id, 'B', { repMax: 6, repMin: 3 });
  const c = m.addNode(d, b.id, 'C');
  const { values, from } = m.resolveSettings(d, c.id);
  assert.deepEqual(values, { sets: 3, repMin: 3, repMax: 6, step: 5 });
  assert.equal(from.step.id, a.id);
  assert.equal(from.repMax.id, b.id);
  assert.equal(from.sets, null);
});

test('子孫の下へは移動できない', () => {
  const [d, leaf] = chain(4);
  assert.throws(() => m.moveNode(d, d.nodes[0].id, leaf));
  m.moveNode(d, leaf, null);
  assert.deepEqual(m.childrenOf(d, null).map((n) => n.name), ['L0', 'L3']);
});

test('並べ替え', () => {
  const d = m.emptyData();
  const [, b] = ['A', 'B', 'C'].map((n) => m.addNode(d, null, n));
  m.reorderNode(d, b.id, -1);
  m.reorderNode(d, b.id, -1);
  assert.deepEqual(m.childrenOf(d, null).map((n) => n.name), ['B', 'A', 'C']);
});

test('削除は子孫と記録も消し、複製は記録を含まない', () => {
  const d = m.emptyData();
  m.applyTemplate(d);
  const push = m.childrenOf(d, null)[0];
  const leaf = m.subtree(d, push.id).at(-1);
  m.writeSets(d, leaf.id, '2026-01-01', [{ weight: 10, reps: 5 }]);
  const size = m.subtree(d, push.id).length;
  const copy = m.duplicateNode(d, push.id);
  assert.equal(m.subtree(d, copy.id).length, size);
  assert.equal(d.sessions.length, 1);
  m.deleteNode(d, push.id);
  assert.equal(d.sessions.length, 0);
  assert.equal(m.subtree(d, copy.id).length, size);
});

test('同じ日の記録は1件にまとまり、空にすると消える', () => {
  const [d, leaf] = chain(1);
  m.writeSets(d, leaf, '2026-01-01', [{ weight: 10, reps: 5 }]);
  m.writeSets(d, leaf, '2026-01-01', [{ weight: 10, reps: 5 }, { weight: 10, reps: 4 }]);
  assert.equal(d.sessions.length, 1);
  assert.equal(d.sessions[0].sets.length, 2);
  m.writeSets(d, leaf, '2026-01-01', []);
  assert.equal(d.sessions.length, 0);
});

test('壊れたデータの読み込みを拒否する', () => {
  const node = (id, parentId) => ({ id, parentId, name: id, order: 0, settings: {} });
  const file = (nodes, sessions = []) => ({ version: 1, nodes, sessions });
  assert.throws(() => m.parseData(null));
  assert.throws(() => m.parseData({ version: 2, nodes: [], sessions: [] }));
  assert.throws(() => m.parseData(file([node('a', 'b'), node('b', 'a')])), /循環/);
  assert.throws(() => m.parseData(file([node('a', 'zz')])), /親項目/);
  assert.throws(() => m.parseData(file([node('a', null)], [{ nodeId: 'a', date: '2026-01-01', sets: [{ weight: '10', reps: 1 }] }])));
  assert.throws(() => m.parseData(file([node('a', null)], [{ nodeId: 'a', date: 'x', sets: [{ weight: 10, reps: 1 }] }])));
});

test('階層の出し入れ', () => {
  const d = m.emptyData();
  const [a, b, c] = ['A', 'B', 'C'].map((n) => m.addNode(d, null, n));
  const names = (id) => m.childrenOf(d, id).map((n) => n.name).join('');
  assert.deepEqual(m.movesOf(d, a.id), { up: false, down: true, out: false, in: false });
  m.indentNode(d, a.id); // 前に兄弟がなければ動かない
  m.outdentNode(d, a.id); // 大項目はそれ以上出せない
  assert.equal(names(null), 'ABC');
  m.indentNode(d, b.id);
  m.indentNode(d, c.id);
  assert.equal(names(a.id), 'BC');
  m.addNode(d, null, 'D');
  m.outdentNode(d, b.id);
  assert.equal(names(null), 'ABD');
  assert.equal(names(a.id), 'C');
  assert.doesNotThrow(() => m.parseData(d));
});
