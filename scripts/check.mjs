#!/usr/bin/env node
// Payload integrity check. Hedgehog's product IS the agents/skills
// payload, so this validates the things that would otherwise ship
// silently broken: frontmatter consistency, cross-references between
// agent/skill files, the cores' definitions, the published
// tarball's contents, and the CLI entrypoint.
//
// Run with `pnpm check`. Exits non-zero on any failure — wired into
// publish.yml as a gate before `npm publish`.

import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { Buffer } from 'node:buffer';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { parse } from '../src/hosts/frontmatter.mjs';
import { parseTools } from '../src/hosts/capabilities.mjs';
import { HOSTS } from '../src/hosts/index.mjs';
import { loadCore, lintCore } from '../src/db/core.mjs';
import { loadRegistry } from '../src/registry/index.mjs';
import { parseCoreManifest } from '../src/registry/manifest.mjs';
import { fetchCore } from '../src/registry/fetch.mjs';
import { stripPhaseBlocks } from '../src/hosts/claude-md-merge.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const failures = [];
const fail = (msg) => failures.push(msg);

// Two copies of the same file, compared for content: line endings and
// trailing blank space are the checkout's business, not the manifest's.
const normalize = (text) =>
  text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();

async function agentEntries() {
  const dir = join(ROOT, 'src/agents');
  const files = (await readdir(dir)).filter((f) => f.endsWith('.md'));
  const out = [];
  for (const file of files) {
    const text = await readFile(join(dir, file), 'utf8');
    const { data } = parse(text);
    out.push({ file, name: data.name, description: data.description, text });
  }
  return out;
}

async function skillEntries() {
  const dir = join(ROOT, 'src/skills');
  const dirs = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory());
  const out = [];
  for (const entry of dirs) {
    const path = join(dir, entry.name, 'SKILL.md');
    const text = await readFile(path, 'utf8');
    const { data } = parse(text);
    out.push({ dir: entry.name, name: data.name, description: data.description, text });
  }
  return out;
}

// ── 1. Agent frontmatter ────────────────────────────────────────────────
const agents = await agentEntries();
for (const a of agents) {
  const base = a.file.replace(/\.md$/, '');
  if (a.name !== base) fail(`src/agents/${a.file}: frontmatter name "${a.name}" != filename "${base}"`);
  if (!a.description || !a.description.trim()) fail(`src/agents/${a.file}: missing or empty description`);
}

// ── 2. Skill frontmatter ────────────────────────────────────────────────
const skills = await skillEntries();
for (const s of skills) {
  if (s.name !== s.dir) fail(`src/skills/${s.dir}/SKILL.md: frontmatter name "${s.name}" != dirname "${s.dir}"`);
  if (!s.description || !s.description.trim()) fail(`src/skills/${s.dir}/SKILL.md: missing or empty description`);
}

const agentNames = new Set(agents.map((a) => a.name));
const cores = await loadRegistry();
const skillNames = new Set(skills.map((s) => s.name));
const coreNames = new Set(cores.map((c) => c.name));

// ── 2b. Registry entries are well-formed: every required field present,
//    names unique, and flags unique among the cores that carry one
//    (`authored` and `adopted` have none — they're chosen during planning, not
//    passed to `init`, so a missing flag there is correct, not a gap). The
//    optional `install_root` must be a value bin/cli.mjs acts on, and
//    `entry_skill` must be a skill that core's manifest ships. ──────────
const INSTALL_ROOTS = ['scratch'];
const CORE_REQUIRED_FIELDS = ['name', 'package', 'version', 'repository', 'selects_when'];
const seenCoreNames = new Set();
const seenFlags = new Set();
for (const core of cores) {
  for (const field of CORE_REQUIRED_FIELDS) {
    if (!core[field] || typeof core[field] !== 'string' || !core[field].trim()) {
      fail(`src/registry/cores.json: core "${core.name ?? '<unnamed>'}" missing required field "${field}"`);
    }
  }
  if (core.name) {
    if (seenCoreNames.has(core.name)) fail(`src/registry/cores.json: duplicate core name "${core.name}"`);
    seenCoreNames.add(core.name);
  }
  if (typeof core.version === 'string' && /^\^0\./.test(core.version.trim())) {
    fail(
      `src/registry/cores.json: core "${core.name}" pins "${core.version}", a 0.x caret ` +
        `range that never reaches the next minor — use the major-line form ("0.x")`,
    );
  }
  if (core.flag != null) {
    if (seenFlags.has(core.flag)) fail(`src/registry/cores.json: duplicate flag "${core.flag}"`);
    seenFlags.add(core.flag);
  }
  if (core.install_root !== undefined && !INSTALL_ROOTS.includes(core.install_root)) {
    fail(
      `src/registry/cores.json: core "${core.name}" has install_root "${core.install_root}" — ` +
        `must be one of: ${INSTALL_ROOTS.join(', ')}`,
    );
  }
  if (core.entry_skill !== undefined && (typeof core.entry_skill !== 'string' || !core.entry_skill.trim())) {
    fail(`src/registry/cores.json: core "${core.name}" has an empty entry_skill`);
  }
}

// The agents and skills each core ships. An engine file naming one of
// these is referring to something a project gets from its core package
// rather than from here, which resolves — so they count alongside the
// engine's own names. Read from the manifests vendored under
// repro/fixtures/cores/, so this check needs no package fetched.
//
// Each vendored manifest stands in for the real one in that core's own
// repo. When that repo is checked out beside this one, the two are
// compared so a fixture cannot quietly stop representing the core it
// speaks for; when it isn't (CI clones this repo alone), the comparison
// is skipped, since the fixture is what makes these checks work without
// the sibling repos in the first place. Counted explicitly (siblingsCompared
// vs. siblingsSkipped) rather than left to a silent `continue`, so the
// final report can say "N compared, M skipped" instead of the two states
// being indistinguishable from "checked and clean" (#343).
const coreOwned = new Set();
const coreAgents = new Set();
const workspaceCores = [];
let siblingsCompared = 0;
let siblingsSkipped = 0;
for (const core of cores) {
  const fixturePath = join(ROOT, `repro/fixtures/cores/${core.name}.manifest.yaml`);
  const fixture = await readFile(fixturePath, 'utf8').catch(() => null);
  if (fixture === null) {
    fail(
      `repro/fixtures/cores/${core.name}.manifest.yaml: missing — copy the manifest of ` +
        `core "${core.name}" there so the cross-reference checks can see what it ships`,
    );
    continue;
  }
  let manifest;
  try {
    manifest = parseCoreManifest(fixture, `${core.name}.manifest.yaml`);
  } catch (err) {
    fail(`repro/fixtures/cores/${core.name}.manifest.yaml: ${err.message}`);
    continue;
  }
  if (manifest.workspace) workspaceCores.push(core.name);

  // Selection prose has one owner, src/registry/cores.json — the planner
  // reads it in Phase 0, before any package is fetched. A manifest copy
  // is never read, so it can only drift away from the one in use.
  if (/^selects_when:/m.test(fixture)) {
    fail(
      `repro/fixtures/cores/${core.name}.manifest.yaml: carries "selects_when", which ` +
        `src/registry/cores.json owns — drop it from the core's manifest`,
    );
  }
  if (core.entry_skill && !manifest.skills.includes(core.entry_skill)) {
    fail(
      `src/registry/cores.json: core "${core.name}" names entry_skill "${core.entry_skill}", ` +
        `which repro/fixtures/cores/${core.name}.manifest.yaml does not list under skills`,
    );
  }
  for (const name of [...manifest.agents, ...manifest.skills]) coreOwned.add(name);

  // The core's own repo, as a sibling checkout of this one.
  const siblingPath = resolve(ROOT, `../hedgehog-core-${core.name}/hedgehog-core.yaml`);
  const sibling = await readFile(siblingPath, 'utf8').catch(() => null);
  if (sibling === null) {
    siblingsSkipped++;
    continue;
  }
  siblingsCompared++;
  if (normalize(sibling) !== normalize(fixture)) {
    fail(
      `repro/fixtures/cores/${core.name}.manifest.yaml: differs from ${siblingPath} — ` +
        `copy the core's manifest over the fixture so it speaks for what that core ships`,
    );
  }
}

// ── 2b-docs. Hand-written core and host lists name every registered core
//    and every host. Each one drifts silently when a core or host is
//    added, so the lists are held to the registry and the host table. ──
{
  const read = (rel) => readFile(join(ROOT, rel), 'utf8').catch(() => null);
  const coreDocs = ['CLAUDE.md', 'SECURITY.md', 'ARCHITECTURE.md', 'AUTHORING-CORES.md', 'hooks/session-start'];
  for (const rel of coreDocs) {
    const text = await read(rel);
    if (text === null) {
      fail(`${rel}: missing, but it must name every core in src/registry/cores.json`);
      continue;
    }
    for (const core of cores) {
      if (!text.includes(core.name)) fail(`${rel}: does not mention core "${core.name}" from src/registry/cores.json`);
    }
  }
  const hostDocs = ['CLAUDE.md', 'ARCHITECTURE.md', 'README.md', 'README.zh-CN.md'];
  for (const rel of hostDocs) {
    const text = await read(rel);
    if (text === null) {
      fail(`${rel}: missing, but it must name every host in src/hosts/index.mjs`);
      continue;
    }
    const lower = text.toLowerCase();
    for (const [key, host] of Object.entries(HOSTS)) {
      if (!lower.includes(String(host.label).toLowerCase()) && !lower.includes(key)) {
        fail(`${rel}: does not mention host "${host.label}" (${key}) from src/hosts/index.mjs`);
      }
    }
  }
  for (const [key, host] of Object.entries(HOSTS)) {
    if (!host.label) fail(`src/hosts/index.mjs: host "${key}" has no label`);
    const dispatch = await read(`src/hosts/${key}/DISPATCH.md`);
    if (dispatch === null) fail(`src/hosts/${key}/DISPATCH.md: missing for host "${key}"`);
  }
}

// ── 2c. Every core's pinned version range can still resolve to that
//    core's actual latest published version. A caret range on a 0.x
//    version (`^0.1.0`) only ever satisfies patches within that minor —
//    it silently cannot advance to 0.2.0 even after 0.2.0 ships, so a
//    core release and this repo's own release can drift apart with no
//    error anywhere (see #235). Network-dependent, so it only runs when
//    npm is reachable — CI always has it; an offline local run degrades
//    to skipping this one check rather than failing on connectivity.
//    registryChecksRun/registryChecksSkipped make that degradation an
//    explicit, reported count rather than a silent `continue` (#343) —
//    "not checked" must never look like "checked and clean". ────────────
let registryChecksRun = 0;
let registryChecksSkipped = 0;
{
  const skipReason = process.env.HEDGEHOG_SKIP_REGISTRY_VERSION_CHECK;
  if (!skipReason) {
    for (const core of cores) {
      if (!core.package || !core.version) continue;
      let latest;
      try {
        latest = execFileSync('npm', ['view', core.package, 'version'], {
          encoding: 'utf8',
          timeout: 15000,
        }).trim();
      } catch {
        registryChecksSkipped++;
        continue; // offline or registry unreachable — not this check's failure to report
      }
      if (!latest) {
        registryChecksSkipped++;
        continue;
      }
      // `npm view <pkg>@<range> version` prints every version the range
      // satisfies, not just the highest — ascending order, so the last
      // line is the one `npm pack`/`npm install` would actually resolve.
      let resolved;
      try {
        const raw = execFileSync(
          'npm',
          ['view', `${core.package}@${core.version}`, 'version', '--json'],
          { encoding: 'utf8', timeout: 15000 },
        ).trim();
        const parsed = JSON.parse(raw);
        resolved = Array.isArray(parsed) ? parsed.at(-1) : parsed;
      } catch {
        resolved = '';
      }
      registryChecksRun++;
      if (resolved !== latest) {
        fail(
          `src/registry/cores.json: core "${core.name}" is pinned to "${core.version}", ` +
            `which resolves to ${resolved || 'nothing'} — but ${core.package}'s latest ` +
            `published version is ${latest}. Use the major-line form (e.g. "1.x", "0.x") so a future release of that core doesn't require a new ` +
            `hedgehog release just to reach it.`,
        );
      }
    }
  } else {
    registryChecksSkipped += cores.filter((c) => c.package && c.version).length;
  }
}

// ── 2d. Every core's fixture manifest is not just internally consistent
//    but a true subset of what the published package it stands in for
//    actually ships. The sibling-checkout comparison above (2b) only runs
//    when that core's repo happens to be checked out next to this one —
//    true for a maintainer mid-release, never for CI or a contributor. This
//    is the check that runs everywhere: it fetches the real published
//    package at its pinned version and fails if the fixture claims an
//    agent or skill the package doesn't actually carry, so a payload move
//    in a core repo breaks `npm run check` here rather than a user's
//    install (#304). Network-dependent, same skip as 2c, counted into the
//    same registryChecksRun/registryChecksSkipped totals. ────────────────
{
  const skipReason = process.env.HEDGEHOG_SKIP_REGISTRY_VERSION_CHECK;
  if (!skipReason) {
    for (const core of cores) {
      if (!core.package || !core.version) continue;
      const fixturePath = join(ROOT, `repro/fixtures/cores/${core.name}.manifest.yaml`);
      const fixtureText = await readFile(fixturePath, 'utf8');
      const fixture = parseCoreManifest(fixtureText, `${core.name}.manifest.yaml`);

      let published;
      try {
        published = await fetchCore(core);
      } catch {
        registryChecksSkipped++;
        continue; // offline or registry unreachable — not this check's failure to report
      }
      registryChecksRun++;
      const publishedNames = new Set([...published.manifest.agents, ...published.manifest.skills]);
      const fixtureNames = [...fixture.agents, ...fixture.skills];
      const missing = fixtureNames.filter((name) => !publishedNames.has(name));
      if (missing.length > 0) {
        fail(
          `repro/fixtures/cores/${core.name}.manifest.yaml: claims ${missing.join(', ')}, but ` +
            `the published ${core.package}@${published.version} carries no such agent or skill. ` +
            `Update the fixture to match what that package actually ships.`,
        );
      }
    }
  } else {
    registryChecksSkipped += cores.filter((c) => c.package && c.version).length;
  }
}

// ── 3. Tool grants: every agent states its tools in `tools:`, which is
//    what a host without per-agent grants derives its capability from
//    (src/hosts/capabilities.mjs). A missing field fails closed to
//    'readonly', so an agent without one is a real gap. ──────────────────
for (const a of agents) {
  if (parseTools(parse(a.text).data.tools).length === 0) {
    fail(`src/agents/${a.file}: missing or empty tools frontmatter (would fail closed to readonly)`);
  }
}

// ── 4. Cross-references: every backtick-quoted `agent-name` or
//    `skill-name` mentioned in agent/skill bodies resolves to a real
//    file, catching typos and stale renames. ───────────────────────────
const allEntries = [
  ...agents.map((a) => ({ label: `src/agents/${a.file}`, text: a.text })),
  ...skills.map((s) => ({ label: `src/skills/${s.dir}/SKILL.md`, text: s.text })),
];
const coreAgentAlternation = [...coreAgents].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const MENTION = new RegExp(
  '`(hedgehog-[a-z-]+|landing-[a-z-]+|nx-[a-z-]+|planner|bootstrap|reviewer|tweaker|link-workspace-packages|conventional-commits' +
    (coreAgentAlternation ? `|${coreAgentAlternation}` : '') +
    ')`',
  'g',
);
for (const { label, text } of allEntries) {
  for (const m of text.matchAll(MENTION)) {
    const ref = m[1];
    if (!agentNames.has(ref) && !skillNames.has(ref) && !coreNames.has(ref) && !coreOwned.has(ref)) {
      fail(`${label}: references \`${ref}\`, which is not an agent, skill, or core name`);
    }
  }
}

// ── 5. Every shipped core.yaml file loads, validates, and lints cleanly.
//    The lint (core.mjs's lintCore) is heuristic and only warns in a
//    project, but a shipped core is the worked example every authored
//    core is written against, so a warning on one is a release blocker
//    here — and a shipped core tripping it is also the evidence that the
//    heuristic cries wolf.
//
//    Every core that ships a static `.core.yaml` fixture belongs in this
//    list — `full-stack-app`, `landing-page`, `pwa-app`,
//    `deepseek-harness`, `hyperbeam-device`, `permaweb-os-app`, and `copywriting` all pre-build a workspace
//    with a fixed layer sequence, so each has one. `adopted` and
//    `authored` do not: neither ships a pre-built workspace at all
//    (ARCHITECTURE.md, "Keeping a shipped core's workspace current") —
//    `hedgehog-core-design` derives `authored`'s layers per project and
//    `hedgehog-adopt` derives `adopted`'s from whatever repo it's
//    adopting, so there is no single correct `core.yaml` for either to
//    fix as a fixture; conformance for those two is instead carried by
//    the writer skills' own worked examples and the "Verify the file
//    loads" step each one runs against a real generated file. If either
//    core ever grows a fixed starter workspace the way the other seven
//    have, add its `.core.yaml` fixture here in the same change. ───────
const CORE_YAML_FIXTURES = workspaceCores;
let coreYamlFixturesLoaded = 0;
for (const core of CORE_YAML_FIXTURES) {
  const path = join(ROOT, `repro/fixtures/cores/${core}.core.yaml`);
  try {
    const loaded = await loadCore(path);
    if (loaded.id !== core) fail(`${path}: id "${loaded.id}" != core name "${core}"`);
    for (const warning of lintCore(loaded)) fail(`${path}: ${warning}`);
    coreYamlFixturesLoaded++;
  } catch (err) {
    fail(`${path}: failed to load — ${err.message}`);
  }
}

// ── 5b. graph.html's JS/CSS deps are vendored locally, not fetched from
//    a CDN — `hedgehog graph` must work with no internet connection.
//    Only checks <script src> and <link href> — the asset-loading
//    surface — so an ordinary external link (e.g. a GitHub URL in page
//    copy) doesn't false-positive. ──────────────────────────────────────
{
  const graphHtmlPath = join(ROOT, 'src/templates/graph.html');
  const graphHtml = await readFile(graphHtmlPath, 'utf8');
  const ASSET_TAG = /<(?:script[^>]*\ssrc|link[^>]*\shref)=["'](https?:\/\/[^"']+)["']/g;
  for (const m of graphHtml.matchAll(ASSET_TAG)) {
    fail(`${graphHtmlPath}: loads an asset from "${m[1]}" — vendor it under src/templates/vendor/ instead`);
  }
  const vendorDir = join(ROOT, 'src/templates/vendor');
  const requiredVendorFiles = [
    'react.production.min.js',
    'react-dom.production.min.js',
    'reactflow.umd.js',
    'reactflow.css',
    'dagre.min.js',
  ];
  for (const name of requiredVendorFiles) {
    try {
      const { size } = await stat(join(vendorDir, name));
      if (size < 1000) fail(`src/templates/vendor/${name}: suspiciously small (${size} bytes) — likely a failed download`);
    } catch {
      fail(`src/templates/vendor/${name}: missing`);
    }
  }
}

// ── 6. Published tarball contains every agent, every skill, and the
//    db/hosts/registry modules the CLI needs at runtime. ───────────────
try {
  const raw = execFileSync('npm', ['pack', '--dry-run', '--json'], { cwd: ROOT, encoding: 'utf8' });
  const parsed = JSON.parse(raw);
  // npm <12 prints a JSON array; npm >=12 prints an object keyed by package name.
  const { files: packed } = Array.isArray(parsed) ? parsed[0] : Object.values(parsed)[0];
  const packedSet = new Set(packed.map((f) => f.path));
  const required = [
    'bin/cli.mjs',
    'src/db/init.mjs',
    'src/db/core.mjs',
    'src/hosts/index.mjs',
    'src/hosts/routing.mjs',
    'src/hosts/capabilities.mjs',
    'src/hosts/frontmatter.mjs',
    'src/registry/cores.json',
    'src/registry/index.mjs',
    'src/registry/fetch.mjs',
    'src/registry/manifest.mjs',
    'src/templates/CLAUDE.md',
    'src/templates/graph.html',
    ...agents.map((a) => `src/agents/${a.file}`),
    ...skills.map((s) => `src/skills/${s.dir}/SKILL.md`),
  ];
  for (const path of required) {
    if (!packedSet.has(path)) fail(`npm pack: missing "${path}" from published tarball`);
  }
} catch (err) {
  fail(`npm pack --dry-run failed: ${err.message}`);
}

// ── 6b. CLAUDE.md size budget. Computes the merged file in-memory the
//    same way writePlannedFile does (bin/cli.mjs) — shell + core template
//    + dispatch — and fails above a committed budget. Budgets the
//    *post-shed* size, not the raw size: raw size still carries bootstrap
//    content the shed mechanism already handles, and budgeting that would
//    punish content that's supposed to be there for a first install.
//
//    Core templates live in each core's own package, not this repo, so
//    the shell+dispatch budget (this engine's own payload) runs
//    unconditionally and the full merged budget (shell + a real core
//    template + dispatch) only when that core's repo is checked out
//    beside this one — same sibling-checkout convention as §2b, counted
//    into the same siblingsCompared/siblingsSkipped totals so a "not
//    checked" full-budget run is never indistinguishable from a clean
//    one. Never a network fetch. ─────────────────────────────────────────
const SHELL_DISPATCH_BUDGET_BYTES = 6000;
// Generous relative to every shipped core's own template — pwa-app's is
// the largest at ~17,150 B merged, a fact about that core's own content,
// not something this engine's own checks should police. This budget
// exists to catch a regression in the engine's own shell/dispatch
// duplicating into the full merge, not to cap a core's template size.
const FULL_MERGED_BUDGET_BYTES = 20000;
{
  const shellPath = join(ROOT, 'src/templates/CLAUDE.md');
  const dispatchPath = join(ROOT, 'src/hosts/claude/DISPATCH.md');
  const shell = await readFile(shellPath, 'utf8');
  const dispatch = (await readFile(dispatchPath, 'utf8')).trimEnd();

  const shellDispatchMerged = stripPhaseBlocks(
    shell.replaceAll('{{CORE_SECTION}}', '').replaceAll('{{HOST_DISPATCH}}', dispatch),
    'bootstrap-only',
  );
  const shellDispatchBytes = Buffer.byteLength(shellDispatchMerged, 'utf8');
  if (shellDispatchBytes > SHELL_DISPATCH_BUDGET_BYTES) {
    fail(
      `CLAUDE.md size budget: post-shed shell + Claude dispatch is ${shellDispatchBytes} B, ` +
        `over the committed budget of ${SHELL_DISPATCH_BUDGET_BYTES} B. Trim src/templates/CLAUDE.md ` +
        `or src/hosts/claude/DISPATCH.md, or widen the budget deliberately.`,
    );
  }

  for (const core of cores) {
    if (!core.package) continue;
    const siblingRepo = resolve(ROOT, `../hedgehog-core-${core.name}`);
    const fixturePath = join(ROOT, `repro/fixtures/cores/${core.name}.manifest.yaml`);
    let manifest;
    try {
      manifest = parseCoreManifest(await readFile(fixturePath, 'utf8'), `${core.name}.manifest.yaml`);
    } catch {
      continue;
    }
    if (!manifest.template) continue;
    const templatePath = join(siblingRepo, manifest.template);
    const templateText = await readFile(templatePath, 'utf8').catch(() => null);
    if (templateText === null) {
      siblingsSkipped++;
      continue;
    }
    siblingsCompared++;
    const fullMerged = stripPhaseBlocks(
      shell.replaceAll('{{CORE_SECTION}}', templateText).replaceAll('{{HOST_DISPATCH}}', dispatch),
      'bootstrap-only',
    );
    const fullBytes = Buffer.byteLength(fullMerged, 'utf8');
    if (fullBytes > FULL_MERGED_BUDGET_BYTES) {
      fail(
        `CLAUDE.md size budget: full merge with ${core.name}'s template is ${fullBytes} B, ` +
          `over the committed budget of ${FULL_MERGED_BUDGET_BYTES} B.`,
      );
    }
  }
}

// ── 6c. Canary strings. A hand-picked list of exact strings, each
//    asserted to appear in exactly one file under src/ — the one-owner
//    rule (CLAUDE.md's own "a fact restated ... has exactly one owning
//    file") made mechanically checkable for the specific duplications
//    it's caught before. Deliberately not generic duplicate-sentence
//    detection: a similarity heuristic false-positives on shared
//    vocabulary and gets tuned into uselessness or disabled, where a
//    fixed list of exact strings is a rule with zero false positives. ───
const CANARY_STRINGS = [
  "match a contributor's existing setup",
];
{
  async function walkSrcFiles(dir) {
    const out = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...(await walkSrcFiles(path)));
      else if (entry.isFile()) out.push(path);
    }
    return out;
  }
  const srcFiles = await walkSrcFiles(join(ROOT, 'src'));
  for (const needle of CANARY_STRINGS) {
    const hits = [];
    for (const path of srcFiles) {
      const text = await readFile(path, 'utf8').catch(() => '');
      if (text.includes(needle)) hits.push(path);
    }
    if (hits.length > 1) {
      fail(`canary string "${needle}" appears in ${hits.length} files, not one: ${hits.map((p) => p.replace(`${ROOT}/`, '')).join(', ')}`);
    } else if (hits.length === 0) {
      fail(`canary string "${needle}" appears in no file under src/ — update or remove it from CANARY_STRINGS`);
    }
  }
}

// ── 6d. Marker well-formedness. Across src/templates/ and src/hosts/*/,
//    every "bootstrap-only start" has a matching "end", no nesting, no
//    orphans — stripPhaseBlocks itself throws on exactly this, so
//    running it is the check. ────────────────────────────────────────────
{
  async function walkFiles(dir) {
    const out = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...(await walkFiles(path)));
      else if (entry.isFile()) out.push(path);
    }
    return out;
  }
  const markerDirs = [join(ROOT, 'src/templates'), join(ROOT, 'src/hosts')];
  for (const dir of markerDirs) {
    for (const path of await walkFiles(dir)) {
      const text = await readFile(path, 'utf8').catch(() => null);
      if (text === null || !text.includes('hedgehog:bootstrap-only')) continue;
      try {
        stripPhaseBlocks(text, 'bootstrap-only');
      } catch (err) {
        fail(`${path.replace(`${ROOT}/`, '')}: malformed bootstrap-only marker(s) — ${err.message}`);
      }
    }
  }
}

// ── 7. CLI entrypoint runs. ─────────────────────────────────────────────
try {
  execFileSync('node', ['bin/cli.mjs', '--help'], { cwd: ROOT, encoding: 'utf8' });
} catch (err) {
  fail(`bin/cli.mjs --help exited non-zero: ${err.message}`);
}

// ── 7b. The vendored BMAD shelf resolves a project's overrides. Every
//    shelf skill falls back to its shipped defaults when the resolver
//    fails, so a missing module drops overrides without an error. Runs
//    the resolver against a throwaway override for each skill. ──────────
const BMAD = join(ROOT, 'vendor-skills/BMAD');
const overrideRoot = await mkdtemp(join(tmpdir(), 'hedgehog-bmad-'));
try {
  await mkdir(join(overrideRoot, '_bmad/custom'), { recursive: true });
  for (const shelf of ['core-skills', 'bmm-skills/plan']) {
    for (const skill of await readdir(join(BMAD, shelf))) {
      try {
        await writeFile(
          join(overrideRoot, `_bmad/custom/${skill}.toml`),
          '[workflow]\non_complete = "override-applied"\n',
        );
        const out = execFileSync(
          'python3',
          [
            join(BMAD, 'scripts/resolve_customization.py'),
            '--skill', join(BMAD, shelf, skill),
            '--project-root', overrideRoot,
            '--key', 'workflow',
          ],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
        );
        if (JSON.parse(out).workflow?.on_complete !== 'override-applied') {
          fail(`vendor-skills/BMAD/${shelf}/${skill}: resolver ignored a project override`);
        }
      } catch (err) {
        fail(`vendor-skills/BMAD/${shelf}/${skill}: customization resolver failed: ${err.message}`);
      }
    }
  }
} finally {
  await rm(overrideRoot, { recursive: true, force: true });
}

// ── 8. Hedgehog's one version number agrees across every file that
//    carries it (CLAUDE.md's Releasing section): package.json,
//    src/hosts/gemini/gemini-extension.json (per-project template
//    content), and the plugin family — .claude-plugin/plugin.json,
//    .claude-plugin/marketplace.json's plugins[0].version,
//    .cursor-plugin/plugin.json, and root gemini-extension.json. A
//    version bump to one and not the rest is a silent miss, not a valid
//    state. ──────────────────────────────────────────────────────────
try {
  const pkgJson = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  const geminiTemplateJson = JSON.parse(
    await readFile(join(ROOT, 'src/hosts/gemini/gemini-extension.json'), 'utf8'),
  );
  const pluginJson = JSON.parse(await readFile(join(ROOT, '.claude-plugin/plugin.json'), 'utf8'));
  const marketplaceJson = JSON.parse(
    await readFile(join(ROOT, '.claude-plugin/marketplace.json'), 'utf8'),
  );
  const cursorJson = JSON.parse(await readFile(join(ROOT, '.cursor-plugin/plugin.json'), 'utf8'));
  const geminiJson = JSON.parse(await readFile(join(ROOT, 'gemini-extension.json'), 'utf8'));
  const versions = {
    'package.json': pkgJson.version,
    'src/hosts/gemini/gemini-extension.json': geminiTemplateJson.version,
    '.claude-plugin/plugin.json': pluginJson.version,
    '.claude-plugin/marketplace.json (plugins[0].version)': marketplaceJson.plugins?.[0]?.version,
    '.cursor-plugin/plugin.json': cursorJson.version,
    'gemini-extension.json': geminiJson.version,
  };
  const distinct = new Set(Object.values(versions));
  if (distinct.size > 1) {
    fail(
      `version drift: ${Object.entries(versions)
        .map(([file, v]) => `${file}=${v}`)
        .join(', ')} — bump every one of these files to the same version (CLAUDE.md's Releasing section)`,
    );
  }
} catch (err) {
  fail(`version check failed: ${err.message}`);
}

// ── Report ───────────────────────────────────────────────────────────
// Per #343's acceptance criteria: every run states core identity, the
// checker's own revision, how many .core.yaml fixtures were loaded, how
// many real-core checks (sibling checkout + registry) were skipped versus
// actually run, and the failure count — so "not checked" and "checked and
// clean" are never the same line of output, and a later run is something
// this one's output can be compared against.
let checkerRevision = 'unknown';
try {
  const pkgJson = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  checkerRevision = pkgJson.version;
} catch {
  // package.json read/parse already failed loudly above if malformed —
  // this is just cosmetic fallback for the summary line.
}
try {
  const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 5000,
  }).trim();
  if (sha) checkerRevision += `+${sha}`;
} catch {
  // No git available (e.g. a tarball run outside a checkout) — version
  // alone is still a meaningful revision marker.
}

// No separate warning count: this script treats every lintCore() warning
// on a shipped core.yaml fixture as a release-blocking failure (§5's own
// comment explains why — a shipped core is the worked example every
// authored core is written against), so "warnings" and "errors" are the
// same bucket here by design, not two counts that happen to collapse.
const summary =
  `core=hedgehog checker=${checkerRevision} ` +
  `core.yaml fixtures loaded=${coreYamlFixturesLoaded}/${CORE_YAML_FIXTURES.length} ` +
  `sibling manifests compared=${siblingsCompared} skipped=${siblingsSkipped} ` +
  `registry checks run=${registryChecksRun} skipped=${registryChecksSkipped} ` +
  `warnings(elevated to errors)=n/a errors=${failures.length}`;

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:\n`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  console.error(`\n${summary}`);
  console.error('verdict: FAIL\n');
  process.exit(1);
}
console.log(
  `ok — ${agents.length} agents, ${skills.length} skills, ${cores.length} cores, tarball, CLI`,
);
console.log(summary);
console.log('verdict: PASS');
