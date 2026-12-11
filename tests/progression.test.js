import test from 'node:test';
import assert from 'node:assert/strict';
import { prescribe, verdict, achieved, e1rm } from '../js/progression.js';

const cfg = { sets: 3, repMin: 8, repMax: 12, step: 2.5 };
const MAX = { sets: 1, repMin: 1, repMax: 1, step: 2.5 };
// log([80, 8, 8, 8], [80, 9, 8, 8]) = 1日ごとの記録
const log = (...days) => days.map(([weight, ...reps], i) => ({ date: `2026-01-${String(i + 1).padStart(2, '0')}`, sets: reps.map((r) => ({ weight, reps: r })) }));
const next = (sessions, c = cfg) => { const { kind, weight, reps } = prescribe(sessions, c); return [kind, weight, ...reps]; };

test('初回は重量を決めない', () => assert.deepEqual(next([]), ['first', null, 8, 8, 8]));
test('上限未満なら弱いセットを1回伸ばす', () => assert.deepEqual(next(log([80, 10, 9, 8])), ['reps', 80, 10, 9, 9]));
test('全セット上限で重量を上げる', () => assert.deepEqual(next(log([80, 12, 12, 12])), ['load', 82.5, 8, 8, 8]));
test('1セットでも足りなければ上げない', () => assert.deepEqual(next(log([80, 12, 12, 11])), ['reps', 80, 12, 12, 12]));
test('セット数不足なら先にセット数を揃える', () => assert.deepEqual(next(log([80, 12, 12])), ['sets', 80, 12, 12, 8]));
test('3回停滞で約10%下げる', () => {
  assert.equal(next(log([80, 8, 8, 8], [80, 8, 8, 8]))[0], 'reps');
  assert.deepEqual(next(log([80, 8, 8, 8], [80, 8, 8, 8], [80, 8, 8, 7])), ['deload', 72.5, 12, 12, 12]);
});
test('下げた直後に再び下げない', () => {
  const s = log([80, 8, 8, 8], [80, 8, 8, 8], [80, 8, 8, 8], [72.5, 12, 12, 12]);
  assert.deepEqual(next(s), ['load', 75, 8, 8, 8]);
});
test('軽すぎる重量は0以下に下げない', () => assert.equal(next(log([2.5, 8, 8, 8], [2.5, 8, 8, 8], [2.5, 8, 8, 8]))[0], 'reps'));
test('MAX: 成功で増量、失敗で据え置き、3回失敗で立て直し', () => {
  assert.deepEqual(next(log([100, 1]), MAX), ['load', 102.5, 1]);
  assert.deepEqual(next(log([100, 1], [102.5, 0]), MAX), ['reps', 102.5, 1]);
  assert.deepEqual(next(log([100, 1], [102.5, 0], [102.5, 0], [102.5, 0]), MAX), ['deload', 92.5, 1]);
});
test('MAX: 同日に成功と失敗があれば成功した重量が基準', () => {
  const s = [{ date: '2026-01-01', sets: [{ weight: 100, reps: 1 }, { weight: 102.5, reps: 0 }] }];
  assert.deepEqual(next(s, MAX), ['load', 102.5, 1]);
});
test('自重: 上限到達で加重、増量幅0なら回数を伸ばし続ける', () => {
  assert.deepEqual(next(log([0, 12, 12, 12])), ['load', 2.5, 8, 8, 8]);
  assert.deepEqual(next(log([0, 12, 12, 12]), { ...cfg, step: 0 }), ['reps', 0, 13, 12, 12]);
});
test('ウォームアップの軽いセットは無視する', () => {
  const s = [{ date: '2026-01-01', sets: [{ weight: 40, reps: 20 }, ...[12, 12, 12].map((reps) => ({ weight: 80, reps }))] }];
  assert.deepEqual(next(s), ['load', 82.5, 8, 8, 8]);
});
test('前回比', () => {
  const label = (...days) => { const s = log(...days); return verdict(s, s.at(-1)); };
  assert.deepEqual(label([80, 8]), { kind: 'first', label: '初回' });
  assert.deepEqual(label([80, 12], [82.5, 8]), { kind: 'up', label: '+2.5 kg' });
  assert.deepEqual(label([80, 8], [80, 10]), { kind: 'up', label: '+2 回' });
  assert.deepEqual(label([80, 8], [80, 7]), { kind: 'down', label: '−1 回' });
  assert.deepEqual(label([80, 8], [80, 8]), { kind: 'same', label: '前回と同じ' });
  assert.deepEqual(label([100, 1], [102.5, 0]), { kind: 'down', label: '失敗' });
  assert.deepEqual(label([100, 1], [102.5, 0], [100, 1]), { kind: 'same', label: '前回と同じ' });
});
test('目標達成の判定', () => {
  const t = { weight: 80, reps: [10, 9, 9] };
  const sets = (...r) => r.map((reps) => ({ weight: 80, reps }));
  assert.equal(achieved(t, sets(9, 10, 9)), true);
  assert.equal(achieved(t, sets(10, 9, 8)), false);
  assert.equal(achieved(t, sets(10, 10)), false);
});
test('推定1RM', () => { assert.equal(e1rm({ weight: 100, reps: 1 }), 100); assert.equal(e1rm({ weight: 90, reps: 10 }), 120); });
