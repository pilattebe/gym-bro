# Gym Bro

A local-first, mobile workout tracker built with **SolidJS 2**, strict
**TypeScript/TSX**, Vite, and **TypeScript Playwright**. Workouts, exercise
settings, queued gym sessions, templates, and conversations stay in IndexedDB. Raw sensor samples are
never persisted. The production app installs as a PWA and works offline.

## Development

Use **Node 24.24.0**, pinned in `.node-version`, and **pnpm 10.32.1**, pinned in
`package.json`. Do not create npm or Yarn lockfiles.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test:install chromium webkit
pnpm dev
```

Open **http://127.0.0.1:5173**. Real phones require HTTPS and a certificate trusted
by the phone; localhost emulation does not establish physical-device compatibility.

Every project script starts Node with `--permission`. `tools/run.ts` grants the
filesystem paths, native addons, workers, and child processes needed by each named
tool, and keeps permission enforcement in Node descendants. Browser installation
also grants access to the browser cache. The permission model prevents accidents;
it is not a security sandbox.

pnpm itself is the explicitly approved exception: it runs normally under Node 24
because permission mode blocks the `fsync` needed for lockfiles. Dependency
lifecycle scripts remain disabled.

```sh
pnpm typecheck
pnpm lint
pnpm format:check
pnpm build
pnpm test
```

`pnpm check` runs that complete gate. `pnpm format` applies formatting.
`pnpm preview` serves an existing production build.

Browser tests run headless. Fixtures silence audio output and speech; Chromium
also starts with `--mute-audio`.

## Architecture

| Directory      | Responsibility                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------- |
| `src/domain`   | Durable contracts, validated backups, migrations, catalog, and pure workout policies               |
| `src/services` | IndexedDB, motion detection, audio, speech, and the local coach                                    |
| `src/app`      | Explicit runtime state, lifecycle, navigation, and responsibility-based controllers                |
| `src/features` | Solid TSX views for sessions, templates, library, history, progress, workouts, coach, and settings |
| `src/ui`       | Shared view contracts, components, and owned render roots                                          |
| `public`       | Public installation assets and the Pages custom domain                                             |
| `tools`        | Named permission-enforced commands and production/offline packaging                                |
| `tests`        | Typed Playwright fixtures, browser regressions, and build-artifact checks                          |

Durable `AppData` is separate from transient timers, sensor state, render state,
and asynchronous jobs. Controllers receive explicit typed commands and live
state. Dialog content is created inside its Solid render owner. Targeted live
sensor updates avoid recreating forms or interrupting rep tracking.

Read [AGENTS.md](AGENTS.md) before making changes. Keep modules cohesive, validate
untrusted inputs, preserve existing backups, and write natural user-facing copy.

## Data compatibility

The migration preserves the `gym-bro` IndexedDB database, version 1, and
`gym-bro-v1` backups. Legacy localStorage is removed only after a successful
transaction. Metadata and scoped session updates commit atomically; snapshots
are validated before saving. Revision checks prevent stale windows from
overwriting newer data.

Failed writes remain visibly unsaved until a full retry succeeds. Damaged
original records remain recoverable. Imports commit before replacing the
displayed data, and merge previews distinguish new records, copied conflicts,
and skipped duplicates. Repeated merges are idempotent and remap nested exercise
references.

A load belongs to a **set**, never a rep. Legacy mixed-load sets migrate into
consecutive single-load sets without losing reps, timing, or machine-position
snapshots. Empty completed workouts are excluded from history and exports.
Training dates determine chronological comparisons rather than import order.

## Gym sessions

Sessions are gym visits containing ordered exercise blocks. Plan several future
sessions, optionally choose dates, reorder the queue, and edit sets, targets,
loads, rest, or exercise substitutions before training. Only one session can be
active. Starting a session does not start motion tracking: each exercise has an
explicit setup and start step.

Start and plan screens include a list-only exercise editor, not a chatbot.
Every AI request receives the complete current draft and returns a validated
replacement list. Manual additions, substitutions, ordering, skipping, removal,
and settings remain available for every exercise, including AI-added ones.
Nothing is saved until you confirm the session. The original single-exercise
chooser remains available from Start.

Requests such as “add the same exercises as last Friday” use the recorded visit
order and preserve each performed set's load, target reps, and rest. Copied
set-by-set settings can be edited manually and are applied during training;
explicit load or accepted set-coach changes override future prescriptions.
Historical copies and targeted removals also work without a model. Oversized
model requests fail visibly rather than silently omitting part of the list.

Named templates can be edited, duplicated, reordered, and queued independently.
Skipped template exercises are omitted when queuing; subsequent template edits
never change queued sessions. Finishing a visit preserves recorded exercises and
marks the remaining blocks skipped. History presents one summary per gym visit;
weekly session statistics count completed visits with recorded reps.

Legacy accepted plans retain their linked exercise histories. Unlinked old
workouts become separate historical sessions rather than guessing which workouts
belonged to the same visit. Sessions and templates are included in backups and
transactional metadata without changing the version-1 database.

The Progress tab compares individual exercises at the same load, rep target, and
recorded machine settings. Sets with mixed position snapshots are not treated as
comparable. Effort and difficulty remain visible; results are not presented as
proof of strength gain or movement quality.

## Workouts

The library contains all 29 movements in `exercises.txt`. Machine loads and
increments are editable estimates, not guarantees about a particular gym.
For assisted movements, less assistance makes the exercise harder.

Automatic tracking requires one continuous second of stillness before counting.
Handling movements, sample gaps, partial cycles, and excessive rotation do not
count as reps. Rotation can finish a set into Rest; manual UP/DOWN remains
available when sensors are unusable. Sensitivity ranges from 0.75x to 2.00x.
These are uncalibrated heuristics, not clinical measurements.

Rest counts upward and never starts the next set automatically. Resume or a
completed rep starts the next set. Load and machine positions change only
between reps. Changing load after recorded reps creates a new set; changes in
Rest do not resume tracking. Target sets are guidance, not a workout limit.
Backgrounded and recovered workouts remain in Rest until resumed.

Finishing requires exercise difficulty; set effort is optional. Corrections
preserve history, and set/workout deletions offer a targeted 15-second undo.
Exercise archiving preserves associated records. Permanent deletion requires
archiving first. Backup freshness, machine reminders, deep links, and browser
Back/Forward navigation remain supported.

## Local coach and privacy

Saved-data plans, reviews, and next-exercise recommendations are available immediately.
Session requests preserve muscle groups and dates, including today, tomorrow,
weekdays, and ISO dates. Corrections retain the previously requested date.
Model choices are limited to matching available exercises; invalid choices use
a saved-data plan instead. Accepting a plan queues its name and date without
starting training.
The coach has typed local tools for planning separate sessions, selecting a
proposed session, and listing the queue. "Arms on Monday and legs on Friday"
creates two independent proposals; "Add the Monday one first" selects the
matching proposal and asks for confirmation. Ambiguous references ask for a
date or muscle group instead of guessing. These tools are on-device and do
not connect to an external MCP server.

Plans include available primary movements before accessories, avoid redundant
machine variants, and preserve saved numeric preferences. Proposal cards stay
with the reply that created them, with separate controls and recorded decisions.
The optional model can enhance unanswered advice without blocking tracking.
WebLLM 0.2.84 uses Qwen2.5-0.5B locally, prefers worker WebGPU, and falls back to
foreground WebGPU. It selects float16 or float32 according to adapter support.
Approximately 280 MB of model weights and roughly 1 GB or more GPU memory are
needed. Downloads use public providers; prompts and inference stay local.
There is no remote inference fallback.

Plans, progress reviews, last-set reviews, and next-exercise choices use bounded
structured context and validated actions. Assistance semantics and declined
increases are preserved. Accepted advice never rewrites recorded reps.

Browser speech recognition requires separate consent and may use the browser
provider's servers. Online text-to-speech voices are labeled. Buttons and text
input remain available.

## Testing

Chromium and WebKit regressions use the iPhone 17 Pro profile, including usable
portrait/landscape viewports and emulated safe areas. Tests cover data recovery,
sensor cycles, rest/load transitions, corrections, dialogs, advice, backups,
navigation, and offline operation. Browser audio is muted.

Development scenarios use port 18765; production offline scenarios use 18766.
Servers use strict ports and are not reused from unrelated processes. Artifact
checks verify that only public assets are shipped and private output is preserved
and rejected instead of deleted. Offline tests cover installation with a warm
HTTP stylesheet cache.

```sh
pnpm test --project chromium --grep first_rep
GYM_BRO_HARDWARE=1 pnpm test --project hardware-chromium
```

Hardware inference is opt-in and uses port 18767. **Physical-phone sensors,
microphone, and mobile GPU compatibility remain unverified.** Before release,
check permissions, real movement accuracy, background/resume, audio and speech,
model download/memory/offline reuse, storage recovery, and installed-PWA safe
areas on the target phone. Emulation does not certify those capabilities.

## GitHub Pages

`.github/workflows/pages.yml` only builds and deploys `dist` on main pushes or
manual runs from main. Tests run locally, not in GitHub Actions. Configure
**Settings → Pages → Source → GitHub Actions**. Only public assets and compiled bundles are included; source,
dependencies, tests, tooling, drafts, and handoff documents are excluded.

The shell cache is derived from emitted code and public asset contents.
Installation refreshes the HTTP cache. Updates wait until training ends and
writes are saved before activation; cached local-model runtime assets survive
shell updates.

Set the Pages custom domain to **gym-bro.pilatte.be**. At the DNS provider, point
the **gym-bro** CNAME to **YOUR-GITHUB-USERNAME.github.io**, without a scheme or
path. Configure the GitHub domain first, leave apex records unchanged, and enable
HTTPS after DNS and certificate issuance complete. Verify domain ownership when
possible.

## Migration provenance

The migration started from `origin/main` at `b26919b` and incorporates the final
published state at `33a4b0f`, plus the natural-copy work. Conflicting behavior
follows the newest implementation; original developer worktrees remain intact.

| Incorporated work                                                       | New location                                                                    |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `0d20d92`: set loads, history, backups, undo, and remaining UX findings | Domain migrations, data/workout/history controllers, and Playwright regressions |
| `2ca8762`: warm-cache PWA refresh                                       | `tools/pwa.ts` and `tests/offline.spec.ts`                                      |
| `33a4b0f`: published mobile dialog/PWA integration                      | `styles.css`, dialogs, production packaging, and mobile tests                   |
| Natural-copy changes                                                    | Feature views, dialogs, metadata, and deterministic coach responses             |

Specialist handoff documents remain historical references, not website assets.
