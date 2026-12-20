# Repository guidelines

Gym Bro is a local-first workout tracker built with SolidJS 2, strict TypeScript,
Vite, and TypeScript Playwright tests. Keep this repository small, readable, and
safe for existing users and concurrent developers.

## Structure

- `src/domain/`: data contracts, validation, legacy migrations, catalog, and pure
  workout policies. No DOM, browser storage, or framework dependencies.
- `src/services/`: IndexedDB, motion detection, audio, speech, local-model
  integration, and browser capability types.
- `src/app/`: application state, orchestration, navigation, and lifecycle.
- `src/features/`: Solid TSX views grouped by user-facing feature.
- `src/ui/`: shared typed view contracts and rendering primitives.
- `public/`: explicitly public installation assets and the custom domain.
- `tests/app/`: feature-grouped TypeScript Playwright scenarios.
- `tests/fixtures/`: reusable typed browser, sensor, and model fixtures.
- `tests/*.spec.ts`: production artifact, offline-update, and hardware scenarios.
- `tools/`: small, named build utilities. Put reusable automation in files,
  rather than long inline shell, Python, or JavaScript commands.

## Code changes

- Read the relevant implementation and tests before editing.
- Prefer cohesive modules and direct dependencies. Split oversized modules by
  responsibility; do not replace one monolith with a generic abstraction layer.
- Use strict TypeScript. Do not introduce `any`, `@ts-ignore`, `@ts-nocheck`, or
  weaken compiler settings to make a migration pass.
- Treat imported backups, database records, model output, and browser events as
  untrusted inputs. Validate at the boundary, then use typed domain values.
- Use SolidJS **2** APIs and the `@solidjs/web` renderer. Do not copy SolidJS 1
  lifecycle or effect patterns. Render UI with TSX, not HTML-string injection.
- Keep form drafts stable, asynchronous advice nonblocking, and timers,
  listeners, workers, and render roots explicitly owned and cleaned up.
- Keep UI copy natural and useful. Never expose prompt instructions, generated
  slogans, or internal reasoning to users.
- Preserve behavior unless the request explicitly changes it. Add focused
  regression tests for new behavior and tightly related fixes.

## Data and offline guarantees

- Gym sessions are first-class visits with ordered exercise blocks. Keep
  `gymSessions` and `templates` in durable metadata; individual workout records
  link to their visit and block. `plan` and `planSession` are compatibility mirrors,
  not a second independent queue.
- Allow only one active gym session. Weekly session counts mean completed visits
  with recorded reps, not individual exercises. Do not guess that unlinked legacy
  workouts on the same date belonged to one visit.
- Queue independent copies of templates. Template edits must never change queued
  sessions or recorded exercise blocks.
- Compare progress only within one exercise at matching loads, targets, and
  per-rep machine settings; do not aggregate different machines into a strength
  trend.
- Keep separately dated coach sessions separate. Resolve conversational
  references through typed local tools and stable proposal identities; ask when
  ambiguous. Never silently queue a session or alter an accepted workout.
- Keep proposal cards with their originating reply. Plan primary movements
  before accessories, respect requested machines, and preserve saved settings.
- The start/plan AI textbox edits only the transient exercise list, not a chat.
  Supply the complete current list on every request and validate complete
  replacement lists. Never truncate list context or mutate saved data until
  the user confirms. Discard late results after manual edits, save, or close.
- Historical copies preserve visit/block order and every recorded set's load,
  target, and rest. Keep optional per-set prescriptions through templates,
  backups, merges, setup, and next-set execution. Explicit manual or accepted
  set-coach changes override future prescriptions. Recorded blocks stay immutable.

- Preserve compatibility with the existing `gym-bro` IndexedDB database and
  version-1 `gym-bro-v1` backups.
- A load belongs to a set. Reps contain their timing, source, and machine
  positions; migrate legacy mixed-load sets without losing recorded reps.
- Do not overwrite damaged records, silently discard failed writes, or allow
  stale browser windows to overwrite newer revisions.
- Keep raw sensor samples transient. Workout history is the durable source of
  truth for recorded activity and deterministic coach advice.
- The model runs locally. Do not upload workout data or prompts.
- Precache only public build assets. Refresh the HTTP cache during service-worker
  installation, and defer activation while a workout or unsaved write is active.

## Working with other developers

- Work in an isolated Git worktree when requested.
- After verification, commit completed changes, merge them into `main`, and push
  promptly so the user can test the deployed app. Confirm the Pages deployment;
  do not leave completed work unpublished on a feature branch.
- Never reset, overwrite, or commit another developer's uncommitted work.
- For cross-branch migrations, inventory branches and working-tree changes
  before implementation and again before completion.
- Port improvements into their new modules, preserve their regression tests,
  and document conflict resolution. Prefer the newest implementation only when
  the user has authorized that policy.
- Keep source, tests, deployment, and documentation consistent. Do not keep an
  obsolete application or test runner as a parallel implementation.

## Commands and checks

Use **Node 24**, with the exact current release pinned in `.node-version`, and
**pnpm**, pinned by `packageManager` in `package.json`. Do not use npm or Yarn to
install dependencies or create additional lockfiles. Keep `pnpm-lock.yaml` in
sync and use `pnpm install --frozen-lockfile` in CI.

Run Node scripts with **`node --permission`**. Grant only the file paths and
capabilities required by the named task; never use blanket `*` filesystem grants.
Scoped directory patterns such as `dist/*` are allowed, including when the
directory has not been created yet.
`tools/run.ts` starts the supported tools under explicit permissions and carries
permission enforcement into Node child processes. Compilation needs approved
native addons; browser tests need worker and child-process access. These are
explicit tool policies, not grounds for disabling permission enforcement.
Node's permission model is a guard against accidents, not a security sandbox.
pnpm itself is the approved exception: run it normally under the pinned Node 24
runtime, because Node permission mode unconditionally blocks the `fsync` operation
needed for lockfile writes. This exception does not apply to project scripts.

Dependency installation scripts are disabled. Do not enable them globally; any
new lifecycle-script requirement must be inspected and approved explicitly.

Use the named pnpm scripts in `package.json`. Keep shell commands short and
single-purpose; use repository tools for reusable or complex automation.

Keep browser checks headless and silent. Preserve the silent audio and speech
fixtures, and do not launch headed browsers or audible hardware checks.

GitHub Actions is deployment-only: build and publish the site to GitHub Pages.
Do not add CI test jobs, browser installation, or pull-request checks. Run
Playwright and the verification gate locally.

Before completing a code change, run the smallest relevant checks, then resolve
failures rather than suppressing them. The migration's completion gate is:

```sh
pnpm check
```

Do not commit generated build output, dependencies, browser profiles, traces,
test reports, temporary conversion scripts, or secrets.
