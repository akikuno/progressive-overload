// 認証と同期の窓口(Google Apps Script)。
//
// 「全員」に公開してデプロイするが、ALLOWED_EMAIL 本人だと確認できない要求には何も返さない。
//
// スクリプト プロパティ:
//   GOOGLE_CLIENT_ID  OAuth クライアントID
//   ALLOWED_EMAIL     利用を許可する Google アカウント
//   GITHUB_REPO       記録用リポジトリ(owner/name)
//   GITHUB_TOKEN      上のリポジトリの Contents だけに書き込める fine-grained token
//   SESSION_SECRET    自動生成。消すと、全端末がログアウトされる

const SESSION_DAYS = 60;
const DATA_PATH = 'data.json';
const WRITABLE = /^(data\.json|logs\/\d{4}\/\d{4}-\d{2}-\d{2}\.txt)$/;

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (_) {
    return reply({ error: 'bad_request' });
  }
  try {
    return reply(handle(body));
  } catch (err) {
    if (err.code) return reply({ error: err.code, detail: err.detail });
    console.error(err && err.stack);
    return reply({ error: 'internal' });
  }
}

function handle(body) {
  if (body.action === 'login') {
    verifyGoogle(body.idToken, body.nonce);
    return { session: issueSession() };
  }
  verifySession(body.session);
  const session = issueSession(); // 使うたびに期限を延ばす
  if (body.action === 'pull') return Object.assign({ session: session }, pull(body.rev));
  if (body.action === 'push') return Object.assign({ session: session }, push(body));
  throw fail('bad_request');
}

// ---------- 認証 ----------

function verifyGoogle(idToken, nonce) {
  if (typeof idToken !== 'string' || !nonce) throw fail('forbidden');
  // 署名と期限は Google に検証してもらう
  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw fail('forbidden');
  const t = JSON.parse(res.getContentText());
  const ok = t.aud === prop('GOOGLE_CLIENT_ID')
    && (t.iss === 'https://accounts.google.com' || t.iss === 'accounts.google.com')
    && Number(t.exp) * 1000 > Date.now()
    && t.nonce === nonce
    && String(t.email_verified) === 'true'
    && String(t.email).toLowerCase() === allowedEmail();
  if (!ok) throw fail('forbidden');
}

function allowedEmail() {
  return prop('ALLOWED_EMAIL').trim().toLowerCase();
}

function issueSession() {
  const exp = String(Date.now() + SESSION_DAYS * 864e5);
  return exp + '.' + sign(exp);
}

function verifySession(session) {
  const parts = String(session).split('.');
  if (parts.length !== 2 || !equals(parts[1], sign(parts[0])) || !(Number(parts[0]) > Date.now())) throw fail('unauthorized');
}

// 許可アカウントも署名に含める。ALLOWED_EMAIL を変えれば、以前のセッションは無効になる。
function sign(exp) {
  const mac = Utilities.computeHmacSha256Signature(exp + '|' + allowedEmail(), sessionSecret());
  return Utilities.base64EncodeWebSafe(mac).replace(/=+$/, '');
}

function sessionSecret() {
  const props = PropertiesService.getScriptProperties();
  const found = props.getProperty('SESSION_SECRET');
  if (found) return found;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (!props.getProperty('SESSION_SECRET')) props.setProperty('SESSION_SECRET', Utilities.getUuid() + Utilities.getUuid());
    return props.getProperty('SESSION_SECRET');
  } finally {
    lock.releaseLock();
  }
}

function equals(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- GitHub ----------

function pull(rev) {
  const now = readHead([]);
  if (rev && rev === now.rev) return { unchanged: true };
  return { rev: now.rev, text: readBlob(now.rev) };
}

/** rev が最新と一致するときだけ、全ファイルを1つのコミットで書き込む */
function push(body) {
  const files = body.files;
  const valid = Array.isArray(files) && files.length <= 2000
    && files.some(function (f) { return f.path === DATA_PATH; })
    && files.every(function (f) {
      return WRITABLE.test(f.path) && (typeof f.text === 'string' || (f.text === null && f.path !== DATA_PATH));
    });
  if (!valid) throw fail('bad_request');

  const now = readHead(files.filter(function (f) { return f.text === null; }).map(function (f) { return f.path; }));
  if ((body.rev || null) !== now.rev) return conflict(now);

  const result = graphql(
    'mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { file(path: "' + DATA_PATH + '") { oid } } } }',
    { input: {
      branch: { repositoryNameWithOwner: prop('GITHUB_REPO'), branchName: now.branch },
      expectedHeadOid: now.head,
      message: { headline: String(body.message || '記録を更新').replace(/\s+/g, ' ').slice(0, 120) },
      fileChanges: {
        additions: files.filter(function (f) { return f.text !== null; }).map(function (f) {
          return { path: f.path, contents: Utilities.base64Encode(f.text, Utilities.Charset.UTF_8) };
        }),
        deletions: now.existing.map(function (path) { return { path: path }; }),
      },
    } });
  if (result.stale) return conflict(readHead([]));
  return { rev: result.data.createCommitOnBranch.commit.file.oid };
}

function conflict(now) {
  return { error: 'conflict', rev: now.rev, text: readBlob(now.rev) };
}

/** 既定ブランチの先頭、data.json の版、paths のうち実在するもの */
function readHead(paths) {
  const repo = prop('GITHUB_REPO').split('/');
  const vars = { owner: repo[0], name: repo[1], data: 'HEAD:' + DATA_PATH };
  paths.forEach(function (p, i) { vars['p' + i] = 'HEAD:' + p; });
  const declare = paths.map(function (_, i) { return ', $p' + i + ': String!'; }).join('');
  const lookup = paths.map(function (_, i) { return ' f' + i + ': object(expression: $p' + i + ') { oid }'; }).join('');
  const r = graphql('query($owner: String!, $name: String!, $data: String!' + declare + ') { repository(owner: $owner, name: $name) {'
    + ' defaultBranchRef { name target { oid } } data: object(expression: $data) { oid }' + lookup + ' } }', vars).data.repository;
  if (!r.defaultBranchRef) throw fail('config', 'empty repository');
  return {
    branch: r.defaultBranchRef.name,
    head: r.defaultBranchRef.target.oid,
    rev: r.data ? r.data.oid : null,
    existing: paths.filter(function (_, i) { return r['f' + i]; }),
  };
}

function readBlob(oid) {
  if (!oid) return null;
  return github('/repos/' + prop('GITHUB_REPO') + '/git/blobs/' + oid, { headers: { Accept: 'application/vnd.github.raw+json' } });
}

function graphql(query, variables) {
  const json = JSON.parse(github('/graphql', { method: 'post', contentType: 'application/json', payload: JSON.stringify({ query: query, variables: variables }) }));
  if (!json.errors) return json;
  const type = json.errors[0].type;
  if (type === 'STALE_DATA') return { stale: true };
  console.error(JSON.stringify(json.errors));
  throw fail('github', { NOT_FOUND: '404', FORBIDDEN: '403' }[type] || type);
}

function github(path, options) {
  const headers = Object.assign({ Authorization: 'Bearer ' + prop('GITHUB_TOKEN') }, options.headers);
  const res = UrlFetchApp.fetch('https://api.github.com' + path, Object.assign({}, options, { headers: headers, muteHttpExceptions: true }));
  if (res.getResponseCode() >= 300) throw fail('github', String(res.getResponseCode()));
  return res.getContentText('UTF-8');
}

// ---------- 共通 ----------

function prop(name) {
  const value = PropertiesService.getScriptProperties().getProperty(name);
  if (!value) throw fail('config', name);
  return value;
}

function fail(code, detail) {
  return Object.assign(new Error(code), { code: code, detail: detail });
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** エディタから一度実行し、外部通信の許可と GitHub への接続を確認する */
function checkSetup() {
  ['GOOGLE_CLIENT_ID', 'ALLOWED_EMAIL'].forEach(prop);
  const now = readHead([]);
  console.log('OK: ' + prop('GITHUB_REPO') + ' (' + now.branch + ') に接続できました');
}
