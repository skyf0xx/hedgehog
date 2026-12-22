// `hedgehog intent add --extends <module>` compiles an intent against an
// existing module's scope.
//
// Asserts, in order:
//   1. an extension of a module with no intent is refused and writes nothing
//   2. after the base intent finishes, the extension compiles tasks whose
//      scope globs are the base module's, with their own ids and commit
//      subjects, and its first task is claimable
//   3. the base intent keeps its status and its tasks keep theirs
//   4. status shows no core drift, and a rebuild from a deleted graph
//      recompiles the same scopes

import { existsSync } from 'node:fs';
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
id: extends-fixture
layers:
  - id: process
    scope: ["libs/{module}/process/**"]
    verify: "true"
    commit: "feat({module}): process"
  - id: ui
    depends_on: process
    scope: ["apps/web/{module}/**"]
    verify: "true"
    commit: "feat({module}): ui"
`;

function scopes(dir) {
  const db = openGraph(dir);
  try {
    return db
      .prepare("SELECT id, module, scope_globs, commit_message FROM tasks WHERE intent_id = 'uploads-v2' ORDER BY id")
      .all();
  } finally {
    db.close();
  }
}

const dir = makeProject(CORE, { git: true });
try {
  addIntent(dir, 'uploads');
  check('plan exits 0', 0, cli(dir, ['plan']).status);
  commitTaskSubject(dir, 'UPLOADS-PROCESS');
  commitTaskSubject(dir, 'UPLOADS-UI');
  check('rebuild exits 0', 0, rebuildFromScratch(dir).status);
  check('UPLOADS-UI is complete', 'complete', taskStatuses(dir)['UPLOADS-UI']);

  const extend = (id, module) =>
    cli(dir, ['intent', 'add', '--id', id, '--goal', `extend ${module}`, '--outcome', 'works', '--extends', module]);

  // 1. Unknown module.
  const missing = extend('ghost-v2', 'ghost');
  check('extending a module with no intent fails', 1, missing.status);
  checkContains('it names the module', missing.stderr, 'ghost');
  check('no intent file is written', false, existsSync(join(dir, '.hedgehog/intents/ghost-v2.json')));

  // 2. A real extension compiles against the base module.
  check('extending an existing module succeeds', 0, extend('uploads-v2', 'uploads').status);
  const plan = cli(dir, ['plan']);
  check('plan exits 0 with an extension', 0, plan.status);
  check('no core drift is reported', false, plan.stdout.includes('Core drift'));

  const rows = scopes(dir);
  check('two tasks compile', 2, rows.length);
  check('the module is the extended one', ['uploads', 'uploads'], rows.map((r) => r.module));
  check(
    'process scope is the base module scope',
    ['libs/uploads/process/**'],
    JSON.parse(rows.find((r) => r.id === 'UPLOADS-V2-PROCESS').scope_globs),
  );
  check(
    'ui scope is the base module scope',
    ['apps/web/uploads/**'],
    JSON.parse(rows.find((r) => r.id === 'UPLOADS-V2-UI').scope_globs),
  );
  check(
    'commit subjects are unique to the extension',
    ['feat(uploads-v2): process', 'feat(uploads-v2): ui'],
    rows.map((r) => r.commit_message),
  );
  check('the first extension task is ready or planned', true, ['planned', 'ready'].includes(taskStatuses(dir)['UPLOADS-V2-PROCESS']));
  checkContains('it is claimable', cli(dir, ['ready']).stdout, 'UPLOADS-V2-PROCESS');
  const claim = cli(dir, ['claim', 'UPLOADS-V2-PROCESS', '--owner', 'tester']);
  check('claim exits 0', 0, claim.status);
  check('the task is building', 'building', taskStatuses(dir)['UPLOADS-V2-PROCESS']);
  check('its dependent waits', 'planned', taskStatuses(dir)['UPLOADS-V2-UI']);

  // 3. The base intent is untouched.
  {
    const db = openGraph(dir);
    try {
      check('the base intent stays complete', 'complete', db.prepare("SELECT status FROM intents WHERE id = 'uploads'").get().status);
    } finally {
      db.close();
    }
  }
  check('base tasks stay complete', ['complete', 'complete'], [taskStatuses(dir)['UPLOADS-PROCESS'], taskStatuses(dir)['UPLOADS-UI']]);

  // 4. A rebuild recompiles the same scopes.
  check('rebuild exits 0', 0, rebuildFromScratch(dir).status);
  check('the extension recompiles with the same scopes', rows.map((r) => r.scope_globs), scopes(dir).map((r) => r.scope_globs));
  check('the base tasks are complete again after rebuild', 'complete', taskStatuses(dir)['UPLOADS-UI']);
} finally {
  cleanup(dir);
}
