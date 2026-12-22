#!/usr/bin/env node
// Repro: a shared engine skill's `references/` directory lands in a
// consuming project on every host, on `init` and again on `update`.
//
// Shared skills move rarely-needed sections into references/ (see
// AUTHORING-CORES.md "Splitting a large skill"); a host adapter that
// copied only SKILL.md would leave every pointer line dangling.
//
// Run: node repro/shared-skill-references-install.mjs

import { mkdtempSync, readdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOSTS } from '../src/hosts/index.mjs';
import { check, finish, hedgehog, run, REPO_ROOT } from './papercuts-lib.mjs';

console.log('repro: shared-skill-references-install');

const SKILL = 'hedgehog-planning-intake';
const SRC = join(REPO_ROOT, 'src/skills', SKILL, 'references');
const expected = readdirSync(SRC).sort();
const hosts = Object.keys(HOSTS);

const dirs = [];
try {
  check('the engine skill ships a references/ directory', expected.length > 0, { expected: 'at least one file', actual: 'none' });
  for (const host of hosts) {
    const dir = mkdtempSync(join(tmpdir(), 'hedgehog-refs-'));
    dirs.push(dir);
    run('git', ['init', '-q'], dir);
    const init = hedgehog(dir, ['init', `--host=${host}`]);
    check(`init --host=${host} exits 0`, init.status === 0, { expected: 'exit 0', actual: `${init.status}\n${init.all}` });
    const target = join(dir, HOSTS[host].skillsDir, SKILL, 'references');
    const landed = existsSync(target) ? readdirSync(target).sort() : [];
    check(`${host}: every reference file lands on init`, JSON.stringify(landed) === JSON.stringify(expected), {
      expected: expected.join(', '),
      actual: landed.join(', ') || '(missing)',
    });
    if (host === 'claude' || host === 'cursor') {
      rmSync(target, { recursive: true, force: true });
      const update = hedgehog(dir, ['update']);
      check(`${host}: update exits 0`, update.status === 0, { expected: 'exit 0', actual: `${update.status}\n${update.all}` });
      const again = existsSync(target) ? readdirSync(target).sort() : [];
      check(`${host}: update restores every reference file`, JSON.stringify(again) === JSON.stringify(expected), {
        expected: expected.join(', '),
        actual: again.join(', ') || '(missing)',
      });
      const first = expected[0];
      check(`${host}: a landed reference is byte-identical to the source`,
        existsSync(join(target, first)) && readFileSync(join(target, first), 'utf8') === readFileSync(join(SRC, first), 'utf8'),
        { expected: 'identical', actual: 'differs' });
    }
  }
} finally {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
}
finish('shared-skill-references-install');
