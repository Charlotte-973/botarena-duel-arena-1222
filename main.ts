// BotArena hand-in (Node 22, standard library only).
//
// Copies game/ (the static browser app: game/index.html plus its ES
// modules under game/src/, no build step, no network requests) and
// screenshots/ (4 PNGs, live duel first) from beside this file into the
// output directory, then writes dossier.json there with buildDossier
// from make.fun's game library (vendor/makefun-game.ts), unchanged, so
// the gate's byte-for-byte rebuild matches.
//
// Output directory: MAKEFUN_OUTPUT_DIR when set (local runs), else
// /output (the grader's container). Run locally with:
//   MAKEFUN_OUTPUT_DIR=/tmp/botarena-out node main.ts
//
// If vendor/makefun-game.ts is absent (a checkout before the kit's
// vendor library is added), a plain fallback dossier describing the
// same files is written instead so local runs still produce output;
// the submitted entry must include the vendor library.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's caps for this competition: dossier source text capped at
// 160 KiB, at most 4 screenshots of at most 256 KiB, game/ at most 993
// entries and 48 MiB, paths under game/ at most 1000 bytes.
const caps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

const vendorPath = join(here, 'vendor', 'makefun-game.ts');
if (existsSync(vendorPath)) {
  const { buildDossier } = await import('./vendor/makefun-game.ts');
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
} else {
  writeFileSync(join(out, 'dossier.json'), fallbackDossier(out));
  console.error('main.ts: vendor/makefun-game.ts missing — wrote fallback dossier.json (add the kit vendor library before submitting)');
}

function listFiles(root: string, dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) found.push(...listFiles(root, full));
    else found.push(relative(root, full));
  }
  return found;
}

// Local-only stand-in with the same inputs buildDossier reads: the
// game/ source text (capped) and the screenshot inventory.
function fallbackDossier(outputDir: string): string {
  const gameDir = join(outputDir, 'game');
  const files = listFiles(gameDir, gameDir).map((path) => ({
    path,
    bytes: statSync(join(gameDir, path)).size,
  }));
  let text = '';
  for (const file of files) {
    if (/\.(html|js|mjs|css|json|txt|md)$/.test(file.path)) {
      text += `\n--- ${file.path} ---\n` + readFileSync(join(gameDir, file.path), 'utf8');
    }
  }
  const screenshots = readdirSync(join(outputDir, 'screenshots'))
    .filter((name) => !name.startsWith('.'))
    .sort()
    .map((name) => ({ name, bytes: statSync(join(outputDir, 'screenshots', name)).size }));
  return JSON.stringify(
    {
      fallback: true,
      note: 'Written without vendor/makefun-game.ts; the submitted entry uses buildDossier.',
      game_files: files,
      screenshots,
      source_text: text.slice(0, caps.text_max_bytes),
    },
    null,
    2,
  );
}
