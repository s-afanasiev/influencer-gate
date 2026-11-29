// world/discovery-source.js — тонкий адаптер HikerAPI для поиска по хештегам/ключам и обогащения профилей (Node 20+ fetch)
function iterMediaObjects(payload) {
  const found = [];
  const walk = value => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (value.media && typeof value.media === 'object') found.push(value.media);
    for (const nested of Object.values(value)) walk(nested);
  };
  walk(payload);
  return found;
}

function extractItems(payload) {
  if (Array.isArray(payload)) {
    if (payload.length === 2 && Array.isArray(payload[0])) return payload[0];
    return payload;
  }
  if (payload && typeof payload === 'object') {
    if (Array.isArray(payload.items)) return payload.items;
    if (Array.isArray(payload.users)) return payload.users;
    if (payload.response && Array.isArray(payload.response.items)) return payload.response.items;
    if (payload.response && Array.isArray(payload.response.users)) return payload.response.users;
  }
  return [];
}

function unwrapUser(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (payload.user && typeof payload.user === 'object') return payload.user;
  if (payload.response?.user && typeof payload.response.user === 'object') return payload.response.user;
  return payload;
}

function computeErFromMedias(medias, followers) {
  if (!Array.isArray(medias) || !medias.length || !followers) return null;
  const sample = medias.slice(0, 12);
  let total = 0;
  let counted = 0;
  for (const m of sample) {
    if (!m || typeof m !== 'object') continue;
    const likes = Number(m.like_count ?? m.likes_count ?? 0);
    const comments = Number(m.comment_count ?? m.comments_count ?? 0);
    if (Number.isFinite(likes) && Number.isFinite(comments)) {
      total += Math.max(0, likes) + Math.max(0, comments);
      counted += 1;
    }
  }
  if (!counted) return null;
  const avg = total / counted;
  return Number(((avg / followers) * 100).toFixed(2));
}

function hikerApiSource({ apiKey, baseUrl = 'https://api.hikerapi.com', timeoutMs = 15000, fetchImpl = fetch }) {
  const base = baseUrl.replace(/\/$/, '');

  async function requestJson(urlPath) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${base}${urlPath}`, {
        signal: controller.signal,
        headers: { 'x-access-key': apiKey, Accept: 'application/json' },
      });
      if (res.status === 404) return { notFound: true, data: null };
      if (!res.ok) {
        let detail = '';
        try {
          const errJson = await res.json();
          if (errJson?.detail) detail = `: ${String(errJson.detail).slice(0, 160)}`;
        } catch (_) {}
        throw new Error(`HikerAPI HTTP ${res.status}${detail}`);
      }
      return { notFound: false, data: await res.json() };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async searchByHashtag(hashtag, { limit = 15 } = {}) {
      const clean = String(hashtag || '').replace(/^#+/, '').trim();
      if (!clean) return [];
      const { notFound, data } = await requestJson(`/g2/hashtag/medias?name=${encodeURIComponent(clean)}`);
      if (notFound || !data) return [];
      const items = extractItems(data);
      const list = items.length ? items : iterMediaObjects(data);
      const seen = new Set();
      const out = [];
      for (const media of list) {
        const user = media?.user || media?.owner || null;
        const handle = String(user?.username || '').trim();
        if (!handle) continue;
        const key = handle.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ handle, fullName: String(user?.full_name || ''), source: 'hashtag' });
        if (out.length >= limit) break;
      }
      return out;
    },

    async searchByKeyword(keyword, { limit = 15 } = {}) {
      const clean = String(keyword || '').trim();
      if (!clean) return [];
      const res = await requestJson(`/v1/search/users?query=${encodeURIComponent(clean)}`);
      if (res.notFound || !res.data) return [];
      const users = extractItems(res.data);
      const seen = new Set();
      const out = [];
      for (const item of users) {
        const user = unwrapUser(item);
        const handle = String(user?.username || '').trim();
        if (!handle || user?.is_private) continue;
        const key = handle.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ handle, fullName: String(user?.full_name || ''), source: 'search' });
        if (out.length >= limit) break;
      }
      return out;
    },

    async fetchProfile(handle) {
      const clean = String(handle || '').replace(/^@+/, '').trim();
      let res = await requestJson(`/v2/user/by/username?username=${encodeURIComponent(clean)}`);
      if (res.notFound) {
        res = await requestJson(`/v1/user/by/username?username=${encodeURIComponent(clean)}`);
      }
      if (res.notFound || !res.data) return { unreachable: true, reason: 'профиль не найден (404)' };
      const user = unwrapUser(res.data);
      if (!user || user.error) return { unreachable: true, reason: 'профиль недоступен' };
      if (user.is_private) return { unreachable: true, reason: 'закрытый аккаунт' };
      const followers = Number(user.follower_count ?? user.followers_count ?? 0) || 0;
      const following = Number(user.following_count ?? user.follow_count ?? 0) || 0;
      const fakeScore = followers > 0 && following > followers * 1.5 ? 0.6 : 0.1;

      let er = Number(user.engagement_rate);
      if (!Number.isFinite(er) || er <= 0) {
        const userId = user.pk || user.id;
        if (userId && followers > 0) {
          try {
            const mRes = await requestJson(`/v1/user/medias/chunk?user_id=${encodeURIComponent(String(userId))}`);
            const medias = mRes.data ? extractItems(mRes.data) : [];
            const calc = computeErFromMedias(medias, followers);
            er = calc !== null ? calc : 3.5;
          } catch (_) {
            er = 3.5;
          }
        } else {
          er = 3.5;
        }
      }
      return { followers, er, fakeScore };
    },
  };
}

module.exports = { hikerApiSource, iterMediaObjects, extractItems, computeErFromMedias };
