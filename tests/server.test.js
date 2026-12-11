import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, idToken, claims } from './helpers/apps-script.js';

const login = (s, over) => s.post({ action: 'login', idToken: idToken(claims(over)), nonce: 'n' });
const data = (text) => [{ path: 'data.json', text }];

test('本人だけがログインできる', () => {
  const s = createServer();
  assert.ok(login(s).session);
  for (const bad of [{ email: 'other@example.com' }, { aud: 'other-app' }, { iss: 'https://evil.example' }, { exp: '1' }, { nonce: 'x' }, { email_verified: 'false' }]) {
    assert.deepEqual(login(s, bad), { error: 'forbidden' }, JSON.stringify(bad));
  }
  assert.deepEqual(s.post({ action: 'login', idToken: idToken(claims()).replace(/s$/, 'forged'), nonce: 'n' }), { error: 'forbidden' });
  assert.deepEqual(s.post({ action: 'login', idToken: idToken(claims({ nonce: undefined })) }), { error: 'forbidden' });
});

test('セッションなし・改ざん・期限切れでは読み書きできない', () => {
  const s = createServer();
  const { session } = login(s);
  const [exp, sig] = session.split('.');
  for (const bad of [undefined, null, '', 'a.b', `${Number(exp) + 1}.${sig}`, `${exp}.${sig}x`, `1.${sig}`]) {
    assert.deepEqual(s.post({ action: 'pull', session: bad }), { error: 'unauthorized' });
    assert.deepEqual(s.post({ action: 'push', session: bad, files: data('x') }), { error: 'unauthorized' });
  }
  assert.equal(s.repo.commits.length, 0);
  s.props.ALLOWED_EMAIL = 'new@example.com';
  assert.equal(s.post({ action: 'pull', session }).error, 'unauthorized');
});

test('書き込み、読み出し、競合', () => {
  const s = createServer();
  const { session } = login(s);
  assert.equal(s.post({ action: 'pull', session }).text, null);
  const a = s.post({ action: 'push', session, rev: null, message: 'm', files: [...data('一'), { path: 'logs/2026/2026-01-01.txt', text: 'ログ' }] });
  assert.ok(a.rev);
  assert.equal(s.repo.files.get('logs/2026/2026-01-01.txt'), 'ログ');
  assert.equal(s.post({ action: 'pull', session, rev: a.rev }).unchanged, true);
  const c = s.post({ action: 'push', session, rev: null, files: data('二') });
  assert.deepEqual([c.error, c.rev, c.text], ['conflict', a.rev, '一']);
  // 存在するログだけ削除し、ないものは無視する
  const d = s.post({ action: 'push', session, rev: a.rev, files: [...data('三'), { path: 'logs/2026/2026-01-01.txt', text: null }, { path: 'logs/2026/2026-01-02.txt', text: null }] });
  assert.ok(d.rev);
  assert.deepEqual([...s.repo.files.keys()], ['README.md', 'data.json']);
});

test('確認とコミットの間に割り込まれても上書きしない', () => {
  const s = createServer();
  const { session } = login(s);
  s.repo.beforeCommit = () => {
    s.repo.beforeCommit = null;
    s.repo.head = 'other';
    s.repo.files.set('data.json', '割り込み');
  };
  const r = s.post({ action: 'push', session, rev: null, files: data('自分') });
  assert.deepEqual([r.error, r.text], ['conflict', '割り込み']);
});

test('決められたファイル以外には書けない', () => {
  const s = createServer();
  const { session } = login(s);
  for (const path of ['.github/workflows/x.yml', '../data.json', 'README.md', 'logs/2026/2026-01-01.txt\n']) {
    assert.equal(s.post({ action: 'push', session, rev: null, files: [...data('x'), { path, text: 'x' }] }).error, 'bad_request');
  }
  assert.equal(s.post({ action: 'push', session, rev: null, files: [{ path: 'data.json', text: null }] }).error, 'bad_request');
  assert.equal(s.raw('{oops').error, 'bad_request');
  assert.equal(s.repo.commits.length, 0);
});

test('設定漏れとGitHub側の失敗を区別する', () => {
  assert.deepEqual(login(createServer({ ALLOWED_EMAIL: '' })), { error: 'config', detail: 'ALLOWED_EMAIL' });
  const s = createServer();
  const { session } = login(s);
  s.repo.status = 401;
  assert.deepEqual(s.post({ action: 'pull', session }), { error: 'github', detail: '401' });
});
