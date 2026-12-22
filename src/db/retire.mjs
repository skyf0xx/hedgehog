// `hedgehog retire <intent-id> --reason "<why>"` retires a finished
// intent: the work was built and later dropped on purpose. The intent keeps
// its tasks, commits, and history; it only leaves the live work lists
// (`status`, `ready`, `next`, `reconcile`), so a later commit that removes
// its files is not credited to its tasks.
//
// The committed source is `.hedgehog/retired/<intent-id>.json`, written
// first and replayed by `hedgehog db rebuild` (rebuild.mjs), the same shape
// as reconcile.mjs's records and worktree.mjs's abandonment records.

import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';

export const RETIRED_DIR = '.hedgehog/retired';

// Tasks of a retired intent never read as live work. Interpolated into
// queries over `tasks`, aliased `t` or referenced by bare column name.
export const NOT_RETIRED_SQL =
  'intent_id NOT IN (SELECT id FROM intents WHERE retired_at IS NOT NULL)';

function retiredFilePath(intentId, retiredDir = RETIRED_DIR) {
  return `${retiredDir}/${intentId.toLowerCase()}.json`;
}

function validateRetired(record, path) {
  if (record === null || typeof record !== 'object') {
    throw new Error(`${path}: retirement record must be a JSON object`);
  }
  const { intent, reason, retired_at: retiredAt } = record;
  if (!intent || typeof intent !== 'string') {
    throw new Error(`${path}: retirement record requires an "intent" id (string)`);
  }
  if (!reason || typeof reason !== 'string') {
    throw new Error(`${path}: retirement "${intent}" requires a "reason" (string)`);
  }
  if (!retiredAt || typeof retiredAt !== 'string') {
    throw new Error(`${path}: retirement "${intent}" requires a "retired_at" timestamp (string)`);
  }
  return { intent, reason, retired_at: retiredAt };
}

// Every *.json in `retiredDir`, validated, as a Map from intent id to its
// record. An absent directory reads as "nothing retired".
export async function loadRetired(retiredDir = RETIRED_DIR) {
  let entries;
  try {
    entries = await readdir(retiredDir);
  } catch {
    return new Map();
  }

  const byIntent = new Map();
  for (const name of entries.filter((n) => n.endsWith('.json')).sort()) {
    const path = `${retiredDir}/${name}`;
    let parsed;
    try {
      parsed = JSON.parse(await readFile(path, 'utf8'));
    } catch (err) {
      throw new Error(`could not read retirement file ${path}: ${err.message}`, { cause: err });
    }
    const record = validateRetired(parsed, path);
    byIntent.set(record.intent, record);
  }
  return byIntent;
}

// Writes one record via temp file + rename, so a crash never leaves a
// half-written file for loadRetired. An intent retires once; a second
// record for the same id is refused.
export async function writeRetiredFile(record, retiredDir = RETIRED_DIR) {
  const path = retiredFilePath(record.intent, retiredDir);
  try {
    await readFile(path, 'utf8');
    throw new Error(`${path} already exists — ${record.intent} is already recorded as retired.`);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }

  await mkdir(retiredDir, { recursive: true });
  const tempPath = `${path}.tmp-${process.pid}`;
  try {
    await writeFile(tempPath, `${JSON.stringify(record, null, 2)}\n`);
    await rename(tempPath, path);
  } catch (err) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw err;
  }
  return path;
}

// Why `intentId` cannot retire, or null when it can: the intent exists,
// has tasks, every task is complete, and it is not retired already.
export function retireRefusal(db, intentId) {
  const intent = db.prepare('SELECT id, retired_at FROM intents WHERE id = ?').get(intentId);
  if (intent === undefined) return { kind: 'unknown', message: `no intent "${intentId}" in the build graph` };
  if (intent.retired_at) return { kind: 'retired', message: `${intentId} is already retired` };

  const tasks = db.prepare('SELECT id, status FROM tasks WHERE intent_id = ?').all(intentId);
  const open = tasks.filter((t) => t.status !== 'complete').map((t) => t.id);
  if (tasks.length === 0 || open.length > 0) {
    return {
      kind: 'unfinished',
      message:
        tasks.length === 0
          ? `${intentId} has no compiled tasks`
          : `${intentId} has unfinished tasks (${open.join(', ')})`,
    };
  }
  return null;
}

export function applyRetirement(db, record) {
  db.prepare('UPDATE intents SET retired_at = ?, retired_reason = ? WHERE id = ?').run(
    record.retired_at,
    record.reason,
    record.intent,
  );
}

// Re-applies the committed records after a rebuild. A record whose intent
// is missing or not complete in the rebuilt graph is reported as orphaned
// and left unapplied: the rebuild finishes rather than aborting on it.
export function replayRetirements(db, retirements) {
  const getIntent = db.prepare('SELECT status FROM intents WHERE id = ?');
  const replayed = [];
  const orphaned = [];
  for (const [intentId, record] of retirements) {
    const intent = getIntent.get(intentId);
    if (intent === undefined || intent.status !== 'complete') {
      orphaned.push(intentId);
      continue;
    }
    applyRetirement(db, record);
    replayed.push({ intentId, reason: record.reason });
  }
  return { replayed, orphaned };
}

export function listRetired(db) {
  return db
    .prepare(
      'SELECT id, retired_at AS retiredAt, retired_reason AS reason FROM intents WHERE retired_at IS NOT NULL ORDER BY retired_at, id',
    )
    .all();
}
