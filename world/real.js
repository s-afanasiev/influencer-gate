// world/real.js — опорный код из app-frame-canon.md, раздел 3
function realClock() {
  return {
    nowMs: () => Date.now(),
    iso: () => new Date().toISOString(),
    timerAt(atMs) {                                         // таймер на абсолютный срок с парой cancel (П39)
      let id;
      const fired = new Promise(resolve => { id = setTimeout(resolve, Math.max(0, atMs - Date.now())); });
      return { fired, cancel: () => clearTimeout(id) };
    },
    sleep(ms) { return this.timerAt(Date.now() + ms).fired; },
  };
}

function seededChance(seed) {                               // одно зерно — одна история (mulberry32)
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { happens: (name, rate) => next() < rate };        // событие названо: подделка отвечает по имени
}

module.exports = { realClock, seededChance };
