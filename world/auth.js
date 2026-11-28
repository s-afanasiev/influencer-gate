// world/auth.js — открытая авторизация по Bearer-токену без Google OAuth
const FULL_RIGHTS = Object.freeze([
  'radar.read', 'radar.write',
  'deals.read', 'deals.write',
  'envoy.read', 'envoy.write',
]);

function makeActorResolver({ defaultActor, tokens = {} }) {
  const tokenMap = new Map(Object.entries(tokens));
  if (!tokenMap.size) return () => defaultActor;
  return req => {
    const header = String(req.headers?.authorization || '');
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    return tokenMap.get(token) || { name: 'anonymous', rights: [] };
  };
}

module.exports = { FULL_RIGHTS, makeActorResolver };
