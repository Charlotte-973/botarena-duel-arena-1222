// BotArena bot interface and the four built-in deterministic bots.
//
// A bot is a plain JavaScript object with one method:
//
//   bot.bid(state) -> integer bid, or null to pass
//
// `state` is everything a bot may see on one order (sealed bids: a bot
// never sees the opponent's bid, capacity or score):
//   state.orderIndex   0..29, which order of the sequence this is
//   state.ordersLeft   orders remaining in this half, including this one
//   state.size         capacity units this order needs (1..5)
//   state.ceiling      highest price the customer pays (8..28 points)
//   state.cost         your cost for this order: 3 points per unit
//   state.capacity     your remaining capacity units (starts at 24)
//   state.seat         'A' or 'B' — seat A wins equal bids (fixed priority)
//   state.half         1 or 2 — the sequence is played twice, seats swapped
//
// A bid is valid only if cost < bid <= ceiling and size <= capacity.
// The lowest valid bid wins and earns bid - cost. Anything else (null,
// a non-integer, a bid at or below cost, above the ceiling, or bigger
// than your remaining capacity) counts as no valid bid for that order.
//
// To add your own bot, write a factory like the ones below and register
// it in BOT_REGISTRY at the bottom of this file. Keep it deterministic:
// derive any randomness from the seed you are handed, never Math.random.

export function hashSeedText(text) {
  // xmur3-style string hash -> 32-bit seed integer.
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

export function seededRandom(seedInt) {
  // mulberry32: tiny deterministic PRNG, same stream for the same seed.
  let a = seedInt >>> 0;
  return function nextRandom() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function affordable(state) {
  return state.size <= state.capacity && state.ceiling > state.cost;
}

// Sprint: bids one point over cost to win volume. Burns capacity fast,
// so it feasts early and starves late. v2 keeps a small reserve and
// stops chasing 5-unit orders once capacity runs low.
function makeSprintBot(params) {
  return {
    bid(state) {
      if (!affordable(state)) return null;
      if (state.capacity <= params.reserve && state.size >= 4) return null;
      return Math.min(state.ceiling, state.cost + Math.max(1, Math.round(state.size * params.markupPerUnit)));
    },
  };
}

// Marge: only plays when the margin per unit is fat. Passes on thin
// orders and lets the opponent waste capacity on them.
function makeMargeBot(params) {
  return {
    bid(state) {
      if (!affordable(state)) return null;
      const headroom = state.ceiling - state.cost;
      if (headroom < state.size * params.minMarginPerUnit) return null;
      const wanted = state.cost + Math.ceil(state.size * params.marginPerUnit);
      return Math.min(state.ceiling, wanted);
    },
  };
}

// Taktik: prices capacity scarcity. Plenty of capacity per remaining
// order -> bid low and take volume; scarce capacity -> demand margin
// or pass, saving units for better orders.
function makeTaktikBot(params) {
  return {
    bid(state) {
      if (!affordable(state)) return null;
      const unitsPerOrder = state.capacity / Math.max(1, state.ordersLeft);
      const scarcity = Math.max(0, params.comfort - unitsPerOrder);
      const marginPerUnit = params.baseMargin + scarcity * params.scarcityWeight;
      const headroom = state.ceiling - state.cost;
      if (headroom < state.size * params.minMarginPerUnit && unitsPerOrder < params.comfort) {
        return null;
      }
      const wanted = state.cost + Math.max(1, Math.round(state.size * marginPerUnit));
      return Math.min(state.ceiling, wanted);
    },
  };
}

// Zufall-fix: seeded pseudo-random bids. The stream is derived from the
// duel seed, the seat and the half, so every replay bids identically.
function makeZufallBot(params, seedText, seat, half) {
  const random = seededRandom(hashSeedText(`zufall|${seedText}|${seat}|${half}`));
  return {
    bid(state) {
      if (!affordable(state)) return null;
      if (random() < params.passChance) return null;
      const headroom = state.ceiling - state.cost;
      const margin = 1 + Math.floor(random() * Math.max(1, Math.floor(state.size * params.spread * 2)));
      return Math.min(state.ceiling, state.cost + margin);
    },
  };
}

// Every bot ships two versions so the comparison screen can run v1 and
// v2 against the same opponents on the same seeds. The leaderboard and
// the arena use the newest version unless you pick another one.
export const BOT_REGISTRY = [
  {
    id: 'sprint',
    name: 'Sprint',
    tagline: 'Bids low, wins volume, burns capacity early.',
    color: '#22d3ee',
    versions: {
      v1: { label: 'v1 · +1.5/unit, no reserve', params: { markupPerUnit: 1.5, reserve: 0 } },
      v2: { label: 'v2 · +1.8/unit, keeps a 5-unit reserve', params: { markupPerUnit: 1.8, reserve: 5 } },
    },
    make: (params) => makeSprintBot(params),
  },
  {
    id: 'marge',
    name: 'Marge',
    tagline: 'Only plays for fat margin per unit.',
    color: '#fbbf24',
    versions: {
      v1: { label: 'v1 · wants 2.8 margin/unit', params: { marginPerUnit: 2.8, minMarginPerUnit: 2.0 } },
      v2: { label: 'v2 · wants 2.6 margin/unit', params: { marginPerUnit: 2.6, minMarginPerUnit: 2.0 } },
    },
    make: (params) => makeMargeBot(params),
  },
  {
    id: 'taktik',
    name: 'Taktik',
    tagline: 'Prices capacity scarcity against orders left.',
    color: '#a78bfa',
    versions: {
      v1: {
        label: 'v1 · base margin 1.1, scarcity weight 1.6',
        params: { baseMargin: 1.1, scarcityWeight: 1.6, comfort: 1.6, minMarginPerUnit: 0.7 },
      },
      v2: {
        label: 'v2 · base margin 1.4, scarcity weight 2.4',
        params: { baseMargin: 1.4, scarcityWeight: 2.4, comfort: 1.8, minMarginPerUnit: 0.9 },
      },
    },
    make: (params) => makeTaktikBot(params),
  },
  {
    id: 'zufall',
    name: 'Zufall-fix',
    tagline: 'Seeded pseudo-random bids, replayable exactly.',
    color: '#34d399',
    versions: {
      v1: { label: 'v1 · passes 20%, wide spread', params: { passChance: 0.2, spread: 1.1 } },
      v2: { label: 'v2 · passes 5%, wide spread', params: { passChance: 0.05, spread: 1.5 } },
    },
    make: (params, seedText, seat, half) => makeZufallBot(params, seedText, seat, half),
  },
];

export function botById(id) {
  const bot = BOT_REGISTRY.find((entry) => entry.id === id);
  if (!bot) throw new Error(`unknown bot: ${id}`);
  return bot;
}

export function latestVersion(bot) {
  const keys = Object.keys(bot.versions);
  return keys[keys.length - 1];
}

// Create a fresh bot instance for one half of one duel. A new instance
// per half keeps stateful bots (like Zufall-fix's PRNG stream) exact.
export function createBot(botId, version, seedText, seat, half) {
  const def = botById(botId);
  const ver = def.versions[version] || def.versions[latestVersion(def)];
  const instance = def.make(ver.params, seedText, seat, half);
  return { id: def.id, name: def.name, version, color: def.color, bid: instance.bid };
}
