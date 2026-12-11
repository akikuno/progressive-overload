// server/Code.gs を、Apps Script の API・Google・GitHub の代役と一緒に Node で動かす
import vm from 'node:vm';
import { createHmac, createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../server/Code.gs', import.meta.url), 'utf8');
const sha = (s) => createHash('sha1').update(s).digest('hex');

export const idToken = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
export const claims = (over = {}) => ({
  aud: 'client', iss: 'https://accounts.google.com', exp: String(Math.floor(Date.now() / 1000) + 3600),
  nonce: 'n', email: 'me@example.com', email_verified: 'true', ...over,
});

export function createServer(overrides = {}) {
  const props = { GOOGLE_CLIENT_ID: 'client', ALLOWED_EMAIL: 'Me@example.com', GITHUB_REPO: 'me/log', GITHUB_TOKEN: 'secret-token', ...overrides };
  const repo = { head: 'c0', files: new Map([['README.md', 'x']]), commits: [], beforeCommit: null, status: 200 };
  const reply = (code, text) => ({ getResponseCode: () => code, getContentText: () => text });
  const object = (expression) => {
    const text = repo.files.get(expression.replace('HEAD:', ''));
    return text === undefined ? null : { oid: sha(text) };
  };

  function fetchStub(url, opt = {}) {
    if (url.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      const [, payload, signature] = new URL(url).searchParams.get('id_token').split('.');
      return signature === 's' ? reply(200, Buffer.from(payload, 'base64url').toString()) : reply(400, '{}');
    }
    if (opt.headers.Authorization !== 'Bearer secret-token') return reply(401, '{}');
    if (repo.status !== 200) return reply(repo.status, '{}');
    if (url.includes('/git/blobs/')) return reply(200, [...repo.files.values()].find((t) => sha(t) === url.split('/').at(-1)));
    const { query, variables: v } = JSON.parse(opt.payload);
    if (query.startsWith('query')) {
      const r = { defaultBranchRef: { name: 'main', target: { oid: repo.head } }, data: object(v.data) };
      for (const k of Object.keys(v)) if (/^p\d+$/.test(k)) r[`f${k.slice(1)}`] = object(v[k]);
      return reply(200, JSON.stringify({ data: { repository: r } }));
    }
    repo.beforeCommit?.();
    const { input } = v;
    if (input.expectedHeadOid !== repo.head) return reply(200, JSON.stringify({ errors: [{ type: 'STALE_DATA' }] }));
    for (const a of input.fileChanges.additions) repo.files.set(a.path, Buffer.from(a.contents, 'base64').toString());
    for (const d of input.fileChanges.deletions) if (!repo.files.delete(d.path)) throw new Error('missing file');
    repo.commits.push(input.message.headline);
    repo.head = `c${repo.commits.length}`;
    return reply(200, JSON.stringify({ data: { createCommitOnBranch: { commit: { file: object('HEAD:data.json') } } } }));
  }

  const ctx = vm.createContext({
    console: { error() {}, log() {} },
    UrlFetchApp: { fetch: fetchStub },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, value) => { props[k] = value; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      Charset: { UTF_8: 'utf8' },
      getUuid: randomUUID,
      computeHmacSha256Signature: (value, key) => createHmac('sha256', key).update(value).digest(),
      base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64').replaceAll('+', '-').replaceAll('/', '_'),
      base64Encode: (s) => Buffer.from(s, 'utf8').toString('base64'),
    },
    ContentService: { MimeType: { JSON: 1 }, createTextOutput: (text) => ({ setMimeType: () => text }) },
  });
  vm.runInContext(source, ctx);
  const raw = (contents) => JSON.parse(ctx.doPost({ postData: { contents } }));
  return { post: (body) => raw(JSON.stringify(body)), raw, props, repo };
}
