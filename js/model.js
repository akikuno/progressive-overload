// 階層と記録のデータモデル。DOMには依存しない。
//
// node    { id, parentId: string|null, name, order, settings: { sets?, repMin?, repMax?, step? } }
// session { id, nodeId, date: 'YYYY-MM-DD', sets: [{ weight, reps }] }   (nodeId, date) で一意
//
// 深さに上限はない。「大項目」「中項目」という種別は持たず、すべて同じ node で表す。

export const DEFAULTS = Object.freeze({ sets: 3, repMin: 8, repMax: 12, step: 2.5 });
export const SETTING_KEYS = Object.keys(DEFAULTS);

export const emptyData = () => ({ version: 1, nodes: [], sessions: [] });
export const uid = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

export const getNode = (data, id) => data.nodes.find((n) => n.id === id);

export const childrenOf = (data, parentId) =>
  data.nodes.filter((n) => n.parentId === parentId).sort((a, b) => a.order - b.order);

/** ルートから自分までの経路(自分を含む) */
export function pathOf(data, id) {
  const path = [];
  for (let n = getNode(data, id); n; n = getNode(data, n.parentId)) path.unshift(n);
  return path;
}

/** 自分と子孫すべて(深さ優先) */
export function subtree(data, id) {
  const out = [];
  const stack = [getNode(data, id)];
  while (stack.length) {
    const n = stack.pop();
    if (!n) continue;
    out.push(n);
    stack.push(...childrenOf(data, n.id).reverse());
  }
  return out;
}

const nextOrder = (data, parentId) => Math.max(-1, ...childrenOf(data, parentId).map((n) => n.order)) + 1;

export function addNode(data, parentId, name, settings = {}) {
  const node = { id: uid(), parentId, name: name.trim(), order: nextOrder(data, parentId), settings };
  data.nodes.push(node);
  return node;
}

export function moveNode(data, id, newParentId) {
  if (newParentId !== null && subtree(data, id).some((n) => n.id === newParentId)) {
    throw new Error('自分自身や子孫の下には移動できません');
  }
  const node = getNode(data, id);
  if (node.parentId === newParentId) return;
  node.order = nextOrder(data, newParentId);
  node.parentId = newParentId;
}

/** 兄弟の中で前後に動かす。delta は -1 か 1 */
export function reorderNode(data, id, delta) {
  const siblings = childrenOf(data, getNode(data, id).parentId);
  const i = siblings.findIndex((n) => n.id === id);
  const j = i + delta;
  if (j < 0 || j >= siblings.length) return;
  [siblings[i], siblings[j]] = [siblings[j], siblings[i]];
  siblings.forEach((n, k) => { n.order = k; });
}

/** 一つ上の階層へ出し、元の親のすぐ後ろに置く */
export function outdentNode(data, id) {
  const node = getNode(data, id);
  const parent = getNode(data, node.parentId);
  if (!parent) return;
  const siblings = childrenOf(data, parent.parentId);
  siblings.splice(siblings.indexOf(parent) + 1, 0, node);
  node.parentId = parent.parentId;
  siblings.forEach((n, k) => { n.order = k; });
}

/** 一つ前の兄弟の下に入れ、その末尾に置く */
export function indentNode(data, id) {
  const siblings = childrenOf(data, getNode(data, id).parentId);
  const previous = siblings[siblings.findIndex((n) => n.id === id) - 1];
  if (previous) moveNode(data, id, previous.id);
}

/** 今の位置から動かせる方向 */
export function movesOf(data, id) {
  const { parentId } = getNode(data, id);
  const siblings = childrenOf(data, parentId);
  const i = siblings.findIndex((n) => n.id === id);
  return { up: i > 0, down: i < siblings.length - 1, out: parentId !== null, in: i > 0 };
}

/** 構成と設定だけを複製する。記録はコピーしない。 */
export function duplicateNode(data, id) {
  const source = getNode(data, id);
  const copyInto = (src, parentId, name) => {
    const kids = childrenOf(data, src.id);
    const copy = addNode(data, parentId, name, { ...src.settings });
    for (const k of kids) copyInto(k, copy.id, k.name);
    return copy;
  };
  return copyInto(source, source.parentId, `${source.name} のコピー`);
}

export function deleteNode(data, id) {
  const ids = new Set(subtree(data, id).map((n) => n.id));
  data.nodes = data.nodes.filter((n) => !ids.has(n.id));
  data.sessions = data.sessions.filter((s) => !ids.has(s.nodeId));
}

/** 設定を近い祖先から順に継承して解決する。from には値の出どころの node(既定値なら null)が入る。 */
export function resolveSettings(data, id) {
  const values = { ...DEFAULTS };
  const from = Object.fromEntries(SETTING_KEYS.map((k) => [k, null]));
  for (const n of pathOf(data, id)) {
    for (const k of SETTING_KEYS) {
      if (n.settings?.[k] != null) { values[k] = n.settings[k]; from[k] = n; }
    }
  }
  // 片方だけ上書きした結果、上限と下限が逆転する場合は上限を合わせる
  values.repMax = Math.max(values.repMin, values.repMax);
  return { values, from };
}

export const sessionsOf = (data, nodeId) =>
  data.sessions.filter((s) => s.nodeId === nodeId).sort((a, b) => (a.date < b.date ? -1 : 1));

export const getSession = (data, nodeId, date) =>
  data.sessions.find((s) => s.nodeId === nodeId && s.date === date);

/** セットを書き込む。空なら記録ごと消す。 */
export function writeSets(data, nodeId, date, sets) {
  const existing = getSession(data, nodeId, date);
  if (!sets.length) {
    if (existing) data.sessions = data.sessions.filter((s) => s !== existing);
  } else if (existing) {
    existing.sets = sets;
  } else {
    data.sessions.push({ id: uid(), nodeId, date, sets });
  }
}

const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** 読み込んだJSONを検証し、既知のフィールドだけで組み直す。不正なら例外。 */
export function parseData(raw) {
  if (!raw || raw.version !== 1 || !Array.isArray(raw.nodes) || !Array.isArray(raw.sessions)) {
    throw new Error('このアプリのデータ形式ではありません');
  }
  const ids = new Set();
  const nodes = raw.nodes.map((n, i) => {
    if (typeof n?.id !== 'string' || !n.id || ids.has(n.id) || typeof n.name !== 'string') {
      throw new Error(`項目 ${i + 1} 件目が壊れています`);
    }
    ids.add(n.id);
    const settings = {};
    for (const k of SETTING_KEYS) if (isNum(n.settings?.[k])) settings[k] = n.settings[k];
    return { id: n.id, parentId: n.parentId ?? null, name: n.name, order: isNum(n.order) ? n.order : i, settings };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    if (n.parentId !== null && !byId.has(n.parentId)) throw new Error(`「${n.name}」の親項目が見つかりません`);
    const seen = new Set();
    for (let p = n; p; p = byId.get(p.parentId)) {
      if (seen.has(p.id)) throw new Error(`「${n.name}」の階層が循環しています`);
      seen.add(p.id);
    }
  }
  const keys = new Set();
  const sessions = raw.sessions.map((s, i) => {
    const key = `${s?.nodeId}|${s?.date}`;
    const ok = s && byId.has(s.nodeId) && isDate(s.date) && !keys.has(key) && Array.isArray(s.sets) && s.sets.length
      && s.sets.every((x) => isNum(x?.weight) && Number.isInteger(x?.reps) && x.reps >= 0);
    if (!ok) throw new Error(`記録 ${i + 1} 件目が壊れています`);
    keys.add(key);
    return { id: String(s.id ?? uid()), nodeId: s.nodeId, date: s.date, sets: s.sets.map(({ weight, reps }) => ({ weight, reps })) };
  });
  return { version: 1, nodes, sessions };
}

const MAX = { sets: 1, repMin: 1, repMax: 1 };
const HEAVY = { sets: 3, repMin: 3, repMax: 5 };
const TEMPLATE = [
  ['Push', {}, [
    ['ベンチプレス', {}, [['MAX', MAX], ['止めあり', HEAVY], ['止めなし', { repMin: 6, repMax: 10 }]]],
    ['ショルダープレス', {}], ['ディップス', {}],
  ]],
  ['Pull', {}, [
    ['デッドリフト', { step: 5 }, [['MAX', MAX], ['床引き', HEAVY]]],
    ['懸垂', { repMin: 5, repMax: 10 }], ['ベントオーバーロウ', {}],
  ]],
  ['Leg', {}, [
    ['スクワット', { step: 5 }, [['MAX', MAX], ['止めあり', HEAVY], ['ハイバー', { repMin: 6, repMax: 10 }]]],
    ['ルーマニアンデッドリフト', {}], ['カーフレイズ', { repMin: 12, repMax: 20 }],
  ]],
];

export function applyTemplate(data) {
  const build = (items, parentId) => {
    for (const [name, settings, kids = []] of items) build(kids, addNode(data, parentId, name, { ...settings }).id);
  };
  build(TEMPLATE, null);
}
