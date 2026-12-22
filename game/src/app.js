// BotArena screens: Arena (live duel), Replay, Leaderboard, Version
// comparison and Developer (bot interface + duel-log export/import).
// Every number on every screen comes from the real engine in engine.js.

import { BOT_REGISTRY, botById, latestVersion } from './bots.js';
import { compareBotVersions, playDuel, runLeaderboard, START_CAPACITY } from './engine.js';
import { exportDuelLog, importDuelLog } from './duel-log.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function botOptions(selectedId) {
  return BOT_REGISTRY.map(
    (b) => `<option value="${b.id}"${b.id === selectedId ? ' selected' : ''}>${b.name} (${latestVersion(b)}) — ${esc(b.tagline)}</option>`,
  ).join('');
}
function versionOptions(botId, selected) {
  return Object.entries(botById(botId).versions)
    .map(([v, def]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${v} · ${esc(def.label.split('· ')[1] || '')}</option>`)
    .join('');
}
function pickOf(id) {
  return { id, version: latestVersion(botById(id)) };
}
function seedHashBlock(duel) {
  return `<div class="seedhash">
    <div><div class="k">Seed</div><div class="v">${esc(duel.seed)}</div></div>
    <div><div class="k">Duel-log hash</div><div class="v hash">#${duel.hash}</div></div>
    <div><div class="k">Total · ${botById(duel.botX.id).name} vs ${botById(duel.botY.id).name}</div>
    <div class="v">${duel.totalX} : ${duel.totalY}</div></div>
  </div>`;
}

// Flatten a duel into 60 steps (30 orders x 2 halves) with running state.
function duelSteps(duel) {
  const steps = [];
  duel.halves.forEach((half) => {
    half.entries.forEach((entry) => steps.push({ half, entry }));
  });
  return steps;
}

function botCard(pick, seat, score, capacity, bid, isWinner) {
  const def = botById(pick.id);
  const bidHtml =
    bid === null || bid === undefined
      ? '<div class="bid pass">pass</div>'
      : `<div class="bid" style="color:${def.color}">${bid}</div>`;
  return `<div class="botcard${isWinner ? ' winner' : ''}">
    <div class="seat">Seat ${seat}${seat === 'A' ? ' · wins equal bids' : ''}</div>
    <div class="botname" style="color:${def.color}">${def.name} <span class="muted" style="font-size:17px">${pick.version}</span></div>
    <div class="row" style="gap:26px;margin-top:8px">
      <div><label>Score</label><div class="bignum">${score}</div></div>
      <div><label>Sealed bid</label>${bidHtml}</div>
    </div>
    <label style="margin-top:10px">Capacity left · ${capacity} / ${START_CAPACITY}</label>
    <div class="capbar"><div style="width:${(capacity / START_CAPACITY) * 100}%;background:${def.color}"></div></div>
  </div>`;
}

function stepView(duel, stepIndex) {
  const steps = duelSteps(duel);
  const clamped = Math.max(-1, Math.min(stepIndex, steps.length - 1));
  if (clamped < 0) {
    const half = duel.halves[0];
    return `<div class="vs">
      ${botCard(half.seatA, 'A', 0, START_CAPACITY, null, false)}
      <div class="card ordercard"><h2>Ready</h2><p class="muted">30 orders, then the same 30 again with seats swapped.<br>Press play or step forward.</p></div>
      ${botCard(half.seatB, 'B', 0, START_CAPACITY, null, false)}
    </div>`;
  }
  const { half, entry } = steps[clamped];
  const units = '▮'.repeat(entry.size) + '▯'.repeat(5 - entry.size);
  return `<div class="vs">
    ${botCard(half.seatA, 'A', entry.scoreA, entry.capA, entry.bidA, entry.winnerSeat === 'A')}
    <div class="card ordercard">
      <div class="seat">Half ${entry.half} of 2 · order ${entry.index + 1} / 30</div>
      <div class="units" style="color:var(--gold)">${units}</div>
      <div style="font-size:21px;line-height:1.5">
        needs <b>${entry.size} units</b><br>
        ceiling <b>${entry.ceiling}</b> · cost <b>${entry.cost}</b><br>
        ${entry.winnerSeat ? `winner earns <b style="color:var(--green)">+${entry.earned}</b>` : '<b class="muted">nobody takes it</b>'}
      </div>
    </div>
    ${botCard(half.seatB, 'B', entry.scoreB, entry.capB, entry.bidB, entry.winnerSeat === 'B')}
  </div>
  <div class="why"><b>Why:</b> ${esc(entry.reason)}</div>`;
}

function logTable(duel, currentStep) {
  const rows = duelSteps(duel)
    .map(({ half, entry }, i) => {
      const winner = entry.winnerBotId
        ? `<span class="pill win">${botById(entry.winnerBotId).name} +${entry.earned}</span>`
        : '<span class="pill none">nobody</span>';
      return `<tr${i === currentStep ? ' class="current"' : ''}>
        <td>H${entry.half} · #${entry.index + 1}</td><td>${entry.size}u</td><td>${entry.ceiling}</td><td>${entry.cost}</td>
        <td>${entry.bidA ?? 'pass'}${entry.validA ? '' : ' ✗'}</td>
        <td>${entry.bidB ?? 'pass'}${entry.validB ? '' : ' ✗'}</td>
        <td>${winner}</td><td>${entry.capA} / ${entry.capB}</td><td>${entry.scoreA} : ${entry.scoreB}</td></tr>`;
    })
    .join('');
  return `<div class="logwrap"><table>
    <thead><tr><th>Order</th><th>Size</th><th>Ceiling</th><th>Cost</th>
    <th>Seat A bid</th><th>Seat B bid</th><th>Winner</th><th>Capacity A/B</th><th>Score A:B</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

// ---------------- Arena: live duel ----------------
const arena = { duel: null, step: -1, timer: null, speed: 650 };

function renderArena() {
  const el = $('#screen-arena');
  if (!arena.duel) arena.duel = playDuel('arena-42', pickOf('marge'), pickOf('taktik'));
  const duel = arena.duel;
  const total = duelSteps(duel).length;
  el.innerHTML = `<div class="card">
    <div class="controls">
      <div class="field grow"><label>Bot A (Seat A first half)</label>
        <select id="arena-bot-a">${botOptions(duel.botX.id)}</select></div>
      <div class="field grow"><label>Bot B</label>
        <select id="arena-bot-b">${botOptions(duel.botY.id)}</select></div>
      <div class="field"><label>Seed</label><input type="text" id="arena-seed" value="${esc(duel.seed)}"></div>
      <button class="action" id="arena-new">New duel</button>
    </div>
    ${seedHashBlock(duel)}
    <div class="controls" style="margin-top:10px">
      <button class="ghost" id="arena-back" ${arena.step < 0 ? 'disabled' : ''}>⏮ Step back</button>
      <button class="action" id="arena-play">${arena.timer ? '⏸ Pause' : '▶ Play'}</button>
      <button class="ghost" id="arena-fwd" ${arena.step >= total - 1 ? 'disabled' : ''}>Step forward ⏭</button>
      <button class="ghost" id="arena-finish" ${arena.step >= total - 1 ? 'disabled' : ''}>Finish ⏩</button>
      <div class="field" style="min-width:130px"><label>Play speed</label>
        <select id="arena-speed">
          <option value="1100"${arena.speed === 1100 ? ' selected' : ''}>Slow</option>
          <option value="650"${!arena.speed || arena.speed === 650 ? ' selected' : ''}>Normal</option>
          <option value="280"${arena.speed === 280 ? ' selected' : ''}>Fast</option>
        </select></div>
      <span class="muted" style="font-size:16px">Order ${Math.max(0, arena.step + 1)} of ${total} (30 orders × 2 halves, seats swapped)</span>
    </div>
    <div class="progress"><div style="width:${((arena.step + 1) / total) * 100}%"></div></div>
    ${stepView(duel, arena.step)}
    ${arena.step >= total - 1 ? `<div class="why" style="border-left-color:var(--green)"><b>Final:</b> ${
      duel.winnerBotId
        ? `${botById(duel.winnerBotId).name} wins ${Math.max(duel.totalX, duel.totalY)} : ${Math.min(duel.totalX, duel.totalY)}.`
        : `Draw at ${duel.totalX} : ${duel.totalY}.`
    } Open the Replay tab with seed <b>${esc(duel.seed)}</b> to step through it again — hash <b>#${duel.hash}</b> must match.</div>` : ''}
    ${logTable(duel, arena.step)}
  </div>`;
  $('#arena-new').onclick = () => {
    stopArena();
    arena.duel = playDuel($('#arena-seed').value.trim() || 'arena-42', pickOf($('#arena-bot-a').value), pickOf($('#arena-bot-b').value));
    arena.step = -1;
    renderArena();
  };
  $('#arena-back').onclick = () => { stopArena(); arena.step = Math.max(-1, arena.step - 1); renderArena(); };
  $('#arena-fwd').onclick = () => { stopArena(); arena.step = Math.min(total - 1, arena.step + 1); renderArena(); };
  $('#arena-finish').onclick = () => { stopArena(); arena.step = total - 1; renderArena(); };
  $('#arena-speed').onchange = (e) => { arena.speed = Number(e.target.value); };
  $('#arena-play').onclick = () => {
    if (arena.timer) { stopArena(); renderArena(); return; }
    if (arena.step >= total - 1) arena.step = -1;
    arena.timer = setInterval(() => {
      arena.step++;
      if (arena.step >= total - 1) stopArena();
      renderArena();
    }, arena.speed);
    renderArena();
  };
}
function stopArena() {
  if (arena.timer) clearInterval(arena.timer);
  arena.timer = null;
}

// ---------------- Replay ----------------
const replay = { duel: null, step: 48 };

function renderReplay() {
  const el = $('#screen-replay');
  if (!replay.duel) replay.duel = playDuel('arena-42', pickOf('marge'), pickOf('taktik'));
  const duel = replay.duel;
  const total = duelSteps(duel).length;
  el.innerHTML = `<div class="card">
    <h2>Replay a finished duel from its seed</h2>
    <div class="controls">
      <div class="field grow"><label>Bot A</label><select id="replay-bot-a">${botOptions(duel.botX.id)}</select></div>
      <div class="field grow"><label>Bot B</label><select id="replay-bot-b">${botOptions(duel.botY.id)}</select></div>
      <div class="field"><label>Seed</label><input type="text" id="replay-seed" value="${esc(duel.seed)}"></div>
      <button class="action" id="replay-load">Load replay</button>
    </div>
    ${seedHashBlock(duel)}
    <p class="muted">Same seed + same bots always rebuilds this exact log — the hash above is the fingerprint.
    Step through every order and read why it was won or lost.</p>
    <div class="controls">
      <button class="ghost" id="replay-back">⏮ Back</button>
      <button class="ghost" id="replay-fwd">Forward ⏭</button>
      <span class="muted">Step ${replay.step + 1} of ${total}</span>
    </div>
    <input type="range" id="replay-slider" min="0" max="${total - 1}" value="${replay.step}" style="margin-top:12px">
    ${stepView(duel, replay.step)}
    ${logTable(duel, replay.step)}
  </div>`;
  $('#replay-load').onclick = () => {
    replay.duel = playDuel($('#replay-seed').value.trim() || 'arena-42', pickOf($('#replay-bot-a').value), pickOf($('#replay-bot-b').value));
    replay.step = 0;
    renderReplay();
  };
  $('#replay-back').onclick = () => { replay.step = Math.max(0, replay.step - 1); renderReplay(); };
  $('#replay-fwd').onclick = () => { replay.step = Math.min(total - 1, replay.step + 1); renderReplay(); };
  $('#replay-slider').oninput = (e) => { replay.step = Number(e.target.value); renderReplay(); };
}

// ---------------- Leaderboard ----------------
const LEAGUE_SEEDS = ['league-1', 'league-2', 'league-3', 'league-4', 'league-5', 'league-6', 'league-7', 'league-8'];

function renderLeaderboard() {
  const picks = BOT_REGISTRY.map((b) => pickOf(b.id));
  const { rows, duels } = runLeaderboard(picks, LEAGUE_SEEDS);
  const body = rows
    .map((row, i) => {
      const def = botById(row.id);
      return `<tr><td><b style="color:${def.color}">${i + 1}. ${def.name}</b> <span class="muted">${row.version}</span><br>
        <span class="muted">${esc(def.tagline)}</span></td>
        <td>${row.played}</td><td>${row.wins}</td><td>${row.draws}</td><td>${row.losses}</td>
        <td><b style="font-size:20px">${row.points}</b></td><td>${row.avgScore.toFixed(1)}</td></tr>`;
    })
    .join('');
  $('#screen-leaderboard').innerHTML = `<div class="card">
    <h2>Leaderboard — round-robin of all built-in bots</h2>
    <p class="muted">Every pair plays both seat orders on ${LEAGUE_SEEDS.length} fixed seeds
    (${duels.length} duels, each duel already swaps seats between halves).
    League points: 3 per win, 1 per draw. Recomputed live by the engine — change a bot and the table moves.</p>
    <table><thead><tr><th>Bot</th><th>Played</th><th>W</th><th>D</th><th>L</th><th>League points</th><th>Avg score / duel</th></tr></thead>
    <tbody>${body}</tbody></table>
  </div>`;
}

// ---------------- Version comparison ----------------
const compare = { family: 'taktik', versionX: 'v1', versionY: 'v2' };
const COMPARE_SEEDS = ['cmp-1', 'cmp-2', 'cmp-3', 'cmp-4', 'cmp-5', 'cmp-6'];

function renderCompare() {
  const opponents = BOT_REGISTRY.filter((b) => b.id !== compare.family).map((b) => pickOf(b.id));
  const result = compareBotVersions(compare.family, compare.versionX, compare.versionY, opponents, COMPARE_SEEDS);
  const def = botById(compare.family);
  const diff = result.totalY - result.totalX;
  const perOpponent = opponents
    .map((opp) => {
      const runs = result.runs.filter((r) => r.opponent.id === opp.id);
      const sumX = runs.reduce((s, r) => s + r.duelX.totalX, 0);
      const sumY = runs.reduce((s, r) => s + r.duelY.totalX, 0);
      const d = sumY - sumX;
      return `<tr><td><b style="color:${botById(opp.id).color}">${botById(opp.id).name}</b> ${opp.version}</td>
        <td>${sumX}</td><td>${sumY}</td>
        <td class="${d > 0 ? 'diff-pos' : d < 0 ? 'diff-neg' : ''}">${d > 0 ? '+' : ''}${d}</td></tr>`;
    })
    .join('');
  const changed = result.changedOrders
    .slice(0, 40)
    .map(
      (c) => `<tr><td>${botById(c.opponentId).name}</td><td>${esc(c.seed)}</td><td>H${c.half} · #${c.index + 1}</td>
        <td>${c.size}u / ceil ${c.ceiling}</td><td>${esc(c.before)}</td><td><b>${esc(c.after)}</b></td></tr>`,
    )
    .join('');
  $('#screen-compare').innerHTML = `<div class="card">
    <h2>Version comparison — did the new version actually get better?</h2>
    <div class="controls">
      <div class="field grow"><label>Bot family</label><select id="cmp-family">${botOptions(compare.family)}</select></div>
      <div class="field grow"><label>Version X (old)</label><select id="cmp-vx">${versionOptions(compare.family, compare.versionX)}</select></div>
      <div class="field grow"><label>Version Y (new)</label><select id="cmp-vy">${versionOptions(compare.family, compare.versionY)}</select></div>
      <button class="action" id="cmp-run">Compare</button>
    </div>
    <p class="muted" style="margin-top:14px">Both versions face the same three opponents
    (${opponents.map((o) => botById(o.id).name).join(', ')}) on the same ${COMPARE_SEEDS.length} seeds
    (${COMPARE_SEEDS.join(', ')}) — identical orders, so every difference is the version change.</p>
    <div class="seedhash">
      <div><div class="k">${def.name} ${compare.versionX} total</div><div class="v">${result.totalX}</div></div>
      <div><div class="k">${def.name} ${compare.versionY} total</div><div class="v">${result.totalY}</div></div>
      <div><div class="k">Difference (Y − X)</div>
        <div class="v ${diff > 0 ? 'diff-pos' : diff < 0 ? 'diff-neg' : ''}">${diff > 0 ? '+' : ''}${diff}</div></div>
      <div><div class="k">Duels won X → Y</div><div class="v">${result.winsX} → ${result.winsY}</div></div>
    </div>
    <table><thead><tr><th>Opponent</th><th>${compare.versionX} score</th><th>${compare.versionY} score</th><th>Diff</th></tr></thead>
    <tbody>${perOpponent}</tbody></table>
    <h2 style="margin-top:24px">Orders where the result changed (${result.changedOrders.length})</h2>
    ${result.changedOrders.length
      ? `<div class="logwrap"><table><thead><tr><th>Opponent</th><th>Seed</th><th>Order</th><th>Size / ceiling</th>
         <th>${compare.versionX}</th><th>${compare.versionY}</th></tr></thead><tbody>${changed}</tbody></table></div>
         ${result.changedOrders.length > 40 ? '<p class="muted">First 40 shown.</p>' : ''}`
      : '<p class="muted">No order changed outcome — the two versions bid identically on these seeds.</p>'}
  </div>`;
  $('#cmp-run').onclick = () => {
    compare.family = $('#cmp-family').value;
    compare.versionX = $('#cmp-vx').value;
    compare.versionY = $('#cmp-vy').value;
    renderCompare();
  };
  $('#cmp-family').onchange = () => {
    compare.family = $('#cmp-family').value;
    compare.versionX = 'v1';
    compare.versionY = 'v2';
    renderCompare();
  };
}

// ---------------- Developer page ----------------
function renderDeveloper() {
  const duel = arena.duel || playDuel('arena-42', pickOf('marge'), pickOf('taktik'));
  $('#screen-developer').innerHTML = `<div class="card">
    <h2>Developer — write your own bot</h2>
    <p>A bot is a JavaScript object with one method. On every order it receives the visible
    state (never the opponent's bid, capacity or score) and returns a whole-number bid, or
    <code>null</code> to pass. A bid is valid only above cost (3/unit), at or below the ceiling,
    with enough capacity left; the lowest valid bid wins and earns bid − cost.</p>
    <pre>// game/src/bots.js — add a factory and register it in BOT_REGISTRY
function makeMyBot(params) {
  return {
    bid(state) {
      // state: { orderIndex, ordersLeft, size, ceiling, cost,
      //          capacity, seat: 'A'|'B', half: 1|2 }
      if (state.size &gt; state.capacity) return null;      // cannot carry it
      if (state.ceiling &lt;= state.cost) return null;       // no valid bid exists
      const margin = state.ordersLeft &lt; 8 ? 1 : params.margin;
      return Math.min(state.ceiling, state.cost + margin);
    },
  };
}
// Register: { id: 'mybot', name: 'MyBot', tagline: '...', color: '#fff',
//             versions: { v1: { label: 'v1', params: { margin: 3 } } },
//             make: (params) =&gt; makeMyBot(params) }
// Keep it deterministic: derive randomness from the seed handed to
// your factory (see Zufall-fix), never Math.random or the clock.</pre>
    <h2 style="margin-top:24px">Duel-log export / import (JSON)</h2>
    <p class="muted">Export the current arena duel (${botById(duel.botX.id).name} vs ${botById(duel.botY.id).name},
    seed <b>${esc(duel.seed)}</b>, hash <b>#${duel.hash}</b>) as a full JSON log, or paste a log below and import it.
    Import replays the duel from its seed and refuses the log unless the hash matches exactly.</p>
    <div class="controls">
      <button class="action" id="dev-export">Export duel log JSON</button>
      <button class="ghost" id="dev-download">Download .json</button>
      <button class="ghost" id="dev-import">Import log from box</button>
      <span id="dev-status"></span>
    </div>
    <textarea id="dev-json" style="margin-top:14px" placeholder="Exported duel log JSON appears here — or paste one to import."></textarea>
  </div>`;
  $('#dev-export').onclick = () => {
    $('#dev-json').value = exportDuelLog(duel);
    $('#dev-status').innerHTML = '<span class="ok">Exported.</span>';
  };
  $('#dev-download').onclick = () => {
    const blob = new Blob([exportDuelLog(duel)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `botarena-duel-${duel.seed}-${duel.hash}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  $('#dev-import').onclick = () => {
    try {
      const imported = importDuelLog($('#dev-json').value);
      replay.duel = imported;
      replay.step = 0;
      arena.duel = imported;
      arena.step = -1;
      $('#dev-status').innerHTML =
        `<span class="ok">Imported and verified — hash #${imported.hash} reproduced from seed ${esc(imported.seed)}. See the Replay tab.</span>`;
    } catch (err) {
      $('#dev-status').innerHTML = `<span class="err">${esc(err.message)}</span>`;
    }
  };
}

// ---------------- Tabs ----------------
const renderers = {
  arena: renderArena,
  replay: renderReplay,
  leaderboard: renderLeaderboard,
  compare: renderCompare,
  developer: renderDeveloper,
};
document.querySelectorAll('#tabs button').forEach((button) => {
  button.onclick = () => {
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b === button));
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === `screen-${button.dataset.screen}`));
    if (button.dataset.screen !== 'arena') stopArena();
    renderers[button.dataset.screen]();
  };
});
renderArena();
