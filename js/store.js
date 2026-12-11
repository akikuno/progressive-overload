// localStorage への保存と、JSONでの書き出し
import { emptyData, parseData } from './model.js';

const KEY = 'progressive-overload/v1';
const UI_KEY = 'progressive-overload/collapsed';

/** storage イベントのキーが記録データか(null は全消去) */
export const isDataKey = (key) => key === KEY || key === null;

export function load() {
  const raw = localStorage.getItem(KEY);
  if (raw === null) return emptyData();
  try {
    return parseData(JSON.parse(raw));
  } catch (error) {
    // 読めないデータを上書きで失わないよう退避しておく
    localStorage.setItem(`${KEY}/broken-${Date.now()}`, raw);
    console.error(error);
    return emptyData();
  }
}

export function save(data) {
  localStorage.setItem(KEY, JSON.stringify(data));
}

export function loadCollapsed() {
  try {
    return new Set(JSON.parse(localStorage.getItem(UI_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
}

export function saveCollapsed(set) {
  localStorage.setItem(UI_KEY, JSON.stringify([...set]));
}

/** この端末に残したものをすべて消す(ログアウト) */
export function clear() {
  for (const key of Object.keys(localStorage)) if (key.startsWith('progressive-overload/')) localStorage.removeItem(key);
}

export function download(data, today) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = `progressive-overload-${today}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
