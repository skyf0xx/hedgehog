#!/usr/bin/env node
// Checks src/skills/game-libraries/SKILL.md against npm: every package it
// names still exists, is not deprecated, has an allowed license, and had a
// release in the last three years; and its Three.js add-ons install beside the
// newest three. Exits 1 when the list needs a decision. The
// game-libraries-update skill says what to do with each result.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const SKILL = new URL('../src/skills/game-libraries/SKILL.md', import.meta.url);
const LICENSES = new Set(['MIT', 'ISC', 'Zlib', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'CC0-1.0', 'MIT OR Apache-2.0']);
const STALE_YEARS = 3;
// Small and finished: an old release is not a warning sign.
const SETTLED = new Set(['howler', 'wavefunctioncollapse']);

// Package names are the backticked names in table rows, without GitHub paths and calls.
const names = new Set();
for (const line of readFileSync(SKILL, 'utf8').split('\n')) {
  if (!line.startsWith('|')) continue;
  for (const [, name] of line.matchAll(/`([^`]+)`/g)) {
    if (/^(@[a-z0-9-]+\/)?[a-z0-9][a-z0-9.-]*$/.test(name)) names.add(name);
  }
}

const problems = [];
const info = new Map();
const list = [...names].sort();
async function inspect(name) {
  try {
    const { stdout } = await run('npm', ['view', name, 'version', 'license', 'deprecated', 'time.modified', 'peerDependencies', '--json']);
    const d = JSON.parse(stdout);
    info.set(name, d);
    if (d.deprecated) problems.push(`${name}: deprecated (${d.deprecated})`);
    if (!LICENSES.has(d.license)) problems.push(`${name}: license is ${d.license ?? 'not stated'}`);
    const years = (Date.now() - Date.parse(d['time.modified'])) / 31_557_600_000;
    if (years > STALE_YEARS && !SETTLED.has(name)) problems.push(`${name}: no release for ${years.toFixed(1)} years`);
  } catch (e) {
    problems.push(`${name}: npm does not return it (${String(e.stderr ?? e.message).split('\n')[0].slice(0, 120)})`);
  }
}
const queue = [...list];
await Promise.all(Array.from({ length: 8 }, async () => {
  while (queue.length) await inspect(queue.shift());
}));

const addons = list.filter((n) => info.get(n)?.peerDependencies?.three && !n.startsWith('@react-three/'));
const dir = mkdtempSync(join(tmpdir(), 'game-libraries-'));
try {
  await run('npm', ['install', '--dry-run', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', dir, 'three@latest', ...addons]);
} catch (e) {
  const why = String(e.stderr).split('\n').filter((l) => /peer three|Found: three/.test(l)).map((l) => l.replace(/^npm (error|ERR!)\s*/, '')).join('; ');
  problems.push(`three add-ons do not install beside three@latest: ${why || 'see npm install --dry-run'}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

for (const n of list) if (info.has(n)) console.log(`  ${n.padEnd(42)} ${String(info.get(n).version).padEnd(12)} ${info.get(n)['time.modified'].slice(0, 10)}  ${info.get(n).license}`);
console.log(`\n${list.length} packages; ${addons.length} add-ons tried beside three ${info.get('three')?.version}`);
if (problems.length) {
  console.log(`\n${problems.length} to decide:`);
  for (const p of problems) console.log(`  ✗ ${p}`);
  process.exitCode = 1;
} else console.log('ok: nothing to decide');
