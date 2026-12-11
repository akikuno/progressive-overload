import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../js/model.js';
import { serialize, buildLog, changedDates, buildCommit } from '../js/log.js';
import { merge } from '../js/merge.js';

function sample() {
  const d = m.emptyData();
  const push = m.addNode(d, null, 'Push');
  const bench = m.addNode(d, push.id, 'ベンチプレス', { step: 5, sets: 2 });
  const pause = m.addNode(d, bench.id, '止めあり');
  const pull = m.addNode(d, null, '懸垂');
  m.writeSets(d, pause.id, '2026-01-01', [{ weight: 80, reps: 5 }, { weight: 80, reps: 4 }]);
  m.writeSets(d, pause.id, '2026-01-05', [{ weight: 82.5, reps: 5 }, { weight: 82.5, reps: 0 }]);
  m.writeSets(d, pull.id, '2026-01-05', [{ weight: 0, reps: 8 }]);
  return { d, bench, pause, pull };
}
const copy = (d) => structuredClone(d);

test('日ごとのログ', () => {
  const { d } = sample();
  assert.equal(buildLog(d, '2026-01-05'), `2026-01-05(月)

Push / ベンチプレス / 止めあり
  1セット目  82.5 kg × 5回
  2セット目  82.5 kg × 0回(失敗)
  前回比 +2.5 kg、推定1RM 96.3 kg、総負荷量 412.5 kg

懸垂
  1セット目  自重 × 8回
  前回比 初回
`);
  assert.equal(buildLog(d, '2026-01-02'), null);
});

test('serialize は往復でき、並び順に左右されない', () => {
  const { d } = sample();
  const text = serialize(d);
  const back = m.parseData(JSON.parse(text));
  back.nodes.reverse();
  back.sessions.reverse();
  assert.equal(serialize(back), text);
  assert.doesNotThrow(() => JSON.parse(serialize(m.emptyData())));
});

test('変わった日と、前回比が変わる次の日だけを書き直す', () => {
  const { d, pause, pull } = sample();
  const after = copy(d);
  m.writeSets(after, pause.id, '2026-01-01', [{ weight: 75, reps: 5 }]);
  assert.deepEqual(changedDates(d, after), ['2026-01-01', '2026-01-05']);
  const renamed = copy(d);
  m.getNode(renamed, pull.id).name = 'チンニング';
  assert.deepEqual(buildCommit(d, renamed).files.map((f) => f.path), ['data.json']);
  const removed = copy(d);
  m.writeSets(removed, pause.id, '2026-01-01', []);
  assert.equal(buildCommit(d, removed).files[1].text, null);
});

test('別々の端末の変更を両方残す', () => {
  const { d, bench, pause, pull } = sample();
  const [a, b] = [copy(d), copy(d)];
  m.writeSets(a, pause.id, '2026-01-09', [{ weight: 85, reps: 3 }]);
  m.writeSets(b, pull.id, '2026-01-09', [{ weight: 0, reps: 9 }]);
  m.getNode(b, pull.id).name = 'チンニング';
  m.getNode(b, bench.id).name = 'ベンチ';
  const r = merge(m.parseData(JSON.parse(serialize(d))), a, b);
  assert.equal(r.sessions.length, 5);
  assert.equal(m.getNode(r, pull.id).name, 'チンニング');
  assert.equal(m.getNode(r, bench.id).name, 'ベンチ');
  assert.equal(serialize(merge(d, a, a)), serialize(a)); // 応答を受け取れずに再送しても変わらない
});

test('同じ記録を両方が変えたら、この端末を優先する', () => {
  const { d, pause } = sample();
  const [a, b] = [copy(d), copy(d)];
  m.writeSets(a, pause.id, '2026-01-05', [{ weight: 1, reps: 1 }]);
  m.writeSets(b, pause.id, '2026-01-05', [{ weight: 2, reps: 2 }]);
  assert.equal(m.getSession(merge(d, a, b), pause.id, '2026-01-05').sets[0].weight, 1);
});

test('削除と追加が重なっても、記録を失わず壊れたデータも作らない', () => {
  const { d, bench, pause, pull } = sample();
  const [a, b] = [copy(d), copy(d)];
  m.deleteNode(a, bench.id);
  m.writeSets(b, pause.id, '2026-01-09', [{ weight: 85, reps: 3 }]);
  for (const r of [merge(d, a, b), merge(d, b, a)]) {
    assert.ok(m.getSession(r, pause.id, '2026-01-09'));
    assert.doesNotThrow(() => m.parseData(r));
  }
  assert.equal(m.getNode(merge(d, a, d), pause.id), undefined);
  // 互いに相手の下へ移動
  const [x, y] = [copy(d), copy(d)];
  m.moveNode(x, pull.id, bench.id);
  m.moveNode(y, bench.id, pull.id);
  assert.doesNotThrow(() => m.parseData(merge(d, x, y)));
});

test('新しい端末は、空の状態からリモートをそのまま受け取る', () => {
  const { d } = sample();
  assert.equal(serialize(merge(m.emptyData(), m.emptyData(), d)), serialize(d));
});
