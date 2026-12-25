const http = require('node:http');
const { randomBytes, createHash, createPublicKey, verify } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const direct = 'chatgpt.tokens.use.direct';
const random = () => randomBytes(32).toString('base64url');

async function request(path, fields) {
  const options = { redirect: 'error', signal: AbortSignal.timeout(20000) };
  if (fields) Object.assign(options, { method: 'POST', body: new URLSearchParams(fields) });
  return fetch(issuer + path, options);
}

async function verifyIdentity(token, client, nonce, subject) {
  const parts = token?.split('.');
  if (parts?.length !== 3) throw Error('INVALID_IDENTITY');
  const decode = part => JSON.parse(Buffer.from(part, 'base64url'));
  const header = decode(parts[0]);
  if (header.alg !== 'RS256' || !header.kid || header.crit) throw Error('INVALID_IDENTITY');
  const { keys } = await (await request('/.well-known/jwks.json')).json();
  const key = keys.find(k => k.kid === header.kid && k.kty === 'RSA' && (!k.use || k.use === 'sig') && (!k.alg || k.alg === 'RS256'));
  if (!key || !verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]),
    createPublicKey({ format: 'jwk', key }), Buffer.from(parts[2], 'base64url'))) throw Error('INVALID_IDENTITY');
  const claims = decode(parts[1]);
  const now = Date.now() / 1000;
  const aud = [].concat(claims.aud);
  if (claims.iss !== issuer || !aud.includes(client) || ((claims.azp || aud.length > 1) && claims.azp !== client)
    || !Number.isFinite(claims.exp) || claims.exp <= now || claims.nbf > now || claims.iat > now + 60
    || (nonce && claims.nonce !== nonce) || typeof claims.sub !== 'string' || !claims.sub
    || (subject && claims.sub !== subject)) throw Error('INVALID_IDENTITY');
  return claims;
}

async function exchange(account, fields, nonce) {
  const response = await request('/api/accounts/oauth/token', { ...fields, client_id: account.client, resource });
  const result = await response.json();
  if (!response.ok) throw Error(result.error === 'invalid_grant' ? 'LOGIN_REQUIRED' : 'AUTH_FAILED');
  const { id_token, access_token, refresh_token, scope, expires_in } = result;
  if (!access_token || !Number.isFinite(expires_in) || expires_in <= 0 || !/^Bearer$/i.test(result.token_type)
    || (!nonce && !refresh_token)) throw Error('AUTH_FAILED');
  const identity = nonce || id_token ? await verifyIdentity(id_token, account.client, nonce, account.subject) : null;
  const scopes = typeof scope === 'string' ? scope.split(/\s+/) : nonce ? [] : account.tokens.scopes;
  return { client: account.client, email: identity?.email || account.email, subject: identity?.sub || account.subject,
    tokens: { access_token, refresh_token, id_token: id_token || account.tokens?.id_token, scopes,
      expires: Date.now() + expires_in * 1000 } };
}

async function authorize(db, account, open, signal, register) {
  const state = random(), nonce = random(), verifier = random();
  const begin = '/start/' + random();
  const server = http.createServer();
  const controller = new AbortController();
  const stop = AbortSignal.any([signal, AbortSignal.timeout(300000), controller.signal]);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = '127.0.0.1:' + server.address().port;
  const local = 'http://' + host;
  const redirect_uri = local + '/auth/callback';
  const params = new URLSearchParams({
    client_id: account?.client || 'dynamic_agent_client',
    ...(!account ? { agent_name_hint: 'Auto Job Apply' } : {}),
    ...(account?.tokens?.id_token ? { id_token_hint: account.tokens.id_token } : {}),
    ext_agent_host_id: db.host, response_type: 'code', redirect_uri, resource,
    scope: 'openid profile email offline_access resource.invoke ' + direct, state, nonce,
    code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url')
  });
  let consumed = false;
  try {
    return await new Promise((resolve, reject) => {
      const cancel = () => { if (!consumed) reject(Error('LOGIN_CANCELLED')); };
      stop.addEventListener('abort', cancel, { once: true });
      if (stop.aborted) return cancel();
      server.on('request', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Connection', 'close');
        if (req.method !== 'GET' || req.headers.host !== host || consumed) return res.writeHead(404).end();
        if (req.url === begin) return res.writeHead(302, { Location: issuer + '/api/accounts/authorize?' + params }).end();
        const url = new URL(local + req.url);
        const query = url.searchParams;
        if (url.pathname !== '/auth/callback' || query.get('state') !== state
          || (query.has('iss') && query.get('iss') !== issuer)) return res.writeHead(400).end();
        consumed = true;
        try {
          if (query.has('error')) throw Error('LOGIN_DENIED');
          const client = query.get('client_id') ?? account?.client;
          const code = query.get('code');
          if (!client || client === 'dynamic_agent_client' || !code || (account && client !== account.client)) throw Error('AUTH_FAILED');
          if (!account) account = await register(client);
          const next = await exchange(account, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri }, nonce);
          await register(client, next);
          res.end(next.tokens.scopes.includes(direct)
            ? 'Auto Job Apply · Вход выполнен. Закройте вкладку и нажмите «Оценить страницу» в LinkedIn.'
            : 'Вход выполнен без доступа к тарифу. Откройте расширение и разрешите использование тарифа ChatGPT.');
          resolve();
        } catch (error) {
          res.writeHead(400).end('Вход не завершён. Откройте расширение и повторите попытку.');
          reject(error);
        }
      });
      open(local + begin);
    });
  } finally { controller.abort(); server.close(); server.closeIdleConnections(); }
}

function createAuth(store) {
  let db = store.data, refreshing;
  const current = () => db.accounts[db.active];
  const signedIn = tokens => !!tokens && !tokens.reconnect
    && (tokens.expires > Date.now() + 60000 || !!tokens.refresh_token);
  async function save(index, account, active = db.active) {
    const accounts = db.accounts.slice();
    accounts[index] = account;
    const next = { ...db, accounts, active };
    await store.save(next);
    db = next;
  }
  function status() {
    return { active: db.active, accounts: db.accounts.map(({ email, tokens }, index) => ({
      label: (email || 'ChatGPT') + ' · ' + (index + 1), signedIn: !!tokens,
      sharing: signedIn(tokens) && tokens.scopes.includes(direct)
    })) };
  }
  async function login(index, open, signal) {
    if (index !== null && (!Number.isInteger(index) || !db.accounts[index])) throw Error('INVALID_ACCOUNT');
    await authorize(db, db.accounts[index], open, signal, async (client, next) => {
      if (index === null) {
        if (db.accounts.some(a => a.client === client)) throw Error('INVALID_ACCOUNT');
        index = db.accounts.length;
      }
      await save(index, next || { client }, next || db.active === null ? index : db.active);
      return db.accounts[index];
    });
  }
  async function access() {
    const account = current();
    if (!signedIn(account?.tokens)) throw Error('LOGIN_REQUIRED');
    if (!account.tokens.scopes.includes(direct)) throw Error('PLAN_REQUIRED');
    if (account.tokens.expires > Date.now() + 60000) return account.tokens.access_token;
    if (!refreshing) refreshing = renew(account, db.active).finally(() => { refreshing = null; });
    return refreshing;
  }
  async function renew(account, index) {
    try {
      const next = await exchange(account, { grant_type: 'refresh_token', refresh_token: account.tokens.refresh_token });
      await save(index, next);
      if (!next.tokens.scopes.includes(direct)) throw Error('PLAN_REQUIRED');
      return next.tokens.access_token;
    } catch (error) {
      if (error.message === 'LOGIN_REQUIRED') await save(index, { ...account, tokens: undefined });
      throw error;
    }
  }
  async function logout() {
    const account = current();
    if (!account?.tokens) return true;
    const token = account.tokens.refresh_token;
    let revoked = !token;
    for (let attempt = 0; token && attempt < 2; attempt++) {
      if (attempt) await delay(800);
      try {
        const res = await request('/api/accounts/oauth/revoke', { token, token_type_hint: 'refresh_token', client_id: account.client });
        revoked = res.status === 200;
        if (res.status < 500) break;
      } catch {}
    }
    await save(db.active, { ...account, tokens: undefined });
    return revoked;
  }
  async function select(index) {
    if (!Number.isInteger(index) || !db.accounts[index]) throw Error('INVALID_ACCOUNT');
    await save(index, db.accounts[index], index);
  }
  async function reconnect(token) {
    const account = current();
    if (account?.tokens?.access_token !== token || account.tokens.reconnect) return;
    await save(db.active, { ...account, tokens: { ...account.tokens, reconnect: true } });
  }
  return { access, status, login, logout, select, reconnect };
}

module.exports = { createAuth, verifyIdentity, resource };
