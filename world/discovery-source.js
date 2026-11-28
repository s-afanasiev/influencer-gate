// world/discovery-source.js — тонкий адаптер HikerAPI для обогащения профилей (без внешних пакетов)
function hikerApiSource({ apiKey, baseUrl = 'https://api.hikerapi.com', timeoutMs = 15000 }) {
  const base = baseUrl.replace(/\/$/, '');

  return {
    async fetchProfile(handle) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const url = `${base}/v1/user/by/username?username=${encodeURIComponent(handle)}`;
        const res = await fetch(url, {
          signal: controller.signal,
          headers: { 'x-access-key': apiKey, Accept: 'application/json' },
        });
        if (res.status === 404) return { unreachable: true, reason: 'профиль не найден (404)' };
        if (!res.ok) throw new Error(`HikerAPI HTTP ${res.status}`);
        const user = await res.json();
        if (user.is_private) return { unreachable: true, reason: 'закрытый аккаунт' };
        const followers = Number(user.follower_count) || 0;
        const following = Number(user.following_count) || 0;
        const fakeScore = followers > 0 && following > followers * 1.5 ? 0.6 : 0.1;
        return { followers, er: Number(user.engagement_rate) || 3.5, fakeScore };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

module.exports = { hikerApiSource };
