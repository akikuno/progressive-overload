import * as m from './model.js';
import * as store from './store.js';
import { prescribe, verdict, achieved, analyze } from './progression.js';
import { drawChart } from './chart.js';
import { createSync } from './sync.js';
import { GOOGLE_CLIENT_ID, SYNC_URL } from './config.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (n) => String(Math.round(n * 100) / 100);
const ARROW = { up: '↑', down: '↓', same: '→', first: '●' };

let data = store.load();
const collapsed = store.loadCollapsed();
const ui = { nodeId: null, editId: null, movingId: null, month: null, date: null, pending: new Map(), copied: new Set(), metric: 'e1rm', showAll: false };

// ---------- 同期 ----------
const configured = Boolean(GOOGLE_CLIENT_ID && SYNC_URL);
const sync = configured ? createSync({
  clientId: GOOGLE_CLIENT_ID,
  url: SYNC_URL,
  getData: () => data,
  applyData(next) {
    data = next;
    store.save(data);
    if (dialog.open && ui.editId && !m.getNode(data, ui.editId)) dialog.close(); // 編集中の項目が他の端末で消された
    if (ui.nodeId && !m.getNode(data, ui.nodeId)) goto(null); else render();
  },
  onChange: renderSyncState,
}) : null;
// 未設定のまま公開された場合は開かない。手元での開発時だけ、同期なしで使える。
const locked = () => (sync ? !sync.isMember() : location.hostname !== 'localhost');
const SYNC_LABEL = { synced: '同期済み', busy: '同期中', pending: '未同期', offline: 'オフライン', error: '同期エラー', expired: '要ログイン' };

function renderSyncState() {
  const state = sync && !locked() ? sync.state() : null;
  const el = $('#sync-state');
  el.textContent = state ? SYNC_LABEL[state] : '';
  el.className = state ?? '';
  const detail = $('#sync-detail');
  if (detail) detail.textContent = syncDetail();
}
function syncDetail() {
  const state = sync.state();
  if (state === 'expired') return 'ログインの期限が切れました。記録は端末に保存されています。ログインすると同期します。';
  if (state === 'error') return sync.error();
  return `${SYNC_LABEL[state]}。${sync.hasUnsynced() ? 'まだ送っていない変更があります。' : 'すべての記録がGitHubに保存されています。'}`;
}

// ---------- 日付 ----------
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => iso(new Date());
const currentDate = () => ui.date ?? today();
const fmtDate = (s) => {
  const [y, mo, d] = s.split('-').map(Number);
  return `${y === new Date().getFullYear() ? '' : `${y}/`}${mo}/${d}`;
};
const weekday = (s) => '日月火水木金土'[new Date(`${s}T00:00:00Z`).getUTCDay()];
const ago = (s) => {
  const n = Math.round((Date.parse(today()) - Date.parse(s)) / 864e5);
  return n <= 0 ? '今日' : n === 1 ? '昨日' : `${n}日前`;
};

// ---------- 保存 ----------
function commit() {
  try {
    store.save(data);
  } catch {
    say('保存できませんでした。「データ」から書き出してください。');
  }
  sync?.schedule();
}
let sayTimer;
function say(text) {
  const el = $('#status');
  el.textContent = text;
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => { el.textContent = ''; }, 4000);
}

// ---------- 目標 ----------
const settingsOf = (id) => m.resolveSettings(data, id).values;
const targetOn = (id, date) => prescribe(m.sessionsOf(data, id).filter((s) => s.date < date), settingsOf(id));
const nextTarget = (id) => prescribe(m.sessionsOf(data, id), settingsOf(id));
const loadText = (w) => (w === 0 ? '自重' : `${fmt(w)} kg`);
const uniform = (reps) => reps.every((r) => r === reps[0]);
const repsText = (reps) => (uniform(reps) ? `${reps[0]}回 × ${reps.length}` : `${reps.join(', ')}回`);
const targetText = (t) => `${t.weight === null ? '' : `${loadText(t.weight)} × `}${repsText(t.reps)}`;

function clearDrafts() { ui.pending.clear(); ui.copied.clear(); }

/** 未記録のセット。目標から作り、編集中の値は画面を移っても残す。 */
function pendingSets(id, date) {
  const key = `${id}|${date}`;
  if (!ui.pending.has(key)) {
    const t = targetOn(id, date);
    const done = m.getSession(data, id, date)?.sets.length ?? 0;
    ui.pending.set(key, t.reps.slice(done).map((reps) => ({ weight: t.weight, reps })));
  }
  return ui.pending.get(key);
}

// ---------- 階層 ----------
function outlineRows(parentId, depth, prefix) {
  return m.childrenOf(data, parentId).map((n, i) => {
    const no = prefix ? `${prefix}.${i + 1}` : `${i + 1}`;
    const kids = data.nodes.some((c) => c.parentId === n.id);
    const open = !collapsed.has(n.id);
    const ids = new Set(m.subtree(data, n.id).map((x) => x.id));
    const last = data.sessions.reduce((a, s) => (ids.has(s.nodeId) && s.date > a ? s.date : a), '');
    const own = m.sessionsOf(data, n.id);
    return `<li>
      <div class="row d${Math.min(depth, 3)}${n.id === ui.movingId ? ' moving' : ''}" data-id="${esc(n.id)}" style="--depth:${Math.min(depth, 7)}">
        <a href="#/n/${encodeURIComponent(n.id)}"${n.id === ui.nodeId ? ' aria-current="page"' : ''}>
          <span class="name"><span class="no">${no}</span> ${esc(n.name)}</span>
          <span class="meta">${own.length ? `<b>${targetText(nextTarget(n.id))}</b>` : ''}${last ? `<span>${ago(last)}</span>` : ''}</span>
        </a>
        ${kids ? `<button type="button" class="toggle" data-act="toggle" data-id="${esc(n.id)}" data-focus="t-${esc(n.id)}" aria-expanded="${open}" aria-label="${esc(n.name)}の下の階層">${open ? '−' : '+'}</button>` : ''}
        <button type="button" class="edit" data-act="edit" data-id="${esc(n.id)}" data-focus="e-${esc(n.id)}" aria-label="${esc(n.name)}を編集">編集</button>
      </div>
      ${kids && open ? `<ol>${outlineRows(n.id, depth + 1, no)}</ol>` : ''}
    </li>`;
  }).join('');
}

const addForm = (parentId, label) => `
  <form class="add" data-form="add" data-parent="${esc(parentId ?? '')}">
    <input name="name" required maxlength="80" autocomplete="off" placeholder="${label}" aria-label="${label}" data-focus="add-${esc(parentId ?? 'root')}">
    <button type="submit">追加</button>
  </form>`;

function renderOutline() {
  $('#outline').innerHTML = data.nodes.length
    ? `<ol class="outline">${outlineRows(null, 0, '')}</ol>${addForm(null, '大項目を追加')}`
    : `<section class="start">
        <h1>種目の階層を<br>つくる</h1>
        <p>部位や分割を大項目に、種目をその下に。「止めあり」のような条件は、さらに下へ何段でも分けられます。</p>
        <button type="button" class="solid" data-act="template">Push / Pull / Leg のひな形で始める</button>
        ${addForm(null, '大項目を自分で追加')}
      </section>`;
}

// ---------- ページ ----------
function verdictTag(v) {
  return `<span class="verdict ${v.kind}"><span aria-hidden="true">${ARROW[v.kind]}</span> ${v.label}</span>`;
}
function setsText(sets) {
  const groups = [];
  for (const s of sets) {
    if (groups.at(-1)?.weight === s.weight) groups.at(-1).reps.push(s.reps);
    else groups.push({ weight: s.weight, reps: [s.reps] });
  }
  return groups.map((g) => `${loadText(g.weight)} × ${g.reps.join(', ')}`).join(' / ');
}

function renderHome() {
  if (!data.nodes.length) return '';
  const recent = [...data.sessions].sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!recent.length) {
    return '<section><h2>最初の記録</h2><p class="lead">階層のいちばん下の項目を開き、セットを記録します。次回からは、前回の結果をもとに目標の重量と回数が表示されます。</p></section>';
  }
  return `<section><h2>最近の記録</h2>
    <ol class="history">${recent.slice(0, 12).map((s) => `
      <li><a href="#/n/${encodeURIComponent(s.nodeId)}">
        <span class="date">${fmtDate(s.date)}</span>
        <span class="what"><b>${esc(m.pathOf(data, s.nodeId).slice(-2).map((n) => n.name).join(' / '))}</b><span>${setsText(s.sets)}</span></span>
        ${verdictTag(verdict(m.sessionsOf(data, s.nodeId), s))}
      </a></li>`).join('')}</ol><a href="#/log" class="text-btn more">過去の記録をすべて見る</a></section>`;
}

/** 月ごとのカレンダーと、その月の全記録 */
function renderPast(month) {
  const days = new Map();
  for (const s of data.sessions) if (s.date.startsWith(month)) days.set(s.date, [...(days.get(s.date) ?? []), s]);
  const first = data.sessions.reduce((a, s) => (s.date < a ? s.date : a), today()).slice(0, 7);
  const [y, mo] = month.split('-').map(Number);
  const shift = (n) => new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7);
  const arrow = (to, ok, label, sign) => (ok ? `<a href="#/log/${to}" aria-label="${label}">${sign}</a>` : `<span aria-hidden="true">${sign}</span>`);
  const blanks = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const cells = Array.from({ length: count }, (_, i) => {
    const date = `${month}-${String(i + 1).padStart(2, '0')}`;
    return days.has(date)
      ? `<button type="button" data-act="jump" data-date="${date}" aria-label="${mo}月${i + 1}日の記録へ">${i + 1}</button>`
      : `<span${date === today() ? ' class="today"' : ''}>${i + 1}</span>`;
  });
  const order = new Map(m.childrenOf(data, null).flatMap((r) => m.subtree(data, r.id)).map((n, i) => [n.id, i]));
  return `<section class="past">
    <h1>過去の記録</h1>
    <div class="month">${arrow(shift(-1), month > first, '前の月', '←')}<h2>${y}年${mo}月</h2>${arrow(shift(1), month < today().slice(0, 7), '次の月', '→')}</div>
    <div class="calendar">${[...'日月火水木金土'].map((d) => `<span class="wd">${d}</span>`).join('')}${'<span></span>'.repeat(blanks)}${cells.join('')}</div>
    ${days.size ? `<p class="best">トレーニングした日 <b>${days.size}日</b></p>` : '<p class="note">この月の記録はありません。</p>'}
    ${[...days].sort(([a], [b]) => (a < b ? 1 : -1)).map(([date, list]) => `
      <section class="day" id="day-${date}"><h3>${fmtDate(date)}(${weekday(date)})</h3>
      <ol class="history">${list.sort((a, b) => order.get(a.nodeId) - order.get(b.nodeId)).map((s) => `
        <li><a class="wide" href="#/n/${encodeURIComponent(s.nodeId)}/${date}">
          <span class="what"><b>${esc(m.pathOf(data, s.nodeId).map((n) => n.name).join(' / '))}</b><span>${setsText(s.sets)}</span></span>
          ${verdictTag(verdict(m.sessionsOf(data, s.nodeId), s))}</a></li>`).join('')}</ol></section>`).join('')}
  </section>`;
}

function renderGate(message = '') {
  document.body.dataset.view = 'gate';
  $('#page').innerHTML = '';
  $('#action').innerHTML = '';
  $('#outline').innerHTML = `<section class="start">
    <h1>前回より、<br>少し重く。</h1>
    ${configured ? `<p>記録を見るには、持ち主のGoogleアカウントでログインしてください。</p>
      <button type="button" class="solid" data-act="login">Googleでログイン</button>
      <p class="error" role="alert">${esc(message)}</p>
      ${message ? '<button type="button" class="text-btn" data-act="login-other">別のアカウントを選ぶ</button>' : ''}`
      : '<p>まだ設定が終わっていません。SETUP.md の手順に沿って、js/config.js に値を入れてください。</p>'}
  </section>`;
}

const MOVES = { up: ['↑', '上へ'], down: ['↓', '下へ'], out: ['←', '上の階層へ出す'], in: ['→', 'すぐ上の項目の下に入れる'] };

function renderMove(el) {
  const can = m.movesOf(data, ui.movingId);
  el.innerHTML = `<div class="move" role="group" aria-label="項目の移動">
    <p>「${esc(m.getNode(data, ui.movingId).name)}」を移動</p>
    ${Object.entries(MOVES).map(([dir, [sign, label]]) => `<button type="button" data-act="move" data-dir="${dir}" data-focus="move-${dir}" aria-label="${label}"${can[dir] ? '' : ' disabled'}>${sign}</button>`).join('')}
    <button type="button" class="finish" data-act="end-move" data-focus="move-end">完了</button></div>`;
}

/** 動かす項目を一覧に表示する。たたまれた階層は開く。 */
function showMoving() {
  for (const n of m.pathOf(data, ui.movingId).slice(0, -1)) collapsed.delete(n.id);
  store.saveCollapsed(collapsed);
  render();
  $('#outline .row.moving')?.scrollIntoView({ block: 'center' });
}

/** 画面下の主ボタン。親指の位置から動かさずに、次のセット、次の項目へ進める。 */
function renderAction() {
  const el = $('#action');
  if (ui.movingId && m.getNode(data, ui.movingId)) { renderMove(el); return; }
  const node = ui.nodeId && m.getNode(data, ui.nodeId);
  if (!node || !$('#log')) { el.innerHTML = ''; return; }
  const done = m.getSession(data, node.id, currentDate())?.sets.length ?? 0;
  const [s] = pendingSets(node.id, currentDate());
  if (s) {
    const ready = s.weight !== null && s.reps !== null;
    // ボタン自体は使い回す。入力を確定しながら押したとき、作り直すとタップが失われる。
    if (!$('button', el)) el.innerHTML = '<button type="button" data-act="check-next" data-focus="action"></button>';
    $('button', el).innerHTML = `<span>${done + 1}セット目を${ready ? '記録' : '入力'}</span>${ready ? `<b>${loadText(s.weight)} × ${s.reps}回</b>` : ''}`;
    return;
  }
  const leaves = m.subtree(data, m.pathOf(data, node.id)[0].id).filter((n) => !data.nodes.some((c) => c.parentId === n.id));
  const at = leaves.findIndex((n) => n.id === node.id);
  const next = [...leaves.slice(at + 1), ...leaves.slice(0, at)].find((n) => !m.getSession(data, n.id, today()));
  el.innerHTML = next
    ? `<a href="#/n/${encodeURIComponent(next.id)}" data-focus="action"><span>次の項目へ</span><b>${esc(m.pathOf(data, next.id).slice(1).slice(-2).map((n) => n.name).join(' / ') || next.name)}</b></a>`
    : '<a href="#/" data-focus="action"><span>一覧へ戻る</span></a>';
}

function renderPage() {
  const page = $('#page');
  const node = ui.nodeId && m.getNode(data, ui.nodeId);
  document.body.dataset.view = node ? 'node' : ui.month ? 'log' : 'home';
  document.title = node ? `${node.name} – 漸進性過負荷` : ui.month ? '過去の記録 – 漸進性過負荷' : '漸進性過負荷';
  if (!node && ui.month) { page.innerHTML = renderPast(ui.month); renderAction(); return; }
  if (!node) { page.innerHTML = renderHome(); renderAction(); return; }

  const kids = m.childrenOf(data, node.id);
  // 分類として使う項目には記録欄を出さない。ただし、分ける前の記録は見えるまま残す。
  const recordable = !kids.length || m.sessionsOf(data, node.id).length > 0;
  const path = m.pathOf(data, node.id).slice(0, -1);
  page.innerHTML = `
    <nav class="crumbs" aria-label="上の階層"><a href="#/">すべて</a>${path.map((n) => ` / <a href="#/n/${encodeURIComponent(n.id)}">${esc(n.name)}</a>`).join('')}</nav>
    <div class="title"><h1>${esc(node.name)}</h1><button type="button" class="text-btn" data-act="edit" data-id="${esc(node.id)}" data-focus="settings">編集</button></div>
    ${kids.length ? `<section class="sub">${groupSummary(node.id)}<ol class="outline">${outlineRows(node.id, 1, '')}</ol></section>` : ''}
    ${recordable ? '<section id="target"></section><section id="log"></section><section id="progress"></section>' : ''}
    <section class="below">${kids.length ? '' : '<h2>さらに分ける</h2><p class="note">MAX、止めあり、グリップ幅など、条件ごとに目標を分けて追えます。</p>'}${addForm(node.id, '下の階層に追加')}</section>`;
  if (recordable) { renderTarget(); renderLog(); renderProgress(); }
  renderAction();
}

function groupSummary(id) {
  const tracked = m.subtree(data, id).slice(1).map((n) => m.sessionsOf(data, n.id)).filter((s) => s.length > 1);
  if (!tracked.length) return '';
  const up = tracked.filter((s) => verdict(s, s.at(-1)).kind === 'up').length;
  return `<p class="tally"><b>${up}<span> / ${tracked.length}</span></b> 項目が、直近の記録で前回を上回りました。</p>`;
}

function renderTarget() {
  const id = ui.nodeId;
  const date = currentDate();
  const t = targetOn(id, date);
  const all = m.sessionsOf(data, id);
  const session = m.getSession(data, id, date);
  const hit = session && achieved(t, session.sets);
  const finished = session && session === all.at(-1) && (hit || !pendingSets(id, date).length);
  const figure = t.weight === null ? '<span class="word">重量を探す</span>'
    : t.weight === 0 ? '<span class="word">自重</span>'
      : `<span class="num">${fmt(t.weight)}</span><span class="unit">kg</span>`;
  $('#target').innerHTML = `
    <div class="poster">
      <h2>${hit ? '目標達成' : date === today() ? '今日の目標' : `${fmtDate(date)} の目標`}</h2>
      <p class="figure">${figure}</p>
      <p class="reps">${repsText(t.reps)}${uniform(t.reps) ? ' セット' : ''}</p>
      <p class="reason">${t.reason}</p>
      ${session ? `<p class="result">${verdictTag(verdict(all, session))}${finished ? `<span>次回は ${targetText(nextTarget(id))}</span>` : ''}</p>` : ''}
    </div>`;
}

function stepper(kind, i, field, value, label) {
  const key = `${kind}-${i}-${field}`;
  const name = field === 'weight' ? '重量' : 'レップ数';
  const unit = field === 'weight' ? 'kg' : '回';
  const btn = (dir, sign) => `<button type="button" data-act="step" data-kind="${kind}" data-i="${i}" data-field="${field}" data-dir="${dir}" data-focus="${key}${dir}" aria-label="${label}の${name}を${dir > 0 ? '増やす' : '減らす'}">${sign}</button>`;
  return `<div class="stepper">${btn(-1, '−')}<input type="text" inputmode="${field === 'weight' ? 'decimal' : 'numeric'}" value="${value === null ? '' : fmt(value)}" placeholder="${unit}" aria-label="${label}の${name}(${unit})" data-set="${kind}" data-i="${i}" data-field="${field}" data-focus="${key}">${btn(1, '+')}</div>`;
}

function renderLog() {
  const id = ui.nodeId;
  const date = currentDate();
  const done = m.getSession(data, id, date)?.sets ?? [];
  const pending = pendingSets(id, date);
  const row = (s, kind, i, no) => {
    const label = `${no}セット目`;
    return `<li class="set ${kind}"><span class="set-no">${no}</span>${stepper(kind, i, 'weight', s.weight, label)}${stepper(kind, i, 'reps', s.reps, label)}
      <button type="button" class="check" data-act="check" data-kind="${kind}" data-i="${i}" data-focus="check-${no}" aria-pressed="${kind === 'done'}" aria-label="${label}を記録">${kind === 'done' ? '✓' : ''}</button></li>`;
  };
  const previous = m.sessionsOf(data, id).filter((s) => s.date < date).at(-1);
  const copied = ui.copied.has(`${id}|${date}`);
  $('#log').innerHTML = `
    <div class="section-head"><h2>${date === today() ? 'セットを記録' : `${fmtDate(date)} の記録`}</h2>
      <label class="date-field"><span class="vh">記録する日付</span><input type="date" value="${date}" max="${today()}" data-act-change="date" data-focus="date"></label></div>
    ${date === today() ? '' : '<button type="button" class="text-btn" data-act="back-today">今日の入力に戻る</button>'}
    ${previous ? `<div class="previous"><p><span>前回 ${fmtDate(previous.date)}</span> ${setsText(previous.sets)}</p>
      ${done.length < previous.sets.length ? `<button type="button" data-act="${copied ? 'use-target' : 'copy-previous'}" data-focus="copy">${copied ? '目標に戻す' : '前回をコピー'}</button>` : ''}</div>` : ''}
    <div class="set-head" aria-hidden="true"><span>セット</span><span>重量 kg</span><span>レップ数</span><span>完了</span></div>
    <ol class="sets">${done.map((s, i) => row(s, 'done', i, i + 1)).join('')}${pending.map((s, i) => row(s, 'pending', i, done.length + i + 1)).join('')}</ol>
    <div class="set-actions"><button type="button" class="text-btn" data-act="add-set" data-focus="add-set">セットを増やす</button>
    ${pending.length && done.length + pending.length > 1 ? '<button type="button" class="text-btn" data-act="remove-set" data-focus="remove-set">セットを減らす</button>' : ''}</div>`;
  renderAction();
}

const METRICS = {
  e1rm: ['推定1RM', 'kg', (a) => Math.round(a.e1rm * 10) / 10],
  weight: ['最大重量', 'kg', (a) => a.weight],
  volume: ['総負荷量', 'kg', (a) => a.volume],
  allReps: ['総レップ数', '回', (a) => a.allReps],
};

function renderProgress() {
  const sessions = m.sessionsOf(data, ui.nodeId);
  const el = $('#progress');
  if (!sessions.length) { el.innerHTML = ''; return; }
  const bodyweight = sessions.every((s) => s.sets.every((x) => x.weight === 0));
  const keys = bodyweight ? ['allReps'] : Object.keys(METRICS);
  const metric = keys.includes(ui.metric) ? ui.metric : keys[0];
  const [label, unit, get] = METRICS[metric];
  const points = sessions.map((s) => ({ date: s.date, a: analyze(s) })).filter((p) => !p.a.failed).map((p) => ({ date: p.date, value: get(p.a) }));
  const best = points.length ? points.reduce((a, b) => (b.value > a.value ? b : a)) : null;
  const shown = [...sessions].reverse().slice(0, ui.showAll ? undefined : 8);
  el.innerHTML = `
    <h2>推移</h2>
    <div class="tabs" role="group" aria-label="グラフの指標">${keys.map((k) => `<button type="button" data-act="metric" data-metric="${k}" data-focus="m-${k}" aria-pressed="${k === metric}">${METRICS[k][0]}</button>`).join('')}</div>
    ${best ? `<p class="best">自己ベスト <b>${fmt(best.value)} ${unit}</b>(${fmtDate(best.date)})</p>` : ''}
    ${points.length > 1 ? '<div class="chart"></div>' : '<p class="note">2日分の記録がたまるとグラフが表示されます。</p>'}
    <h2 class="history-head">履歴</h2>
    <ol class="history">${shown.map((s) => `
      <li><button type="button" data-act="edit-date" data-date="${s.date}" data-focus="h-${s.date}" aria-label="${fmtDate(s.date)}の記録を編集">
        <span class="date">${fmtDate(s.date)}</span><span class="what"><span>${setsText(s.sets)}</span></span>${verdictTag(verdict(sessions, s))}
      </button></li>`).join('')}</ol>
    ${shown.length < sessions.length ? `<button type="button" class="text-btn" data-act="show-all">すべての履歴(${sessions.length}件)</button>` : ''}`;
  if (points.length > 1) drawChart($('.chart', el), points, { unit, label, fmt, fmtDate });
}

/** 再描画してもフォーカスを同じ部品に戻す */
function keepFocus(fn) {
  const key = document.activeElement?.dataset?.focus;
  fn();
  if (key && !document.activeElement?.dataset?.focus) $(`[data-focus="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}
const render = () => keepFocus(() => { renderOutline(); renderPage(); });
const renderRecord = () => keepFocus(() => { renderOutline(); renderTarget(); renderLog(); renderProgress(); });

// ---------- セット操作 ----------
const setsOf = (kind) => (kind === 'done' ? m.getSession(data, ui.nodeId, currentDate()).sets : pendingSets(ui.nodeId, currentDate()));

function setValue(kind, i, field, value) {
  const list = setsOf(kind);
  const before = list[i][field];
  list[i][field] = value;
  // 重量を変えたら、同じ重量で待っている後続の未記録セットにも反映する
  if (field === 'weight' && kind === 'pending') {
    for (const s of list.slice(i + 1)) if (s.weight === before) s.weight = value;
  }
  if (kind === 'done') commit();
}

/** 空欄は null、不正な値は undefined */
function parseInput(field, text) {
  const s = text.normalize('NFKC').trim().replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 9999) return undefined;
  return field === 'reps' ? Math.round(n) : Math.round(n * 100) / 100;
}

function checkSet(kind, i) {
  const id = ui.nodeId;
  const date = currentDate();
  const pending = pendingSets(id, date);
  const done = [...(m.getSession(data, id, date)?.sets ?? [])];
  if (kind === 'done') {
    pending.unshift(...done.splice(i, 1));
  } else {
    const s = pending[i];
    const missing = s.weight === null ? 'weight' : s.reps === null ? 'reps' : null;
    if (missing) {
      say(missing === 'weight' ? '重量を入力してください。自重なら 0 です。' : 'レップ数を入力してください。失敗なら 0 です。');
      $(`[data-focus="pending-${i}-${missing}"]`).focus();
      return;
    }
    done.push(...pending.splice(i, 1));
    say('');
  }
  m.writeSets(data, id, date, done);
  commit();
  renderRecord();
}

// ---------- ダイアログ ----------
const dialog = $('#dialog');
function openDialog(html) { dialog.innerHTML = html; dialog.showModal(); }

function openEdit(id) {
  ui.editId = id;
  const node = m.getNode(data, id);
  const { values, from } = m.resolveSettings(data, node.parentId);
  const own = new Set(m.subtree(data, node.id).map((n) => n.id));
  const parents = m.childrenOf(data, null).flatMap((r) => m.subtree(data, r.id)).filter((n) => !own.has(n.id));
  const field = (k, label, attrs) => `<label>${label}<input type="number" name="${k}" ${attrs} value="${node.settings[k] ?? ''}" placeholder="${fmt(values[k])}"><small>空欄なら ${fmt(values[k])}(${from[k] ? `「${esc(from[k].name)}」から継承` : '既定値'})</small></label>`;
  openDialog(`<form data-form="edit">
    <h2 tabindex="-1" autofocus>「${esc(node.name)}」を編集</h2>
    <label>名前<input name="name" required maxlength="80" value="${esc(node.name)}" autocomplete="off"></label>
    <fieldset><legend>目標の決め方</legend><p class="note">ここでの値は、下の階層すべてに引き継がれます。</p>
      <div class="fields">${field('sets', 'セット数', 'min="1" max="20" step="1"')}${field('step', '増やす重量 kg', 'min="0" max="100" step="any"')}${field('repMin', '下限レップ数', 'min="1" max="100" step="1"')}${field('repMax', '上限レップ数', 'min="1" max="100" step="1"')}</div>
    </fieldset>
    <label>上の階層<select name="parent"><option value="">なし(大項目にする)</option>${parents.map((n) => `<option value="${esc(n.id)}"${n.id === node.parentId ? ' selected' : ''}>${esc(m.pathOf(data, n.id).map((p) => p.name).join(' / '))}</option>`).join('')}</select></label>
    <div class="tools"><button type="button" data-act="start-move">移動</button><button type="button" data-act="duplicate">複製</button><button type="button" data-act="ask-delete">削除</button></div>
    <p class="error" role="alert"></p>
    <div class="actions"><button type="button" data-act="close">キャンセル</button><button type="submit" class="solid">保存</button></div>
  </form>`);
}

function openDelete() {
  const nodes = m.subtree(data, ui.editId);
  const ids = new Set(nodes.map((n) => n.id));
  const count = data.sessions.filter((s) => ids.has(s.nodeId)).length;
  const lost = [nodes.length > 1 && `下の階層の ${nodes.length - 1} 項目`, count && `${count} 件の記録`].filter(Boolean).join('と、');
  dialog.innerHTML = `<h2>「${esc(nodes[0].name)}」を削除しますか</h2>
    <p>${lost ? `${lost}も削除されます。` : ''}元には戻せません。</p>
    <div class="actions"><button type="button" data-act="close">キャンセル</button><button type="button" class="solid" data-act="delete">削除</button></div>`;
}

function openLogout() {
  dialog.innerHTML = `<h2>ログアウトしますか</h2>
    <p>この端末から記録を消去します。${sync.hasUnsynced() ? '<b>まだ同期していない変更は失われます。</b>' : 'GitHubに保存済みの記録は残り、再ログインすると戻ります。'}</p>
    <div class="actions"><button type="button" data-act="close">キャンセル</button><button type="button" class="solid" data-act="logout-now">ログアウト</button></div>`;
}

function openData() {
  ui.editId = null;
  openDialog(`<h2>データ</h2>
    ${sync ? `<p id="sync-detail">${esc(syncDetail())}</p>
      <div class="tools">${sync.state() === 'expired' ? '<button type="button" data-act="login">Googleでログイン</button>' : '<button type="button" data-act="sync">今すぐ同期</button>'}<button type="button" data-act="logout">ログアウト</button></div>`
      : '<p>記録はこの端末のブラウザにだけ保存されています。ときどき書き出してください。</p>'}
    <p>${data.nodes.length} 項目、${data.sessions.length} 件の記録</p>
    <div class="tools"><button type="button" data-act="export">書き出す</button><label class="file">読み込む<input type="file" accept="application/json,.json" data-act-change="import"></label></div>
    <p class="error" role="alert"></p>
    <div class="actions"><button type="button" data-act="close">閉じる</button></div>`);
}

async function chooseImport(file) {
  try {
    const next = m.parseData(JSON.parse(await file.text()));
    dialog.innerHTML = `<h2>今のデータと置き換えますか</h2>
      <p>読み込むデータ: ${next.nodes.length} 項目、${next.sessions.length} 件の記録</p>
      <p>今のデータ: ${data.nodes.length} 項目、${data.sessions.length} 件の記録。置き換えると元には戻せません。</p>
      <div class="actions"><button type="button" data-act="close">キャンセル</button><button type="button" class="solid" id="replace">置き換える</button></div>`;
    $('#replace').onclick = () => {
      data = next;
      clearDrafts();
      commit();
      dialog.close();
      goto(null);
      say('読み込みました。');
    };
  } catch (e) {
    $('.error', dialog).textContent = `読み込めませんでした。${e instanceof SyntaxError ? 'JSONファイルを選んでください。' : e.message}`;
  }
}

// ---------- 画面遷移 ----------
function goto(id) {
  const hash = id ? `#/n/${encodeURIComponent(id)}` : '#/';
  if (location.hash === hash) route(); else location.hash = hash;
}
function route() {
  if (locked()) { renderGate(); return; }
  const [, raw, date] = location.hash.match(/^#\/n\/([^/]+)(?:\/(\d{4}-\d{2}-\d{2}))?$/) ?? [];
  const past = location.hash.match(/^#\/log(?:\/(\d{4}-(?:0[1-9]|1[0-2])))?$/);
  const node = raw && data.nodes.find((n) => encodeURIComponent(n.id) === raw);
  ui.nodeId = node ? node.id : null;
  ui.month = past ? past[1] ?? today().slice(0, 7) : null;
  if (node || past) ui.movingId = null;
  ui.date = date && date < today() ? date : null;
  ui.showAll = false;
  if (ui.movingId && m.getNode(data, ui.movingId)) { showMoving(); return; }
  render();
  scrollTo(0, 0);
}

// ---------- イベント ----------
let lastCheck = 0;
const actions = {
  toggle({ id }) {
    if (!collapsed.delete(id)) collapsed.add(id);
    store.saveCollapsed(collapsed);
    render();
  },
  template() { m.applyTemplate(data); commit(); render(); },
  step({ kind, i, field, dir }) {
    const s = setsOf(kind)[i];
    const by = field === 'reps' ? 1 : settingsOf(ui.nodeId).step || 2.5;
    setValue(kind, +i, field, Math.max(0, Math.round(((s[field] ?? 0) + dir * by) * 100) / 100));
    if (kind === 'done') renderRecord(); else keepFocus(renderLog);
  },
  check({ kind, i }) { checkSet(kind, +i); },
  'check-next'() {
    if (Date.now() - lastCheck < 600) return; // 二度押しで次のセットまで記録しない
    lastCheck = Date.now();
    checkSet('pending', 0);
  },
  login() { sync.login(); },
  'login-other'() { sync.login(true); },
  sync() { sync.sync(); },
  logout: openLogout,
  'logout-now'() { store.clear(); location.replace(location.pathname); },
  'add-set'() {
    const pending = pendingSets(ui.nodeId, currentDate());
    const last = pending.at(-1) ?? m.getSession(data, ui.nodeId, currentDate())?.sets.at(-1) ?? { weight: null, reps: settingsOf(ui.nodeId).repMin };
    pending.push({ ...last });
    renderRecord();
  },
  // 入力欄に写すだけで、記録は「完了」を押したときに行う
  'copy-previous'() {
    const [id, date] = [ui.nodeId, currentDate()];
    const previous = m.sessionsOf(data, id).filter((s) => s.date < date).at(-1);
    const done = m.getSession(data, id, date)?.sets.length ?? 0;
    ui.pending.set(`${id}|${date}`, previous.sets.slice(done).map((s) => ({ ...s })));
    ui.copied.add(`${id}|${date}`);
    renderRecord();
  },
  'use-target'() {
    const key = `${ui.nodeId}|${currentDate()}`;
    ui.pending.delete(key);
    ui.copied.delete(key);
    renderRecord();
  },
  'back-today'() { ui.date = null; renderRecord(); },
  jump({ date }) { $(`#day-${date}`).scrollIntoView({ block: 'start' }); },
  'remove-set'() { pendingSets(ui.nodeId, currentDate()).pop(); renderRecord(); },
  metric({ metric }) { ui.metric = metric; keepFocus(renderProgress); },
  'show-all'() { ui.showAll = true; renderProgress(); },
  'edit-date'({ date }) { ui.date = date; renderRecord(); $('#target').scrollIntoView(); },
  edit({ id }) { openEdit(id); },
  'open-data': openData,
  close() { dialog.close(); },
  'start-move'() { ui.movingId = ui.editId; dialog.close(); say(''); goto(null); },
  'end-move'() { ui.movingId = null; render(); },
  move({ dir }) {
    const id = ui.movingId;
    if (dir === 'out') m.outdentNode(data, id);
    else if (dir === 'in') m.indentNode(data, id);
    else m.reorderNode(data, id, dir === 'up' ? -1 : 1);
    commit();
    showMoving();
  },
  duplicate() { m.duplicateNode(data, ui.editId); commit(); dialog.close(); render(); say('記録を除いて複製しました。'); },
  'ask-delete': openDelete,
  delete() {
    const { name, parentId } = m.getNode(data, ui.editId);
    m.deleteNode(data, ui.editId);
    commit();
    dialog.close();
    if (ui.nodeId && !m.getNode(data, ui.nodeId)) goto(parentId); else render();
    say(`「${name}」を削除しました。`);
  },
  export() { store.download(data, today()); },
};

document.addEventListener('click', (e) => {
  // 移動中は、一覧の項目を押すと開かずに移動の対象を切り替える
  const row = ui.movingId && e.target.closest('#outline .row a')?.closest('.row');
  if (row) { e.preventDefault(); ui.movingId = row.dataset.id; render(); return; }
  const el = e.target.closest('[data-act]');
  if (el) actions[el.dataset.act]?.(el.dataset);
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.set) {
    const { set: kind, field } = el.dataset;
    const i = +el.dataset.i;
    const value = parseInput(field, el.value);
    const current = setsOf(kind)[i];
    if (value === undefined || (value === null && kind === 'done')) {
      el.value = current[field] === null ? '' : fmt(current[field]);
      say('0以上の数字で入力してください。');
      return;
    }
    setValue(kind, i, field, value);
    // 入力欄自体は作り直さない。作り直すと、直後に押したボタンのクリックが失われる。
    document.querySelectorAll(`#log input[data-set="${kind}"]`).forEach((input) => {
      const v = setsOf(kind)[input.dataset.i][input.dataset.field];
      input.value = v === null ? '' : fmt(v);
    });
    renderAction();
    if (kind === 'done') { renderOutline(); renderTarget(); renderProgress(); }
  } else if (el.dataset.actChange === 'date') {
    ui.date = el.value && el.value <= today() ? el.value : null;
    renderRecord();
  } else if (el.dataset.actChange === 'import' && el.files[0]) {
    chooseImport(el.files[0]);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && ui.movingId && !dialog.open) actions['end-move']();
  if (e.key === 'Enter' && e.target.dataset?.set) e.target.blur();
});
document.addEventListener('focusin', (e) => { if (e.target.dataset?.set) e.target.select(); });

document.addEventListener('submit', (e) => {
  const form = e.target;
  e.preventDefault();
  const values = new FormData(form);
  const name = values.get('name').trim();
  if (form.dataset.form === 'add') {
    if (!name) return;
    const parentId = form.dataset.parent || null;
    m.addNode(data, parentId, name);
    if (parentId && collapsed.delete(parentId)) store.saveCollapsed(collapsed);
    commit();
    render();
    form.isConnected || $(`[data-focus="add-${CSS.escape(parentId ?? 'root')}"]`)?.focus();
  } else if (form.dataset.form === 'edit') {
    const node = m.getNode(data, ui.editId);
    const settings = {};
    for (const k of m.SETTING_KEYS) if (values.get(k) !== '') settings[k] = Number(values.get(k));
    const fail = (text) => { $('.error', form).textContent = text; };
    if (!name) { fail('名前を入力してください。'); return; }
    const parentId = values.get('parent') || null;
    const { repMin, repMax } = { ...m.resolveSettings(data, parentId).values, ...settings };
    if (repMin > repMax) { fail(`上限レップ数(${repMax})を下限(${repMin})以上にしてください。`); return; }
    node.name = name;
    node.settings = settings;
    m.moveNode(data, node.id, parentId);
    clearDrafts(); // 設定変更を未記録セットの目標に反映する
    commit();
    dialog.close();
    render();
  }
});

dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
window.addEventListener('hashchange', route);
window.addEventListener('storage', (e) => {
  if (!store.isDataKey(e.key)) return;
  data = store.load();
  clearDrafts();
  if (dialog.open) dialog.close();
  route();
});
let width = innerWidth;
window.addEventListener('resize', () => {
  if (innerWidth === width) return; // ソフトキーボードの開閉では描き直さない
  width = innerWidth;
  if ($('#progress')) renderProgress();
});
// 日付をまたいで開いたままでも「今日」を正しく保つ
let lastDay = today();
document.addEventListener('visibilitychange', () => {
  if (locked()) return;
  if (!document.hidden && today() !== lastDay) { lastDay = today(); render(); }
  sync?.sync(); // 閉じるときは送り、戻ったときは他の端末の変更を受け取る
});
window.addEventListener('online', () => sync?.sync());
// 開いたままの画面にも他の端末の変更を反映する。入力中は、書きかけの値を消さないよう見送る。
setInterval(() => {
  if (!sync || locked() || document.hidden || dialog.open || document.activeElement?.matches('input, select')) return;
  sync.sync();
}, 60_000);
window.addEventListener('offline', renderSyncState);

async function start() {
  let failure = '';
  if (sync) {
    if (location.hash.includes('id_token=')) { renderGate(); $('#outline .start').innerHTML = '<h1>確認中</h1>'; }
    try { await sync.finishLogin(); } catch (e) { failure = e.message; }
  }
  route();
  if (failure) { if (locked()) renderGate(failure); else say(failure); }
  renderSyncState();
  if (!locked()) { sync?.sync(); navigator.storage?.persist?.(); }
}
start();
if ('serviceWorker' in navigator && location.hostname !== 'localhost') {
  navigator.serviceWorker.register('sw.js');
  // 新しい版が届いたら読み込み直す。操作を始めていたら、入力中の値を消さないよう知らせるだけにする。
  let touched = false;
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { touched = true; }, { once: true });
  let reloadTimer;
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data !== 'updated') return;
    clearTimeout(reloadTimer); // 全ファイルの更新が済むのを待つ
    reloadTimer = setTimeout(() => {
      if (touched) say('アプリが更新されました。開き直すと反映されます。');
      else location.reload();
    }, 1500);
  });
}
