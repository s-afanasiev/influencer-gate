// radar/steps/enrich.js — шаг обогащения профиля кандидата через дефицитный пул слотов
const { sleepUnlessFired } = require('../../frame/signal');
const { NODE_TYPES } = require('../vocabulary');

class StartEnrich {
  async run() { return { input: 'enrich' }; }
}

class EnrichProfile {
  constructor({ pool, source, clock, enrichMs }) {
    Object.assign(this, { pool, source, clock, enrichMs });
  }
  async run(candidate, ctx) {
    const node = ctx.parentNode.child({ nodeType: NODE_TYPES.ENRICH, title: `Обогащение @${candidate.handle}` });
    node.start({ stage: 'waiting_slot', handle: candidate.handle });
    try {
      const got = await this.pool.withResource(ctx.signal, async () => {
        node.update({ stage: 'fetching_profile' });
        const stopped = await sleepUnlessFired(this.clock, this.enrichMs, ctx.signal);
        if (stopped) return { stopped };
        return { profile: await this.source.fetchProfile(candidate.handle) };
      });
      const stopped = got.granted ? got.result.stopped : ctx.signal.fired;
      if (stopped) {
        node.cancel({ stage: 'stopped', reason: stopped });
        return { input: stopped };
      }
      const profile = got.result.profile;
      if (!profile || profile.unreachable) {
        node.complete({ stage: 'done', arc: 'profile_unreachable', reason: profile?.reason || 'профиль недоступен' });
        return { input: 'enriched', facts: { unreachable: true, reason: profile?.reason || 'профиль недоступен' } };
      }
      node.complete({ stage: 'done', arc: 'enriched', followers: profile.followers, er: profile.er });
      return { input: 'enriched', facts: { followers: profile.followers, er: profile.er, fakeScore: profile.fakeScore ?? 0 } };
    } catch (error) {
      node.fail(error, { stage: 'crashed' });
      throw error;
    }
  }
}

module.exports = { StartEnrich, EnrichProfile };
