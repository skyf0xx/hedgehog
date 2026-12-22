// `hedgehog retire <intent-id> --reason "<why>"` retires a finished intent.
//
// Asserts, in order:
//   1. an intent with unfinished tasks is refused and nothing is written
//   2. a finished intent retires: the record is written, status/ready/next
//      leave it out, and reconcile proposes nothing for a later removal commit
//   3. the retirement survives `hedgehog db rebuild` from a deleted graph
//   4. a repeat retirement and a missing reason are refused
//   5. the migration adds the columns to a graph at the previous version

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  makeProject,
  addIntent,
  cli,
  openGraph,
  taskStatuses,
  commitTaskSubject,
  rebuildFromScratch,
  cleanup,
  check,
  checkContains,
} from './_lib.mjs';

const CORE = `
id: retire-fixture
layers:
  - id: schema
    scope: ["libs/{module}/schema/**"]
    verify: "true"
    commit: "feat({module}): schema"
  - id: api
    depends_on: schema
    scope: ["apps/api/{module}/**"]
    verify: "true"
    commit: "feat({module}): api"
`;

function git(dir, args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
}

const dir = makeProject(CORE, { git: true });
try {
  addIntent(dir, 'ship');
  addIntent(dir, 'keep');
  check('plan exits 0', 0, cli(dir, ['plan']).status);

  // 1. Unfinished intents are refused.
  const early = cli(dir, ['retire', 'ship', '--reason', 'dropped']);
  check('retiring an unfinished intent fails', 1, early.status);
  checkContains('it points at abandon', early.stderr, 'hedgehog abandon ship');
  check('no record is written', false, existsSync(join(dir, '.hedgehog/retired/ship.json')));

  // Finish SHIP's tasks through their own commits.
  commitTaskSubject(dir, 'SHIP-SCHEMA');
  commitTaskSubject(dir, 'SHIP-API');
  check('rebuild exits 0', 0, rebuildFromScratch(dir).status);
  check('SHIP-API is complete', 'complete', taskStatuses(dir)['SHIP-API']);

  // 2. A finished intent retires.
  const noReason = cli(dir, ['retire', 'ship']);
  check('a missing reason fails', 1, noReason.status);
  const retired = cli(dir, ['retire', 'ship', '--reason', 'feature dropped by the user']);
  check('retire exits 0', 0, retired.status);
  const recordPath = join(dir, '.hedgehog/retired/ship.json');
  check('the record exists', true, existsSync(recordPath));
  const record = JSON.parse(readFileSync(recordPath, 'utf8'));
  check('the record names the intent', 'ship', record.intent);
  check('the record carries the reason', 'feature dropped by the user', record.reason);

  {
    const db = openGraph(dir);
    try {
      const row = db.prepare("SELECT status, retired_reason FROM intents WHERE id = 'ship'").get();
      check('the intent keeps status complete', 'complete', row.status);
      check('the reason is stored on the intent', 'feature dropped by the user', row.retired_reason);
      check('its tasks stay in the graph', 2, db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE intent_id = 'ship'").get().n);
    } finally {
      db.close();
    }
  }

  const status = cli(dir, ['status']);
  checkContains('status names the retired section', status.stdout, 'RETIRED  1');
  checkContains('status still lists the live intent', status.stdout, 'KEEP-SCHEMA');
  check('status counts only live tasks', true, /TASKS {2}2\n/.test(status.stdout));
  check('status READY omits the retired intent', false, /READY[\s\S]*SHIP-/.test(status.stdout.split('RETIRED')[0]));

  // A retired intent's tasks never read as live work, even when one is open.
  {
    const db = openGraph(dir);
    try {
      db.prepare("UPDATE tasks SET status = 'planned' WHERE id = 'SHIP-SCHEMA'").run();
    } finally {
      db.close();
    }
  }
  const ready = cli(dir, ['ready']);
  check('ready exits 0', 0, ready.status);
  check('ready omits the retired intent', false, ready.stdout.includes('SHIP-'));
  checkContains('ready lists the live intent', ready.stdout, 'KEEP-SCHEMA');
  const next = cli(dir, ['next']);
  check('next omits the retired intent', false, next.stdout.includes('SHIP-SCHEMA'));

  // A later commit that removes the retired feature's files is not credited.
  mkdirSync(join(dir, 'libs/ship/schema'), { recursive: true });
  writeFileSync(join(dir, 'libs/ship/schema/gone.txt'), 'removed later\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'chore: remove the ship feature']);
  const reconcile = cli(dir, ['reconcile']);
  check('reconcile exits 0', 0, reconcile.status);
  check('reconcile proposes nothing for the retired intent', false, reconcile.stdout.includes('SHIP-SCHEMA'));

  // 3. The retirement survives a rebuild from a deleted graph.
  check('rebuild after retiring exits 0', 0, rebuildFromScratch(dir).status);
  {
    const db = openGraph(dir);
    try {
      const row = db.prepare("SELECT retired_reason FROM intents WHERE id = 'ship'").get();
      check('the retirement is replayed', 'feature dropped by the user', row.retired_reason);
      check('the live intent is not retired', null, db.prepare("SELECT retired_at FROM intents WHERE id = 'keep'").get().retired_at);
    } finally {
      db.close();
    }
  }

  // 4. A repeat retirement is refused.
  const again = cli(dir, ['retire', 'ship', '--reason', 'again']);
  check('a repeat retirement fails', 1, again.status);
  check('an unknown intent fails', 1, cli(dir, ['retire', 'nope', '--reason', 'x']).status);

  // 5. A graph one version behind gains the columns.
  {
    const db = openGraph(dir);
    try {
      db.exec('ALTER TABLE intents DROP COLUMN retired_at');
      db.exec('ALTER TABLE intents DROP COLUMN retired_reason');
      db.exec('PRAGMA user_version = 4');
    } finally {
      db.close();
    }
  }
  const migrated = cli(dir, ['db', 'migrate']);
  check('migrate exits 0', 0, migrated.status);
  {
    const db = openGraph(dir);
    try {
      const cols = db.prepare('PRAGMA table_info(intents)').all().map((c) => c.name);
      check('migration adds retired_at', true, cols.includes('retired_at'));
      check('migration adds retired_reason', true, cols.includes('retired_reason'));
    } finally {
      db.close();
    }
  }
} finally {
  cleanup(dir);
}
