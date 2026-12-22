// Duel log export and import as JSON.
//
// exportDuelLog(duel) -> a JSON string holding the full duel: seed,
// both bot picks, the 30 orders, every order's bids/winner/earned/
// capacity/score in both halves, the totals and the log hash.
// importDuelLog(jsonText) -> validates the shape, replays the duel from
// its seed with the real engine, and refuses the log if the replay does
// not reproduce the same hash. A log that imports is therefore always
// a duel this arena really produces — never hand-edited results.

import { duelLogHash, playDuel } from './engine.js';
import { botById } from './bots.js';

export const DUEL_LOG_FORMAT = 'botarena-duel-log/v1';

export function exportDuelLog(duel) {
  return JSON.stringify(
    {
      format: DUEL_LOG_FORMAT,
      seed: duel.seed,
      botX: duel.botX,
      botY: duel.botY,
      orders: duel.orders,
      halves: duel.halves.map((half) => ({
        half: half.half,
        seatA: half.seatA,
        seatB: half.seatB,
        scoreA: half.scoreA,
        scoreB: half.scoreB,
        entries: half.entries,
      })),
      totalX: duel.totalX,
      totalY: duel.totalY,
      winnerBotId: duel.winnerBotId,
      hash: duel.hash,
    },
    null,
    2,
  );
}

export function importDuelLog(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('That is not valid JSON.');
  }
  if (!parsed || parsed.format !== DUEL_LOG_FORMAT) {
    throw new Error(`Expected a duel log with format "${DUEL_LOG_FORMAT}".`);
  }
  for (const pick of [parsed.botX, parsed.botY]) {
    if (!pick || typeof pick.id !== 'string') throw new Error('Log is missing a bot pick.');
    botById(pick.id); // throws on an unknown bot
    if (!botById(pick.id).versions[pick.version]) {
      throw new Error(`Unknown version ${pick.version} for bot ${pick.id}.`);
    }
  }
  if (typeof parsed.seed !== 'string' || parsed.seed.length === 0) {
    throw new Error('Log is missing its seed.');
  }
  // Replay from the seed: determinism means the engine must rebuild the
  // exact same log. Compare hash and totals before trusting the import.
  const replayed = playDuel(parsed.seed, parsed.botX, parsed.botY);
  if (replayed.hash !== parsed.hash || duelLogHash(replayed) !== parsed.hash) {
    throw new Error(
      `Log hash ${parsed.hash} does not match the replayed duel (${replayed.hash}) — the log was edited or comes from other rules.`,
    );
  }
  if (replayed.totalX !== parsed.totalX || replayed.totalY !== parsed.totalY) {
    throw new Error('Log totals do not match the replayed duel.');
  }
  return replayed;
}
