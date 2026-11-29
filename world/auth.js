// world/auth.js — открытая авторизация: email + пароль (scrypt + HttpOnly cookie) и Bearer-токены без Google OAuth
const crypto = require('node:crypto');

const MANAGER_RIGHTS = Object.freeze([
  'radar.read', 'radar.write',
  'deals.read', 'deals.write',
  'envoy.read', 'envoy.write',
  'team.read', 'team.self',
]);

const ADMIN_RIGHTS = Object.freeze([
  ...MANAGER_RIGHTS,
  'team.admin',
]);

const FULL_RIGHTS = ADMIN_RIGHTS;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${key}`;
}

function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored.startsWith('scrypt:')) return false;
  const [, salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(keyHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function parseCookies(header) {
  const out = {};
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function makeActorResolver({ defaultActor, tokens = {} }) {
  const tokenMap = new Map(Object.entries(tokens));
  if (!tokenMap.size) return () => defaultActor;
  return req => {
    const header = String(req.headers?.authorization || '');
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    return tokenMap.get(token) || { name: 'anonymous', rights: [] };
  };
}

function createAuthService({ defaultActor, tokens = {}, getUserByEmail, registerUser }) {
  const tokenMap = new Map(Object.entries(tokens));
  const sessions = new Map();

  function actorFromUser(user) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      telegramId: user.telegramId || null,
      authenticated: true,
      rights: user.role === 'admin' ? ADMIN_RIGHTS : MANAGER_RIGHTS,
    };
  }

  function resolveActor(req) {
    const cookies = parseCookies(req.headers?.cookie);
    if (cookies.ig_session && sessions.has(cookies.ig_session)) {
      const email = sessions.get(cookies.ig_session);
      const user = getUserByEmail ? getUserByEmail(email) : null;
      if (user) return actorFromUser(user);
    }
    const header = String(req.headers?.authorization || '');
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (token && tokenMap.has(token)) return tokenMap.get(token);
    if (!tokenMap.size) return defaultActor;
    return { name: 'anonymous', rights: [] };
  }

  function issueCookie(email) {
    const sid = crypto.randomBytes(24).toString('hex');
    sessions.set(sid, email);
    return `ig_session=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`;
  }

  const handlers = {
    'GET /api/auth/me': async (_raw, req) => {
      const actor = resolveActor(req);
      return { status: 200, body: { ok: true, user: actor } };
    },
    'POST /api/auth/register': async raw => {
      const email = String(raw?.email || '').trim().toLowerCase();
      const name = String(raw?.name || '').trim();
      const password = String(raw?.password || '');
      if (!email || !email.includes('@')) {
        return { status: 400, body: { ok: false, code: 'bad_input', detail: { errors: ['укажите корректный email'] } } };
      }
      if (password.length < 6) {
        return { status: 400, body: { ok: false, code: 'bad_input', detail: { errors: ['пароль должен быть не короче 6 символов'] } } };
      }
      const passwordHash = hashPassword(password);
      const res = await registerUser({ email, name, passwordHash });
      if (!res.ok) {
        return { status: 409, body: { ok: false, code: 'denied', detail: { reason: res.reason } } };
      }
      const user = actorFromUser(res.member);
      return {
        status: 200,
        headers: { 'Set-Cookie': issueCookie(user.email) },
        body: { ok: true, user },
      };
    },
    'POST /api/auth/login': async raw => {
      const email = String(raw?.email || '').trim().toLowerCase();
      const password = String(raw?.password || '');
      const found = getUserByEmail ? getUserByEmail(email) : null;
      if (!found || !verifyPassword(password, found.passwordHash)) {
        return { status: 403, body: { ok: false, code: 'forbidden', detail: { reason: 'неверный email или пароль' } } };
      }
      const user = actorFromUser(found);
      return {
        status: 200,
        headers: { 'Set-Cookie': issueCookie(user.email) },
        body: { ok: true, user },
      };
    },
    'POST /api/auth/logout': async (_raw, req) => {
      const cookies = parseCookies(req.headers?.cookie);
      if (cookies.ig_session) sessions.delete(cookies.ig_session);
      return {
        status: 200,
        headers: { 'Set-Cookie': 'ig_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' },
        body: { ok: true },
      };
    },
  };

  return { resolveActor, handlers };
}

module.exports = {
  MANAGER_RIGHTS,
  ADMIN_RIGHTS,
  FULL_RIGHTS,
  hashPassword,
  verifyPassword,
  parseCookies,
  makeActorResolver,
  createAuthService,
};
