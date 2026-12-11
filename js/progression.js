// 漸進性過負荷の判定と、次の目標の算出(ダブルプログレッション)。DOMには依存しない。
//
//   1. 同じ重量で回数を伸ばす
//   2. 規定セットすべてが上限回数に届いたら、重量を step だけ上げて下限回数に戻す
//   3. 同じ重量で3回続けて伸びなければ、約10%下げて立て直す

const STALL_SESSIONS = 3;
const DELOAD_RATIO = 0.1;

const round = (n) => Math.round(n * 100) / 100;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

/** 推定1RM(Epley式)。1回なら実重量、失敗セットは0。 */
export const e1rm = ({ weight, reps }) => (reps <= 0 ? 0 : reps === 1 ? weight : weight * (1 + reps / 30));

/** メインセットの重量 = 成功したうちの最大重量。全セット失敗なら、挑戦した最大重量。 */
export function analyze(session) {
  const success = session.sets.filter((s) => s.reps > 0);
  const weight = Math.max(...(success.length ? success : session.sets).map((s) => s.weight));
  const reps = session.sets.filter((s) => s.weight === weight).map((s) => s.reps);
  return {
    weight, reps, failed: !success.length, totalReps: sum(reps),
    e1rm: Math.max(...session.sets.map(e1rm)),
    volume: sum(session.sets.map((s) => s.weight * s.reps)),
    allReps: sum(session.sets.map((s) => s.reps)),
  };
}

/** 直前の成功した記録と比べる。重量を優先し、同じ重量なら合計回数で比べる。 */
export function verdict(previous, session) {
  const cur = analyze(session);
  if (cur.failed) return { kind: 'down', label: '失敗' };
  const prev = previous.filter((s) => s.date < session.date).map(analyze).filter((a) => !a.failed).at(-1);
  if (!prev) return { kind: 'first', label: '初回' };
  const dw = round(cur.weight - prev.weight);
  const diff = dw || cur.totalReps - prev.totalReps;
  if (!diff) return { kind: 'same', label: '前回と同じ' };
  return { kind: diff > 0 ? 'up' : 'down', label: `${diff > 0 ? '+' : '−'}${Math.abs(diff)} ${dw ? 'kg' : '回'}` };
}

/** 同じ重量が続いている間、何回伸びていないか(最初の1回も数える) */
function stalledFor(history, weight) {
  let start = history.length;
  while (start > 0 && history[start - 1].weight === weight) start--;
  let best = -1;
  let count = 0;
  for (const a of history.slice(start)) {
    if (a.totalReps > best) { best = a.totalReps; count = 1; } else count++;
  }
  return count;
}

/**
 * 次の目標。sessions は日付昇順。
 * @returns {{ kind: 'first'|'load'|'sets'|'reps'|'deload', weight: number|null, reps: number[], reason: string }}
 */
export function prescribe(sessions, { sets, repMin, repMax, step }) {
  const fill = (r) => Array(sets).fill(r);
  if (!sessions.length) {
    return { kind: 'first', weight: null, reps: fill(repMin), reason: `${repMin}回を${sets}セット、余裕を残して挙げられる重量から始めます。` };
  }
  const history = sessions.map(analyze);
  const { weight, reps } = history.at(-1);

  if (step > 0 && reps.filter((r) => r >= repMax).length >= sets) {
    return { kind: 'load', weight: round(weight + step), reps: fill(repMin), reason: `前回 ${sets}セットすべてで${repMax}回に到達。重量を ${step} kg 上げます。` };
  }

  const stalled = stalledFor(history, weight);
  if (step > 0 && stalled >= STALL_SESSIONS) {
    const lighter = round(weight - Math.max(1, Math.round((weight * DELOAD_RATIO) / step)) * step);
    if (lighter > 0) {
      return { kind: 'deload', weight: lighter, reps: fill(repMax), reason: `${weight} kg で${stalled}回続けて伸びていません。一度下げて立て直します。` };
    }
  }

  const base = reps.slice(0, sets);
  if (base.length < sets) {
    const filler = Math.max(1, Math.min(repMin, base.at(-1)));
    const missing = sets - base.length;
    return { kind: 'sets', weight, reps: [...base.map((r) => Math.max(1, r)), ...Array(missing).fill(filler)], reason: `前回は${base.length}セット。同じ重量で${missing}セット増やします。` };
  }
  const weakest = base.indexOf(Math.min(...base));
  const target = base.map((r, i) => (i === weakest ? r + 1 : r)).map((r) => Math.max(1, r));
  return { kind: 'reps', weight, reps: target, reason: `同じ重量で${sets > 1 ? `${weakest + 1}セット目を` : ''}あと1回伸ばします。` };
}

/** 記録したセットが目標をすべて満たしたか。目標と実績を回数の多い順に突き合わせる。 */
export function achieved(target, sets) {
  if (target.weight === null) return false;
  const done = sets.filter((s) => s.weight >= target.weight).map((s) => s.reps).sort((a, b) => b - a);
  return [...target.reps].sort((a, b) => b - a).every((r, i) => (done[i] ?? 0) >= r);
}
