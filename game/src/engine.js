// BotArena duel engine: sealed-bid delivery orders, fully deterministic.
//
// Rules implemented exactly as the brief states them:
//   - A duel is 30 delivery orders, each needing 1..5 capacity units
//     with a price ceiling of 8..28 points.
//   - Each bot starts each half with 24 capacity units.
//   - Both bots submit one hidden integer bid per order, or pass.
//   - A bid is valid only above cost (3 points per unit), at or below
//     the ceiling, and with enough capacity left.
//   - The lowest valid bid wins; on equal bids Seat A has priority
//     (fixed, and shown in the UI). No valid bid: nobody gets the order.
//   - The winner spends the capacity and earns bid - cost.
//   - The same 30 orders are played twice with the seats swapped.
//     Higher total score wins the duel; equal totals are a draw.
//
// Same seed + same bots = identical orders, identical log, identical
// hash. Nothing here reads the clock or Math.random.

import { createBot, hashSeedText, seededRandom } from './bots.js';

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const SEAT_PRIORITY = 'A'; // Seat A wins equal bids. Fixed.

export function ordersForSeed(seedText) {
  const random = seededRandom(hashSeedText(`orders|${seedText}`));
  const orders = [];
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    orders.push({
      index: i,
      size: 1 + Math.floor(random() * 5),
      ceiling: 8 + Math.floor(random() * 21),
    });
  }
  return orders;
}

export function bidIsValid(bid, size, ceiling, capacity) {
  return (
    Number.isInteger(bid) &&
    bid > size * COST_PER_UNIT &&
    bid <= ceiling &&
    size <= capacity
  );
}

function invalidReason(bid, size, ceiling, capacity) {
  if (bid === null || bid === undefined) return 'passed';
  if (!Number.isInteger(bid)) return 'not a whole number';
  if (size > capacity) return 'not enough capacity';
  if (bid <= size * COST_PER_UNIT) return `at or below cost ${size * COST_PER_UNIT}`;
  if (bid > ceiling) return `above ceiling ${ceiling}`;
  return 'invalid';
}

// Play one half: botInSeatA and botInSeatB are {id, version} picks.
export function playHalf(orders, seedText, half, pickSeatA, pickSeatB) {
  const botA = createBot(pickSeatA.id, pickSeatA.version, seedText, 'A', half);
  const botB = createBot(pickSeatB.id, pickSeatB.version, seedText, 'B', half);
  let capA = START_CAPACITY;
  let capB = START_CAPACITY;
  let scoreA = 0;
  let scoreB = 0;
  const entries = [];

  for (const order of orders) {
    const cost = order.size * COST_PER_UNIT;
    const base = {
      orderIndex: order.index,
      ordersLeft: ORDERS_PER_DUEL - order.index,
      size: order.size,
      ceiling: order.ceiling,
      cost,
      half,
    };
    const bidA = botA.bid({ ...base, capacity: capA, seat: 'A' });
    const bidB = botB.bid({ ...base, capacity: capB, seat: 'B' });
    const validA = bidIsValid(bidA, order.size, order.ceiling, capA);
    const validB = bidIsValid(bidB, order.size, order.ceiling, capB);

    let winnerSeat = null;
    let reason;
    if (validA && validB) {
      if (bidA < bidB) {
        winnerSeat = 'A';
        reason = `${botA.name} bid ${bidA}, under ${botB.name}'s ${bidB} — lowest valid bid wins.`;
      } else if (bidB < bidA) {
        winnerSeat = 'B';
        reason = `${botB.name} bid ${bidB}, under ${botA.name}'s ${bidA} — lowest valid bid wins.`;
      } else {
        winnerSeat = SEAT_PRIORITY;
        const winner = winnerSeat === 'A' ? botA : botB;
        reason = `Equal bids at ${bidA} — Seat ${SEAT_PRIORITY} has fixed priority, so ${winner.name} takes it.`;
      }
    } else if (validA || validB) {
      winnerSeat = validA ? 'A' : 'B';
      const winner = validA ? botA : botB;
      const loser = validA ? botB : botA;
      const loserBid = validA ? bidB : bidA;
      const loserCap = validA ? capB : capA;
      reason = `${winner.name}'s ${validA ? bidA : bidB} is the only valid bid — ${loser.name} ${invalidReason(loserBid, order.size, order.ceiling, loserCap)}.`;
    } else {
      reason =
        order.ceiling <= cost
          ? `No valid bid can exist: ceiling ${order.ceiling} is not above cost ${cost} — order goes to nobody.`
          : `No valid bid (${botA.name} ${invalidReason(bidA, order.size, order.ceiling, capA)}, ${botB.name} ${invalidReason(bidB, order.size, order.ceiling, capB)}) — order goes to nobody.`;
    }

    let earned = 0;
    if (winnerSeat === 'A') {
      earned = bidA - cost;
      capA -= order.size;
      scoreA += earned;
    } else if (winnerSeat === 'B') {
      earned = bidB - cost;
      capB -= order.size;
      scoreB += earned;
    }

    entries.push({
      half,
      index: order.index,
      size: order.size,
      ceiling: order.ceiling,
      cost,
      bidA: bidA ?? null,
      bidB: bidB ?? null,
      validA,
      validB,
      winnerSeat,
      winnerBotId: winnerSeat === 'A' ? botA.id : winnerSeat === 'B' ? botB.id : null,
      earned,
      capA,
      capB,
      scoreA,
      scoreB,
      reason,
    });
  }
  return { half, seatA: pickSeatA, seatB: pickSeatB, entries, scoreA, scoreB };
}

// A full duel: the 30 orders once with pickX in Seat A, then again with
// the seats swapped. Both bots restart each half with 24 capacity.
export function playDuel(seedText, pickX, pickY) {
  const orders = ordersForSeed(seedText);
  const half1 = playHalf(orders, seedText, 1, pickX, pickY);
  const half2 = playHalf(orders, seedText, 2, pickY, pickX);
  const totalX = half1.scoreA + half2.scoreB;
  const totalY = half1.scoreB + half2.scoreA;
  const duel = {
    seed: String(seedText),
    botX: pickX,
    botY: pickY,
    orders,
    halves: [half1, half2],
    totalX,
    totalY,
    winnerBotId: totalX > totalY ? pickX.id : totalY > totalX ? pickY.id : null,
  };
  duel.hash = duelLogHash(duel);
  return duel;
}

// Short stable hash of the whole duel log (cyrb53 over canonical JSON).
export function duelLogHash(duel) {
  const canonical = JSON.stringify({
    seed: duel.seed,
    botX: duel.botX,
    botY: duel.botY,
    orders: duel.orders.map((o) => [o.size, o.ceiling]),
    halves: duel.halves.map((h) =>
      h.entries.map((e) => [e.bidA, e.bidB, e.winnerSeat, e.earned, e.capA, e.capB]),
    ),
    totals: [duel.totalX, duel.totalY],
  });
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const combined = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return combined.toString(16).padStart(12, '0').slice(0, 10);
}

// Round-robin leaderboard: every pair plays both seat orders (X listed
// first, then Y listed first) on every seed. League points 3/1/0.
export function runLeaderboard(picks, seeds) {
  const table = new Map(
    picks.map((pick) => [
      pick.id,
      { ...pick, played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreSum: 0 },
    ]),
  );
  const duels = [];
  for (let i = 0; i < picks.length; i++) {
    for (let j = i + 1; j < picks.length; j++) {
      for (const seed of seeds) {
        for (const [first, second] of [
          [picks[i], picks[j]],
          [picks[j], picks[i]],
        ]) {
          const duel = playDuel(seed, first, second);
          duels.push(duel);
          const rowFirst = table.get(first.id);
          const rowSecond = table.get(second.id);
          rowFirst.played++;
          rowSecond.played++;
          rowFirst.scoreSum += duel.totalX;
          rowSecond.scoreSum += duel.totalY;
          if (duel.totalX > duel.totalY) {
            rowFirst.wins++;
            rowFirst.points += 3;
            rowSecond.losses++;
          } else if (duel.totalY > duel.totalX) {
            rowSecond.wins++;
            rowSecond.points += 3;
            rowFirst.losses++;
          } else {
            rowFirst.draws++;
            rowSecond.draws++;
            rowFirst.points += 1;
            rowSecond.points += 1;
          }
        }
      }
    }
  }
  const rows = [...table.values()]
    .map((row) => ({ ...row, avgScore: row.played ? row.scoreSum / row.played : 0 }))
    .sort((a, b) => b.points - a.points || b.avgScore - a.avgScore);
  return { rows, duels };
}

// Version comparison: version X and version Y of one bot family against
// the same opponents on the same seeds, listing every order whose
// outcome changed between the two versions.
export function compareBotVersions(familyId, versionX, versionY, opponents, seeds) {
  const runs = [];
  const changedOrders = [];
  let totalX = 0;
  let totalY = 0;
  let winsX = 0;
  let winsY = 0;
  for (const opponent of opponents) {
    for (const seed of seeds) {
      const duelX = playDuel(seed, { id: familyId, version: versionX }, opponent);
      const duelY = playDuel(seed, { id: familyId, version: versionY }, opponent);
      totalX += duelX.totalX;
      totalY += duelY.totalX;
      if (duelX.totalX > duelX.totalY) winsX++;
      if (duelY.totalX > duelY.totalY) winsY++;
      runs.push({ opponent, seed, duelX, duelY });
      for (let half = 0; half < 2; half++) {
        for (let i = 0; i < ORDERS_PER_DUEL; i++) {
          const ex = duelX.halves[half].entries[i];
          const ey = duelY.halves[half].entries[i];
          const outcomeX = `${ex.winnerBotId ?? 'none'}:${ex.earned}`;
          const outcomeY = `${ey.winnerBotId ?? 'none'}:${ey.earned}`;
          if (outcomeX !== outcomeY) {
            changedOrders.push({
              opponentId: opponent.id,
              seed,
              half: half + 1,
              index: i,
              size: ex.size,
              ceiling: ex.ceiling,
              before: describeOutcome(ex, familyId),
              after: describeOutcome(ey, familyId),
            });
          }
        }
      }
    }
  }
  return { familyId, versionX, versionY, opponents, seeds, runs, changedOrders, totalX, totalY, winsX, winsY };
}

function describeOutcome(entry, familyId) {
  if (!entry.winnerBotId) return 'nobody';
  return entry.winnerBotId === familyId ? `won +${entry.earned}` : `lost (rival +${entry.earned})`;
}
