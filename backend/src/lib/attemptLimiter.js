// Throttle repeated failed authentication attempts, in process memory.
//
// ReFound runs as a single instance on the free tier, so a Map is enough and it
// keeps the dependency list short. A multi-instance deploy would need a shared
// store (Redis or a table); the API here is deliberately small so that swap is
// a change to this file only.
//
// Only failures are recorded, and a success clears the key: someone who mistypes
// their password twice and then gets it right is not punished.

const MAX_KEYS = 5000; // bound memory if something sprays keys

export function createAttemptLimiter({ maxAttempts, windowMs, now = () => Date.now() }) {
  const state = new Map(); // key -> { count, firstAt, blockedUntil }

  function live(key) {
    const entry = state.get(key);
    if (!entry) return null;
    const current = now();
    if (entry.blockedUntil && entry.blockedUntil <= current) {
      state.delete(key);
      return null;
    }
    if (!entry.blockedUntil && current - entry.firstAt >= windowMs) {
      state.delete(key);
      return null;
    }
    return entry;
  }

  return {
    /** Seconds the caller must wait, or null when they may try now. */
    blockedFor(key) {
      const entry = live(key);
      if (!entry?.blockedUntil) return null;
      return Math.max(1, Math.ceil((entry.blockedUntil - now()) / 1000));
    },

    recordFailure(key) {
      const current = now();
      let entry = live(key);
      if (!entry) {
        if (state.size >= MAX_KEYS) state.clear();
        entry = { count: 0, firstAt: current, blockedUntil: 0 };
        state.set(key, entry);
      }
      entry.count += 1;
      if (entry.count >= maxAttempts) entry.blockedUntil = current + windowMs;
    },

    clear(key) {
      state.delete(key);
    },

    size() {
      return state.size;
    },
  };
}
