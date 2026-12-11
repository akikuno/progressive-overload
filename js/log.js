// GitHub に残すファイルの中身を作る。DOMにも通信にも依存しない。
import { pathOf, sessionsOf } from './model.js';
import { analyze, verdict } from './progression.js';

const num = (n) => String(Math.round(n * 100) / 100);
const load = (w) => (w === 0 ? '自重' : `${num(w)} kg`);
const by = (key) => (a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
const WEEK = '日月火水木金土';

/** data.json の中身。1件1行にして、GitHub上の差分を読みやすくする。キー順と並びは固定。 */
export function serialize(data) {
  const lines = (rows) => (rows.length ? `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]` : '[]');
  const nodes = data.nodes.map(({ id, parentId, name, order, settings }) => (
    { id, parentId, name, order, settings: Object.fromEntries(Object.entries(settings).sort(by(([k]) => k))) }
  )).sort(by((n) => n.id));
  const sessions = data.sessions.map(({ id, nodeId, date, sets }) => (
    { id, nodeId, date, sets: sets.map(({ weight, reps }) => ({ weight, reps })) }
  )).sort(by((s) => `${s.date}|${s.nodeId}`));
  return `{"version":1,"nodes":${lines(nodes)},"sessions":${lines(sessions)}}\n`;
}

export const logPath = (date) => `logs/${date.slice(0, 4)}/${date}.txt`;

/** その日の全記録を人が読めるテキストにする。記録がなければ null */
export function buildLog(data, date) {
  const onDate = data.sessions.filter((s) => s.date === date);
  if (!onDate.length) return null;
  const blocks = onDate.map((session) => {
    const path = pathOf(data, session.nodeId);
    const a = analyze(session);
    const facts = [`前回比 ${verdict(sessionsOf(data, session.nodeId), session).label}`];
    if (a.weight > 0 && !a.failed) facts.push(`推定1RM ${num(Math.round(a.e1rm * 10) / 10)} kg`, `総負荷量 ${num(a.volume)} kg`);
    return {
      position: path.map((n) => String(n.order).padStart(6, '0')).join('.'),
      text: [
        path.map((n) => n.name).join(' / '),
        ...session.sets.map((s, i) => `  ${i + 1}セット目  ${load(s.weight)} × ${s.reps}回${s.reps === 0 ? '(失敗)' : ''}`),
        `  ${facts.join('、')}`,
      ].join('\n'),
    };
  }).sort(by((b) => b.position));
  const weekday = WEEK[new Date(`${date}T00:00:00Z`).getUTCDay()];
  return `${date}(${weekday})\n\n${blocks.map((b) => b.text).join('\n\n')}\n`;
}

const index = (data) => new Map(data.sessions.map((s) => [`${s.nodeId}|${s.date}`, s]));

/** base から data までに記録が変わった日。前回比が変わるので、同じ項目の次の記録日も含める。 */
export function changedDates(base, data) {
  const [before, after] = [index(base), index(data)];
  const dates = new Set();
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const [a, b] = [before.get(key), after.get(key)];
    if (JSON.stringify(a?.sets) === JSON.stringify(b?.sets)) continue;
    const { nodeId, date } = a ?? b;
    dates.add(date);
    const next = sessionsOf(data, nodeId).find((s) => s.date > date);
    if (next) dates.add(next.date);
  }
  return [...dates].sort();
}

/** 1コミット分のファイルとメッセージ。text が null のファイルは削除 */
export function buildCommit(base, data) {
  const dates = changedDates(base, data);
  return {
    files: [{ path: 'data.json', text: serialize(data) }, ...dates.map((d) => ({ path: logPath(d), text: buildLog(data, d) }))],
    message: dates.length ? `トレーニング記録 ${dates.at(-1)}${dates.length > 1 ? `(ほか${dates.length - 1}日分)` : ''}` : '項目と設定を更新',
  };
}
