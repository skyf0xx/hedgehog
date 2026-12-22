#!/usr/bin/env node
// Hedgehog installer. Copies the agents/skills payload and root templates
// into the current repo, so the discipline travels with the project.
//
// Usage:
//   npx @skyf0xx/hedgehog init                        install; planner picks the core at intake
//   npx @skyf0xx/hedgehog init --ts-full-stack-app     scaffold the full-stack-app core now
//   npx @skyf0xx/hedgehog init --pwa-app               scaffold the pwa-app core now
//   npx @skyf0xx/hedgehog init --landing-page          scaffold the landing-page core now
//   npx @skyf0xx/hedgehog init --copywriting           install the copywriting core now
//   npx @skyf0xx/hedgehog init --deepseek-harness      install the deepseek-harness core now
//   npx @skyf0xx/hedgehog init --cursor                install for Cursor (default: Claude Code)
//   npx @skyf0xx/hedgehog init --all-hosts             install for every supported coding agent
//   npx @skyf0xx/hedgehog init --force                 overwrite files that already exist
//   npx @skyf0xx/hedgehog update                       refresh the installed agents + skills
//   npx @skyf0xx/hedgehog --help

import { cp, mkdir, readdir, stat, rm, readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { dbInit, DB_PATH, dbAbsPath, openDb, openDbAt, exists } from '../src/db/init.mjs';
import { loadCore, lintCore, isModuleAxis, matchesGlob } from '../src/db/core.mjs';
import { planTasks, CORE_INTENT_ID } from '../src/db/plan.mjs';
import { addIntent, INTENTS_DIR, intentFilePath } from '../src/db/intent.mjs';
import {
  nextTask,
  formatNext,
  formatPacket,
  stalledTasks,
  taskPacket,
  taskStatusLine,
  BLOCKED_REASON_LABELS,
} from '../src/db/next.mjs';
import { verifyTask } from '../src/db/verify.mjs';
import {
  claimTasks,
  claimTask,
  releaseTask,
  renewLease,
  retryTask,
  reopenTask,
  reapExpiredLeases,
} from '../src/db/claim.mjs';
import { readyTasks, formatReady } from '../src/db/ready.mjs';
import {
  graphStatus,
  graphWorktreeStatus,
  formatStatus,
  inFlightTasks,
  formatBrief,
} from '../src/db/status.mjs';
import { boundaryState, formatBoundary, formatPosition, formatHandoff } from '../src/db/boundary.mjs';
import { GRAPH_PIDFILE_PATH } from '../src/db/engineState.mjs';
import { commitGateStatus, formatCommitGate } from '../src/db/gate.mjs';
import { detectDrift, recompileTasks, formatRecompile } from '../src/db/drift.mjs';
import {
  coreMissingRequirements,
  missingBinaries,
  formatMissingRequirements,
} from '../src/db/requires.mjs';
import { whyPath, formatWhy } from '../src/db/why.mjs';
import {
  addFriction,
  listFriction,
  resolveFriction,
  syncFrictionRecords,
  carryFrictionRecords,
} from '../src/db/friction.mjs';
import { addDebt, listDebt, resolveDebt } from '../src/db/debt.mjs';
import { addDecision, listDecisions } from '../src/db/decision.mjs';
import {
  shouldPromptForStar,
  recordStarAnswer,
  formatStarPrompt,
  shouldPromptForShowcase,
  recordShowcaseAnswer,
  formatShowcasePrompt,
  postShowcase,
  REPO_URL,
  SHOWCASE_REPO_URL,
} from '../src/db/community.mjs';
import { rebuildDb } from '../src/db/rebuild.mjs';
import {
  eligibleIntents,
  hasWorktree,
  createWorktree,
  hedgehogWorktrees,
  branchName,
  intentReadyToMerge,
  mergeBranch,
  removeWorktree,
  intentFileCommitted,
  onHedgehogBranch,
  writeAbandonedFile,
  applyAbandonment,
  loadAbandoned,
  ABANDONED_DIR,
} from '../src/db/worktree.mjs';
import {
  RETIRED_DIR,
  writeRetiredFile,
  retireRefusal,
  applyRetirement,
} from '../src/db/retire.mjs';
import { loadOverrides, addOverride, orphanedOverrides, OVERRIDES_DIR } from '../src/db/overrides.mjs';
import {
  gatherEvidence,
  formatEvidence,
  evidenceForTask,
  confirmReconciliation,
  loadReconciliations,
  orphanedReconciliations,
  formatReconciliations,
  RECONCILED_DIR,
} from '../src/db/reconcile.mjs';
import { NOOP_DIR, loadNoopRecords } from '../src/db/noop.mjs';
import { writeReopenedRecords, clearReopenedRecord, REOPENED_DIR } from '../src/db/reopened.mjs';
import { runFastpath, loadFastpaths, orphanedFastpathTasks, FASTPATH_DIR } from '../src/db/fastpath.mjs';
import { HOSTS, HOST_FLAGS, DEFAULT_HOST, availableHosts } from '../src/hosts/index.mjs';
import { recordHosts, installedHosts } from '../src/hosts/installed.mjs';
import {
  wrapSection,
  stripPhaseBlocks,
  hasCoreSection,
  appendCoreSection,
} from '../src/hosts/claude-md-merge.mjs';
import {
  recordVersion,
  checkForUpdate,
  checkBinaryStaleness,
  installedVersion,
} from '../src/hosts/version.mjs';
import { loadRegistry, resolveCore } from '../src/registry/index.mjs';
import { fetchCore, cachedCore, cachedVersions, cachedEngine } from '../src/registry/fetch.mjs';
import { recordCore, installedCore, ADOPTED_CORE_NAME } from '../src/registry/installed.mjs';

const AUTHORED_CORE_PATH = '.hedgehog/core.yaml';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(__dirname, '..');

// A core whose registry entry declares `install_root: "scratch"` never
// installs into the directory it was invoked from: every draft it produces
// is ephemeral, and only the finished piece reaches the user's real
// project, copied out by the core's own entry skill. The CLI enforces it
// rather than trusting every caller to cd into a scratch directory first,
// so it has to run before DEST_ROOT — or anything else computed from
// `process.cwd()` — is read. The decision comes from the registry because
// it is made before any core package is fetched; only `init` reads it, so
// no other command depends on the registry loading.
const ORIGDIR = process.cwd();
if (process.argv[2] === 'init') {
  const named = await namedCore(process.argv.slice(3));
  const entry = named ? await resolveCore(named) : null;
  if (entry?.install_root === 'scratch') {
    const scratch = await mkdtemp(join(tmpdir(), `hedgehog-${entry.name}-`));
    process.chdir(scratch);
    // No ANSI helpers yet — `dim` etc. are defined further down, after
    // DEST_ROOT, and this has to run before DEST_ROOT is computed.
    console.log(`  (${entry.name} installs to a scratch directory, never here — using ${scratch})`);
  }
}
const DEST_ROOT = process.cwd();

// The version of the payload this CLI carries — what `init` and
// `update` stamp into the project they write to.
const PKG_VERSION = JSON.parse(
  await readFile(join(PKG_ROOT, 'package.json'), 'utf8'),
).version;

// One install flag per core that has one, named for what a user is asking
// to build rather than for the package that ships it — the two diverge
// deliberately so the CLI's public surface stays stable while cores are
// renamed or added underneath it. Derived from src/registry/cores.json,
// which owns the core → package → flag table: adding a core means adding
// one entry there and nothing here. A core with no flag (`authored`, `adopted`) is
// absent from this map on purpose; it is chosen during planning, never
// off a fixed list at install time.
async function coreFlags() {
  return Object.fromEntries(
    (await loadRegistry()).filter((c) => c.flag).map((c) => [c.flag, c.name]),
  );
}

// ── tiny ANSI helpers (no deps) ─────────────────────────────────────────
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = (s) => paint('1', s);
const green = (s) => paint('32', s);
const yellow = (s) => paint('33', s);
const red = (s) => paint('31', s);
const dim = (s) => paint('2', s);

// npm strips files literally named `.gitignore` from published tarballs,
// even when the containing directory is listed in `files`. Stored under
// this name in the package, renamed back on copy.
const DOTFILE_RENAMES = { 'gitignore.template': '.gitignore' };

// Build artifacts that must never be copied into a consuming project,
// even if a future publish accidentally includes them: the full-stack-app
// core documents that `node_modules` is regenerated by `pnpm
// install` in step 4, not shipped, and a platform-specific `node_modules`
// snapshot from the publisher's machine can be stale or broken for
// everyone else (e.g. a dangling optional-dependency symlink).
const SKIP_DIR_NAMES = new Set(['node_modules', '.nx', 'dist', '.next', 'out-tsc']);

// Every core the registry lists is a valid --core value.
async function availableCores() {
  return (await loadRegistry()).map((c) => c.name).sort();
}

// The core named on the command line, or null when none was — which is
// the deferred install, where planner picks the core at planning intake.
// `--core <name>`, `--core=<name>` and a core's own shorthand flag all
// name one; the value is returned as written and resolved by the caller,
// so an unknown name reports itself rather than being read as "none".
async function namedCore(args) {
  const flags = await coreFlags();
  const shorthand = args.find((a) => a in flags);
  if (shorthand) return flags[shorthand];

  const eq = args.find((a) => a.startsWith('--core='));
  if (eq) return eq.slice('--core='.length);

  const at = args.indexOf('--core');
  if (at !== -1) return args[at + 1] ?? '';

  return null;
}

// ── the payload: what gets copied, and to where under the target repo ───
// `dir` entries copy a whole tree; `file` entries copy a single file and
// may rename (templates lose their src/templates/ prefix at the root);
// `merge` entries concatenate a shared shell with a core-specific include
// at {{CORE_SECTION}} (see CLAUDE.md template plumbing below).
// A core's own agents and skills install only for the core the project
// chose; `planner` runs core selection from `hedgehog cores list`, which
// reads the registry rather than whatever is installed on disk.
//
// `core` is `null` on a deferred install (plain `init`, no explicit
// flag): the payload is the shared agents/skills/build-graph only, with
// which core applies left for `planner` to decide. `bootstrap` runs
// `hedgehog core install` for whichever core `planner` picks, which lands
// the same corePayload and fills the instructions file's section. An explicit flag
// (`--ts-full-stack-app`, `--pwa-app`, `--landing-page`) is a confirmed choice, so it
// scaffolds that workspace immediately, at install time.
//
// A core is passed in as `{ manifest, root }` from fetchCore — the parsed
// hedgehog-core.yaml and the directory that package extracted to. Its
// entries carry `root`, so they resolve against the package rather than
// against this one; every other entry is engine payload and resolves
// against PKG_ROOT.
//
// `hostOnly` plans just the parts that differ per host — used when a
// second host is added to a project whose shared payload (the vendored
// shelves, the core workspace) is already on disk.
function plan(core, host = DEFAULT_HOST, { hostOnly = false } = {}) {
  const h = HOSTS[host];
  const perHost = [
    { type: 'dir', from: 'src/agents', to: h.agentsDir, emit: h.emitAgent },
    { type: 'dir', from: 'src/skills', to: h.skillsDir },
    // Whatever else this host needs to find the payload — its own rules
    // file, extension manifest, or routing doc. Empty for a host that
    // auto-loads its bootstrap file and registers agents from disk.
    ...withCore(h.extraEntries ?? [], core),
  ];

  // Host-independent: one copy per project however many hosts read it.
  const shared = hostOnly
    ? []
    : [
        // The vendored BMAD-METHOD planning shelf that
        // hedgehog-planning-intake runs — referenced by repo-root-relative
        // path (vendor-skills/BMAD/...), so it lands there rather than under
        // a host's own directory.
        { type: 'dir', from: 'vendor-skills/BMAD', to: 'vendor-skills/BMAD' },
      ];

  const base = [...perHost, ...shared];

  if (core === null) {
    return [
      ...base,
      // The shell with its {{CORE_SECTION}} placeholder left unfilled —
      // `hedgehog core install` fills it in for the core planner
      // actually picked. {{HOST_DISPATCH}} is filled now:
      // which host this is doesn't depend on the core.
      {
        type: 'merge',
        shell: 'src/templates/CLAUDE.md',
        dispatch: `src/hosts/${host}/DISPATCH.md`,
        to: h.bootstrapFile,
      },
    ];
  }

  return [
    ...base,
    ...corePayload(core, h, { hostOnly }),
    {
      type: 'merge',
      shell: 'src/templates/CLAUDE.md',
      // The core's own CLAUDE.md section, read from the package it ships
      // in rather than from the engine.
      include: core.manifest.template,
      includeRoot: core.root,
      dispatch: `src/hosts/${host}/DISPATCH.md`,
      to: h.bootstrapFile,
    },
  ];
}

// What a core package contributes to a project: the agents and skills it
// names, the shelves it vendors, and — for a core that scaffolds one —
// its pre-built workspace at repo root.
//
// The manifest names each agent and skill individually rather than
// shipping a directory to copy wholesale, so only the pieces this core
// declares land: a project on one core never picks up another's toolset.
function corePayload(core, h, { hostOnly = false } = {}) {
  const { manifest, root } = core;

  const perHost = [
    ...manifest.agents.map((name) => ({
      type: 'file',
      root,
      from: `agents/${name}.md`,
      to: `${h.agentsDir}/${name}.md`,
      emit: h.emitAgent,
    })),
    ...manifest.skills.map((name) => ({
      type: 'dir',
      root,
      from: `skills/${name}`,
      to: `${h.skillsDir}/${name}`,
    })),
  ];

  if (hostOnly) return perHost;

  return [
    ...perHost,
    // Vendored shelves this core's agents load, referenced by
    // repo-root-relative path the same way the engine's own are.
    ...manifest.vendor_skills.map((name) => ({
      type: 'dir',
      root,
      from: `vendor-skills/${name}`,
      to: `vendor-skills/${name}`,
    })),
    // The pre-built, pre-verified workspace for this core — everything a
    // fresh project of that shape needs at repo root (lands the root
    // package.json too, so there's no separate placeholder for it). The
    // relevant bootstrap-core skill verifies this on first run rather
    // than generating it live. A core that scaffolds nothing (its
    // workspace is designed during planning) declares no `workspace`.
    ...(manifest.workspace ? [{ type: 'dir', root, from: manifest.workspace, to: '.' }] : []),
  ];
}

// The parts of a core's workspace the core owns rather than the project
// (`workspace_managed` in its manifest, e.g. its tools and core.yaml).
// `update` replaces these so a core release reaches projects already built
// on it; the rest of the workspace became the project's at install.
async function managedWorkspace(core) {
  if (!core?.manifest.workspace) return [];
  const entries = [];
  for (const p of core.manifest.workspace_managed ?? []) {
    const from = join(core.manifest.workspace, p);
    const st = await stat(join(core.root, from)).catch(() => null);
    if (!st) continue;
    entries.push({ type: st.isDirectory() ? 'dir' : 'file', root: core.root, from, to: p });
  }
  return entries;
}

// The subset of plan() that's the discipline's payload rather than
// project-specific or write-once content: `update` re-copies exactly
// this, always overwriting, since a consuming project's installed agents
// and skills are supposed to match upstream verbatim. That payload is
// the engine's shared agents and skills plus the installed core's own —
// both are upstream content a project is meant to hold verbatim, and a
// core release ships fixes to its agents and skills the same way the
// engine does.
//
// The bootstrap file carries project-filled content, the build graph and
// core workspace are verified once by their own init/bootstrap-core
// steps, and vendored shelves are re-vendored only deliberately (a manual
// re-vendor, per each shelf's ATTRIBUTION.md) — none of those belong in
// an update, so a core's `workspace` and `vendor_skills` are left alone
// here while its agents and skills are refreshed. The one exception is the
// part of the workspace the core declares it owns (`managedWorkspace`),
// which `update` replaces once, outside this per-host plan.
// The bootstrap file is excluded here on purpose: `hedgehog shed` (and
// writePlannedFile's own self-heal) is the only thing allowed to remove
// content from it, and an update pass that also touched it would race
// that removal against whatever bootstrap-only content a fresh shell
// still carries.
function updatePlan(host = DEFAULT_HOST, core = null) {
  const h = HOSTS[host];
  return [
    { type: 'dir', from: 'src/agents', to: h.agentsDir, emit: h.emitAgent },
    { type: 'dir', from: 'src/skills', to: h.skillsDir },
    ...(core ? corePayload(core, h, { hostOnly: true }) : []),
    // Derived from the agents and skills above — an agent added, renamed,
    // or redescribed upstream has to be reflected in the index that
    // points at it, so it is regenerated alongside them.
    ...withCore((h.extraEntries ?? []).filter((e) => e.type === 'generated'), core),
  ];
}

// A generated entry indexes the installed core's agents and skills as
// well as the engine's, so it carries that core to its generator.
function withCore(entries, core) {
  return entries.map((e) => (e.type === 'generated' ? { ...e, core } : e));
}

// Printed by every command that writes to the build graph, before it
// writes. DB_PATH is relative (`.hedgehog/hedgehog.db`), so which
// database a command actually opens depends entirely on the directory it
// was run from — a recovery command run one directory up silently opens
// (or creates) a different database, matches nothing, and reports
// success. Naming the absolute path on every write makes that visible in
// the output instead of only in the outcome.
function printDbTarget() {
  console.log(`  ${dim('db')}      ${dbAbsPath()}`);
}

// Runs once at the top of every command that needs the build graph. A
// fresh clone has no `.hedgehog/hedgehog.db` (it's a derived artifact,
// not committed) but does have `.hedgehog/intents/*.json` — the committed
// source of truth — so this reconstructs the DB automatically instead of
// making every such command fail with "no build graph" on a repo that
// only just lost the file it never should have needed committed. If
// there's nothing to rebuild from either (a genuinely fresh project, no
// intents yet), this no-ops and leaves the DB missing — the caller's own
// existing "No build graph found" guard still fires for that case.
// `log` exists for the one caller whose stdout is a machine-consumable
// payload (`hedgehog boundary`): the rebuild notice is commentary, and
// commentary on stdout would corrupt a block meant to be captured or
// piped. Every other command leaves it at the default.
async function ensureDb({ log = console.log } = {}) {
  if (await exists(DB_PATH)) return;

  let intentFiles = [];
  try {
    intentFiles = (await readdir(INTENTS_DIR)).filter((name) => name.endsWith('.json'));
  } catch {
    // .hedgehog/intents/ doesn't exist yet — nothing to rebuild from.
  }
  if (intentFiles.length === 0) return;

  const corePath = await resolveCorePath();
  if (!corePath) return;

  await dbInit(DB_PATH);
  const db = openDb();
  let result;
  try {
    result = await rebuildDb(db, { corePath });
  } finally {
    db.close();
  }
  log(
    `${dim('DB missing — rebuilt from')} ${bold(INTENTS_DIR)}${dim(':')} ${dim(`${result.intentsReplayed} intent(s) replayed, ${result.tasksMarkedComplete} task(s) marked complete`)}\n`,
  );
  warnRebuildDrift(result, corePath);
}

// A rebuild re-derives every task from the current core.yaml and the
// committed intents. Nothing else is committed — a task row someone
// patched by hand has no source to replay from — so say plainly what a
// rebuild can and cannot carry, and surface any task that ends up
// disagreeing with core.yaml.
function warnRebuildDrift({ drift }, corePath) {
  if (!drift || drift.length === 0) return;
  console.log(
    `${yellow(bold('Core drift after rebuild.'))} ${drift.length} task(s) do not match ${bold(corePath)}.\n` +
      `A rebuild replays ${bold(INTENTS_DIR)} and re-derives tasks from core.yaml; task rows\n` +
      'edited by hand have no committed source and are not replayed. Run\n' +
      `${bold('hedgehog status')} for the divergence, ${bold('hedgehog plan --recompile')} to reconcile.\n`,
  );
}

// A rebuild replays debt and decision notes from `.hedgehog/notes/` and
// friction from `.hedgehog/friction/`, re-attaching each by task id. A
// note whose task is no longer in the recompiled graph — its intent file
// was renamed, deleted, or its layer sequence changed — has nowhere to
// re-attach. Friction is kept unattached (its task_id is nullable; its
// record keeps the task, so it re-attaches if the task returns); debt and
// decision notes are not replayed, so all three are printed with their
// text rather than disappearing into a count.
function warnOrphanedNotes({ orphanedNotes }) {
  if (!orphanedNotes || orphanedNotes.length === 0) return;
  console.log(
    `${yellow(bold('Notes without a task after rebuild.'))} ${orphanedNotes.length} note(s) referenced a\n` +
      'task the recompiled graph no longer holds. Friction notes were kept unattached;\n' +
      'debt and decision notes could not be, so they are reproduced here:\n',
  );
  for (const note of orphanedNotes) {
    console.log(`  ${dim(note.kind)}  ${bold(note.taskId)}  ${note.note}`);
  }
  console.log('');
}

const PHASE_NAME = 'bootstrap-only';

// Engine-generic conditions for "this project's build graph is past
// bootstrap" — never core-specific facts like nx.json or
// astro.config.mjs, which the engine has no business knowing about. Both
// must hold: a build graph exists, and at least one task has been
// compiled into it. The bootstrap file's own {{PROJECT_SUMMARY}}
// placeholder is the third condition (see summaryUnfilled) but is
// checked per-file, since a multi-host project can have several
// bootstrap files to test.
async function graphPastBootstrap() {
  if (!(await exists(DB_PATH))) return false;
  const db = openDb();
  try {
    return db.prepare('SELECT 1 FROM tasks LIMIT 1').get() !== undefined;
  } finally {
    db.close();
  }
}

// The shell's placeholder carries its own instructions inside the braces
// (`{{PROJECT_SUMMARY — 2–4 sentences…}}`), so the match is on the prefix.
// Bootstrap-only blocks are excluded because the shell's first-message
// block names the placeholder in prose, and that block is exactly what
// shedding removes.
function summaryUnfilled(bootstrapContent) {
  return stripPhaseBlocks(bootstrapContent, PHASE_NAME).includes('{{PROJECT_SUMMARY');
}

async function canShed(bootstrapContent) {
  if (!(await graphPastBootstrap())) return false;
  return !summaryUnfilled(bootstrapContent);
}

// `hedgehog shed` — strips bootstrap-only content from every host
// bootstrap file actually on disk, once the project has provably moved
// past bootstrap. Guard conditions are engine-generic only (see
// graphPastBootstrap/canShed above); this command names which one failed
// rather than a single generic refusal, in the style of `hedgehog
// boundary`.
async function shedCommand() {
  if (!(await exists(DB_PATH))) {
    console.error(
      `${red('No build graph found.')} ${bold(dbAbsPath())} does not exist — run ${bold('hedgehog init')} or ${bold('hedgehog db init')} first.\n`,
    );
    process.exitCode = 1;
    return;
  }
  if (!(await graphPastBootstrap())) {
    console.error(
      `${red('No task has been compiled into the build graph yet.')} Run ${bold('hedgehog plan')} first.\n`,
    );
    process.exitCode = 1;
    return;
  }

  const hosts = await installedHosts(DEST_ROOT);
  const bootstrapFiles = [
    ...new Set(hosts.map((name) => HOSTS[name].bootstrapFile).filter(Boolean)),
  ];

  const present = [];
  for (const rel of bootstrapFiles) {
    const abs = join(DEST_ROOT, rel);
    if (await exists(abs)) present.push({ rel, abs });
  }
  if (present.length === 0) {
    console.error(`${red('No bootstrap file found.')} Expected one of: ${bootstrapFiles.join(', ')}\n`);
    process.exitCode = 1;
    return;
  }

  const unfilled = [];
  for (const { rel, abs } of present) {
    const content = await readFile(abs, 'utf8');
    if (summaryUnfilled(content)) unfilled.push(rel);
  }
  if (unfilled.length > 0) {
    console.error(
      `${red('{{PROJECT_SUMMARY}} is still unfilled in:')} ${unfilled.join(', ')} — nothing has been built yet.\n`,
    );
    process.exitCode = 1;
    return;
  }

  let anyStripped = false;
  for (const { rel, abs } of present) {
    const before = await readFile(abs, 'utf8');
    const after = stripPhaseBlocks(before, PHASE_NAME);
    if (after === before) continue;
    anyStripped = true;
    await writeFile(abs, after);
    const beforeBytes = Buffer.byteLength(before, 'utf8').toLocaleString('en-US');
    const afterBytes = Buffer.byteLength(after, 'utf8').toLocaleString('en-US');
    console.log(`${rel}  ${beforeBytes} → ${afterBytes} B`);
  }
  if (!anyStripped) {
    console.log('nothing to shed');
  }
}

// Writes one planned file to disk — a straight copy, or for a `merge`
// entry, the shell template with {{CORE_SECTION}} replaced by the
// chosen core's include.
async function writePlannedFile(f) {
  await mkdir(dirname(f.dest), { recursive: true });
  if (f.merge) {
    // A re-run (e.g. `init --core <name> --force`, installing a core
    // after a deferred coreless init) must not clobber a destination
    // `planner` already filled in: {{PROJECT_NAME}}/{{PROJECT_SUMMARY}}
    // are filled once, by hand or by `planner`, and never touched again.
    // Starting from the existing file instead of the pristine shell
    // whenever those are filled preserves that — whether the core section
    // is still the {{CORE_SECTION}} placeholder or an already-filled,
    // marked section that the new core's content replaces in place. The
    // shell is the base only for a destination that doesn't exist yet, or
    // one still holding the raw, unfilled template.
    let out = null;
    if (await exists(f.dest)) {
      const existing = await readFile(f.dest, 'utf8');
      if (!existing.includes('{{PROJECT_NAME}}') && hasCoreSection(existing)) {
        out = existing;
      } else if (!existing.includes('{{PROJECT_NAME}}') && !f.merge.include) {
        // Brownfield: hand-written content that predates Hedgehog, with
        // no shell markers at all, on the coreless deferred path (no
        // `include` — there's no core section yet to fill in). Nothing
        // to merge in here; the file is untouched until `hedgehog core
        // install` appends the core section via appendCoreSection
        // (src/hosts/claude-md-merge.mjs). Overwriting it with the
        // greenfield shell, or even just filling {{HOST_DISPATCH}} into
        // it, would assert a fresh-install shape onto a repo that isn't
        // new.
        return;
      }
    }
    if (out === null) out = await readFile(join(PKG_ROOT, f.merge.shell), 'utf8');
    // A deferred install has no core yet, so {{CORE_SECTION}} stays put
    // for `hedgehog core install` to fill in. The host
    // is always known at install time, so {{HOST_DISPATCH}} never is.
    if (f.merge.include) {
      const section = await readFile(
        join(f.merge.includeRoot ?? PKG_ROOT, f.merge.include),
        'utf8',
      );
      // Wrapped in the same markers appendCoreSection uses on a
      // brownfield CLAUDE.md with no {{CORE_SECTION}} placeholder to
      // substitute into — see src/hosts/claude-md-merge.mjs. Keeping
      // both paths' output mutually recognizable is what lets
      // hasCoreSection/appendCoreSection treat a template-filled file
      // and an appended one the same way on a later re-run.
      out = out.includes('{{CORE_SECTION}}')
        ? out.replaceAll('{{CORE_SECTION}}', wrapSection(section))
        : appendCoreSection(out, section);
    }
    const dispatch = await readFile(join(PKG_ROOT, f.merge.dispatch), 'utf8');
    out = out.replaceAll('{{HOST_DISPATCH}}', dispatch.trimEnd());
    // Self-heal: a project past bootstrap that re-runs `init --force`
    // leaves this write with no bootstrap-only content, whether or not
    // `hedgehog shed` ever ran.
    if (await canShed(out)) out = stripPhaseBlocks(out, PHASE_NAME);
    await writeFile(f.dest, out);
    return;
  }
  // Rendered from the payload rather than copied from it — the routing
  // doc's tables are built from the agents' and skills' own frontmatter.
  if (f.generate) {
    await writeFile(
      f.dest,
      await f.generate({ pkgRoot: PKG_ROOT, projectRoot: DEST_ROOT, core: f.core ?? null }),
    );
    return;
  }
  // A host whose format differs from the canonical one rewrites the file
  // on the way in. Hosts that read the canonical format have no emitter,
  // so their payload is copied verbatim.
  if (f.emit) {
    await writeFile(f.dest, f.emit(await readFile(f.src, 'utf8'), { src: f.src }));
    return;
  }
  await cp(f.src, f.dest);
}

// Every destination file this plan would write, resolved absolute.
async function plannedFiles(entry) {
  if (entry.type === 'merge') {
    return [{ dest: join(DEST_ROOT, entry.to), merge: entry }];
  }
  if (entry.type === 'generated') {
    return [{ dest: join(DEST_ROOT, entry.to), generate: entry.generate, core: entry.core ?? null }];
  }
  // `root` names the package an entry's sources come from — a fetched
  // core's extraction directory. Engine payload carries none and resolves
  // against this package.
  const src = join(entry.root ?? PKG_ROOT, entry.from);
  if (entry.type === 'file') {
    return [{ src, dest: join(DEST_ROOT, entry.to), emit: entry.emit }];
  }
  const out = [];
  async function walk(rel) {
    const abs = join(src, rel);
    const st = await stat(abs);
    if (st.isDirectory()) {
      for (const name of await readdir(abs)) {
        if (SKIP_DIR_NAMES.has(name)) continue;
        await walk(join(rel, name));
      }
    } else {
      const renamed = DOTFILE_RENAMES[rel] ?? rel;
      out.push({ src: abs, dest: join(DEST_ROOT, entry.to, renamed), emit: entry.emit });
    }
  }
  await walk('.');
  return out;
}

async function help() {
  const cores = await availableCores();
  const registry = await loadRegistry();
  const flagLines = registry
    .filter((c) => c.flag)
    .map((c) => {
      const what =
        c.install_root === 'scratch'
          ? `install the ${c.name} core in a scratch directory`
          : `scaffold the ${c.name} core now`;
      return `  ${`npx @skyf0xx/hedgehog init ${c.flag}`.padEnd(46)}  ${what}`;
    })
    .join('\n');
  const scratchCores = registry.filter((c) => c.install_root === 'scratch');
  const refuses = scratchCores
    .map((c) => `${c.name} (use init ${c.flag ?? `--core ${c.name}`})`)
    .join(', ');
  console.log(`
${bold('Hedgehog installer')}

Copies the Hedgehog agents and skills into your coding agent's own
directory, drops that agent's instructions file, an AGENTS.md index, and an
empty build graph (${bold('.hedgehog/hedgehog.db')}) into the repo root, so
the discipline is committed alongside your code.

${bold('Usage')}
  npx @skyf0xx/hedgehog init                      install; planner picks the core at intake
  npx @skyf0xx/hedgehog init --core <name>        install that core now, by name
${flagLines}
  npx @skyf0xx/hedgehog cores list                every core this release can install
  npx @skyf0xx/hedgehog core install <name>       install a core into a project whose init named none:
                                                   its agents, skills, vendored shelves and workspace for
                                                   every installed host, its section in each host's
                                                   instructions file, and the record 'update' reads;
                                                   refuses ${refuses ? `${refuses} and ` : ''}a
                                                   different recorded core; reports a recorded one as
                                                   installed [--force reinstalls it and overwrites
                                                   existing workspace files]
  npx @skyf0xx/hedgehog core record-adopted       same as 'core install adopted' (hedgehog-adopt calls it)
  npx @skyf0xx/hedgehog core check [path]         load and lint a core.yaml (default: this project's);
                                                   exits 1 on an error, prints warnings; reads only
  npx @skyf0xx/hedgehog core show [--json]        print this project's core wherever it lives — path, id,
                                                   pattern, and each layer's depends_on, scope, verify,
                                                   verify_radius, exclusive, once and commit; reads only
  npx @skyf0xx/hedgehog init --cursor             install for Cursor (default: Claude Code)
  npx @skyf0xx/hedgehog init --host=claude,gemini install for several coding agents at once
  npx @skyf0xx/hedgehog init --all-hosts          install for every supported coding agent
  npx @skyf0xx/hedgehog init --force | -f         overwrite existing files
  npx @skyf0xx/hedgehog --version | -v            print the installed version
  npx @skyf0xx/hedgehog update                    refresh the installed agents + skills
  npx @skyf0xx/hedgehog update --check            report whether a newer release is published
  npx @skyf0xx/hedgehog db init                   create .hedgehog/hedgehog.db if absent
  npx @skyf0xx/hedgehog db rebuild                re-derive the build graph from committed intents + git history;
                                                   also reconciles graph state after a hand-committed fix landed
                                                   outside 'hedgehog verify' — run it to mark that work complete
  npx @skyf0xx/hedgehog plan                      compile pending intents into tasks + dependencies
                                                   (starts no graph server; --no-open says so explicitly)
                                                   an intent whose declared intent_dependencies just
                                                   cleared gets its own git worktree + branch instead of
                                                   compiling here; see 'hedgehog merge'/'hedgehog abandon'
  npx @skyf0xx/hedgehog plan --open               also start the graph server and open it, if anything compiled
  npx @skyf0xx/hedgehog plan --recompile          rewrite core.yaml-derived fields on not-started tasks
                                                   [--dry-run] [--include-blocked] [--strict]
  npx @skyf0xx/hedgehog override add <task-id> --scope <glob> [--scope <glob>...] --reason "<why>"
                                                   record a committed, additive-only scope exception for one task
  npx @skyf0xx/hedgehog override list             list recorded scope overrides
  npx @skyf0xx/hedgehog reconcile                 propose which open tasks hand-written commits may have
                                                   already satisfied; reads only, changes nothing
  npx @skyf0xx/hedgehog reconcile confirm <task-id> --reason "<why>"
                                                   close one task on your judgment — no scope gate and no
                                                   verify command run; records it under .hedgehog/reconciled/
  npx @skyf0xx/hedgehog reconcile list            list recorded reconciliations
  npx @skyf0xx/hedgehog fast-path <intent-id> --reason "<why>" --verify "<command>"
                                                   close every remaining task of a small, already-committed
                                                   intent below the per-layer loop; still gated by scope
                                                   and by --verify; records it under .hedgehog/fastpath/
  npx @skyf0xx/hedgehog fast-path list            list recorded fast-paths
  npx @skyf0xx/hedgehog merge <intent-id>         merge that intent's worktree branch into trunk,
                                                   rebuild trunk's graph, remove the worktree — fails
                                                   if the intent's tasks aren't all complete there
  npx @skyf0xx/hedgehog abandon <intent-id> --reason "<why>"
                                                   drop an intent that will never finish: records why,
                                                   resets its tasks to planned on trunk, removes its
                                                   worktree and branch — the id stays taken; to change
                                                   an abandoned intent, edit its .hedgehog/intents/<id>.json
                                                   by hand and run 'hedgehog plan', not 'intent add' again
  npx @skyf0xx/hedgehog retire <intent-id> --reason "<why>"
                                                   retire a finished intent whose work was dropped on
                                                   purpose: records why under .hedgehog/retired/, keeps
                                                   its history, and leaves it out of status, ready, next,
                                                   and reconcile; refuses an intent with unfinished
                                                   tasks (use 'abandon' for those)
  npx @skyf0xx/hedgehog intent add [flags]        add an intent: --id, --goal, --outcome (required),
                                                   --priority <n> (default 100), repeatable --rule,
                                                   --constraint, --acceptance, --depends-on <intent-id>,
                                                   --extends <module> (compile this intent's tasks against an
                                                   existing module's scope; the module must have an intent)
  npx @skyf0xx/hedgehog intent add --file <path>  add an intent from a JSON file — fails on an id already
                                                   in the build graph, including one reset by 'hedgehog
                                                   abandon' (still 'planned', not removed); see 'abandon' above
  npx @skyf0xx/hedgehog next                      print the task packet for one ready task
  npx @skyf0xx/hedgehog show <task-id>            print the task packet for any task, at any status
  npx @skyf0xx/hedgehog claim --owner <owner> [--count <n>]   atomically claim up to n ready tasks
  npx @skyf0xx/hedgehog claim <task-id> --owner <owner>   claim one specific task (breaks a starvation tie)
  npx @skyf0xx/hedgehog retry <task-id>           return a blocked task to planned, so it can be rebuilt
  npx @skyf0xx/hedgehog reopen <task-id> --confirm   return a complete task (and its complete dependents) to
                                                   planned, for a Correction Protocol fix to an already-shipped layer
  npx @skyf0xx/hedgehog release <task-id> --owner <owner>   hand a claimed task back to ready
  npx @skyf0xx/hedgehog renew <task-id> --owner <owner> [--minutes <n>]   extend a held lease
  npx @skyf0xx/hedgehog verify <task-id> --owner <owner>   run scope + verify checks, commit on pass
  npx @skyf0xx/hedgehog status                    graph overview: counts by status, ready list, in flight,
                                                   and any drift from core.yaml
  npx @skyf0xx/hedgehog status --brief            one line: what is in flight, and nothing else
  npx @skyf0xx/hedgehog ready                     preview which ready tasks are claimable now vs held back
  npx @skyf0xx/hedgehog quiesce                   report whether anything is still in flight
  npx @skyf0xx/hedgehog boundary                  is this a moment to clear context? exits 0 only if it is,
                                                   and prints what a fresh session picks up next
  npx @skyf0xx/hedgehog boundary --handoff        print the block a fresh session starts from
  npx @skyf0xx/hedgehog boundary --quiet          exit code only, for a shell hook
  npx @skyf0xx/hedgehog graph                     start (or reuse) the live graph server and open it
  npx @skyf0xx/hedgehog graph --no-open           start (or reuse) the server; print the URL instead
  npx @skyf0xx/hedgehog why <path>                provenance chain for a file
  npx @skyf0xx/hedgehog friction add "<note>"     log a friction note [--task <task-id>]
  npx @skyf0xx/hedgehog friction list [--all | --resolved]     list open friction, oldest first (--all or --resolved includes resolved)
  npx @skyf0xx/hedgehog friction resolve <friction-id> --reason "<why>"   mark a friction note resolved
  npx @skyf0xx/hedgehog debt add <task-id> "<note>"   declare debt that lands in dependent tasks' packets
  npx @skyf0xx/hedgehog debt list [<task-id>] [--all | --resolved]   list open debt, oldest first (--all or --resolved includes resolved)
  npx @skyf0xx/hedgehog debt resolve <debt-id> --reason "<why>"   mark a debt note resolved
  npx @skyf0xx/hedgehog decision add <task-id> "<note>"   declare a decision that lands in dependent tasks' packets
  npx @skyf0xx/hedgehog decision list [<task-id>]     list declared decisions, oldest first
  npx @skyf0xx/hedgehog shed                      strip bootstrap-only content from the installed
                                                   bootstrap file(s), once the project is past bootstrap
  npx @skyf0xx/hedgehog db migrate                bring the graph's schema up to the latest version
  npx @skyf0xx/hedgehog community star --answer <a>   record the star prompt's answer
  npx @skyf0xx/hedgehog community showcase --repo <url> [--description <text>]
                                                   share what you built to the public showcase
  npx @skyf0xx/hedgehog community showcase --answer later|dismissed   defer or decline showcasing
  npx @skyf0xx/hedgehog --help

Available cores: ${cores.join(', ')} (${bold('cores list')} for what each one is for)
Available hosts: ${availableHosts().join(', ')} (default: ${DEFAULT_HOST})

Each core ships as its own package, fetched at install time and cached
under ~/.hedgehog/cores/ so a repeat install of the same version needs no
network. Only the named core's agents and skills land — a project stays
on the toolset its own core defines.

Every command that writes to the build graph prints the absolute path of
the database it opened, and exits non-zero when it matched no task —
which database a relative path resolves to depends on the directory you
ran from.

After it runs, commit the payload, open your coding agent, and describe
what you want to build — the planner agent runs planning intake, then
hands off to bootstrap.

Building something else (a CLI, library, browser extension, data
pipeline, desktop app, etc.)? Run plain 'init' naming no core rather than
picking one by elimination — it installs the agents, skills, and build
graph, the payload every core shares. The planner agent designs a core at
planning intake (hedgehog-core-design) and bootstrap generates that
workspace once it's confirmed. Describe the actual project and let Phase
0 route it.

${bold('update')} re-copies the agents and skills (and the AGENTS.md index
derived from them) from the installed Hedgehog version and from the
project's own core package, so an already-bootstrapped project can pick
up changes from a newer release of either. It refreshes every host the
project was installed for, always overwriting those directories. The
instructions file, the build graph, the core workspace, and the vendored
shelves stay as they are — those are project-specific or updated
deliberately, not by this command.

Both ${bold('init')} and ${bold('update')} stamp the version they wrote into
.hedgehog/version.json. ${bold('update --check')} compares that stamp against
the newest published release and exits 1 when a newer one exists, without
writing anything. The same comparison rides on ${bold('status')} and
${bold('next')} as a one-line notice, from a once-a-day cached lookup, so a
stale project surfaces itself; set HEDGEHOG_NO_UPDATE_CHECK=1 to silence it.
Run ${bold('npx @skyf0xx/hedgehog@latest update')} to pull a newer release —
the @latest tag matters, since a bare npx may reuse a cached older CLI.
`);
}

// The entire Hedgehog discipline is commit-per-layer/step — every loop
// skill's own enforcement mechanism assumes `git commit` works in this
// directory. Checked here rather than left to surface as a failed commit
// several planning-intake steps later, after work with nowhere to land
// as history has already happened. Run unattended, the same as
// ensureGlobalInstall: this binary has no stdin channel to prompt on in
// the general case, and `init` already writes every other file without
// confirmation.
function ensureGitRepo() {
  try {
    execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      stdio: 'ignore',
      timeout: 5_000,
    });
    return;
  } catch {
    // Not inside a work tree — fall through to init one.
  }
  execFileSync('git', ['init'], { stdio: 'ignore', timeout: 5_000 });
  console.log(dim('  (no git repository found here — ran `git init`, since every later step commits)'));
}

// The build graph and its sidecars are derived state, rebuildable from
// committed intents and git history via `hedgehog db rebuild`, and the
// CLAUDE.md this installer writes says so. `init`'s own closing step tells
// the user to `git add -A`, so anything not ignored by then gets committed.
//
// A core's own `gitignore.template` carries these lines, but a deferred
// install copies no core — so the engine owns this block rather than
// leaving it to whichever core arrives later.
//
// Appends only, and only what is missing: the project's `.gitignore` is
// the project's.
const GITIGNORE_ENTRIES = [
  '.hedgehog/graph-server.json',
  '.hedgehog/hedgehog.db',
  '.hedgehog/hedgehog.db-*',
  '.hedgehog/commit.lock',
];

async function ensureGitignore(root = DEST_ROOT) {
  return mergeGitignore(root, GITIGNORE_ENTRIES);
}

async function mergeGitignore(root, entries) {
  const path = join(root, '.gitignore');
  let existing = '';
  try {
    existing = await readFile(path, 'utf8');
  } catch {
    // No file yet — the whole set gets written below.
  }

  const lines = existing.split('\n').map((l) => l.trim());
  const missing = [...new Set(entries.map((e) => e.trim()))].filter((e) => !lines.includes(e));
  if (missing.length === 0) return { path, added: [] };

  const prefix = existing === '' || existing.endsWith('\n') ? '' : '\n';
  await writeFile(path, `${existing}${prefix}${missing.join('\n')}\n`);
  return { path, added: missing };
}

// Same declared-binary check `status` runs, moved up to install time for
// a core that ships a workspace (root core.yaml lands with it — see
// resolveCorePath). Catching "this core needs terraform" here means the
// agent following "Next steps" sees it before ever running a verify
// command, rather than discovering it as an exit 127 mid-build.
async function printMissingRequirements() {
  const installedCorePath = await resolveCorePath();
  if (!installedCorePath) return;
  try {
    const lines = formatMissingRequirements(coreMissingRequirements(await loadCore(installedCorePath)));
    if (lines.length) console.log(lines.join('\n') + '\n');
  } catch {
    // Unparseable this early is surfaced by the next `hedgehog status`
    // instead — every file is already written, so failing the run over a
    // report-only check would be the wrong call.
  }
}

// `core` is the fetched core — `{ manifest, root, version }` — or null on
// a deferred install, where planner picks one later.
async function init({ force, core, host = DEFAULT_HOST, hostOnly = false, globalInstall = null }) {
  ensureGitRepo();

  // Resolve the full list of writes up front so we can detect conflicts
  // before touching anything. A deferred install plans against `null` —
  // the shared agents/skills/build-graph payload only.
  const groups = [];
  for (const entry of plan(core, host, { hostOnly })) {
    const files = await plannedFiles(entry);
    groups.push({ entry, files });
  }

  // A generated file is derived from the payload rather than authored in
  // the project, so rewriting it loses nothing and never counts as a
  // conflict — that's what lets a second host be added to a project the
  // first one already set up.
  //
  // A deferred (coreless) install's root-instructions merge is exempted
  // too, but only when the existing file is a brownfield one: hand-written
  // content with no {{PROJECT_NAME}} shell marker. That file was never a
  // Hedgehog shell to overwrite — writePlannedFile leaves it untouched,
  // for `hedgehog core install` to append its delimited core section into
  // later (src/hosts/claude-md-merge.mjs), once a core is actually known. A file still carrying {{PROJECT_NAME}} (a previous
  // deferred init's untouched shell) is not brownfield content and keeps
  // hitting the ordinary conflict/--force path below.
  const conflicts = [];
  for (const { entry, files } of groups) {
    if (entry.type === 'generated') continue;
    for (const f of files) {
      if (!(await exists(f.dest))) continue;
      if (core === null && f.merge) {
        const existing = await readFile(f.dest, 'utf8');
        if (!existing.includes('{{PROJECT_NAME}}')) continue;
      }
      conflicts.push(f.dest);
    }
  }

  if (conflicts.length && !force) {
    console.error(`\n${red(bold('Refusing to overwrite existing files.'))}\n`);
    for (const c of conflicts) {
      console.error(`  ${yellow('exists')}  ${relative(DEST_ROOT, c) || c}`);
    }
    console.error(
      `\nRe-run with ${bold('--force')} to overwrite, or move these aside first.\n`,
    );
    process.exitCode = 1;
    return;
  }

  // Recorded before anything is written: the routing doc is generated
  // from this list, so it has to already name the host being installed.
  await recordHosts(DEST_ROOT, [host]);
  await recordVersion(DEST_ROOT, PKG_VERSION);
  if (core) await recordCore(DEST_ROOT, { name: core.manifest.name, version: core.version });

  let written = 0;
  let overwritten = 0;
  for (const { files } of groups) {
    for (const f of files) {
      const already = await exists(f.dest);
      // Brownfield CLAUDE.md on the coreless path: writePlannedFile
      // leaves it untouched (see its own comment) rather than overwriting
      // it, so this write must not be logged or counted as one.
      const before = already && f.merge ? await readFile(f.dest, 'utf8') : null;
      await writePlannedFile(f);
      if (before !== null && (await readFile(f.dest, 'utf8')) === before) {
        console.log(`  ${dim('keep')}  ${relative(DEST_ROOT, f.dest)}`);
        continue;
      }
      if (already) overwritten++;
      else written++;
      const label = already ? yellow('overwrite') : green('create');
      console.log(`  ${label}  ${relative(DEST_ROOT, f.dest)}`);
    }
  }

  const { created: dbCreated, path: dbPath } = await dbInit(DB_PATH);
  console.log(`  ${dbCreated ? green('create') : dim('exists')}  ${dbPath}`);
  if (dbCreated) written++;

  const gitignore = await ensureGitignore();
  if (gitignore.added.length) {
    console.log(`  ${green('update')}  ${relative(DEST_ROOT, gitignore.path)} ${dim(`(${gitignore.added.length} entries)`)}`);
  }

  console.log(
    `\n${green(bold('Hedgehog installed.'))} ${dim(
      `${written} created${overwritten ? `, ${overwritten} overwritten` : ''}`,
    )}\n`,
  );

  await printMissingRequirements();

  console.log('Next steps:');
  // This install itself just fetched globalInstall.latest to run, so the
  // global binary is already ahead of the version this run scaffolded
  // with. Printed as step 0 here rather than left for `status`'s passive
  // nudge to surface later, mixed in with routine output well into the
  // build.
  if (globalInstall?.updated) {
    console.log(
      `  0. ${bold(`npx @skyf0xx/hedgehog@latest update`)} ${dim(`(picks up ${globalInstall.latest} before intake begins)`)}`,
    );
  }
  // A core with an `entry_skill` in its registry entry hands off straight
  // to that skill rather than to planner/bootstrap. A scratch-installed one
  // also lands nowhere the caller can see directly (see the chdir at module
  // load), so the ordinary "commit here, describe what you want to build"
  // steps don't apply to it either.
  const entry = core ? await resolveCore(core.manifest.name) : null;
  if (entry?.entry_skill) {
    console.log(
      `  1. Read ${bold(`${HOSTS[host].skillsDir}/${entry.entry_skill}/SKILL.md`)} and follow it`,
    );
    if (entry.install_root === 'scratch') {
      console.log(dim(`     for everything from here, staying inside ${bold(DEST_ROOT)}.`));
      console.log(
        dim(`     The finished piece lands back at ${bold(ORIGDIR)} on its own — nothing`),
      );
      console.log(dim('     else needs doing there.'));
    } else {
      console.log(dim('     for everything from here.'));
    }
  } else if (core?.manifest.workspace && existsSync(join(DEST_ROOT, 'package.json'))) {
    // `pnpm install` before the first commit, not after it. The core's
    // commit gate is lefthook, and lefthook's hooks are written by its
    // own postinstall — so a commit made before the install is a commit
    // made with no gate at all, and the instruction that put it first
    // was quietly teaching the project to skip its own discipline on
    // the one commit that lands the entire workspace. Installing first
    // means commit #1 is already gated; with no HEAD to diff against it
    // runs the whole workspace (see lefthook.yml), so expect it to take
    // as long as a full typecheck/lint/test — that is the gate working.
    console.log(`  1. ${bold('pnpm install')}`);
    console.log(
      dim('     First run can take several minutes — full dependency install plus'),
    );
    console.log(dim('     the commit gate running against the whole workspace. This is'));
    console.log(dim('     expected; let it finish rather than treating a quiet stretch as stuck.'));
    console.log(
      dim('     If an agent is running this: tell the user up front that first install'),
    );
    console.log(
      dim('     can take several minutes and why, then check on progress every ~30s'),
    );
    console.log(dim('     instead of polling tightly or narrating the wait.'));
    console.log(`  2. ${bold('git add -A && git commit -m "chore: install Hedgehog"')}`);
    console.log(`  3. Describe what you want to build.`);
  } else {
    console.log(`  1. ${bold('git add -A && git commit -m "chore: install Hedgehog"')}`);
    console.log(`  2. Describe what you want to build.`);
  }
  // Hand off by path, not by name. Reading the file works on every host in
  // the session that ran this install — no restart, no dependence on whether
  // the harness re-scans its agent directory, and no chance of a bare
  // `planner` resolving to an unrelated global agent of the same name.
  // A core with an entry skill already named its hand-off above.
  if (!entry?.entry_skill) {
    const agents = HOSTS[host].agentsDir;
    const skills = HOSTS[host].skillsDir;
    console.log(
      dim(
        `     Read ${bold(`${agents}/planner.md`)} and follow it — it runs planning\n` +
          `     intake (${skills}/hedgehog-planning-intake/SKILL.md), then hands\n` +
          `     off to ${agents}/bootstrap.md.\n` +
          `     Some hosts register agents/skills once, at session start: if a\n` +
          `     later dispatch by name reports one of these as not found, read\n` +
          `     its file directly instead — it becomes dispatchable by name after\n` +
          `     a session restart or a fresh context.`,
      ),
    );
  }
  console.log();
  if (core) {
    console.log(dim(`Core: ${bold(core.manifest.name)} ${dim(`(${core.version})`)}.`));
    console.log(dim('bootstrap runs whichever add-on steps this core defines, if any.'));
    if (core.engineAdvisory) console.log(`\n${yellow(core.engineAdvisory)}`);
  } else {
    console.log(
      dim(
        'Core: not chosen yet — this installed the agents, skills, and\n' +
          'build graph every core shares. planner decides which core applies\n' +
          'at planning intake, then bootstrap generates that core\'s workspace.',
      ),
    );
  }
}

// `update --check` answers the question without acting on it: what's
// installed, what's published, and whether they differ. Exit code 0 when
// current or unknown, 1 when an update is available, so a script or a
// host's own tooling can branch on it without parsing the output.
async function updateCheck() {
  const { installed, latest, stale } = await checkForUpdate(DEST_ROOT, {
    force: true,
  });

  if (!installed) {
    console.log(
      `${yellow('Installed version unknown.')} ${dim(
        'This project predates version stamping — run `hedgehog update` to refresh and stamp it.',
      )}\n`,
    );
    return;
  }
  if (!latest) {
    console.log(
      `Installed: ${bold(installed)}\n${dim(
        "Couldn't reach the npm registry — no update check performed.",
      )}\n`,
    );
    return;
  }
  if (stale) {
    console.log(
      `${yellow(bold('Update available.'))} installed ${bold(installed)} → latest ${bold(latest)}\n\n` +
        `  Run ${bold('npx @skyf0xx/hedgehog@latest update')} to refresh this project's agents and skills.\n`,
    );
    process.exitCode = 1;
    return;
  }
  console.log(`${green('Up to date.')} ${dim(`installed ${installed}, latest ${latest}`)}\n`);
}

async function update({ hosts }) {
  const targets = hosts?.length ? hosts : await installedHosts(DEST_ROOT);

  // A project's payload is the engine's agents and skills and its core's,
  // sharing one directory per host. Refreshing that directory means
  // clearing and rewriting it whole, so both halves have to be in hand
  // before anything is removed — refreshing one against a missing other
  // would delete the core's agents and skills with nothing to write back.
  const core = await resolveInstalledCore();
  if (core === UNRESOLVED) {
    process.exitCode = 1;
    return;
  }

  let written = 0;
  for (const host of targets) {
    const entries = updatePlan(host, core);

    // Full replace, not a merge: clear each payload directory first so a
    // rename or removal upstream (e.g. an agent renamed between releases)
    // doesn't leave a stale file sitting alongside the new one. Generated
    // files are single files rewritten in place, so they're left alone.
    for (const entry of entries) {
      if (entry.type === 'dir') {
        await rm(join(DEST_ROOT, entry.to), { recursive: true, force: true });
      }
    }

    for (const entry of entries) {
      for (const f of await plannedFiles(entry)) {
        await writePlannedFile(f);
        written++;
        console.log(`  ${green('update')}  ${relative(DEST_ROOT, f.dest)}`);
      }
    }
  }

  // Host-independent, so once rather than per host. Same full replace as
  // the payload directories: a tool removed upstream must not linger.
  const managed = await managedWorkspace(core);
  for (const entry of managed) {
    if (entry.type === 'dir') await rm(join(DEST_ROOT, entry.to), { recursive: true, force: true });
  }
  for (const entry of managed) {
    for (const f of await plannedFiles(entry)) {
      await writePlannedFile(f);
      written++;
      console.log(`  ${green('update')}  ${relative(DEST_ROOT, f.dest)}`);
    }
  }
  if (core?.version) await recordCore(DEST_ROOT, { name: core.manifest.name, version: core.version });

  const gitignore = await ensureGitignore();
  if (gitignore.added.length) {
    written++;
    console.log(`  ${green('update')}  ${relative(DEST_ROOT, gitignore.path)} ${dim(`(${gitignore.added.length} entries)`)}`);
  }

  // Stamped after the writes land, so the recorded version always
  // describes the payload actually on disk.
  const previous = await installedVersion(DEST_ROOT);
  await recordVersion(DEST_ROOT, PKG_VERSION);

  const label = targets.map((h) => HOSTS[h].label).join(', ');
  const versionNote =
    previous && previous !== PKG_VERSION
      ? `${previous} → ${PKG_VERSION}`
      : PKG_VERSION;
  console.log(
    `\n${green(bold('Hedgehog agents/skills updated.'))} ${dim(
      `${versionNote} — ${written} files written for ${label}`,
    )}\n`,
  );
  console.log('Next steps:');
  const reviewDirs = [
    ...new Set(
      targets.map((h) => {
        const d = dirname(HOSTS[h].agentsDir);
        return d === '.' ? HOSTS[h].agentsDir : `${d}/`;
      }),
    ),
  ];
  const managedPaths = managed.map((e) => (e.type === 'dir' ? `${e.to}/` : e.to));
  console.log(`  1. ${bold(`git diff ${[...reviewDirs, ...managedPaths].join(' ')}`)} to review what changed`);
  console.log(`  2. ${bold('git add -A && git commit -m "chore: update hedgehog"')}\n`);
  const bootstraps = [...new Set(targets.map((h) => HOSTS[h].bootstrapFile))].join(', ');
  console.log(
    dim(
      `${bootstraps}, the build graph, the core workspace${managed.length ? ` (apart from ${managedPaths.join(', ')}, which the core owns)` : ''},\n` +
        'and the vendored shelves are untouched — those carry project-specific or\n' +
        'write-once content.',
    ),
  );
  console.log(
    dim(
      'Some hosts register agents/skills once, at session start: a renamed or\n' +
        'newly-added one may not be dispatchable by name until this session\n' +
        'restarts or a fresh context starts — read its file directly if a\n' +
        'name-based dispatch reports it as not found.',
    ),
  );
}

// Returned by resolveInstalledCore when the project has a core but its
// package cannot be produced — distinct from `null`, which means the
// project has no core yet and the shared payload is all there is to
// refresh.
const UNRESOLVED = Symbol('unresolved core');

// A root `core.yaml` is a core's own file: `corePayload` lands it
// as part of that core's `workspace` at install time, so its presence is
// direct evidence a core package's files are on disk — independent of
// `.hedgehog/core.yaml`, the authored-core path, which is a different
// mechanism with no npm package and no `core.json` record of its own.
// `installedCore` returning null is ambiguous between "no core yet" (a
// deferred install, nothing to detect) and "a core is installed but
// unrecorded"; a root `core.yaml` resolves that ambiguity.
async function detectUnrecordedCore() {
  const rootCorePath = join(DEST_ROOT, 'core.yaml');
  if (!(await exists(rootCorePath))) return null;
  try {
    return (await loadCore(rootCorePath)).id ?? null;
  } catch {
    return null;
  }
}

// The core package `update` should refresh agents and skills from: the
// one this project recorded at install, re-resolved so a newer release of
// that core is picked up, falling back to the extraction already cached
// for the recorded version when the registry is out of reach.
async function resolveInstalledCore() {
  const record = await installedCore(DEST_ROOT);
  if (!record) {
    const unrecordedId = await detectUnrecordedCore();
    if (unrecordedId) {
      console.error(
        `\n${red(bold('Core installed but not recorded:'))} ${bold(unrecordedId)}\n\n` +
          `This project has ${bold(unrecordedId)}'s agents and skills on disk, but nothing\n` +
          `recorded which core they came from — refreshing the payload would rewrite\n` +
          `only what this release plans and delete the rest. Nothing was changed.\n\n` +
          `Run ${bold(`npx @skyf0xx/hedgehog@latest init --core ${unrecordedId} --force`)} to reinstall\n` +
          `${bold(unrecordedId)} from this release and record it, then review ${bold('git diff')} before\n` +
          `committing. Update again afterward.\n`,
      );
      return UNRESOLVED;
    }
    return null;
  }

  const entry = await resolveCore(record.name);
  if (!entry) {
    console.error(
      `\n${red(bold('Core not in this release:'))} ${bold(record.name)}\n\n` +
        `This project's payload includes that core's agents and skills, and refreshing\n` +
        `the payload means rewriting them. This Hedgehog release does not list that\n` +
        `core, so it has nothing to write back and has changed nothing.\n\n` +
        `Run ${bold('npx @skyf0xx/hedgehog@latest update')} for a release that still ships it.\n`,
    );
    return UNRESOLVED;
  }

  try {
    return await fetchCore(entry);
  } catch (err) {
    const cached = record.version ? await cachedCore(entry, record.version) : null;
    if (cached) return cached;
    console.error(
      `\n${red(bold('Core unavailable.'))} ${err.message}\n\n` +
        `Nothing was changed: this project's agents and skills include ${bold(record.name)}'s,\n` +
        `and refreshing them means rewriting them from that package.\n`,
    );
    return UNRESOLVED;
  }
}

// `hedgehog core install <name>` — lands a registry core into a project
// whose `init` named none, which is the default path: planner picks the
// core at planning intake and `bootstrap` runs this as its first step.
// It plans the same writes `init` plans for a core (corePayload, every
// recorded host, the shared parts with the first), fills the core's
// section into each host's instructions file, and records the core so
// `update` refreshes it from then on.
//
// Workspace files that already exist are a conflict, the same as on
// `init`, except `.gitignore`: a coreless `init` always wrote one, so the
// core's lines are appended to it rather than replacing it.
//
// A core with no workspace is installed into an existing repo, so a
// host's instructions file that is absent stays absent: those cores
// extend a project's instructions, they never originate them.
//
// `recordAdopted` serves `core record-adopted`, the alias published
// `hedgehog-adopt` releases call mid-skill. Those releases read the
// section back from `.hedgehog/CLAUDE.core.md` and make their own commit,
// so the alias writes that copy, re-runs over its own record, and prints
// no commit step.
async function coreInstallCommand(name, { force = false, recordAdopted = false } = {}) {
  if (!name) {
    console.error(`${red('No core named.')}\n\nUsage: hedgehog core install <name> [--force]\n`);
    process.exitCode = 1;
    return;
  }
  if (!(await exists(join(DEST_ROOT, '.hedgehog')))) {
    console.error(
      `${red('No Hedgehog install found here.')} ${bold('.hedgehog/')} does not exist — run ${bold('hedgehog init')} first.\n`,
    );
    process.exitCode = 1;
    return;
  }
  const entry = await resolveCore(name);
  if (!entry) {
    console.error(
      `${red('Unknown core:')} ${name}\n\nAvailable cores: ${(await availableCores()).join(', ')}\n`,
    );
    process.exitCode = 1;
    return;
  }
  // A scratch-installed core lands only in the scratch directory `init`
  // creates before anything else runs (see ORIGDIR above).
  if (entry.install_root === 'scratch') {
    const initCmd = `hedgehog init ${entry.flag ?? `--core ${entry.name}`}`;
    console.error(
      `${red(`${entry.name} does not install into an existing project.`)} Its drafts live in a\n` +
        `scratch directory that ${bold(initCmd)} creates; run that instead.\n` +
        'Nothing was changed.\n',
    );
    process.exitCode = 1;
    return;
  }
  const record = await installedCore(DEST_ROOT);
  if (record && record.name !== entry.name) {
    console.error(
      `\n${red(bold('A different core is already installed:'))} ${bold(record.name)}\n\n` +
        `This project is recorded as ${bold(record.name)} (${bold('.hedgehog/core.json')}). Installing\n` +
        `${bold(entry.name)} over it would mix two cores' agents, skills and layers in one\n` +
        `project. Nothing was changed.\n`,
    );
    process.exitCode = 1;
    return;
  }
  if (record && !force && !recordAdopted) {
    console.log(
      `${green(bold('Already installed:'))} ${bold(record.name)} ${dim(`(${record.version ?? 'unknown version'})`)}\n\n` +
        `Run ${bold('hedgehog update')} to refresh its agents and skills. Nothing was changed.\n`,
    );
    return;
  }

  let core;
  try {
    core = await fetchCore(entry);
  } catch (err) {
    console.error(`\n${red(bold('Core unavailable.'))} ${err.message}\n`);
    process.exitCode = 1;
    return;
  }

  const targets = await installedHosts(DEST_ROOT);
  const gitignoreDest = join(DEST_ROOT, '.gitignore');
  const files = [];
  let gitignoreSrc = null;
  for (const [i, host] of targets.entries()) {
    for (const payloadEntry of corePayload(core, HOSTS[host], { hostOnly: i > 0 })) {
      const workspace = payloadEntry.to === '.';
      for (const f of await plannedFiles(payloadEntry)) {
        if (workspace && f.dest === gitignoreDest) gitignoreSrc = f.src;
        else files.push({ ...f, workspace });
      }
    }
  }

  const conflicts = [];
  for (const f of files) {
    if (f.workspace && (await exists(f.dest))) conflicts.push(f.dest);
  }
  if (conflicts.length && !force) {
    console.error(`\n${red(bold(`Refusing to overwrite existing files with ${entry.name}'s workspace.`))}\n`);
    for (const c of conflicts) console.error(`  ${yellow('exists')}  ${relative(DEST_ROOT, c)}`);
    console.error(`\nRe-run with ${bold('--force')} to overwrite, or move these aside first.\n`);
    process.exitCode = 1;
    return;
  }

  let written = 0;
  for (const f of files) {
    const already = await exists(f.dest);
    await writePlannedFile(f);
    written++;
    console.log(`  ${already ? yellow('overwrite') : green('install')}  ${relative(DEST_ROOT, f.dest)}`);
  }

  if (gitignoreSrc) {
    const lines = (await readFile(gitignoreSrc, 'utf8')).split('\n').filter((l) => l.trim() !== '');
    const gitignore = await mergeGitignore(DEST_ROOT, lines);
    if (gitignore.added.length) {
      written++;
      console.log(`  ${green('update')}  .gitignore ${dim(`(${gitignore.added.length} entries)`)}`);
    }
  }

  const bootstrapFiles = new Set();
  for (const host of targets) {
    const rel = HOSTS[host].bootstrapFile;
    if (bootstrapFiles.has(rel)) continue;
    bootstrapFiles.add(rel);
    const outcome = await fillCoreSection(core, host, {
      createMissing: Boolean(core.manifest.workspace),
    });
    if (outcome === 'absent') {
      console.log(`  ${dim('skip')}  ${rel} ${dim('(absent)')}`);
      continue;
    }
    if (outcome !== 'keep') written++;
    console.log(`  ${outcome === 'keep' ? dim('keep') : green(outcome)}  ${rel}`);
  }

  // The routing index lists the core's agents and skills, so it is
  // regenerated once per generated path now that the core is known.
  const generated = new Map();
  for (const host of targets) {
    for (const e of withCore(HOSTS[host].extraEntries ?? [], core)) {
      if (e.type === 'generated' && !generated.has(e.to)) generated.set(e.to, e);
    }
  }
  for (const e of generated.values()) {
    for (const f of await plannedFiles(e)) {
      await writePlannedFile(f);
      written++;
      console.log(`  ${green('update')}  ${relative(DEST_ROOT, f.dest)}`);
    }
  }

  if (recordAdopted) {
    const [copy] = await plannedFiles({
      type: 'file',
      root: core.root,
      from: core.manifest.template,
      to: '.hedgehog/CLAUDE.core.md',
    });
    await writePlannedFile(copy);
    written++;
    console.log(`  ${green('install')}  ${relative(DEST_ROOT, copy.dest)}`);
  }

  await recordCore(DEST_ROOT, { name: core.manifest.name, version: core.version });

  console.log(
    `\n${green(bold(`Core installed: ${core.manifest.name}`))} ${dim(
      `(${core.version}) — ${written} file(s) written for ${targets.map((h) => HOSTS[h].label).join(', ')}`,
    )}\n`,
  );
  await printMissingRequirements();
  if (core.engineAdvisory) console.log(`${yellow(core.engineAdvisory)}\n`);
  if (!recordAdopted) {
    console.log('Next steps:');
    const commit = `Commit the files listed above as ${bold(`chore: install ${core.manifest.name} core`)}`;
    if (core.manifest.workspace && existsSync(join(DEST_ROOT, 'package.json'))) {
      // Same order as `init`'s: the install writes the commit gate's hooks,
      // so the commit that lands the workspace is already gated.
      console.log(`  1. ${bold('pnpm install')} ${dim('(before the commit, so the commit gate is in place)')}`);
      console.log(`  2. ${commit}\n`);
    } else {
      console.log(`  1. ${commit}\n`);
    }
  }
  console.log(
    dim(
      `${core.manifest.name}'s agents and skills are recorded in .hedgehog/core.json, so\n` +
        '`hedgehog update` keeps them current alongside the shared payload.\n',
    ),
  );
}

// Fills `core`'s CLAUDE section into one host's instructions file: into
// `{{CORE_SECTION}}` while the shell still carries it, otherwise through
// appendCoreSection, which replaces an existing marked section in place
// and appends to a hand-written file that has none. A missing file is
// written from the shell, the same way `init` writes it, when
// `createMissing` is set, and left absent otherwise.
async function fillCoreSection(core, host, { createMissing }) {
  const merge = plan(core, host, { hostOnly: true }).find((e) => e.type === 'merge');
  const dest = join(DEST_ROOT, merge.to);
  if (!(await exists(dest))) {
    if (!createMissing) return 'absent';
    await writePlannedFile({ dest, merge });
    return 'create';
  }
  const existing = await readFile(dest, 'utf8');
  const section = await readFile(join(core.root, core.manifest.template), 'utf8');
  let out = existing.includes('{{CORE_SECTION}}')
    ? existing.replaceAll('{{CORE_SECTION}}', wrapSection(section))
    : appendCoreSection(existing, section);
  if (out.includes('{{HOST_DISPATCH}}')) {
    const dispatch = await readFile(join(PKG_ROOT, merge.dispatch), 'utf8');
    out = out.replaceAll('{{HOST_DISPATCH}}', dispatch.trimEnd());
  }
  if (out === existing) return 'keep';
  await writeFile(dest, out);
  return 'update';
}

// `hedgehog core check [path]` — load and lint a core.yaml without
// touching the build graph. A load error exits 1; lint warnings print and
// leave the exit code at 0, the same split `status` reports.
async function coreCheckCommand(pathArg) {
  const corePath = pathArg ? resolve(DEST_ROOT, pathArg) : await resolveCorePath();
  if (!corePath) {
    console.error(
      `${red('No core definition found.')} Expected ${bold(AUTHORED_CORE_PATH)} or a root ${bold('core.yaml')}.\n` +
        `Pass a path to check another file: ${bold('hedgehog core check <path>')}\n`,
    );
    process.exitCode = 1;
    return;
  }
  // A path outside the project reads as a pile of `..` segments when
  // relativized, so print the absolute path the user actually passed.
  const rel = relative(DEST_ROOT, corePath) || corePath;
  const label = rel.startsWith('..') ? corePath : rel;
  if (!(await exists(corePath))) {
    console.error(
      `${red('Not found:')} ${label}\n` +
        `Pass a path to a ${bold('core.yaml')} file: ${bold('hedgehog core check <path>')}\n`,
    );
    process.exitCode = 1;
    return;
  }
  let core;
  try {
    core = await loadCore(corePath);
  } catch (err) {
    console.error(`${red('invalid')}  ${bold(label)}\n  ${red('error')} ${err.message}\n`);
    process.exitCode = 1;
    return;
  }
  const warnings = lintCore(core);
  for (const warning of warnings) console.log(`  ${yellow('warning')} ${warning}`);
  console.log(
    `${green('valid')}  ${bold(label)}  ${dim(
      `core ${core.id}, ${core.layers.length} layer(s), ${warnings.length} warning(s)`,
    )}`,
  );
}

// `hedgehog core show [--json]` — the resolved core, wherever it lives
// (`.hedgehog/core.yaml` or a root `core.yaml`), so a skill cites one
// command instead of a file path that differs between cores.
async function coreShowCommand(args) {
  const corePath = await resolveCorePath();
  if (!corePath) {
    console.error(
      `${red('No core definition found.')} Expected ${bold(AUTHORED_CORE_PATH)} or a root ${bold('core.yaml')}.\n`,
    );
    process.exitCode = 1;
    return;
  }
  const label = relative(DEST_ROOT, corePath) || corePath;
  let core;
  try {
    core = await loadCore(corePath);
  } catch (err) {
    console.error(`${red('CORE')}  ${bold(label)} is invalid: ${err.message}\n`);
    process.exitCode = 1;
    return;
  }
  const view = {
    path: label,
    id: core.id,
    pattern: core.pattern ?? null,
    layers: core.layers.map((l) => ({
      id: l.id,
      depends_on: l.depends_on,
      scope: l.scope,
      verify: l.verify,
      verify_radius: l.verify_radius,
      exclusive: l.exclusive,
      once: l.once,
      commit: l.commit,
    })),
  };
  if (args.includes('--json')) {
    console.log(JSON.stringify(view, null, 2));
    return;
  }
  console.log(`${dim('core')}     ${bold(view.id)}`);
  console.log(`${dim('path')}     ${view.path}`);
  console.log(`${dim('pattern')}  ${view.pattern ?? dim('unset')}`);
  for (const l of view.layers) {
    console.log(`\n${bold(l.id)}`);
    console.log(`  ${dim('depends_on')}     ${l.depends_on ?? '—'}`);
    console.log(`  ${dim('scope')}          ${l.scope.join(', ')}`);
    console.log(`  ${dim('verify')}         ${l.verify}`);
    console.log(`  ${dim('verify_radius')}  ${l.verify_radius ? l.verify_radius.join(', ') : dim('scope')}`);
    console.log(`  ${dim('exclusive')}      ${l.exclusive ? 'yes' : 'no'}`);
    if (l.once) console.log(`  ${dim('once')}           yes`);
    console.log(`  ${dim('commit')}         ${l.commit}`);
  }
}

async function dbRebuildCommand() {
  const corePath = await resolveCorePath();
  if (!corePath) {
    console.error(
      `${red('No core definition found.')} Expected ${bold(AUTHORED_CORE_PATH)} or a root ${bold('core.yaml')}.\n` +
        `A no-flag \`hedgehog init\` installs no core — planner picks one at planning\n` +
        `intake. Install one now with \`hedgehog core install <name>\` (see \`hedgehog\n` +
        `cores list\`), or run planning intake to have it chosen for you.\n`,
    );
    process.exitCode = 1;
    return;
  }

  printDbTarget();
  await dbInit(DB_PATH);
  const db = openDb();
  let result;
  try {
    result = await rebuildDb(db, { corePath });
  } finally {
    db.close();
  }

  console.log(
    `${green('rebuilt')}  ${dim(`${result.intentsReplayed} intent(s) replayed, ${result.tasksMarkedComplete} task(s) marked complete`)}\n`,
  );
  // Reported separately from the count above, not folded into it: a task
  // closed from a committed reconciliation had no verify run behind it,
  // and a rebuild is exactly where that distinction would otherwise
  // vanish into a single "marked complete" number.
  if (result.tasksReconciled > 0) {
    console.log(
      `${dim(`${result.tasksReconciled} task(s) replayed from ${RECONCILED_DIR}/ — closed by reconciliation, not verification`)}\n`,
    );
  }
  if (result.orphanedReconciled?.length > 0) {
    console.log(
      `${yellow(bold('Reconciliations without a task.'))} ${result.orphanedReconciled.join(', ')} —\n` +
        `no task with this id exists in the rebuilt graph, so each closes nothing.\n`,
    );
  }
  // Same reporting split as tasksReconciled above, for the same reason: a
  // no-op-completed task had no verify_command run and no commit made,
  // and folding it into the plain "marked complete" count would hide that.
  if (result.tasksNoop > 0) {
    console.log(
      `${dim(`${result.tasksNoop} task(s) replayed from ${NOOP_DIR}/ — closed as a no-op, no commit`)}\n`,
    );
  }
  if (result.orphanedNoop?.length > 0) {
    console.log(
      `${yellow(bold('No-op records without a task.'))} ${result.orphanedNoop.join(', ')} —\n` +
        `no task with this id exists in the rebuilt graph, so each closes nothing.\n`,
    );
  }
  // Same split as tasksReconciled/tasksNoop above: a fast-pathed task had
  // no per-layer verify_command run against it individually.
  if (result.tasksFastpathed > 0) {
    console.log(
      `${dim(`${result.tasksFastpathed} task(s) replayed from ${FASTPATH_DIR}/ — closed by fast-path, not per-layer verification`)}\n`,
    );
  }
  if (result.orphanedFastpath?.length > 0) {
    console.log(
      `${yellow(bold('Fast-path records without a task.'))} ${result.orphanedFastpath.join(', ')} —\n` +
        `no task with this id exists in the rebuilt graph, so each closes nothing.\n`,
    );
  }
  if (result.abandonmentsReplayed?.length > 0) {
    console.log(
      `${dim(`${result.abandonmentsReplayed.length} intent(s) replayed from ${ABANDONED_DIR}/ — kept at planned, not active:`)}\n` +
        result.abandonmentsReplayed.map(({ intentId, reason }) => `  ${intentId}   ${dim(reason)}`).join('\n') +
        '\n',
    );
  }
  if (result.orphanedAbandonments?.length > 0) {
    console.log(
      `${yellow(bold('Abandonments not replayed.'))} ${result.orphanedAbandonments.join(', ')} —\n` +
        `either no intent with this id exists in the rebuilt graph, or it is already\n` +
        `complete (merged since), so each does nothing.\n`,
    );
  }
  if (result.retirementsReplayed?.length > 0) {
    console.log(
      `${dim(`${result.retirementsReplayed.length} intent(s) replayed from ${RETIRED_DIR}/ — retired, excluded from the work lists:`)}\n` +
        result.retirementsReplayed.map(({ intentId, reason }) => `  ${intentId}   ${dim(reason)}`).join('\n') +
        '\n',
    );
  }
  if (result.orphanedRetirements?.length > 0) {
    console.log(
      `${yellow(bold('Retirements not replayed.'))} ${result.orphanedRetirements.join(', ')} —\n` +
        `either no intent with this id exists in the rebuilt graph, or it is not complete\n` +
        `there, so each does nothing.\n`,
    );
  }
  warnOrphanedNotes(result);
  warnRebuildDrift(result, corePath);
}

async function dbCommand(args) {
  const sub = args[0];
  if (sub === 'rebuild') {
    await dbRebuildCommand();
    return;
  }
  if (sub === 'migrate') {
    await dbMigrateCommand();
    return;
  }
  if (sub !== 'init') {
    console.error(
      `${red('Unknown db subcommand:')} ${sub ?? '(none)'}\n\nUsage: hedgehog db init\n   or: hedgehog db rebuild\n   or: hedgehog db migrate\n`,
    );
    process.exitCode = 1;
    return;
  }
  printDbTarget();
  const { created, path } = await dbInit(DB_PATH);
  console.log(
    created
      ? `  ${green('create')}  ${path}`
      : `  ${dim('exists')}  ${path} ${dim('(no-op)')}`,
  );
  if (!created) {
    console.log(
      `\n  ${dim('This only ensures the schema is present — it does not reset state.')}\n` +
        `  ${dim('If you deleted a stale hedgehog.db expecting a clean graph and still')}\n` +
        `  ${dim('see old intents/tasks, the file was not actually gone when this ran.')}\n` +
        `  ${dim('Run')} ${bold('hedgehog db rebuild')} ${dim('to replay strictly from')} ${bold(INTENTS_DIR)}${dim('.')}\n`,
    );
  }
}

// `hedgehog db migrate` — brings an existing build graph's schema up to
// CURRENT_SCHEMA_VERSION on demand (see schema.mjs's runMigrations),
// rather than only as a side effect of the next command that happens to
// open the graph writably. Reports what moved, since an upgrade
// shouldn't be a silent side effect the first time some other command
// happens to trigger it.
async function dbMigrateCommand() {
  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  const before = openDb({ readOnly: true });
  const { user_version: fromVersion } = before.prepare('PRAGMA user_version').get();
  before.close();

  let toVersion;
  try {
    const db = openDb();
    try {
      ({ user_version: toVersion } = db.prepare('PRAGMA user_version').get());
    } finally {
      db.close();
    }
  } catch (err) {
    console.error(`${red(err.message)}\n`);
    process.exitCode = 1;
    return;
  }

  if (fromVersion === toVersion) {
    console.log(`${dim(`Build graph is already at the latest schema (v${toVersion}). Nothing to do.`)}\n`);
    return;
  }
  console.log(`${green('Migrated')} build graph from schema v${fromVersion} to v${toVersion}.\n`);
}

// Resolves the project's core definition: an authored .hedgehog/core.yaml
// takes precedence (spec: "Authored cores"); otherwise the core's
// own core.yaml, which lands at repo root along with the rest of that
// core package's workspace. Neither exists yet on a deferred install
// (plain `init`, no core named) until `bootstrap` runs — this returns
// null until then.
// Synchronous on purpose: formatPacket renders in one pass and takes this
// as a predicate, so the FIRST ARRIVAL check cannot be an await. Paths are
// repo-relative, the same way scope globs are.
function packetExists(path) {
  return existsSync(join(DEST_ROOT, path));
}

async function resolveCorePath() {
  if (await exists(join(DEST_ROOT, AUTHORED_CORE_PATH))) {
    return join(DEST_ROOT, AUTHORED_CORE_PATH);
  }
  const rootCore = join(DEST_ROOT, 'core.yaml');
  if (await exists(rootCore)) return rootCore;
  return null;
}

// The active core as loadCore returns it, or null when no core has landed
// yet or it fails to parse — packet rendering and scope hints degrade
// gracefully either way, so a caller doesn't need its own try/catch.
async function resolveActiveCore() {
  const corePath = await resolveCorePath();
  if (!corePath) return null;
  try {
    return await loadCore(corePath);
  } catch {
    return null;
  }
}

// `hedgehog plan --recompile` — the reconciliation path for a core.yaml
// edited after `plan` already compiled it.
//
// `plan` copies each layer's scope globs, verify command, commit message,
// exclusivity and verify radius onto every task row, and from then on the
// row is what `next`/`claim`/`verify` read. A plain re-run can't fix a
// later core.yaml correction — compiling an intent flips it to `active`,
// and `plan` only ever looks at `proposed`/`planned` ones — so before this
// existed the only remedy was an UPDATE in SQLite by hand.
//
// Deliberately not a fresh compile: it rewrites fields on tasks nothing
// has acted on yet and refuses the rest, so ids, dependencies, statuses
// and history are untouched.
async function planRecompileCommand(args, { core, corePath }) {
  const includeBlocked = args.includes('--include-blocked');
  const dryRun = args.includes('--dry-run');
  const strict = args.includes('--strict');
  const overrides = await loadOverrides();

  const db = openDb();
  let result;
  try {
    result = recompileTasks(db, core, { includeBlocked, dryRun, overrides });
  } finally {
    db.close();
  }

  if (dryRun) console.log(dim('  (--dry-run — nothing was written)'));
  console.log(formatRecompile(result));

  if (result.updated.length === 0 && result.skipped.length === 0) {
    console.log(`\n${green(bold('In sync.'))} Every task matches ${bold(corePath)}.\n`);
    return;
  }

  if (result.skipped.length > 0) {
    console.log(
      `\n${yellow(bold('Some drift remains.'))} Each skipped task above names why it kept its compiled\n` +
        'fields. A task already built, leased, or committed is a Correction Protocol\n' +
        'case (fix the layer at its source, re-run that layer), not a field rewrite;\n' +
        'a changed depends_on or a layer dropped from core.yaml is a graph-shape\n' +
        'change, which --recompile deliberately does not make.\n',
    );
  } else {
    console.log(`\n${green(bold('Recompiled.'))}\n`);
  }

  if (strict && result.skipped.length > 0) process.exitCode = 1;
}

// `hedgehog plan [--open|--no-open]` — compiles pending intents.
//
// Starting the live graph server is opt-in (`--open`), not automatic.
// Hedgehog's primary caller is an agent in a headless session: there is
// no browser for `openInBrowser` to hand the URL to, so the old
// unconditional `startOrReuseGraphServer()` bought nothing and cost a
// detached `node` process left listening on 127.0.0.1 with an open
// handle on the build graph, plus a `.hedgehog/graph-server.json`
// pidfile outliving the command that wrote it. `hedgehog graph` is the
// one command whose *purpose* is that server; `plan`'s purpose is
// compiling the graph, and it now exits having started nothing.
//
// `--no-open` is accepted for symmetry with `hedgehog graph` and names
// the default explicitly. It differs from `graph --no-open` in one way
// that follows from the same principle: on `graph` the server is the
// point and only the browser is suppressed, whereas on `plan` the
// server exists solely to be opened, so suppressing the open leaves
// nothing worth serving — no server, no pidfile, no orphan.
async function planCommand(args = []) {
  await ensureDb();

  const wantsOpen = args.includes('--open');
  if (wantsOpen && args.includes('--no-open')) {
    console.error(`${red('Usage:')} hedgehog plan takes --open or --no-open, not both\n`);
    process.exitCode = 1;
    return;
  }

  const corePath = await resolveCorePath();
  if (!corePath) {
    console.error(
      `${red('No core definition found.')} Expected ${bold(AUTHORED_CORE_PATH)} or a root ${bold('core.yaml')}.\n` +
        `A no-flag \`hedgehog init\` installs no core — planner picks one at planning\n` +
        `intake. Install one now with \`hedgehog core install <name>\` (see \`hedgehog\n` +
        `cores list\`), or run planning intake to have it chosen for you.\n`,
    );
    process.exitCode = 1;
    return;
  }

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  printDbTarget();
  const core = await loadCore(corePath);

  if (args.includes('--recompile')) {
    await planRecompileCommand(args, { core, corePath });
    return;
  }

  const overrides = await loadOverrides();

  // Worktree trigger: an intent whose `intent_dependencies` just cleared
  // (eligibleIntents.mjs's rule — see worktree.mjs for why "declares at
  // least one dependency" is part of that rule, not just "all complete")
  // gets its own `git worktree` and branch instead of compiling onto this
  // checkout. Read before planTasks runs, against the same handle, so the
  // exclusion set reflects the graph plan is about to compile against.
  //
  // Skipped entirely when this checkout is itself already a `hedgehog/*`
  // worktree (onHedgehogBranch) — this is the recursive `hedgehog plan`
  // this same command runs inside a worktree it just created, to compile
  // that worktree's own intent, and that intent reads as "eligible" again
  // by the same rule that got it a worktree in the first place. Without
  // this guard, that recursive call would try to create a second,
  // colliding worktree for itself instead of just compiling normally.
  // A committed `.hedgehog/abandoned/<id>.json` record outlives the
  // `intent_dependencies` reset that comes with it (issue #431) — see
  // worktree.mjs#eligibleIntents for why the abandonment record, not the
  // (re-clearable) dependency table, has to be the thing checked there.
  // Loaded unconditionally (not just under the onHedgehogBranch guard
  // below) because it also feeds excludeIntentIds just below: an abandoned
  // intent must never fall through to a plain trunk compile just because
  // eligibleIntents excluded it from the worktree path.
  const abandonedIntentIds = new Set((await loadAbandoned()).keys());

  let eligible = [];
  if (!onHedgehogBranch()) {
    const eligibilityDb = openDb({ readOnly: true });
    try {
      eligible = eligibleIntents(eligibilityDb, abandonedIntentIds);
    } finally {
      eligibilityDb.close();
    }
  }

  // Every eligible intent is excluded from planTasks's own compile-onto-
  // trunk path below, whether or not this loop actually manages to give
  // it a worktree this run (hasWorktree true already, or the commit check
  // below defers it) — an eligible intent must never fall through to
  // compiling on trunk, or it would sit there just like any pre-feature
  // intent and this feature would have done nothing for it. Abandoned
  // intents are unioned in for the same reason (issue #431): excluded from
  // `eligible` itself now, they'd otherwise read as "not eligible, so
  // compile normally" and get recompiled straight onto trunk instead of
  // being left alone — the abandonment record makes that impossible.
  const excludeIntentIds = new Set([...eligible.map((i) => i.id), ...abandonedIntentIds]);

  const worktreesCreated = [];
  for (const intent of eligible) {
    if (hasWorktree(intent.id)) continue; // already has one — idempotent re-run
    // A new worktree checks out its branch from HEAD's committed tree —
    // it cannot see an intent file still sitting uncommitted in trunk's
    // working directory (worktree.mjs#intentFileCommitted). Left pending
    // rather than either worktree'd-with-nothing-in-it or silently
    // compiled onto trunk: the next `hedgehog plan`, after the commit
    // lands, picks it up correctly.
    if (!intentFileCommitted(intent.id)) {
      console.log(
        `  ${yellow('pending')}  ${bold(intent.id)} ${dim(`is worktree-eligible but .hedgehog/intents/${intent.id}.json isn't committed yet — commit it, then run \`hedgehog plan\` again`)}`,
      );
      continue;
    }
    let created;
    try {
      created = createWorktree(intent.id);
    } catch (err) {
      console.error(
        `${yellow('Could not create a worktree for')} ${bold(intent.id)}${dim(':')} ${err.message}\n`,
      );
      continue;
    }
    worktreesCreated.push({ intentId: intent.id, ...created });
  }

  const db = openDb();
  let result;
  try {
    result = planTasks(db, core, overrides, { excludeIntentIds });
  } finally {
    db.close();
  }

  for (const { intentId, branch, path } of worktreesCreated) {
    console.log(
      `  ${green('worktree')}  ${bold(intentId)} ${dim(`${branch} → ${path}`)}\n` +
        `             ${dim(`compiling here, not onto trunk, because every intent ${intentId} depends_on is already complete —`)}\n` +
        `             ${dim(`see \`hedgehog merge ${intentId}\`/\`hedgehog abandon ${intentId}\` to close it out later`)}`,
    );
  }

  // Compiles the new worktree's own graph from inside it — a plain
  // `hedgehog plan` subprocess with `cwd` set to the worktree, so that
  // intent's tasks land only in its own `.hedgehog/hedgehog.db`, per this
  // feature's DB-shape rule (worktree.mjs's file header). `ensureDb`
  // (this file) creates that DB from the intent files the new branch
  // already carries — no different from a fresh clone.
  for (const { intentId, path } of worktreesCreated) {
    try {
      execFileSync(process.execPath, [fileURLToPath(import.meta.url), 'plan'], {
        cwd: path,
        stdio: 'inherit',
        env: { ...process.env, HEDGEHOG_NO_UPDATE_CHECK: '1' },
      });
    } catch (err) {
      console.error(
        `${yellow('Worktree created but its own `hedgehog plan` failed:')} ${bold(intentId)}\n` +
          `  ${dim(err.message)}\n  cd ${path} && hedgehog plan\n`,
      );
    }
  }

  for (const id of result.once) {
    console.log(`  ${green('compiled')}  ${id} ${dim('(once — one task for the whole build)')}`);
  }
  for (const id of result.compiled) console.log(`  ${green('compiled')}  ${id}`);
  for (const id of result.skipped) console.log(`  ${dim('skipped')}  ${id} ${dim('(already compiled)')}`);
  for (const id of result.reopened) {
    console.log(
      `  ${bold('reopened')}  ${id} ${dim('(once — new scope landed under it; it must run again)')}`,
    );
  }
  console.log(
    `\n${green(bold('Plan complete.'))} ${dim(`${result.compiled.length} intent(s) compiled, ${result.skipped.length} skipped`)}\n`,
  );

  // A plain `plan` is where someone lands after editing core.yaml,
  // expecting the edit to take. It won't — already-compiled tasks carry
  // their own copy of the layer's fields — so say so here rather than
  // letting the run report "0 compiled" and look like a no-op.
  const driftDb = openDb({ readOnly: true });
  let drifted;
  try {
    warnSingularModuleIdsAtPlan(core, driftDb);
    drifted = detectDrift(driftDb, core, { overrides });
  } finally {
    driftDb.close();
  }
  if (drifted.length > 0) {
    console.log(
      `${yellow(bold('Core drift.'))} ${drifted.length} already-compiled task(s) no longer match ${bold(corePath)}.\n` +
        `Compiling does not revisit them. Run ${bold('hedgehog status')} to see the divergence,\n` +
        `or ${bold('hedgehog plan --recompile')} to rewrite the not-started ones.\n`,
    );
  }

  // Only worth opening when this run actually changed the graph's shape
  // — a plan run that compiled nothing (every intent already had tasks)
  // would just re-open what's already open.
  if (result.compiled.length === 0) return;

  if (!wantsOpen) {
    console.log(`${dim('Run')} ${bold('hedgehog graph')} ${dim('to view the build graph.')}\n`);
    return;
  }

  // planTasks's own db handle is closed by this point: the graph server
  // opens its own connection in a separate process, and holding two
  // write-capable handles on the same sqlite file across that handoff
  // invites lock contention for no benefit.
  const { port } = await startOrReuseGraphServer();
  presentGraphUrl(`http://localhost:${port}`);
}

// Parses `hedgehog intent add` args into the same record shape
// src/db/intent.mjs#normalizeIntent expects. Two sources: `--file <path>`
// (a JSON file matching the intent record shape verbatim), or flags —
// `--id`, `--goal`, `--outcome`, `--priority`, repeatable `--rule`
// / `--constraint` / `--acceptance` / `--depends-on`. Mixing the two
// is rejected: one intent, one unambiguous source.
async function parseIntentArgs(args) {
  const fileIdx = args.indexOf('--file');
  const hasFlags = args.some((a) => a.startsWith('--') && a !== '--file');

  if (fileIdx !== -1) {
    if (hasFlags) {
      throw new Error('--file cannot be combined with other intent flags');
    }
    const filePath = args[fileIdx + 1];
    if (!filePath) throw new Error('--file requires a path');
    const text = await readFile(resolve(DEST_ROOT, filePath), 'utf8');
    return JSON.parse(text);
  }

  const record = { rules: [], constraints: [], acceptance: [], depends_on: [] };
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    const value = args[i + 1];
    switch (flag) {
      case '--id':
        record.id = value;
        i++;
        break;
      case '--goal':
        record.goal = value;
        i++;
        break;
      case '--outcome':
        record.outcome = value;
        i++;
        break;
      case '--priority':
        record.priority = Number(value);
        i++;
        break;
      case '--rule':
        record.rules.push(value);
        i++;
        break;
      case '--constraint':
        record.constraints.push(value);
        i++;
        break;
      case '--acceptance':
        record.acceptance.push(value);
        i++;
        break;
      case '--depends-on':
        record.depends_on.push(value);
        i++;
        break;
      case '--extends':
        if (!value || value.startsWith('--')) throw new Error('--extends requires a module name');
        record.extends = value;
        i++;
        break;
      default:
        throw new Error(`Unknown intent flag: ${flag}`);
    }
  }
  return record;
}

const INTENT_ADD_USAGE = [
  'Usage: hedgehog intent add --id <id> --goal <goal> --outcome <outcome> [--priority <n>]',
  '         [--rule <r>]... [--constraint <c>]... [--acceptance <a>]... [--depends-on <id>]...',
  '         [--extends <module>]',
  '   or: hedgehog intent add --file <path.json>',
].join('\n');

async function intentCommand(args) {
  await ensureDb();

  const sub = args[0];
  if (sub !== 'add') {
    console.error(
      `${red('Unknown intent subcommand:')} ${sub ?? '(none)'}\n\n${INTENT_ADD_USAGE}\n`,
    );
    process.exitCode = 1;
    return;
  }

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  let record;
  try {
    record = await parseIntentArgs(args.slice(1));
  } catch (err) {
    console.error(
      `${red('Invalid arguments:')} ${err.message}\n\n` +
        `${INTENT_ADD_USAGE}\n`,
    );
    process.exitCode = 1;
    return;
  }

  if (record.extends !== undefined) {
    const corePath = await resolveCorePath();
    const core = corePath ? await loadCore(corePath).catch(() => null) : null;
    if (core && !isModuleAxis(core)) {
      console.error(
        `${red('Failed to add intent:')} --extends needs a module-axis core, and ${bold(core.id)} has no\n` +
          `{module} in any layer scope, so there is no module to extend.\n`,
      );
      process.exitCode = 1;
      return;
    }
  }

  printDbTarget();
  const db = openDb();
  let intent;
  try {
    intent = await addIntent(db, record);
  } catch (err) {
    const idTaken = /UNIQUE constraint failed: intents\.id/.test(err.message);
    console.error(
      `${red('Failed to add intent:')} ${err.message}\n\n` +
        (idTaken
          ? `${bold(record.id)} already exists in the build graph — this includes an intent \`hedgehog abandon\`\n` +
            `reset to 'planned' rather than removed. To change it, edit ${intentFilePath(record.id)}\n` +
            `by hand and run \`hedgehog plan\` to recompile; don't run \`intent add\` again for this id.\n\n`
          : '') +
        `${INTENT_ADD_USAGE}\n`,
    );
    process.exitCode = 1;
    return;
  } finally {
    db.close();
  }

  console.log(`  ${green('added')}  ${intent.id}`);
  console.log(`  ${dim(`${intent.requirements.length} requirement(s), ${intent.depends_on.length} dependency(ies)`)}`);
  await warnSingularModuleId(intent);
}

// On a module-axis core the intent id becomes {module} in every layer's
// scope glob and verify command, and on a core whose generator pluralizes
// it (core.yaml's `pluralizes`, default true), a singular id compiles a
// whole graph scoped to a directory the generator will never write, and
// nothing downstream catches it: plan compiles it, claim hands out a
// packet whose own scaffold command contradicts its ALLOWED SCOPE. A core
// that declares `pluralizes: false` never has this failure mode, so
// warnSingularModuleId and warnSingularModuleIdsAtPlan both skip it —
// see core.pluralizes in src/db/core.mjs for why that lives on the core
// rather than as a hardcoded exception here.
//
// A warning rather than a refusal: plenty of real modules are singular
// (`billing`, `search`), so the convention cannot be enforced without
// rejecting correct ids. Raised here because this is the last moment the
// fix is one file rename — three layers later it is a Correction Protocol
// case across every compiled task.
//
// The convention is a heuristic, not a checkable property of the graph:
// `tasks` and `task` are both structurally valid, and nothing downstream
// knows which one the generator wants. So this only ever reports.
function looksSingular(id) {
  return !/(s|ae|ia|people|children)$/i.test(id);
}

// `intent add` is one route to the compiler among several — `--file`, a
// hand-written intents/*.json, and `db rebuild` all reach it without
// passing through here — so `plan` re-raises the same check where every
// route converges. See planCommand.
async function warnSingularModuleId(intent) {
  const corePath = await resolveCorePath();
  if (!corePath) return;

  let core;
  try {
    core = await loadCore(corePath);
  } catch {
    // A core that will not load is `plan`'s error to report, not this
    // advisory's.
    return;
  }
  if (!isModuleAxis(core)) return;
  if (core.pluralizes === false) return;
  if (intent.extends !== undefined) return;
  if (!looksSingular(intent.id)) return;

  console.log(
    `\n${yellow(bold('Module id looks singular.'))} On this core the intent id is ${bold('{module}')} in\n` +
      `every layer's scope. On some cores the generator pluralizes it, so ${bold(intent.id)} would\n` +
      `compile scope for ${bold(`${intent.id}/`)} while the scaffold command writes ${bold(`${intent.id}s/`)} — worth\n` +
      `checking this core's own generator before ${bold('hedgehog plan')}. If ${bold(`${intent.id}s`)} is the name you\n` +
      `meant, it's still cheap to fix now:\n` +
      `  ${dim(`git mv ${INTENTS_DIR}/${intent.id}.json ${INTENTS_DIR}/${intent.id}s.json`)}\n` +
      `  ${dim(`# edit "id" and every ${intent.id.toUpperCase()}-* requirement id, then:`)}\n` +
      `  ${dim('hedgehog db rebuild')}\n`,
  );
}

// The same advisory at `plan`, where `--file`, a hand-written intent
// file, and `db rebuild` all converge — none of them passes through
// `intent add`, so on those routes this is the first and last cheap
// warning before a whole graph is compiled against the id. It reports
// while every one of an intent's tasks is still unstarted; once work has
// landed the fix is a Correction Protocol case rather than a rename, and
// repeating the `git mv` advice would point at the wrong recovery.
//
// One block for however many ids trip it, rather than repeating the
// per-intent explanation: the reasoning is identical every time, and
// stacking it once per intent buries the list of names under it. The
// recovery is still per-id, so those lines are listed one per name.
function warnSingularModuleIdsAtPlan(core, db) {
  if (!isModuleAxis(core)) return;
  if (core.pluralizes === false) return;

  // Every intent whose tasks have all yet to start, not just the ones
  // this run compiled. `db rebuild` replays the committed intent files
  // *and* compiles their tasks, so a `plan` after it compiles nothing —
  // and that is precisely the route where nothing else has ever looked at
  // the id. The cheap-fix window is "no work has landed yet", which
  // outlasts any single `plan` invocation.
  const singular = db
    .prepare(
      `SELECT i.id FROM intents i
        WHERE i.id <> ?
          AND i.extends_module IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM tasks t
             WHERE t.intent_id = i.id
               AND t.status NOT IN ('proposed','planned','ready')
          )
        ORDER BY i.id`,
    )
    .all(CORE_INTENT_ID)
    .map((row) => row.id)
    .filter(looksSingular);
  if (singular.length === 0) return;

  const many = singular.length > 1;
  console.log(
    `${yellow(bold(many ? `${singular.length} module ids look singular.` : 'Module id looks singular.'))} ` +
      `On this core an intent id is ${bold('{module}')} in\n` +
      `every layer's scope. On some cores the generator pluralizes it, so ${many ? 'each of these would compile' : 'this would compile'}\n` +
      `scope for a directory the scaffold command might never write:\n` +
      singular.map((id) => `  ${bold(id)} ${dim(`— scope ${id}/, generator may instead write ${id}s/`)}`).join('\n') +
      `\n\nThis is a naming convention, not a rule — ${bold('billing')} and ${bold('search')} are ` +
      `legitimately\nsingular, and not every core's generator pluralizes at all — check this core's own\n` +
      `generator before assuming it does. If the plural is what you meant, it is still cheap to fix:\n` +
      singular
        .map(
          (id) =>
            `  ${dim(`git mv ${INTENTS_DIR}/${id}.json ${INTENTS_DIR}/${id}s.json`)}\n` +
            `  ${dim(`# edit "id" and every ${id.toUpperCase()}-* requirement id`)}`,
        )
        .join('\n') +
      `\n  ${dim('hedgehog db rebuild')}\n`,
  );
}

// The passive half of update detection. Printed to stderr, after a
// command's real output, on the commands every host's loop runs anyway —
// so a stale project surfaces itself without anyone thinking to ask.
//
// This lives in the CLI rather than in any one host's hook because every
// host drives the same binary: Claude Code, Cursor, Gemini CLI, OpenCode,
// Windsurf, and GitHub Copilot all reach it through `hedgehog next`, and
// one implementation here covers all of them.
//
// Never throws and never blocks: the answer comes from a day-long cache,
// a missing or unreachable registry reads as "no news", and the notice is
// skipped entirely when output isn't a terminal so it can't corrupt
// anything parsing stdout.
async function noteAvailableUpdate() {
  if (process.env.HEDGEHOG_NO_UPDATE_CHECK) return;
  try {
    const { installed, latest, stale } = await checkForUpdate(DEST_ROOT);
    if (stale) {
      console.error(
        `\n${yellow(bold('Hedgehog update available.'))} ${dim(
          `${installed} → ${latest}. Run \`npx @skyf0xx/hedgehog@latest update\` to refresh this project's agents and skills.`,
        )}`,
      );
    }
  } catch {
    // Advisory only — a failed check is never worth failing a command over.
  }
}

// Whether two paths name the same directory once symlinks are followed.
// `npm link` installs the global package as a symlink to a working tree,
// so comparing the resolved-but-not-dereferenced paths reports "not
// global" for a linked checkout and `ensureGlobalInstall` then installs
// the published release over the link — silently reverting whoever is
// testing a branch. Compares real paths so a link counts as global.
// Falls back to string equality when either side cannot be resolved (the
// global root may legitimately not exist yet).
function samePath(a, b) {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
}

// Hedgehog runs as a global install: every host (Claude Code, Cursor,
// Gemini CLI, OpenCode, Windsurf, GitHub Copilot) drives it through the
// `hedgehog` binary on PATH, and `npx @skyf0xx/hedgehog` is expected to
// arrive at that same global install rather than an ephemeral, unmanaged
// copy. This makes both halves of
// that true on every invocation, before any command's real work starts:
//
// - **No global install yet** (a fresh `npx` fetch, or a dev checkout
//   run directly): install the latest release globally now.
// - **A global install exists but is behind latest** (the running code's
//   own version, not any project's stamped `.hedgehog/version.json` —
//   that stamp answers a different question, whether a project's payload
//   is current): update it to latest now.
//
// Either way this reuses `latestVersion`'s day-long cache, so it costs a
// network round trip at most once a day, not on every invocation. Runs
// unattended — `npm install -g`, no confirmation prompt. Every caller of
// this binary is either an agent driving it non-interactively or a human
// who ran a command expecting it to just work, and there is no stdin
// channel to prompt on in the general case. A failure here (offline,
// permission-restricted global dir, npm itself missing) is swallowed the
// same as a failed staleness check — the current process keeps running on
// whatever code it already loaded rather than failing the command over
// an advisory step.
//
// The install/update itself always runs regardless of `quiet` — silence
// governs only whether this prints, matching `boundary --quiet`'s "exit
// code only, nothing on either stream" contract for shell hooks.
// Returns `{ updated, latest }` — `updated` true only when this call
// actually installed a newer global version this run is not yet running
// on. `init` uses that to put the update command explicitly in its own
// "Next steps" rather than leaving it to be discovered later via
// `status`'s passive nudge, since by the time `init` prints its own
// output the global binary is already ahead of the version this run used
// to scaffold the project.
async function ensureGlobalInstall({ quiet = false } = {}) {
  if (process.env.HEDGEHOG_NO_UPDATE_CHECK) return { updated: false };
  try {
    const globalRoot = execFileSync('npm', ['root', '-g'], {
      encoding: 'utf8',
      timeout: 5_000,
    }).trim();
    const runningFromGlobal = samePath(PKG_ROOT, join(globalRoot, '@skyf0xx/hedgehog'));
    const { latest, stale } = await checkBinaryStaleness(DEST_ROOT, PKG_VERSION);
    if (runningFromGlobal && !stale) return { updated: false };
    if (!latest) return { updated: false };

    execFileSync('npm', ['install', '-g', `@skyf0xx/hedgehog@${latest}`], {
      stdio: 'ignore',
      timeout: 60_000,
    });
    if (!quiet) {
      console.error(
        `\n${dim(
          runningFromGlobal
            ? `Updated hedgehog ${PKG_VERSION} → ${latest}. This run continues on ${PKG_VERSION}; the next command picks up ${latest}.`
            : `Installed hedgehog ${latest} globally. Future commands resolve to it directly.`,
        )}`,
      );
    }
    return { updated: runningFromGlobal, latest };
  } catch {
    // Advisory only — a failed check or install is never worth failing a
    // command over.
    return { updated: false };
  }
}

async function nextCommand() {
  await ensureDb();

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  const db = openDb();
  let packet;
  let stalled;
  try {
    packet = nextTask(db);
    stalled = stalledTasks(db);
  } finally {
    db.close();
  }

  if (!packet) {
    // A stalled task is not pickable, so without naming it here "no ready
    // task" reads identically whether the build is finished or wedged on
    // a failed verification.
    if (stalled.length > 0) {
      console.error(`${red(bold('No ready task, but the graph is blocked.'))}\n`);
      printStalledTasks(stalled);
      // `verify` refuses anything that isn't `building` and leased to
      // the caller, so a blocked task has to go back through the queue
      // — retry, claim, then verify — rather than straight to verify.
      console.error(
        `\nFix the work, then ${bold('hedgehog retry <task-id>')} and claim it again.\n`,
      );
      process.exitCode = 1;
      return;
    }
    console.log(`${dim('No ready task.')} Nothing is planned with all dependencies complete.\n`);
    await noteAvailableUpdate();
    return;
  }

  // A blocked task elsewhere in the graph doesn't stop this ready task
  // from being handed out — leases are scoped to disjoint work, so an
  // unrelated block is no reason to halt everything else. But it's easy
  // to miss otherwise: the queue keeps producing ready tasks right up
  // until it doesn't, and a block can sit unnoticed the whole time. This
  // warns without withholding the packet.
  if (stalled.length > 0) {
    console.error(`${yellow(bold(`${stalled.length} task(s) blocked elsewhere in the graph:`))}`);
    printStalledTasks(stalled);
    console.error('');
  }

  console.log(formatNext(packet, await resolveActiveCore(), packetExists));
  await noteAvailableUpdate();
}

function printStalledTasks(stalled) {
  for (const task of stalled) {
    const reason = BLOCKED_REASON_LABELS[task.blocked_reason] ?? task.blocked_reason;
    console.error(`  ${red('✗')} ${bold(task.id)}   ${task.layer}   ${dim(reason)}`);
  }
}

// Mirrors, read-only, the condition verifyTask's own Phase 0
// (claimForVerify) enforces: after expired leases are reaped, the task
// must be `building` and leased to `owner`. The expiry predicate is
// claim.mjs#reapExpiredLeases's, kept identical so this can't disagree
// with the check it's standing in for. Writes nothing and reaps nothing
// — the authoritative check, with its state changes, stays in verify.mjs.
const VERIFIABLE_BY_SQL = `
  SELECT 1 FROM tasks
  WHERE id = ? AND status = 'building' AND lease_owner = ?
    AND (lease_expires_at IS NULL OR lease_expires_at >= datetime('now'))
`;

function taskVerifiableBy(db, taskId, owner) {
  return db.prepare(VERIFIABLE_BY_SQL).get(taskId, owner) !== undefined;
}

// The declared-binary gate for one task: resolves the task's layer in
// the core definition and returns { layer, missing } when that layer's
// `requires:` names binaries this environment can't find, or null when
// there's nothing to say (no core, unknown task/layer, nothing missing).
//
// Runs ahead of verifyTask so the verify command is never handed to a
// shell that will answer `exit 127` with no context. Deliberately makes
// no state change: the task keeps its lease and its `building` status,
// so installing the binary and re-running `hedgehog verify` is the whole
// fix — no unblocking step, and no failed verification recorded for
// something that never ran.
//
// It only speaks for a caller who could actually verify this task. A
// caller holding no lease, or a stale one, has a different problem, and
// telling them to install a binary would send them off to fix something
// that isn't in their way — so this stays quiet and lets verifyTask
// report the real ownership/state error. Nothing is lost by deferring:
// claimForVerify throws before any verify command runs, so falling
// through still records no failed verification.
async function missingBinariesForTask(db, taskId, owner) {
  if (!taskVerifiableBy(db, taskId, owner)) return null;

  const row = db.prepare('SELECT layer FROM tasks WHERE id = ?').get(taskId);
  if (row === undefined) return null;

  const corePath = await resolveCorePath();
  if (!corePath) return null;

  let core;
  try {
    core = await loadCore(corePath);
  } catch {
    // An unloadable core.yaml is `plan`'s error to report; don't turn it
    // into a confusing failure of an unrelated verify.
    return null;
  }

  const layer = core.layers.find((l) => l.id === row.layer);
  if (!layer) return null;

  const missing = missingBinaries(layer.requires);
  return missing.length === 0 ? null : { layer: layer.id, missing };
}

// What an out-of-scope path most likely is, and what to do about it.
// "Outside allowed scope" is true of every offending path and tells the
// reader nothing about which situation they're in — a package shell the
// layer itself had to create, shared config a fix touched, or a genuine
// stray — and each wants a different next move. The workspace-specific
// cases come from the core's own `scope_hints` (core.yaml), checked in
// declaration order; the build graph's own state is the one hint every
// core shares.
//
// Evidence-only, like core.mjs's lint: an unrecognised path gets no
// annotation rather than a guessed one.
const BUILD_GRAPH_HINT =
  'build-graph state — intents, overrides and friction are committed by the command that writes them, not by a layer';

function scopeHintFor(path, core) {
  const segments = path.split('/').filter((s) => s !== '');
  for (const { match, hint } of core?.scope_hints ?? []) {
    if (match.some((glob) => matchesGlob(segments, glob))) return hint;
  }
  return path.startsWith('.hedgehog/') ? BUILD_GRAPH_HINT : null;
}

async function verifyCommand(args) {
  await ensureDb();

  const taskId = args[0];
  const ownerIdx = args.indexOf('--owner');
  const owner = ownerIdx !== -1 ? args[ownerIdx + 1] : undefined;
  if (!taskId || !owner) {
    console.error(`${red('Usage:')} hedgehog verify <task-id> --owner <owner>\n`);
    process.exitCode = 1;
    return;
  }

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  printDbTarget();
  const db = openDb();
  let result;
  try {
    const blockers = await missingBinariesForTask(db, taskId, owner);
    if (blockers) {
      const list = blockers.missing.map((b) => bold(b)).join(', ');
      console.error(
        `${red(bold('Missing required binaries.'))} Task ${bold(taskId)} (layer ${bold(blockers.layer)}) was not verified.\n`,
      );
      console.error(`Not found on PATH: ${list}`);
      console.error(
        `${dim(`Declared by layer "${blockers.layer}" in core.yaml (requires:). The verify command was not run.`)}`,
      );
      console.error(
        `${dim('Install them, or put them on the PATH of the shell running hedgehog — an interactive login shell may see binaries a non-interactive one does not — then re-run this command.')}\n`,
      );
      process.exitCode = 1;
      return;
    }
    const overrides = await loadOverrides();
    result = await verifyTask(db, taskId, owner, overrides);
  } catch (err) {
    console.error(`${red('Verify failed:')} ${err.message}\n`);
    process.exitCode = 1;
    return;
  } finally {
    db.close();
  }

  if (result.outcome === 'scope_violation') {
    console.error(`${red(bold('Scope violation.'))} Task ${bold(taskId)} is now ${bold('blocked')}.\n`);
    console.error('Touched paths outside allowed scope:');
    const activeCore = await resolveActiveCore();
    for (const path of result.offending) {
      console.error(`  ${red('✗')} ${path}`);
      const hint = scopeHintFor(path, activeCore);
      if (hint) console.error(`      ${dim(hint)}`);
    }
    console.error();
    process.exitCode = 1;
    return;
  }

  if (result.outcome === 'failed') {
    console.error(`${red(bold('Verification failed.'))} Task ${bold(taskId)} is now ${bold('blocked')} (exit ${result.exitCode}).\n`);
    if (result.output) console.error(result.output);
    process.exitCode = 1;
    return;
  }

  console.log(`${green(bold('Verified.'))} Task ${bold(taskId)} is now ${bold('complete')}.`);
  if (result.noop && result.verifyRan) {
    console.log(`  ${dim('no-op — verify command passed; nothing in scope to commit')}`);
  } else if (result.noop) {
    console.log(`  ${dim('no-op — nothing in scope to verify or commit')}`);
  } else if (result.commitSha) {
    console.log(`  ${dim('commit')}  ${result.commitSha}`);
  }
  if (result.unlocked.length === 0) {
    console.log(`  ${dim('no dependents unlocked')}`);
  } else {
    for (const id of result.unlocked) console.log(`  ${green('ready')}  ${id}`);
  }
  if (result.intentComplete) {
    console.log(`  ${green('intent complete')}  ${dim('every task for this intent is done')}`);
  }

  // The one comparison in the circuit. Each layer's verify_command runs
  // the tests that layer itself wrote, so it measures internal
  // consistency and never coverage of what was asked — a layer that
  // builds half an intent and tests that half exhaustively is green.
  // Closing the last layer is the moment the intent is claimed done, so
  // that is where what was requested gets printed back to be read against
  // what was built. It is not a machine-checkable gate; it cannot be. Its
  // value is that the comparison happens at all, once.
  if (result.completedIntent) {
    const { id, goal, outcome } = result.completedIntent;
    console.log('');
    console.log(`${bold('INTENT CHECK')}  ${bold(id)}  ${dim('— this closed the last layer of this intent.')}`);
    console.log(`  ${dim('GOAL')}     ${goal}`);
    console.log(`  ${dim('OUTCOME')}  ${outcome}`);
    console.log('');
    console.log(dim('  Confirm the work built across this intent\'s layers covers the above.'));
    console.log(dim('  Anything asked for and not built is a Correction Protocol case now,'));
    console.log(dim('  not a later discovery. Nothing else in the build checks this.'));
    console.log('');
  }

  // Fires once per project — see community.mjs. Deliberately last: after
  // the gate's own output, not before it. Suppressed by HEDGEHOG_NO_COMMUNITY_PROMPT
  // for ephemeral workflows (temp-dir installs with no persistent .hedgehog/ to track
  // cooldown state) that would otherwise re-fire on every invocation.
  const starJustShown = process.env.HEDGEHOG_NO_COMMUNITY_PROMPT
    ? false
    : await shouldPromptForStar(DEST_ROOT, { intentComplete: result.intentComplete });
  if (starJustShown) {
    console.log(formatStarPrompt());
    console.log('');
  }

  // Independent second ask, gated on the star question already having a
  // pre-existing answer or deferral — never on the same verify call that
  // just showed the star prompt for the first time. See
  // shouldPromptForShowcase for why `starJustShown` has to come from
  // here rather than being re-derived from state.
  if (!process.env.HEDGEHOG_NO_COMMUNITY_PROMPT &&
      (await shouldPromptForShowcase(DEST_ROOT, { intentComplete: result.intentComplete, starJustShown }))) {
    console.log(formatShowcasePrompt());
    console.log('');
  }
}

// Prints the full task packet for each task in `tasks`, read back from
// the graph after the claim landed. Claiming moves a task to `building`,
// which takes it out of `hedgehog next`'s candidate set — so if claim
// doesn't print the packet here, the STATUS/ALLOWED SCOPE/VERIFICATION an
// agent is supposed to be dispatched with is no longer reachable from any
// command. (`hedgehog show <task-id>` reprints it later.)
async function printPackets(tasks) {
  const activeCore = await resolveActiveCore();
  const db = openDb();
  try {
    for (const task of tasks) {
      const packet = taskPacket(db, task.id);
      if (!packet) continue;
      console.log();
      console.log(formatPacket(packet, taskStatusLine(packet.task), activeCore, packetExists));
    }
  } finally {
    db.close();
  }
  console.log();
}

// `hedgehog claim [<task-id>] --owner <owner> [--count <n>]` — atomically
// claims up to `count` mutually non-conflicting ready tasks (claimTasks's
// fan-out, item 13), or the one named task, and prints each claimed
// task's full packet plus which owner now holds it.
async function claimCommand(args) {
  await ensureDb();

  // A leading non-flag argument names one specific task; without it this
  // is the fan-out claim it has always been.
  const taskId = args[0] && !args[0].startsWith('--') ? args[0] : undefined;
  const ownerIdx = args.indexOf('--owner');
  const owner = ownerIdx !== -1 ? args[ownerIdx + 1] : undefined;
  const countIdx = args.indexOf('--count');
  const count = countIdx !== -1 ? Number(args[countIdx + 1]) : 1;
  if (!owner) {
    console.error(
      `${red('Usage:')} hedgehog claim --owner <owner> [--count <n>]\n   or: hedgehog claim <task-id> --owner <owner>\n`,
    );
    process.exitCode = 1;
    return;
  }
  if (taskId && countIdx !== -1) {
    console.error(`${red('--count cannot be combined with a task id')} — a targeted claim takes exactly one task.\n`);
    process.exitCode = 1;
    return;
  }

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  printDbTarget();

  if (taskId) {
    await claimOneCommand(taskId, owner);
    return;
  }

  const db = openDb();
  let claimed, blocked;
  try {
    ({ claimed, blocked } = claimTasks(db, { owner, count }));
  } finally {
    db.close();
  }

  // Stop-the-line: claimTasks refuses the whole batch, in any module,
  // while any task anywhere is blocked — see its own comment in
  // claim.mjs. A targeted `hedgehog claim <task-id>` is unaffected, which
  // is how the blocked task itself gets reclaimed after `hedgehog retry`.
  if (blocked.length > 0) {
    console.error(`${red(bold('Claim refused.'))} ${blocked.length} task(s) blocked:\n`);
    for (const task of blocked) {
      const reason = BLOCKED_REASON_LABELS[task.blocked_reason] ?? task.blocked_reason;
      console.error(`  ${red('✗')} ${bold(task.id)}   ${task.layer}   ${dim(reason)}`);
    }
    console.error(
      `\nFix the work, then ${bold('hedgehog retry <task-id>')} before claiming more.\n`,
    );
    process.exitCode = 1;
    return;
  }

  if (claimed.length === 0) {
    console.log(`${dim('No claimable task.')} Nothing is ready with no lease held.\n`);
    return;
  }

  if (claimed.length > 1) {
    console.log(`${green(bold('Claimed.'))} ${claimed.length} task(s) to ${bold(owner)}.`);
  } else {
    console.log(`${green(bold('Claimed.'))} Task ${bold(claimed[0].id)} leased to ${bold(owner)}.`);
  }
  for (const task of claimed) {
    if (claimed.length > 1) console.log(`  ${bold(task.id)}`);
    console.log(`  ${dim('expires')}  ${task.lease_expires_at}`);
  }
  await printPackets(claimed);
}

// The targeted half of `claim`: one named task, or a non-zero exit
// naming which precondition refused it. Never exits 0 without having
// claimed something — an operator breaking a starvation tie has to be
// able to tell "claimed" from "matched nothing" by exit code alone.
async function claimOneCommand(taskId, owner) {
  const db = openDb();
  let result;
  try {
    result = claimTask(db, taskId, { owner });
  } finally {
    db.close();
  }

  if (result.claimed) {
    console.log(`${green(bold('Claimed.'))} Task ${bold(taskId)} leased to ${bold(owner)}.`);
    console.log(`  ${dim('expires')}  ${result.task.lease_expires_at}`);
    await printPackets([result.task]);
    return;
  }

  process.exitCode = 1;

  if (result.reason === 'no_such_task') {
    console.error(`${red('No such task:')} ${bold(taskId)}${dim(` (in ${dbAbsPath()})`)}\n`);
    return;
  }
  if (result.reason === 'not_claimable') {
    const held = result.task.lease_owner ? `, leased to ${result.task.lease_owner}` : '';
    console.error(
      `${red('Not claimable.')} Task ${bold(taskId)} is ${bold(result.task.status)}${held}.\n` +
        (result.task.status === 'blocked'
          ? `\nReturn it to the queue first: ${bold(`hedgehog retry ${taskId}`)}\n`
          : '\n'),
    );
    return;
  }
  if (result.reason === 'incomplete_dependencies') {
    console.error(`${red('Not claimable.')} Task ${bold(taskId)} is waiting on:\n`);
    for (const dep of result.incomplete) {
      console.error(`  ${red('✗')} ${bold(dep.id)}   ${dep.layer}   ${dep.status}`);
    }
    console.error();
    return;
  }
  if (result.reason === 'conflict') {
    console.error(`${red('Not claimable.')} Task ${bold(taskId)} conflicts with work in flight:\n`);
    for (const { task, kind } of result.conflicting) {
      console.error(`  ${red('✗')} ${bold(task.id)}   ${task.status}   ${dim(`(${kind})`)}`);
    }
    console.error(
      `\nWait for those to finish, or ${bold('hedgehog release')} them, then claim again.\n`,
    );
    return;
  }
  console.error(`${red('Not claimed.')} A concurrent claim took ${bold(taskId)} first.\n`);
}

// `hedgehog retry <task-id>` — the transition out of `blocked`, for any
// blocked_reason. A failed verification and a scope violation are the
// loop's normal failure cases, but `release` only accepts `building` and
// `verify` only accepts a task leased to the caller, so before this
// command a blocked task had no CLI path back into the queue at all.
async function retryCommand(args) {
  await ensureDb();

  const taskId = args[0] && !args[0].startsWith('--') ? args[0] : undefined;
  if (!taskId) {
    console.error(`${red('Usage:')} hedgehog retry <task-id>\n`);
    process.exitCode = 1;
    return;
  }

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  printDbTarget();

  const db = openDb();
  let result;
  try {
    result = retryTask(db, taskId);
  } finally {
    db.close();
  }

  if (!result.retried) {
    process.exitCode = 1;
    if (result.reason === 'no_such_task') {
      console.error(`${red('No such task:')} ${bold(taskId)}${dim(` (in ${dbAbsPath()})`)}\n`);
      return;
    }
    console.error(
      `${red('Not retried.')} Task ${bold(taskId)} is ${bold(result.task.status)}, not ${bold('blocked')}.\n`,
    );
    return;
  }

  const reason = BLOCKED_REASON_LABELS[result.from] ?? result.from;
  console.log(
    `${green(bold('Retried.'))} Task ${bold(taskId)} is back to ${bold('planned')} ${dim(`(was blocked: ${reason})`)}`,
  );
  console.log(`  ${dim('claim it with')}  hedgehog claim ${taskId} --owner <owner>`);
}

// `hedgehog reopen <task-id> --confirm` — the transition out of
// `complete`, for a Correction Protocol fix: a downstream layer reveals
// an upstream one (already verified, committed, and possibly built upon)
// was wrong. `retry` only returns a `blocked` task to `planned`; nothing
// else in the CLI moves a `complete` task backward, which left a
// Correction Protocol fix with no path but a hand-authored commit
// outside `hedgehog verify` entirely (see the issue this command closes).
//
// `--confirm` is required and is the whole difference from `retry`'s
// UX: retrying a blocked task undoes nothing that shipped, but reopening
// a complete task does, transitively, for everything built on top of it
// — that's consequential enough to need the caller to say so explicitly
// rather than default to it.
// Whether each reopened task's earlier close ran its verify command: a
// passed verifications row, a no-op record's `verify_ran`, or otherwise a
// commit close. A reconciled or fast-pathed task closed with no verify
// run. See src/db/reopened.mjs for how verify uses the answer.
async function reopenedRecordsFor(db, taskIds) {
  const noopRecords = await loadNoopRecords();
  const reconciled = await loadReconciliations();
  const fastpathed = new Set([...(await loadFastpaths()).values()].flatMap((r) => r.tasks));
  const passed = db.prepare("SELECT 1 FROM verifications WHERE task_id = ? AND status = 'passed'");
  return taskIds.map((task) => {
    let verifyRan;
    if (passed.get(task) !== undefined) verifyRan = true;
    else if (noopRecords.has(task)) verifyRan = noopRecords.get(task).verify_ran;
    else verifyRan = !reconciled.has(task) && !fastpathed.has(task);
    return { task, verify_ran: verifyRan };
  });
}

async function reopenCommand(args) {
  await ensureDb();

  const taskId = args[0] && !args[0].startsWith('--') ? args[0] : undefined;
  const confirmed = args.includes('--confirm');
  if (!taskId) {
    console.error(`${red('Usage:')} hedgehog reopen <task-id> --confirm\n`);
    process.exitCode = 1;
    return;
  }
  if (!confirmed) {
    console.error(
      `${red('Refused.')} Reopening ${bold(taskId)} undoes a completed, committed layer and\n` +
        `every completed layer built on top of it. Re-run with ${bold('--confirm')} to proceed:\n\n` +
        `  hedgehog reopen ${taskId} --confirm\n`,
    );
    process.exitCode = 1;
    return;
  }

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  printDbTarget();

  const db = openDb();
  let result;
  let reopenedRecords = [];
  try {
    result = reopenTask(db, taskId);
    if (result.reopened) reopenedRecords = await reopenedRecordsFor(db, result.reopenedIds);
  } finally {
    db.close();
  }

  if (!result.reopened) {
    process.exitCode = 1;
    if (result.reason === 'no_such_task') {
      console.error(`${red('No such task:')} ${bold(taskId)}${dim(` (in ${dbAbsPath()})`)}\n`);
      return;
    }
    console.error(
      `${red('Not reopened.')} Task ${bold(taskId)} is ${bold(result.task.status)}, not ${bold('complete')}.\n`,
    );
    return;
  }

  await writeReopenedRecords(reopenedRecords);

  console.log(
    `${green(bold('Reopened.'))} ${bold(result.reopenedIds.length)} task(s) back to ${bold('planned')}: ${result.reopenedIds.join(', ')}`,
  );
  if (result.reopenedIntentIds.length > 0) {
    console.log(`  ${bold('Intents reactivated:')} ${result.reopenedIntentIds.join(', ')}`);
  }
  console.log(`  ${dim('claim the fix with')}  hedgehog claim ${taskId} --owner <owner>`);
  console.log(
    `  ${bold('Commit')} ${REOPENED_DIR}/ ${dim('— it keeps these tasks open across `hedgehog db rebuild` until each verifies again.')}`,
  );
  if (result.stillInFlight.length > 0) {
    console.log(
      `\n${yellow(bold('Downstream, not reopened'))} (not complete — nothing shipped yet to invalidate):`,
    );
    for (const t of result.stillInFlight) {
      console.log(`  ${bold(t.id)}   ${t.status}`);
    }
  }
  console.log(
    `\n${dim('Hand-committing the fix instead of running it through')} ${bold('hedgehog verify')}${dim('? Credit each reopened task afterward with')} ${bold('hedgehog reconcile confirm <task-id> --reason "<why>"')}${dim('.')}`,
  );
}

// `hedgehog show <task-id>` — the same packet `next` prints, for a task
// named by id whatever its status. Read-only: claims nothing, changes
// nothing.
async function showCommand(args) {
  await ensureDb();

  const taskId = args[0];
  if (!taskId) {
    console.error(`${red('Usage:')} hedgehog show <task-id>\n`);
    process.exitCode = 1;
    return;
  }

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  const db = openDb();
  let packet;
  try {
    packet = taskPacket(db, taskId);
  } finally {
    db.close();
  }

  if (!packet) {
    console.error(`${red('No such task:')} ${bold(taskId)}${dim(` (in ${dbAbsPath()})`)}\n`);
    process.exitCode = 1;
    return;
  }

  console.log(
    formatPacket(packet, taskStatusLine(packet.task), await resolveActiveCore(), packetExists),
  );
}

// `hedgehog release <task-id> --owner <owner>` — hands a claimed task
// back to `ready` without marking it blocked, for an agent stopping
// cleanly before finishing.
async function releaseCommand(args) {
  await ensureDb();

  const taskId = args[0];
  const ownerIdx = args.indexOf('--owner');
  const owner = ownerIdx !== -1 ? args[ownerIdx + 1] : undefined;
  if (!taskId || !owner) {
    console.error(`${red('Usage:')} hedgehog release <task-id> --owner <owner>\n`);
    process.exitCode = 1;
    return;
  }

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  printDbTarget();

  const db = openDb();
  let result;
  try {
    result = releaseTask(db, taskId, owner);
  } finally {
    db.close();
  }

  if (!result.released) {
    process.exitCode = 1;
    if (result.reason === 'no_such_task') {
      console.error(`${red('No such task:')} ${bold(taskId)}${dim(` (in ${dbAbsPath()})`)}\n`);
      return;
    }
    console.error(
      `${red('Not released.')} Task ${bold(taskId)} is ${bold(result.task.status)}${
        result.task.lease_owner ? `, leased to ${bold(result.task.lease_owner)}` : ''
      } — not ${bold('building')} under ${bold(owner)}.\n` +
        (result.task.status === 'blocked'
          ? `\nReturn a blocked task to the queue with: ${bold(`hedgehog retry ${taskId}`)}\n`
          : ''),
    );
    return;
  }

  console.log(`${green(bold('Released.'))} Task ${bold(taskId)} is now ${bold('ready')}.`);
}

// `hedgehog renew <task-id> --owner <owner> [--minutes <n>]` — extends a
// held lease, for an agent still working past the original lease window.
async function renewCommand(args) {
  await ensureDb();

  const taskId = args[0];
  const ownerIdx = args.indexOf('--owner');
  const owner = ownerIdx !== -1 ? args[ownerIdx + 1] : undefined;
  const minutesIdx = args.indexOf('--minutes');
  const minutes = minutesIdx !== -1 ? Number(args[minutesIdx + 1]) : 45;
  if (!taskId || !owner) {
    console.error(`${red('Usage:')} hedgehog renew <task-id> --owner <owner> [--minutes <n>]\n`);
    process.exitCode = 1;
    return;
  }

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  printDbTarget();

  const db = openDb();
  let result;
  try {
    result = renewLease(db, taskId, owner, minutes);
  } finally {
    db.close();
  }

  if (!result.renewed) {
    process.exitCode = 1;
    if (result.reason === 'no_such_task') {
      console.error(`${red('No such task:')} ${bold(taskId)}${dim(` (in ${dbAbsPath()})`)}\n`);
      return;
    }
    console.error(
      `${red('Not renewed.')} Task ${bold(taskId)} is ${bold(result.task.status)}${
        result.task.lease_owner ? `, leased to ${bold(result.task.lease_owner)}` : ''
      } — not leased to ${bold(owner)}.\n`,
    );
    return;
  }

  console.log(`${green(bold('Renewed.'))} Task ${bold(taskId)}'s lease extended by ${minutes} minute(s).`);
}

// Heuristic problems with the project's own core definition, rendered for
// `hedgehog status`. Surfaced here because status is the command every
// session starts with, and a core-definition smell is a build-wide fact
// rather than one task's: a layer whose verify command doesn't reach the
// verify_radius it declared lets a task break a neighbour and still
// commit green, and nothing later in the loop will say so. Warnings only
// — the certainties throw from validateCore, on load.
async function coreWarningLines() {
  const corePath = await resolveCorePath();
  if (!corePath) return [];
  const label = relative(DEST_ROOT, corePath) || corePath;
  let core;
  try {
    core = await loadCore(corePath);
  } catch (err) {
    // Every other command that loads the core fails outright on this; say
    // so here rather than letting `hedgehog status` die with a stack.
    return ['', `${red('CORE')}  ${bold(label)} is invalid: ${err.message}`];
  }
  const warnings = lintCore(core);
  if (warnings.length === 0) return [];
  return [
    '',
    `${yellow('CORE WARNINGS')}  ${dim(label)}`,
    ...warnings.map((warning) => `  ${yellow('!')} ${warning}`),
  ];
}

// `--brief` answers one question — is anything `building` or
// `verifying` — and prints one line. It exists because `hedgehog-daily`
// asks that question before every change request, including the ones
// that end in a two-line edit, and the full report below costs a core
// load, a drift comparison, a readiness simulation, an override scan,
// a commit-gate probe and an update check to answer it. The default
// report is unchanged: this adds a cheaper question, it does not
// replace the existing one, and a "yes" here is the cue to read the
// full report.
async function statusCommand(args = []) {
  const brief = args.includes('--brief');

  await ensureDb();

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  if (brief) {
    const db = openDb();
    let inFlight;
    try {
      // Same reaping contract as the full report — a dead agent's
      // expired lease must not read as in-flight work on either path.
      reapExpiredLeases(db);
      inFlight = inFlightTasks(db);
    } finally {
      db.close();
    }
    console.log(formatBrief(inFlight));
    return;
  }

  // Drift needs the core definition to compare against. A project
  // without one yet (deferred install, pre-bootstrap) simply gets the
  // status it always got; an unparseable one is reported but never
  // allowed to take `status` down — it's the command every session
  // starts with.
  let core = null;
  const corePath = await resolveCorePath();
  if (corePath) {
    try {
      core = await loadCore(corePath);
    } catch (err) {
      console.error(
        `${yellow('Core definition unreadable:')} ${corePath} — ${err.message}\n${dim('Drift against core.yaml cannot be checked.')}\n`,
      );
    }
  }

  // Loaded whether or not a core resolved: drift is the only consumer
  // that needs `core` composed against these, and graphStatus already
  // gates that on `core` itself. The orphan check reads task ids out of
  // the database, so it is answerable — and worth answering — on a
  // project whose core.yaml is missing or unparseable. A missing
  // overrides directory reads as an empty Map (loadOverrides), so this
  // costs nothing on a project that has never written one.
  //
  // A malformed override file throws, and for the same reason an
  // unparseable core.yaml doesn't take `status` down, neither may this:
  // status is the command every session starts with, and the report of
  // the broken file is more useful than an aborted overview.
  let overrides = new Map();
  try {
    overrides = await loadOverrides();
  } catch (err) {
    console.error(
      `${yellow('Override file unreadable:')} ${err.message}\n${dim('Scope overrides are ignored until it parses.')}\n`,
    );
  }

  const db = openDb();
  let result;
  try {
    // A task whose lease expired with no intervening `claim`/`verify`
    // call is still sitting in `building`/`verifying` in the DB —
    // without this, status keeps reporting a dead agent's task as
    // in-flight indefinitely, and `hedgehog retry` refuses it as "not
    // blocked" until some other command happens to reap it first.
    reapExpiredLeases(db);
    result = graphStatus(db, { core, overrides });
    result.worktrees = await graphWorktreeStatus(db);
  } finally {
    db.close();
  }

  // Declared-binary check (core.yaml's `requires:`) rides on `status`
  // because status is what a fresh session runs first — that's the point
  // at which "this core needs terraform" is a setup fact rather than an
  // opaque exit 127 twenty minutes into the build. Reuses the `core`
  // already loaded above for drift — a project with no core definition
  // yet, or one that failed to parse (reported above already), has
  // nothing to check and reports nothing here either.
  if (core) result.missingRequirements = coreMissingRequirements(core);

  console.log(formatStatus(result));

  // Whether the commit gate is actually enforcing. This is reported at
  // the start of every session because a gate that isn't running looks
  // exactly like one that is — `.git/hooks` exists, `lefthook.yml` is
  // committed, and a passing commit prints nothing to tell the two
  // apart. Nothing else in the discipline would notice.
  const gate = await commitGateStatus(DEST_ROOT);
  const gateText = formatCommitGate(gate);
  if (gateText) {
    console.log('');
    console.log(gate.state === 'active' ? dim(gateText) : yellow(gateText));
  }

  const warningLines = await coreWarningLines();
  if (warningLines.length > 0) console.log(warningLines.join('\n'));

  await noteAvailableUpdate();
}

// `hedgehog ready` — read-only preview of what a `hedgehog claim` call
// would claim right now, and why anything ready is held back. Claims
// nothing.
async function readyCommand() {
  await ensureDb();

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  const db = openDb();
  let result;
  try {
    result = readyTasks(db);
  } finally {
    db.close();
  }

  console.log(formatReady(result));
}

// `hedgehog quiesce` — reports whether anything is still in flight
// (`building` or `verifying`), for a caller that has stopped dispatching
// and wants to know it's safe to treat the graph as settled. Claims and
// changes nothing; exits non-zero when the graph isn't quiesced yet so a
// caller can poll it in a loop or script.
async function quiesceCommand() {
  await ensureDb();

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  const db = openDb();
  let inFlight;
  try {
    reapExpiredLeases(db);
    ({ inFlight } = graphStatus(db));
  } finally {
    db.close();
  }

  if (inFlight.length === 0) {
    console.log(`${green(bold('Quiesced.'))} Nothing in flight.`);
    return;
  }

  console.error(`${yellow(bold('Not quiesced.'))} ${inFlight.length} task(s) still in flight:\n`);
  for (const task of inFlight) {
    console.error(`  ${task.id}   ${task.status}    owner: ${task.lease_owner}`);
  }
  process.exitCode = 1;
}

// `hedgehog boundary [--quiet] [--handoff]` — is this a good moment to
// clear the conversation, and where would a fresh one pick up?
//
// `quiesce` answers one third of that question (nothing in flight).
// This answers all of it: nothing in flight, a clean working tree, and a
// last closed task that completed its intent — see boundary.mjs for how
// each is derived. Exits 0 only when all three hold, so a shell hook can
// consume it without reading anything.
//
// Output is split by consumer, not by importance:
//   stdout — the payload worth capturing: the NEXT/WHY positioning block,
//            or with --handoff the full block a fresh session starts from.
//   stderr — the verdict and the per-condition results, so a non-zero
//            exit always names which condition failed without that
//            commentary landing in a captured payload.
//   --quiet drops the commentary and the default payload, leaving the
//            exit code (and, if asked for explicitly, --handoff's block).
//
// Exit codes: 0 boundary reached; 1 not a boundary; 2 the question can't
// be answered here (no build graph, no git repository, or a last closed
// task that isn't identifiable).
async function boundaryCommand(args) {
  const quiet = args.includes('--quiet');
  const handoff = args.includes('--handoff');

  await ensureDb({ log: (msg) => console.error(msg) });

  if (!(await exists(DB_PATH))) {
    if (!quiet) {
      console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    }
    process.exitCode = 2;
    return;
  }

  const db = openDb();
  let state;
  try {
    state = boundaryState(db);
  } finally {
    db.close();
  }

  if (!quiet) console.error(formatBoundary(state));
  if (handoff) console.log(formatHandoff(state));
  else if (!quiet && state.reached) console.log(formatPosition(state));

  if (state.undecidable) {
    process.exitCode = 2;
    return;
  }
  if (!state.reached) {
    process.exitCode = 1;
  }
}

const GRAPH_SERVER_MODULE = join(PKG_ROOT, 'src/db/graph-server.mjs');
const GRAPH_TEMPLATE_PATH = join(PKG_ROOT, 'src/templates/graph.html');

// Opens a URL/file with the OS default handler — the same mechanism
// `open` (macOS), `xdg-open` (Linux), and `start` (Windows) provide,
// chosen per-platform so this stays a zero-dependency CLI rather than
// reaching for an npm package to do what the OS already does.
function openInBrowser(url) {
  const platform = process.platform;
  const cmd =
    platform === 'darwin' ? 'open' : platform === 'win32' ? 'start' : 'xdg-open';
  const args = platform === 'win32' ? ['', url] : [url];
  spawn(cmd, args, { detached: true, stdio: 'ignore', shell: platform === 'win32' }).unref();
}

// True when there is plausibly a local display for a browser to open on.
// macOS and Windows always have one; on Linux/BSD a session with neither
// DISPLAY nor WAYLAND_DISPLAY set is headless (an SSH session, a
// container, an agent's non-interactive shell), and `xdg-open` there
// either fails silently or blocks on a text browser. Printing the URL is
// the useful behaviour in that case — a person on the other end of a
// port-forward can still open it.
//
// HEDGEHOG_FORCE_HEADLESS bypasses the platform check entirely — the
// repro suite's only way to exercise the no-display branch on macOS/
// Windows, where DISPLAY/WAYLAND_DISPLAY are never consulted for real
// users. Not a documented user-facing flag.
function hasDisplay() {
  if (process.env.HEDGEHOG_FORCE_HEADLESS) return false;
  if (process.platform === 'darwin' || process.platform === 'win32') return true;
  return Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
}

// Hands `url` to the OS browser when that can work, and otherwise prints
// it. One place, so `plan --open` and `graph` behave identically.
function presentGraphUrl(url, { noOpen = false } = {}) {
  if (noOpen || !hasDisplay()) {
    console.log(`\nOpen ${bold(url)} in a browser to view it.`);
    return;
  }
  openInBrowser(url);
}

// True if `pid` names a live process. Sending signal 0 performs the
// existence/permission check without actually signalling anything — the
// standard POSIX idiom `kill -0` follows, and Node exposes it the same
// way via process.kill.
function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Returns the port of a running graph server for this project, starting
// one if none is live. Both `plan --open` and `graph` call this rather
// than each managing their own server, so a project only ever has one
// live server no matter which command a person or agent happens to run —
// re-running `plan --open` after `graph` is already open reuses the same
// tab's server instead of spawning a second one bound to a different
// port. Nothing else calls it: a command that isn't asked to open the
// graph starts no server, so it can leave neither a pidfile nor a
// detached process behind.
async function startOrReuseGraphServer() {
  const pidfilePath = join(DEST_ROOT, GRAPH_PIDFILE_PATH);

  if (await exists(pidfilePath)) {
    try {
      const { pid, port } = JSON.parse(await readFile(pidfilePath, 'utf8'));
      if (isProcessAlive(pid)) return { port, reused: true };
    } catch {
      // Corrupt or half-written pidfile from a killed server — fall
      // through and start a fresh one rather than failing the command.
    }
    await rm(pidfilePath, { force: true });
  }

  const child = spawn(
    process.execPath,
    [GRAPH_SERVER_MODULE, join(DEST_ROOT, DB_PATH), GRAPH_TEMPLATE_PATH, pidfilePath],
    { detached: true, stdio: ['ignore', 'pipe', 'ignore'] },
  );
  child.unref();

  // Waits for graph-server.mjs's own "LISTENING <port>" line rather than
  // polling the pidfile, so the caller can't race a pidfile that exists
  // but was written a moment before the port was actually bound.
  //
  // child.unref() alone only unrefs the child process handle — the
  // stdout pipe is a separate stream the parent still holds open, and
  // leaving a 'data' listener on it keeps the event loop alive even
  // after this promise resolves (the earlier version of this function
  // hung the parent CLI process for exactly that reason). Explicitly
  // removing every listener and unref()-ing the stream once the port is
  // known lets the parent exit as soon as its own work is done, leaving
  // the detached child running independently.
  const port = await new Promise((resolvePort, rejectPort) => {
    let buf = '';
    function cleanup() {
      child.stdout.off('data', onData);
      child.off('error', onError);
      child.off('exit', onExit);
      child.stdout.unref();
    }
    function onData(chunk) {
      buf += chunk;
      const match = buf.match(/LISTENING (\d+)/);
      if (match) {
        cleanup();
        resolvePort(Number(match[1]));
      }
    }
    function onError(err) {
      cleanup();
      rejectPort(err);
    }
    function onExit(code) {
      if (code !== 0) {
        cleanup();
        rejectPort(new Error(`graph server exited early (code ${code})`));
      }
    }
    child.stdout.on('data', onData);
    child.once('error', onError);
    child.once('exit', onExit);
  });

  return { port, reused: false };
}

async function graphCommand(args) {
  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  const { port, reused } = await startOrReuseGraphServer();
  const url = `http://localhost:${port}`;
  console.log(
    `  ${reused ? dim('reusing') : green('started')}  graph server ${dim(`(${url})`)}`,
  );

  // --no-open covers headless/SSH sessions where there's no local
  // browser to hand a URL to — the server itself is still started (or
  // reused) either way, since a remote person may open the URL manually
  // via port-forwarding. presentGraphUrl reaches the same outcome
  // unasked when the session has no display at all.
  presentGraphUrl(url, { noOpen: args.includes('--no-open') });
}

async function whyCommand(args) {
  await ensureDb();

  const path = args[0];
  if (!path) {
    console.error(`${red('Usage:')} hedgehog why <path>\n`);
    process.exitCode = 1;
    return;
  }

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  const db = openDb();
  let chain;
  try {
    chain = whyPath(db, path);
  } finally {
    db.close();
  }

  console.log(formatWhy(path, chain));
}

async function frictionCommand(args) {
  await ensureDb();

  const sub = args[0];

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  if (sub === 'add') {
    // Split `--task <id>` out of the note words by index, not by value —
    // filtering on the *value* dropped the flag but kept its argument in
    // the note (and would mangle a note that legitimately contains the
    // word "--task").
    const rest = args.slice(1);
    const taskIdx = rest.indexOf('--task');
    const taskId = taskIdx !== -1 ? rest[taskIdx + 1] : undefined;
    if (taskIdx !== -1 && !taskId) {
      console.error(`${red('--task requires a task id')}\n`);
      process.exitCode = 1;
      return;
    }
    const note = rest
      .filter((_, i) => taskIdx === -1 || (i !== taskIdx && i !== taskIdx + 1))
      .join(' ');
    if (!note) {
      console.error(`${red('Usage:')} hedgehog friction add "<note>" [--task <task-id>]\n`);
      process.exitCode = 1;
      return;
    }

    printDbTarget();

    const db = openDb();
    let entry;
    try {
      entry = await addFriction(db, { note, taskId });
    } catch (err) {
      console.error(`${red('Failed to log friction:')} ${err.message}\n`);
      process.exitCode = 1;
      return;
    } finally {
      db.close();
    }

    console.log(`  ${green('logged')}  #${entry.id}${entry.taskId ? ` (${entry.taskId})` : ''}`);
    return;
  }

  if (sub === 'list') {
    const includeResolved = args.includes('--all') || args.includes('--resolved');
    const db = openDb();
    let entries;
    try {
      await syncFrictionRecords(db);
      entries = listFriction(db, { includeResolved });
    } catch (err) {
      console.error(`${red('Failed to list friction:')} ${err.message}\n`);
      process.exitCode = 1;
      return;
    } finally {
      db.close();
    }

    if (entries.length === 0) {
      console.log(`${dim(includeResolved ? 'No friction logged.' : 'No open friction.')}\n`);
      return;
    }
    for (const entry of entries) {
      console.log(`#${entry.id}  ${dim(entry.loggedAt)}${entry.taskId ? `  ${bold(entry.taskId)}` : ''}`);
      console.log(`  ${entry.note}`);
      if (entry.resolvedAt) {
        console.log(`  ${green('resolved')} ${dim(entry.resolvedAt)} — ${entry.resolvedReason}`);
      }
      console.log('');
    }
    return;
  }

  if (sub === 'resolve') {
    const frictionId = args[1];
    const reasonIdx = args.indexOf('--reason');
    const reason = reasonIdx !== -1 ? args[reasonIdx + 1] : undefined;

    if (!frictionId || frictionId.startsWith('--') || !reason) {
      console.error(`${red('Usage:')} hedgehog friction resolve <friction-id> --reason "<why>"\n`);
      process.exitCode = 1;
      return;
    }

    const db = openDb();
    let result;
    try {
      result = await resolveFriction(db, { frictionId: Number(frictionId), reason });
    } catch (err) {
      console.error(`${red('Failed to resolve friction:')} ${err.message}\n`);
      process.exitCode = 1;
      return;
    } finally {
      db.close();
    }

    console.log(`  ${green('resolved')}  #${result.id}${result.taskId ? ` (${result.taskId})` : ''}`);
    console.log(`  ${dim(result.note)}`);
    return;
  }

  console.error(
    `${red('Unknown friction subcommand:')} ${sub ?? '(none)'}\n\nUsage: hedgehog friction add "<note>" [--task <task-id>]\n   or: hedgehog friction list [--all | --resolved]\n   or: hedgehog friction resolve <friction-id> --reason "<why>"\n`,
  );
  process.exitCode = 1;
}

// `hedgehog override add <task-id> --scope <glob> [--scope <glob>...]
// --reason "<why>"` / `hedgehog override list` — per-task scope
// exceptions (see src/db/overrides.mjs). Writes
// .hedgehog/overrides/<task-id>.json; the next `hedgehog plan` (for a
// not-yet-compiled task) or `hedgehog plan --recompile` (for one already
// compiled) is what actually widens the task's scope_globs — this command
// only records the committed intent to do so.
async function overrideCommand(args) {
  await ensureDb();

  const sub = args[0];

  if (sub === 'add') {
    const taskId = args[1];
    const rest = args.slice(2);
    const scopeAdd = [];
    let reason;
    for (let i = 0; i < rest.length; i++) {
      const flag = rest[i];
      const value = rest[i + 1];
      if (flag === '--scope') {
        if (!value) {
          console.error(`${red('--scope requires a glob')}\n`);
          process.exitCode = 1;
          return;
        }
        scopeAdd.push(value);
        i++;
      } else if (flag === '--reason') {
        if (!value) {
          console.error(`${red('--reason requires text')}\n`);
          process.exitCode = 1;
          return;
        }
        reason = value;
        i++;
      } else {
        console.error(`${red('Unknown override flag:')} ${flag}\n`);
        process.exitCode = 1;
        return;
      }
    }

    if (!taskId || scopeAdd.length === 0 || !reason) {
      console.error(
        `${red('Usage:')} hedgehog override add <task-id> --scope <glob> [--scope <glob>...] --reason "<why>"\n`,
      );
      process.exitCode = 1;
      return;
    }

    let record;
    try {
      record = await addOverride({ task: taskId, scope_add: scopeAdd, reason });
    } catch (err) {
      console.error(`${red('Failed to add override:')} ${err.message}\n`);
      process.exitCode = 1;
      return;
    }

    console.log(`  ${green('added')}  ${OVERRIDES_DIR}/${record.task.toLowerCase()}.json`);
    for (const glob of record.scope_add) console.log(`    + ${glob}`);
    console.log(
      `  ${dim(`\`hedgehog verify\` picks this up immediately; run \`hedgehog plan --recompile\` to also widen ${record.task}'s stored scope_globs (task listing, drift detection) now, if it's already compiled`)}\n`,
    );
    return;
  }

  if (sub === 'list') {
    const overrides = await loadOverrides();
    if (overrides.size === 0) {
      console.log(`${dim('No overrides recorded.')}\n`);
      return;
    }

    // Best-effort: an override file can legitimately exist before `db
    // init`/`plan` has ever run (e.g. written ahead of the intent it
    // targets), so a missing DB just skips the orphan check rather than
    // failing the whole listing.
    let orphaned = [];
    if (await exists(DB_PATH)) {
      const db = openDb({ readOnly: true });
      try {
        orphaned = orphanedOverrides(db, overrides);
      } finally {
        db.close();
      }
    }

    for (const [taskId, records] of overrides) {
      for (const record of records) {
        console.log(`${bold(taskId)}`);
        console.log(`  ${dim(record.reason)}`);
        for (const glob of record.scope_add) console.log(`  + ${glob}`);
        console.log('');
      }
    }

    if (orphaned.length > 0) {
      console.log(
        `${yellow(bold('Orphaned:'))} ${orphaned.join(', ')} — no task with this id exists in the\n` +
          `build graph yet. A typo'd id, a renamed layer/module, or an intent that hasn't\n` +
          `compiled yet all look like this; it silently widens nothing until the id matches.\n`,
      );
    }
    return;
  }

  console.error(
    `${red('Unknown override subcommand:')} ${sub ?? '(none)'}\n\n` +
      `Usage: hedgehog override add <task-id> --scope <glob> [--scope <glob>...] --reason "<why>"\n` +
      `   or: hedgehog override list\n`,
  );
  process.exitCode = 1;
}

// `hedgehog reconcile` / `hedgehog reconcile confirm <task-id> --reason
// "<why>"` / `hedgehog reconcile list` — absorbs work that landed outside
// the loop into the build graph (see src/db/reconcile.mjs).
//
// The bare form only reads: it prints which commits since the newest
// graph-written commit touched files inside each open task's scope, and
// changes nothing. `confirm` takes exactly one task id — there is no
// bulk form, because a single "yes to all" is the unexamined assertion
// this command exists to avoid. Nothing else in the CLI calls into this;
// `status`, `next`, and `claim` never reconcile on their own.
async function reconcileCommand(args) {
  await ensureDb();

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  const sub = args[0];

  if (sub === 'list') {
    const reconciliations = await loadReconciliations();
    const db = openDb({ readOnly: true });
    let orphaned;
    try {
      orphaned = orphanedReconciliations(db, reconciliations);
    } finally {
      db.close();
    }
    console.log(`${formatReconciliations(reconciliations, orphaned)}\n`);
    return;
  }

  if (sub === 'confirm') {
    const taskId = args[1];
    const reasonIdx = args.indexOf('--reason');
    const reason = reasonIdx !== -1 ? args[reasonIdx + 1] : undefined;

    if (!taskId || taskId.startsWith('--') || !reason) {
      console.error(
        `${red('Usage:')} hedgehog reconcile confirm <task-id> --reason "<why this work satisfies it>"\n`,
      );
      process.exitCode = 1;
      return;
    }

    printDbTarget();
    const db = openDb();
    let result;
    try {
      const evidence = evidenceForTask(db, taskId);
      result = await confirmReconciliation(db, { taskId, reason, evidence });
    } catch (err) {
      console.error(`${red('Failed to reconcile:')} ${err.message}\n`);
      process.exitCode = 1;
      return;
    } finally {
      db.close();
    }

    await clearReopenedRecord(result.record.task);
    const file = `${RECONCILED_DIR}/${result.record.task.toLowerCase()}.json`;
    console.log(`  ${green('complete')}  ${bold(result.record.task)} ${dim('(reconciled, not verified)')}`);
    console.log(`  ${green('recorded')}  ${file}`);
    if (result.unlocked.length > 0) {
      console.log(`  ${dim(`unlocked: ${result.unlocked.join(', ')}`)}`);
    }
    console.log(
      `\n  ${bold('Commit that file.')} ${dim('The build graph is derived and gitignored — an')}\n` +
        `  ${dim('uncommitted reconciliation is reverted by the next `hedgehog db rebuild`.')}\n`,
    );
    return;
  }

  if (sub !== undefined) {
    console.error(
      `${red('Unknown reconcile subcommand:')} ${sub}\n\n` +
        `Usage: hedgehog reconcile\n` +
        `   or: hedgehog reconcile confirm <task-id> --reason "<why>"\n` +
        `   or: hedgehog reconcile list\n`,
    );
    process.exitCode = 1;
    return;
  }

  // Bare `hedgehog reconcile` — read only.
  const reconciliations = await loadReconciliations();
  const db = openDb({ readOnly: true });
  let evidence;
  try {
    evidence = gatherEvidence(db, { reconciliations });
  } catch (err) {
    console.error(`${red('Failed to read evidence:')} ${err.message}\n`);
    process.exitCode = 1;
    return;
  } finally {
    db.close();
  }
  console.log(`${formatEvidence(evidence)}\n`);
}

// `hedgehog fast-path <intent-id> --reason "<why>" --verify "<command>"` —
// closes every remaining task of an intent below the normal per-layer
// claim/verify ceremony (see src/db/fastpath.mjs). Requires a clean
// working tree, checks the fix against the union of the remaining tasks'
// own scope, and runs `--verify` for real before completing anything.
async function fastpathCommand(args) {
  await ensureDb();

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  const sub = args[0];

  if (sub === 'list') {
    const fastpaths = await loadFastpaths();
    const db = openDb({ readOnly: true });
    let orphaned;
    try {
      orphaned = orphanedFastpathTasks(db, fastpaths);
    } finally {
      db.close();
    }
    if (fastpaths.size === 0) {
      console.log(`${dim('No intent has been fast-pathed.')}\n`);
      return;
    }
    for (const record of fastpaths.values()) {
      console.log(`${bold(record.intent)}`);
      console.log(`  ${record.reason}`);
      console.log(`  verified with: ${record.verify_command}`);
      console.log(`  confirmed ${record.confirmed_at}`);
      console.log(`  tasks: ${record.tasks.join(', ')}`);
      console.log();
    }
    if (orphaned.length > 0) {
      console.log(
        `${dim(`Orphaned: ${orphaned.join(', ')} — no task with this id exists in the build graph.`)}\n`,
      );
    }
    return;
  }

  const intentId = args[0];
  const reasonIdx = args.indexOf('--reason');
  const reason = reasonIdx !== -1 ? args[reasonIdx + 1] : undefined;
  const verifyIdx = args.indexOf('--verify');
  const verifyCommand = verifyIdx !== -1 ? args[verifyIdx + 1] : undefined;

  if (!intentId || intentId.startsWith('--') || !reason || !verifyCommand) {
    console.error(
      `${red('Usage:')} hedgehog fast-path <intent-id> --reason "<why>" --verify "<command>"\n` +
        `   or: hedgehog fast-path list\n\n` +
        `${dim('A fast-path is a narrow exception, not a default: use it only for a change')}\n` +
        `${dim('small enough that the per-layer loop costs more than the risk it prevents —')}\n` +
        `${dim('already committed, already tested, low risk. --verify names one real command')}\n` +
        `${dim('that must pass; the working tree must already be clean; and the diff since')}\n` +
        `${dim("the graph's last credited commit is still checked against the union of the")}\n` +
        `${dim('remaining tasks\' own scope — a fast-path never bypasses scope gating.')}\n`,
    );
    process.exitCode = 1;
    return;
  }

  printDbTarget();
  const db = openDb();
  let result;
  try {
    result = await runFastpath(db, { intentId, reason, verifyCommand });
  } catch (err) {
    console.error(`${red('Failed to fast-path:')} ${err.message}\n`);
    process.exitCode = 1;
    return;
  } finally {
    db.close();
  }

  for (const taskId of result.record.tasks) await clearReopenedRecord(taskId);
  const file = `${FASTPATH_DIR}/${result.record.intent.toLowerCase()}.json`;
  console.log(
    `  ${green('complete')}  ${bold(result.record.intent)} ${dim(`(${result.record.tasks.length} task(s), fast-pathed, not per-layer verified)`)}`,
  );
  for (const taskId of result.record.tasks) console.log(`  ${dim('closed')}   ${taskId}`);
  console.log(`  ${green('recorded')}  ${file}`);
  console.log(
    `\n  ${bold('Commit that file.')} ${dim('The build graph is derived and gitignored — an')}\n` +
      `  ${dim('uncommitted fast-path is reverted by the next `hedgehog db rebuild`.')}\n`,
  );
}

// `hedgehog merge <intent-id>` — merges `hedgehog/<intent-id>` into trunk
// with `git merge --no-ff`, rebuilds trunk's graph from what merged, then
// removes the worktree and its branch. See src/db/worktree.mjs for why a
// rebuild is the whole merge step: no DB row ever crosses from the
// worktree's own graph to trunk's.
//
// Refuses before touching git at all if the intent's tasks are not all
// `complete` in the worktree's own graph — checked there, never here,
// since trunk has no row for a task compiled only inside the worktree.
async function mergeCommand(args) {
  const intentId = args[0];
  if (!intentId || intentId.startsWith('--')) {
    console.error(`${red('Usage:')} hedgehog merge <intent-id>\n`);
    process.exitCode = 1;
    return;
  }
  // Every git/DB call below defaults to `process.cwd()` and assumes it's
  // trunk: `rebuildDb` mutates whichever `.hedgehog/hedgehog.db` that cwd
  // resolves to, `mergeBranch` runs `git merge --no-ff` there, and
  // `removeWorktree`'s `git worktree remove` refuses to delete a worktree
  // you're standing in. Run from inside the intent's own worktree
  // checkout — a realistic mistake, since the worktree is exactly where a
  // user would `cd` in to inspect the work before merging it — every one
  // of those would operate on (or fail against) the wrong checkout. Same
  // guard `hedgehog plan` uses to detect it's inside a worktree
  // (worktree.mjs#onHedgehogBranch), applied here as a refusal rather than
  // a trigger-skip.
  if (onHedgehogBranch()) {
    console.error(
      `${red('Run `hedgehog merge` from trunk, not from inside a worktree.')}\n` +
        `This checkout is on a \`hedgehog/*\` branch — merging from here would run\n` +
        `\`git merge\` against the worktree itself instead of trunk. \`cd\` back to the\n` +
        `main checkout and run \`hedgehog merge ${intentId}\` there.\n`,
    );
    process.exitCode = 1;
    return;
  }
  // No case-folding: unlike a task id (plan.mjs#taskId always upper-cases
  // one), an intent id is stored exactly as given to `hedgehog intent add
  // --id` — intent.mjs never normalizes its case — so it must be typed
  // here exactly as it was there.
  const id = intentId;

  const worktrees = hedgehogWorktrees();
  const worktree = worktrees.find((w) => w.intentId === id);
  if (!worktree) {
    console.error(
      `${red('No active worktree for')} ${bold(id)}${red('.')} ${dim(`Expected branch ${branchName(id)} from \`git worktree list\`.`)}\n`,
    );
    process.exitCode = 1;
    return;
  }

  // Opened against the worktree's own DB (its cwd), never trunk's — the
  // completeness check this command exists to enforce has no meaning
  // against a graph that never compiled this intent's tasks at all.
  //
  // Checked for existence first: if the recursive `hedgehog plan`
  // subprocess planCommand runs for a freshly created worktree ever
  // failed (the case its own catch block already anticipates, telling the
  // user to `cd` in and re-run), `.hedgehog/hedgehog.db` was never created
  // inside that worktree, and openDbAt would otherwise throw a raw SQLite
  // "unable to open database file" error instead of the friendly
  // `no_tasks` message the branch below was written to produce for
  // exactly this situation.
  const worktreeDbPath = join(worktree.path, DB_PATH);
  if (!existsSync(worktreeDbPath)) {
    console.error(
      `${red('Nothing to merge.')} ${bold(id)} has no build graph in its own worktree yet\n` +
        `(${worktreeDbPath} does not exist). Run \`hedgehog plan\` inside the worktree first.\n`,
    );
    process.exitCode = 1;
    return;
  }

  let readiness;
  const worktreeDb = openDbAt(worktreeDbPath, { readOnly: true });
  try {
    readiness = intentReadyToMerge(worktreeDb, id);
  } finally {
    worktreeDb.close();
  }

  if (!readiness.ready) {
    if (readiness.reason === 'no_tasks') {
      console.error(
        `${red('Nothing to merge.')} ${bold(id)} has no compiled tasks in its own worktree graph\n` +
          `(${join(worktree.path, DB_PATH)}). Run \`hedgehog plan\` inside the worktree first.\n`,
      );
    } else {
      console.error(
        `${red('Not all tasks are complete.')} ${bold(id)}'s worktree graph still has:\n\n` +
          readiness.incomplete.map((t) => `  ${t.id}   ${t.status}`).join('\n') +
          '\n\nFinish and verify every task in the worktree before merging.\n',
      );
    }
    process.exitCode = 1;
    return;
  }

  console.log(`  ${dim('merging')}  ${worktree.branch} → trunk`);
  try {
    mergeBranch(id);
  } catch (err) {
    console.error(
      `${red('git merge failed:')} ${err.message}\n\n` +
        `Resolve the conflict by hand in this checkout, then finish with:\n` +
        `  git add -A && git commit\n` +
        `  hedgehog db rebuild\n` +
        `  git worktree remove ${worktree.path} && git branch -D ${worktree.branch}\n`,
    );
    process.exitCode = 1;
    return;
  }

  // Friction logged in the worktree is an untracked file there that verify
  // never commits; without this it is lost and blocks `git worktree remove`.
  try {
    const { carried, skipped } = await carryFrictionRecords(worktree.path, process.cwd());
    for (const { path, error } of skipped) {
      console.error(`${yellow('Friction record not carried:')} ${path} — ${error}`);
    }
    if (carried.length > 0) {
      console.log(`  ${green('carried')}  ${carried.length} friction record(s) from the worktree ${dim('— commit them on trunk')}`);
    }
  } catch (err) {
    console.error(`${yellow('Could not carry friction from the worktree:')} ${err.message}\n`);
  }

  printDbTarget();
  const corePath = await resolveCorePath();
  const db = openDb();
  let result;
  try {
    // `id`'s worktree is still active at this point (removed only after a
    // successful rebuild, below) — rebuildDb's own open-worktree exclusion
    // would otherwise treat the intent this command exists to bring onto
    // trunk as still worktree-only. mergingIntentId names the one
    // exception.
    result = await rebuildDb(db, { corePath, mergingIntentId: id });
  } finally {
    db.close();
  }
  console.log(
    `  ${green('rebuilt')}  ${dim(`${result.intentsReplayed} intent(s) replayed, ${result.tasksMarkedComplete} task(s) marked complete`)}`,
  );
  if (result.intentsMarkedComplete?.length > 0) {
    console.log(
      `  ${dim(`${result.intentsMarkedComplete.length} intent(s) closed: ${result.intentsMarkedComplete.join(', ')}`)}`,
    );
  }
  if (result.abandonmentsReplayed?.length > 0) {
    console.log(
      `  ${dim(`${result.abandonmentsReplayed.length} intent(s) replayed from ${ABANDONED_DIR}/ — kept at planned, not active:`)}\n` +
        result.abandonmentsReplayed.map(({ intentId, reason }) => `    ${intentId}   ${dim(reason)}`).join('\n'),
    );
  }
  if (result.orphanedAbandonments?.length > 0) {
    console.log(
      `  ${yellow(bold('Abandonments not replayed.'))} ${result.orphanedAbandonments.join(', ')} —\n` +
        `  either no intent with this id exists in the rebuilt graph, or it is already\n` +
        `  complete (merged since), so each does nothing.`,
    );
  }
  if (result.retirementsReplayed?.length > 0) {
    console.log(
      `  ${dim(`${result.retirementsReplayed.length} intent(s) replayed from ${RETIRED_DIR}/ — retired, excluded from the work lists`)}`,
    );
  }
  if (result.orphanedRetirements?.length > 0) {
    console.log(
      `  ${yellow(bold('Retirements not replayed.'))} ${result.orphanedRetirements.join(', ')} —\n` +
        `  no such intent in the rebuilt graph, or it is not complete there.`,
    );
  }
  warnOrphanedNotes(result);
  warnRebuildDrift(result, corePath);

  try {
    removeWorktree(worktree.path, { branch: worktree.branch, removeBranch: true });
    console.log(`  ${green('removed')}  ${worktree.path} ${dim(`(and branch ${worktree.branch})`)}`);
  } catch (err) {
    console.error(
      `${yellow('Merged, but could not remove the worktree:')} ${err.message}\n` +
        `  git worktree remove ${worktree.path} && git branch -D ${worktree.branch}\n`,
    );
  }

  console.log(`\n${green(bold('Merged.'))} ${bold(id)} is complete on trunk.\n`);
}

// `hedgehog abandon <intent-id> --reason "<why>"` — drops an intent that
// will never be finished: writes a committed abandonment record
// (`.hedgehog/abandoned/<intent-id>.json`, worktree.mjs — the same
// temp-file+rename, replayed-on-rebuild shape reconcile.mjs's confirmed
// reconciliations use), resets the intent's tasks to `planned` on trunk,
// and removes the worktree and branch.
//
// Never routed through claim.mjs's lease-expiry reaping — a worktree
// legitimately sits idle for days between sessions, and treating that
// idleness as a dead lease would garbage-collect real, unfinished work.
// Abandonment is a deliberate act with a stated reason, not a timeout.
async function abandonCommand(args) {
  const intentId = args[0];
  const reasonIdx = args.indexOf('--reason');
  const reason = reasonIdx !== -1 ? args[reasonIdx + 1] : undefined;

  if (!intentId || intentId.startsWith('--') || !reason) {
    console.error(`${red('Usage:')} hedgehog abandon <intent-id> --reason "<why>"\n`);
    process.exitCode = 1;
    return;
  }
  // Same reasoning and same guard as mergeCommand: applyAbandonment and
  // removeWorktree both default to `process.cwd()` and assume it's trunk.
  // Run from inside the intent's own worktree checkout, this would mutate
  // the worktree's own DB instead of trunk's and then fail to remove a
  // worktree the command is standing in.
  if (onHedgehogBranch()) {
    console.error(
      `${red('Run `hedgehog abandon` from trunk, not from inside a worktree.')}\n` +
        `This checkout is on a \`hedgehog/*\` branch. \`cd\` back to the main checkout\n` +
        `and run \`hedgehog abandon ${intentId} --reason "..."\` there.\n`,
    );
    process.exitCode = 1;
    return;
  }
  // No case-folding — same reasoning as mergeCommand: an intent id is
  // never case-normalized, so it must be typed exactly as declared.
  const id = intentId;

  await ensureDb();
  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  // Refuse before writing anything — same "validate before the committed
  // file exists" shape as reconcile.mjs#confirmReconciliation refusing an
  // already-complete task. An intent already merged (`hedgehog merge`
  // flips it to 'complete' and removes its worktree) has real, shipped
  // work on trunk; applyAbandonment has no notion of "already done" and
  // would silently reset its tasks back to 'planned' — un-shipping merged
  // work by mistake (wrong id, stale memory) — and the abandonment record,
  // once committed, would keep re-applying that reset on every future
  // `hedgehog db rebuild` via replayAbandonments. Checked here rather than
  // only inside applyAbandonment so the abandonment file is never written
  // for an operation this refuses.
  const statusCheckDb = openDb({ readOnly: true });
  let existingStatus;
  try {
    existingStatus = statusCheckDb.prepare('SELECT status FROM intents WHERE id = ?').get(id)
      ?.status;
  } finally {
    statusCheckDb.close();
  }
  if (existingStatus === 'complete') {
    console.error(
      `${red('Cannot abandon')} ${bold(id)}${red(':')} it is already complete on trunk —\n` +
        `merged work, not something left to drop. If this was a mistake, use the\n` +
        `Correction Protocol to undo the specific change instead.\n`,
    );
    process.exitCode = 1;
    return;
  }

  const record = {
    intent: id,
    reason,
    abandoned_at: new Date().toISOString(),
  };

  try {
    await writeAbandonedFile(record);
  } catch (err) {
    console.error(`${red('Failed to record abandonment:')} ${err.message}\n`);
    process.exitCode = 1;
    return;
  }
  console.log(`  ${green('recorded')}  ${ABANDONED_DIR}/${id.toLowerCase()}.json`);

  printDbTarget();
  const db = openDb();
  let applied;
  try {
    applied = applyAbandonment(db, id);
  } finally {
    db.close();
  }
  if (!applied.intentExisted) {
    console.error(
      `${yellow('No such intent in the build graph:')} ${bold(id)}. The abandonment record was\n` +
        `still written — it will apply if an intent with this id is compiled later — but\n` +
        `nothing on trunk changed just now. Check for a typo, or run \`hedgehog status\`.\n`,
    );
  }
  if (applied.resetTaskIds.length > 0) {
    console.log(`  ${green('reset')}  ${applied.resetTaskIds.join(', ')} ${dim('→ planned')}`);
  }

  const worktree = hedgehogWorktrees().find((w) => w.intentId === id);
  if (worktree) {
    // Friction is about the process, not the dropped code, so it is kept.
    try {
      const { carried, skipped } = await carryFrictionRecords(worktree.path, process.cwd());
      for (const { path, error } of skipped) {
        console.error(`${yellow('Friction record not carried:')} ${path} — ${error}`);
      }
      if (carried.length > 0) {
        const trunkDb = openDb();
        try {
          await syncFrictionRecords(trunkDb);
        } finally {
          trunkDb.close();
        }
        console.log(`  ${green('carried')}  ${carried.length} friction record(s) from the worktree ${dim('— commit them on trunk')}`);
      }
    } catch (err) {
      console.error(`${yellow('Could not carry friction from the worktree:')} ${err.message}\n`);
    }
    try {
      removeWorktree(worktree.path, { branch: worktree.branch, removeBranch: true });
      console.log(`  ${green('removed')}  ${worktree.path} ${dim(`(and branch ${worktree.branch})`)}`);
    } catch (err) {
      console.error(
        `${yellow('Could not remove the worktree:')} ${err.message}\n` +
          `  git worktree remove ${worktree.path} && git branch -D ${worktree.branch}\n`,
      );
    }
  }

  console.log(
    `\n${bold('Abandoned.')} ${dim(`${id} is reset to planned on trunk. Commit ${ABANDONED_DIR}/${id.toLowerCase()}.json —`)}\n` +
      `${dim('the build graph is derived and gitignored, and an uncommitted abandonment')}\n` +
      `${dim('is reverted by the next `hedgehog db rebuild`.')}\n\n` +
      `${dim(`${bold(id)} still exists in the build graph at 'planned' — do not run \`hedgehog intent add\` for`)}\n` +
      `${dim(`this id again (it will fail: the id is already taken). To change the intent, edit`)}\n` +
      `${dim(`${intentFilePath(id)} by hand and run \`hedgehog plan\` to recompile it.`)}\n`,
  );
}

// `hedgehog retire <intent-id> --reason "<why>"` — retires a finished
// intent (src/db/retire.mjs): every task complete, the work later dropped
// on purpose. Writes the committed record first, then marks the intent in
// the graph. An intent with unfinished tasks goes through `abandon`.
async function retireCommand(args) {
  const intentId = args[0];
  const reasonIdx = args.indexOf('--reason');
  const reason = reasonIdx !== -1 ? args[reasonIdx + 1] : undefined;

  if (!intentId || intentId.startsWith('--') || !reason || reason.startsWith('--')) {
    console.error(`${red('Usage:')} hedgehog retire <intent-id> --reason "<why>"\n`);
    process.exitCode = 1;
    return;
  }

  await ensureDb();
  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  printDbTarget();
  const db = openDb();
  try {
    const refusal = retireRefusal(db, intentId);
    if (refusal) {
      const hint =
        refusal.kind === 'unfinished'
          ? ` An intent that never finished goes through \`hedgehog abandon ${intentId} --reason "<why>"\`.`
          : '';
      console.error(`${red('Cannot retire')} ${bold(intentId)}${red(':')} ${refusal.message}.${hint}\n`);
      process.exitCode = 1;
      return;
    }

    const record = { intent: intentId, reason, retired_at: new Date().toISOString() };
    let path;
    try {
      path = await writeRetiredFile(record);
    } catch (err) {
      console.error(`${red('Failed to record retirement:')} ${err.message}\n`);
      process.exitCode = 1;
      return;
    }
    applyRetirement(db, record);
    console.log(`  ${green('recorded')}  ${path}`);
  } finally {
    db.close();
  }

  console.log(
    `\n${bold('Retired.')} ${dim(`${intentId} keeps its history and leaves status, ready, next, and reconcile. Commit ${RETIRED_DIR}/${intentId.toLowerCase()}.json —`)}\n` +
      `${dim('the build graph is derived and gitignored, and an uncommitted retirement')}\n` +
      `${dim('is reverted by the next `hedgehog db rebuild`.')}\n`,
  );
}

// `hedgehog debt add <task-id> "<note>"` / `hedgehog debt list [<task-id>]`
// — declared debt between tasks. A note recorded against a task is
// rendered into the INHERITED DEBT section of the packet of every task
// that depends on it (see src/db/debt.mjs and src/db/next.mjs).
async function debtCommand(args) {
  await ensureDb();

  const sub = args[0];

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  if (sub === 'add') {
    const taskId = args[1];
    const note = args.slice(2).join(' ');
    if (!taskId || !note) {
      console.error(`${red('Usage:')} hedgehog debt add <task-id> "<note>"\n`);
      process.exitCode = 1;
      return;
    }

    const db = openDb();
    let entry;
    try {
      entry = await addDebt(db, { taskId, note });
    } catch (err) {
      console.error(
        `${red('Failed to declare debt:')} ${err.message}\n\nRun ${bold('hedgehog status')} to see valid task ids.\n`,
      );
      process.exitCode = 1;
      return;
    } finally {
      db.close();
    }

    console.log(`  ${green('declared')}  #${entry.id} ${bold(entry.taskId)}`);
    console.log(`  ${dim('reaches the packet of every task depending on it')}`);
    return;
  }

  if (sub === 'list') {
    const includeResolved = args.includes('--all') || args.includes('--resolved');
    const taskId = args.slice(1).find((a) => !a.startsWith('--'));
    const db = openDb();
    let entries;
    try {
      entries = listDebt(db, taskId, { includeResolved });
    } finally {
      db.close();
    }

    if (entries.length === 0) {
      console.log(`${dim(includeResolved ? 'No debt declared.' : 'No open debt.')}\n`);
      return;
    }
    for (const entry of entries) {
      console.log(`#${entry.id}  ${dim(entry.loggedAt)}  ${bold(entry.taskId)}`);
      console.log(`  ${entry.note}`);
      if (entry.resolvedAt) {
        console.log(`  ${green('resolved')} ${dim(entry.resolvedAt)} — ${entry.resolvedReason}`);
      }
      console.log('');
    }
    return;
  }

  if (sub === 'resolve') {
    const debtId = args[1];
    const reasonIdx = args.indexOf('--reason');
    const reason = reasonIdx !== -1 ? args[reasonIdx + 1] : undefined;

    if (!debtId || debtId.startsWith('--') || !reason) {
      console.error(`${red('Usage:')} hedgehog debt resolve <debt-id> --reason "<why>"\n`);
      process.exitCode = 1;
      return;
    }

    const db = openDb();
    let result;
    try {
      result = await resolveDebt(db, { debtId: Number(debtId), reason });
    } catch (err) {
      console.error(`${red('Failed to resolve debt:')} ${err.message}\n`);
      process.exitCode = 1;
      return;
    } finally {
      db.close();
    }

    console.log(`  ${green('resolved')}  #${result.id} ${bold(result.taskId)}`);
    console.log(`  ${dim(result.note)}`);
    return;
  }

  console.error(
    `${red('Unknown debt subcommand:')} ${sub ?? '(none)'}\n\nUsage: hedgehog debt add <task-id> "<note>"\n   or: hedgehog debt list [<task-id>] [--all | --resolved]\n   or: hedgehog debt resolve <debt-id> --reason "<why>"\n`,
  );
  process.exitCode = 1;
}

// `hedgehog decision add <task-id> "<note>"` / `hedgehog decision list
// [<task-id>]` — declared decisions between tasks. A note recorded
// against a task is rendered into the INHERITED DECISIONS section of the
// packet of every task that depends on it (see src/db/decision.mjs and
// src/db/next.mjs).
async function decisionCommand(args) {
  await ensureDb();

  const sub = args[0];

  if (!(await exists(DB_PATH))) {
    console.error(`${red('No build graph found.')} Run ${bold('hedgehog db init')} first.\n`);
    process.exitCode = 1;
    return;
  }

  if (sub === 'add') {
    const taskId = args[1];
    const note = args.slice(2).join(' ');
    if (!taskId || !note) {
      console.error(`${red('Usage:')} hedgehog decision add <task-id> "<note>"\n`);
      process.exitCode = 1;
      return;
    }

    const db = openDb();
    let entry;
    try {
      entry = await addDecision(db, { taskId, note });
    } catch (err) {
      console.error(
        `${red('Failed to declare decision:')} ${err.message}\n\nRun ${bold('hedgehog status')} to see valid task ids.\n`,
      );
      process.exitCode = 1;
      return;
    } finally {
      db.close();
    }

    console.log(`  ${green('declared')}  #${entry.id} ${bold(entry.taskId)}`);
    console.log(`  ${dim('reaches the packet of every task depending on it')}`);
    return;
  }

  if (sub === 'list') {
    const taskId = args[1];
    const db = openDb();
    let entries;
    try {
      entries = listDecisions(db, taskId);
    } finally {
      db.close();
    }

    if (entries.length === 0) {
      console.log(`${dim('No decisions declared.')}\n`);
      return;
    }
    for (const entry of entries) {
      console.log(`#${entry.id}  ${dim(entry.loggedAt)}  ${bold(entry.taskId)}`);
      console.log(`  ${entry.note}\n`);
    }
    return;
  }

  console.error(
    `${red('Unknown decision subcommand:')} ${sub ?? '(none)'}\n\nUsage: hedgehog decision add <task-id> "<note>"\n   or: hedgehog decision list [<task-id>]\n`,
  );
  process.exitCode = 1;
}

const COMMUNITY_USAGE = [
  'hedgehog community star --answer starred|later|dismissed',
  '   or: hedgehog community showcase --repo <url> [--description <text>]',
  '   or: hedgehog community showcase --answer later|dismissed',
].join('\n');

// `hedgehog community star --answer starred|later|dismissed` and
// `hedgehog community showcase ...` — record each prompt's answer. No
// build graph or core needed: this is project state about questions
// asked, not about the build.
async function communityCommand(args) {
  const sub = args[0];

  if (sub === 'star') {
    await communityStarCommand(args.slice(1));
    return;
  }

  if (sub === 'showcase') {
    await communityShowcaseCommand(args.slice(1));
    return;
  }

  console.error(`${red('Unknown community subcommand:')} ${sub ?? '(none)'}\n\nUsage: ${COMMUNITY_USAGE}\n`);
  process.exitCode = 1;
}

async function communityStarCommand(args) {
  const answerIdx = args.indexOf('--answer');
  const answer = answerIdx !== -1 ? args[answerIdx + 1] : undefined;
  const ANSWERS = ['starred', 'later', 'dismissed'];
  if (!ANSWERS.includes(answer)) {
    console.error(
      `${red('Usage:')} hedgehog community star --answer ${ANSWERS.join('|')}\n`,
    );
    process.exitCode = 1;
    return;
  }

  await recordStarAnswer(DEST_ROOT, answer);

  if (answer === 'starred') {
    console.log(`  ${green('thank you')}  ${dim(REPO_URL)}`);
  } else if (answer === 'later') {
    console.log(`  ${dim('deferred')}  ${dim('asked again after about a week of building')}`);
  } else {
    console.log(`  ${dim('dismissed')}  ${dim('not asked again in this project')}`);
  }
}

// `hedgehog community showcase --repo <url> [--description <text>]`
// records and submits a showcase entry; `hedgehog community showcase
// --answer later|dismissed` records a deferral or decline with nothing
// to submit. `--repo` and `--answer` are mutually exclusive ways of
// answering the same prompt, mirroring the star command's single
// `--answer` flag but split in two because only this branch has a
// network call and a second, optional flag (`--description`).
async function communityShowcaseCommand(args) {
  const repoIdx = args.indexOf('--repo');
  const repoUrl = repoIdx !== -1 ? args[repoIdx + 1] : undefined;
  const descIdx = args.indexOf('--description');
  const description = descIdx !== -1 ? args[descIdx + 1] : undefined;
  const answerIdx = args.indexOf('--answer');
  const answer = answerIdx !== -1 ? args[answerIdx + 1] : undefined;

  if (repoUrl) {
    // Courtesy check only — well-formed and http(s). The relay (#365) is
    // the real validation authority; this just catches an obvious typo
    // before spending a network round trip on it.
    let parsed;
    try {
      parsed = new URL(repoUrl);
    } catch {
      parsed = null;
    }
    if (!parsed || !['http:', 'https:'].includes(parsed.protocol)) {
      console.error(`${red('Usage:')} hedgehog community showcase --repo <http(s) url> [--description <text>]\n`);
      process.exitCode = 1;
      return;
    }

    const core = (await installedCore(DEST_ROOT))?.name;
    await postShowcase({ repoUrl, core, description });
    await recordShowcaseAnswer(DEST_ROOT, 'shared', { repoUrl, core, description });

    console.log(`  ${green('shared')}  ${dim(SHOWCASE_REPO_URL)}`);
    return;
  }

  const ANSWERS = ['later', 'dismissed'];
  if (!ANSWERS.includes(answer)) {
    console.error(`${red('Usage:')} ${COMMUNITY_USAGE}\n`);
    process.exitCode = 1;
    return;
  }

  await recordShowcaseAnswer(DEST_ROOT, answer);

  if (answer === 'later') {
    console.log(`  ${dim('deferred')}  ${dim('asked again after about a week of building')}`);
  } else {
    console.log(`  ${dim('dismissed')}  ${dim('not asked again in this project')}`);
  }
}

// `hedgehog cores list` — every core this release can install, the
// package that ships it, and which of its versions are already extracted
// locally. The prose each entry carries is what planner reads in Phase 0
// to decide which core a project is, so it prints here too rather than
// living only in the registry file.
async function coresCommand(args) {
  const sub = args[0] ?? 'list';
  if (sub !== 'list') {
    console.error(`${red('Unknown cores subcommand:')} ${sub}\n\nUsage: hedgehog cores list\n`);
    process.exitCode = 1;
    return;
  }

  const active = await installedCore(DEST_ROOT);
  for (const core of await loadRegistry()) {
    const cached = await cachedVersions(core.name);
    const engine = await cachedEngine(core.name, cached);
    const marker = active?.name === core.name ? green(' (installed)') : '';
    console.log(`${bold(core.name)}${marker}`);
    console.log(`  ${dim('package')}  ${core.package}@${core.version}`);
    console.log(`  ${dim('flag')}     ${core.flag ?? dim('none — chosen at planning intake')}`);
    console.log(`  ${dim('cached')}   ${cached.length ? cached.join(', ') : dim('not fetched')}`);
    console.log(`  ${dim('engine')}   ${engineNote(engine)}`);
    console.log(`  ${dim('when')}     ${wrapProse(core.selects_when, 68, '           ')}`);
    console.log('');
  }
}

// The engine line a core declares, next to the CLI reading it. A core
// written against an older line still installs — the engine carries what
// it asks for — so this reads as context, not as a refusal.
function engineNote(engine) {
  if (!engine) return dim(`unknown until fetched — CLI is ${PKG_VERSION}`);
  const wantMajor = Number(String(engine).replace(/^\^/, '').split('.')[0]);
  const haveMajor = Number(String(PKG_VERSION).split('.')[0]);
  if (haveMajor > wantMajor) return `${engine} ${yellow(`— CLI is ${PKG_VERSION}, ahead of this core`)}`;
  return `${engine} ${dim(`— CLI is ${PKG_VERSION}`)}`;
}

// `cores` (plural) lists the registry; `core` (singular) acts on this
// project's own core, so the two don't collide despite the name.
// `record-adopted` is the name published `hedgehog-adopt` releases call.
async function coreCommand(args) {
  const [sub, ...rest] = args;
  const positional = rest.find((a) => !a.startsWith('-'));
  if (sub === 'install') {
    const force = rest.includes('--force') || rest.includes('-f');
    await coreInstallCommand(positional, { force });
    return;
  }
  if (sub === 'record-adopted') {
    await coreInstallCommand(ADOPTED_CORE_NAME, { recordAdopted: true });
    return;
  }
  if (sub === 'check') {
    await coreCheckCommand(positional);
    return;
  }
  if (sub === 'show') {
    await coreShowCommand(rest);
    return;
  }
  console.error(
    `${red('Unknown core subcommand:')} ${sub ?? '(none)'}\n\n` +
      'Usage: hedgehog core install <name> [--force]\n' +
      '       hedgehog core check [path]\n' +
      '       hedgehog core show [--json]\n' +
      '       hedgehog core record-adopted\n',
  );
  process.exitCode = 1;
}

// Wraps prose to `width`, indenting every line after the first so it sits
// under the column its label opened.
function wrapProse(text, width, indent) {
  const lines = [];
  let line = '';
  for (const word of String(text ?? '').split(/\s+/).filter(Boolean)) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.join(`\n${indent}`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h') || args.length === 0) {
    await help();
    return;
  }
  if (args.includes('--version') || args.includes('-v')) {
    console.log(PKG_VERSION);
    return;
  }
  const globalInstall = await ensureGlobalInstall({ quiet: args.includes('--quiet') });
  const cmd = args[0];
  const force = args.includes('--force') || args.includes('-f');

  // Which core to install now, named either by `--core <name>` /
  // `--core=<name>` or by that core's own shorthand flag — the two are
  // equivalent, and both resolve through the registry. Absent either, the
  // core is left for planner to choose at planning intake.
  const requestedCore = await namedCore(args);
  let coreEntry = null;
  if (requestedCore !== null) {
    coreEntry = await resolveCore(requestedCore);
    if (!coreEntry) {
      console.error(
        `${red('Unknown core:')} ${requestedCore}\n\nAvailable cores: ${(await availableCores()).join(', ')}\n`,
      );
      process.exitCode = 1;
      return;
    }
  }

  // Which coding agent this repo is being set up for. `--host=<name>` and
  // the per-host shorthand flags are equivalent; absent either, the
  // default host applies.
  const allHosts = args.includes('--all-hosts');
  const hostFlags = args.filter((a) => a in HOST_FLAGS).map((a) => HOST_FLAGS[a]);
  const hostEq = args
    .filter((a) => a.startsWith('--host='))
    .flatMap((a) => a.slice('--host='.length).split(','))
    .map((h) => h.trim())
    .filter(Boolean);
  const named = [...new Set([...hostFlags, ...hostEq])];
  const unknown = named.filter((h) => !(h in HOSTS));
  if (unknown.length) {
    console.error(
      `${red('Unknown host:')} ${unknown.join(', ')}\n\n` +
        `Available hosts: ${availableHosts().join(', ')}\n`,
    );
    process.exitCode = 1;
    return;
  }
  const hosts = allHosts ? availableHosts() : named;

  if (cmd === 'init') {
    // Fetched once, before any host is written: every host installs from
    // the same extraction, and a core that cannot be resolved has to stop
    // the install before it writes a partial payload.
    // A host added to a project that already has a core installs that
    // core's agents and skills too, so every host carries the same
    // payload whether or not the core is named again.
    let entry = coreEntry;
    if (!entry) {
      const record = await installedCore(DEST_ROOT);
      if (record) entry = await resolveCore(record.name);
    }

    let core = null;
    if (entry) {
      try {
        core = await fetchCore(entry);
      } catch (err) {
        console.error(`\n${red(bold('Core unavailable.'))} ${err.message}\n`);
        process.exitCode = 1;
        return;
      }
    }

    // The shared payload — vendored shelves, core workspace — lands with
    // the first host; the rest add only what differs per host.
    const targets = hosts.length ? hosts : [DEFAULT_HOST];
    for (const [i, host] of targets.entries()) {
      await init({ force, core, host, hostOnly: i > 0, globalInstall });
    }
    return;
  }

  if (cmd === 'cores') {
    await coresCommand(args.slice(1));
    return;
  }

  if (cmd === 'core') {
    await coreCommand(args.slice(1));
    return;
  }

  if (cmd === 'update') {
    if (args.includes('--check')) {
      await updateCheck();
      return;
    }
    await update({ hosts });
    return;
  }

  if (cmd === 'db') {
    await dbCommand(args.slice(1));
    return;
  }

  if (cmd === 'plan') {
    await planCommand(args.slice(1));
    return;
  }

  if (cmd === 'intent') {
    await intentCommand(args.slice(1));
    return;
  }

  if (cmd === 'next') {
    await nextCommand();
    return;
  }

  if (cmd === 'verify') {
    await verifyCommand(args.slice(1));
    return;
  }

  if (cmd === 'claim') {
    await claimCommand(args.slice(1));
    return;
  }

  if (cmd === 'show') {
    await showCommand(args.slice(1));
    return;
  }

  if (cmd === 'retry') {
    await retryCommand(args.slice(1));
    return;
  }

  if (cmd === 'reopen') {
    await reopenCommand(args.slice(1));
    return;
  }

  if (cmd === 'release') {
    await releaseCommand(args.slice(1));
    return;
  }

  if (cmd === 'renew') {
    await renewCommand(args.slice(1));
    return;
  }

  if (cmd === 'status') {
    await statusCommand(args.slice(1));
    return;
  }

  if (cmd === 'ready') {
    await readyCommand();
    return;
  }

  if (cmd === 'quiesce') {
    await quiesceCommand();
    return;
  }

  if (cmd === 'boundary') {
    await boundaryCommand(args.slice(1));
    return;
  }

  if (cmd === 'graph') {
    await graphCommand(args.slice(1));
    return;
  }

  if (cmd === 'why') {
    await whyCommand(args.slice(1));
    return;
  }

  if (cmd === 'friction') {
    await frictionCommand(args.slice(1));
    return;
  }

  if (cmd === 'debt') {
    await debtCommand(args.slice(1));
    return;
  }

  if (cmd === 'decision') {
    await decisionCommand(args.slice(1));
    return;
  }

  if (cmd === 'community') {
    await communityCommand(args.slice(1));
    return;
  }

  if (cmd === 'override') {
    await overrideCommand(args.slice(1));
    return;
  }

  if (cmd === 'reconcile') {
    await reconcileCommand(args.slice(1));
    return;
  }

  if (cmd === 'fast-path') {
    await fastpathCommand(args.slice(1));
    return;
  }

  if (cmd === 'merge') {
    await mergeCommand(args.slice(1));
    return;
  }

  if (cmd === 'retire') {
    await retireCommand(args.slice(1));
    return;
  }

  if (cmd === 'abandon') {
    await abandonCommand(args.slice(1));
    return;
  }

  if (cmd === 'shed') {
    await shedCommand();
    return;
  }

  console.error(`${red('Unknown command:')} ${cmd}\n`);
  await help();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(`\n${red(bold('Install failed:'))} ${err.message}\n`);
  process.exitCode = 1;
});
