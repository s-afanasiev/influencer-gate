// frame/signal.js — опорный код из app-frame-canon.md, раздел 3
function makeSignal() {
  const listeners = new Set();
  return {
    fired: null,                                            // причина, когда взведён
    fire(reason) { if (this.fired) return; this.fired = reason; for (const listener of [...listeners]) listener(reason); },
    onFire(listener) { if (this.fired) listener(this.fired); else listeners.add(listener); return () => listeners.delete(listener); },
  };
}

function sleepUnlessFired(clock, ms, signal) {              // ожидание, которое слушает сигнал: null — дождались, иначе причина
  return new Promise(resolve => {
    const timer = clock.timerAt(clock.nowMs() + ms);
    const off = signal.onFire(reason => { timer.cancel(); resolve(reason); });
    timer.fired.then(() => { off(); resolve(null); });
  });
}

module.exports = { makeSignal, sleepUnlessFired };
