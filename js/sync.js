// Googleログインと、Apps Script 経由の GitHub 同期。
//
// 記録はまず端末に保存し、通信はその後で行う。電波がなくても記録は止まらない。
// 端末に残すのは Apps Script が発行したセッションだけで、GitHubトークンは渡ってこない。
import { emptyData, parseData } from './model.js';
import { serialize, buildCommit } from './log.js';
import { merge } from './merge.js';

const KEY = 'progressive-overload/sync';
const LOGIN_KEY = 'progressive-overload/login';
const DELAY = 10_000;
const EMPTY = serialize(emptyData());

const ERRORS = {
  forbidden: 'このGoogleアカウントでは利用できません。',
  config: 'Apps Script の設定が足りません。SETUP.md を確認してください。',
  network: '通信できませんでした。記録は端末に保存されています。',
};

class SyncError extends Error {
  constructor(code, detail = '') {
    super(code === 'github' && /^40[134]$/.test(detail)
      ? 'GitHubに書き込めません。トークンの期限と権限を確認してください。'
      : ERRORS[code] ?? `同期できませんでした(${code}${detail ? ` ${detail}` : ''})。`);
    this.code = code;
  }
}

export function createSync({ clientId, url, getData, applyData, onChange }) {
  // 複数タブで開いても食い違わないよう、状態は毎回 localStorage から読む
  const read = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? {};
  const write = (patch) => localStorage.setItem(KEY, JSON.stringify({ ...read(), ...patch }));
  const baseText = () => read().base ?? EMPTY;
  const baseData = () => parseData(JSON.parse(baseText()));
  const dirty = () => serialize(getData()) !== baseText();

  const status = { busy: false, error: null };
  let timer;
  let again = false;

  async function call(body) {
    let res;
    try {
      // text/plain にして、Apps Script が扱えない CORS プリフライトを避ける
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new SyncError('network');
    }
    const json = await res.json().catch(() => { throw new SyncError('server', String(res.status)); });
    if (json.session) write({ session: json.session });
    if (json.error && json.error !== 'conflict') throw new SyncError(json.error, json.detail);
    return json;
  }

  function takeRemote({ rev, text }) {
    const remote = text === null ? emptyData() : parseData(JSON.parse(text));
    const local = getData();
    const merged = merge(baseData(), local, remote);
    // 先に端末のデータを確定させる。逆順だと、途中で閉じたときに他端末の追加を削除と誤認する。
    if (serialize(merged) !== serialize(local)) applyData(merged);
    write({ rev, base: serialize(remote) });
  }

  async function run() {
    for (let i = 0; i < 5; i++) {
      const { session, rev = null } = read();
      if (!dirty()) {
        const res = await call({ action: 'pull', session, rev });
        if (!res.unchanged) takeRemote(res);
      } else {
        const { files, message } = buildCommit(baseData(), getData());
        const res = await call({ action: 'push', session, rev, files, message });
        if (res.error === 'conflict') takeRemote(res);
        else write({ rev: res.rev, base: files[0].text });
      }
      if (!dirty()) return;
    }
  }

  async function sync() {
    clearTimeout(timer);
    if (!read().session) return;
    if (status.busy) { again = true; return; }
    status.busy = true;
    onChange();
    try {
      await run();
      status.error = null;
    } catch (e) {
      if (e.code === 'unauthorized') write({ session: null });
      else status.error = e instanceof SyncError ? e.message : `同期できませんでした。${e.message}`;
      if (!(e instanceof SyncError)) console.error(e);
    }
    status.busy = false;
    onChange();
    if (again) { again = false; schedule(); }
  }

  /** 続けて入力している間は待ち、まとめて1回で送る */
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(sync, DELAY);
    onChange();
  }

  /** Googleのログイン画面へ移動する。ポップアップを使わないので、ホーム画面に追加したアプリでも動く。 */
  function login(choose = false) {
    const [state, nonce] = [crypto.randomUUID(), crypto.randomUUID()];
    localStorage.setItem(LOGIN_KEY, JSON.stringify({ state, nonce }));
    location.href = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: clientId,
      redirect_uri: location.origin + location.pathname,
      response_type: 'id_token',
      scope: 'openid email',
      state,
      nonce,
      ...(choose && { prompt: 'select_account' }),
    })}`;
  }

  /** ログイン画面から戻ってきたときの処理。戻りでなければ何もしない。 */
  async function finishLogin() {
    const params = new URLSearchParams(location.hash.slice(1));
    if (!params.has('id_token') && !params.has('error')) return;
    history.replaceState(null, '', location.pathname); // トークンをURLと履歴に残さない
    const expected = JSON.parse(localStorage.getItem(LOGIN_KEY) ?? 'null');
    localStorage.removeItem(LOGIN_KEY);
    if (params.has('error')) throw new Error('ログインを中止しました。');
    if (!expected || params.get('state') !== expected.state) throw new Error('ログインを確認できませんでした。もう一度お試しください。');
    await call({ action: 'login', idToken: params.get('id_token'), nonce: expected.nonce });
    write({ member: true });
  }

  return {
    sync,
    schedule,
    login,
    finishLogin,
    /** 一度でもログインに成功した端末か。期限が切れても、記録は続けられるようにする。 */
    isMember: () => read().member === true,
    hasUnsynced: dirty,
    error: () => status.error,
    state() {
      if (!read().session) return 'expired';
      if (status.busy) return 'busy';
      if (!navigator.onLine) return dirty() ? 'offline' : 'synced';
      if (status.error) return 'error';
      return dirty() ? 'pending' : 'synced';
    },
  };
}
