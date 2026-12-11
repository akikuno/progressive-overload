// 2台で別々に編集したデータの三方向マージ。base は最後に同期した時点のデータ。
import { parseData } from './model.js';
import { serialize } from './log.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const normalize = (data) => parseData(JSON.parse(serialize(data))); // キー順の違いを変更とみなさない

function mergeRows(base, local, remote, key) {
  const [b, l, r] = [base, local, remote].map((rows) => new Map(rows.map((row) => [key(row), row])));
  const out = new Map();
  for (const k of new Set([...r.keys(), ...l.keys()])) {
    const [bv, lv, rv] = [b.get(k), l.get(k), r.get(k)];
    let value;
    if (same(lv, bv)) value = rv; // こちらは触っていない
    else if (same(rv, bv)) value = lv; // 相手は触っていない
    else value = lv ?? rv; // 両方が変更: この端末を優先。ただし削除より編集を残す
    if (value) out.set(k, value);
  }
  return out;
}

export function merge(...versions) {
  const [base, local, remote] = versions.map(normalize);
  const nodes = mergeRows(base.nodes, local.nodes, remote.nodes, (n) => n.id);
  const sessions = mergeRows(base.sessions, local.sessions, remote.sessions, (s) => `${s.nodeId}|${s.date}`);
  const known = new Map([...base.nodes, ...remote.nodes, ...local.nodes].map((n) => [n.id, n]));

  // 片方で削除された項目に、もう片方で記録や子が増えていたら、項目を復活させる
  const revive = (id) => {
    for (let cur = id; cur && !nodes.has(cur) && known.has(cur); cur = known.get(cur).parentId) nodes.set(cur, known.get(cur));
  };
  for (const s of sessions.values()) revive(s.nodeId);
  for (const n of [...nodes.values()]) revive(n.parentId);

  // 双方の移動が重なって循環したら、その項目を大項目に戻す
  for (const id of [...nodes.keys()]) {
    const seen = new Set();
    for (let cur = id; cur; cur = nodes.get(cur).parentId) {
      if (seen.has(cur)) { nodes.set(cur, { ...nodes.get(cur), parentId: null }); break; }
      seen.add(cur);
    }
  }
  return { version: 1, nodes: [...nodes.values()], sessions: [...sessions.values()] };
}
