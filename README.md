# Gym Bro

A dependency-free, mobile-first PWA. Workouts, exercise profiles, settings, plans, and coach conversations stay in IndexedDB; raw accelerometer samples are never persisted. The app shell installs and works offline.

Legacy localStorage records migrate only after a successful database transaction. Metadata and individual session records save atomically; rep updates do not serialize the whole lifetime history into synchronous localStorage. Every save validates its snapshot. Failed saves stay unsaved until a complete retry succeeds; the next save automatically retries the full dataset, and an explicit retry button is available. Storage failures preserve the last committed data, and backups can export in-memory changes. Imports validate and commit before replacing the displayed data. Repeated merges, including previously copied conflicts, are idempotent and remap nested exercise references. Their previews distinguish new records, copied conflicts, and skipped duplicates.

Specialist work is recorded in `coach-improvements.md`; assisted-machine changes are deferred in `assisted-exercise-improvements.md`. These documents are not website assets.

## Run

```sh
python3 serve.py
```

Open **http://localhost:8000**. For real phones, deploy the static app files to HTTPS, or serve with a certificate trusted by the phone:

```sh
python3 serve.py --host 0.0.0.0 --cert /path/to/certificate.pem --key /path/to/key.pem
```

The included server exposes only app assets. Do not expose the tooling directories with a generic directory server.

## GitHub Pages

`.github/workflows/pages.yml` deploys pushes to `main` using GitHub Actions. Set the repository's **Settings → Pages → Source** to **GitHub Actions**. GitHub Free requires a public repository.

The build uses `python3 tools/build_site.py` to package only the app assets into `_site` and generate a content-derived shell cache version. Pull requests and main pushes run the Chromium/WebKit mobile regression suite and packaging checks; deployment depends on those checks passing. Updates wait until training ends and saves complete before activation. Tooling environments, tests, the draft, handoff documents, and local server files are never included in the website artifact. Run the packaging checks with `uv run python tests/test_build.py`.

Set the Pages custom domain to **gym-bro.pilatte.be** in repository settings. The `CNAME` file records the intended domain; custom-workflow deployments still require configuring it in GitHub's Pages settings.

At the domain's DNS provider, add a **CNAME** record named **gym-bro** pointing to **YOUR-GITHUB-USERNAME.github.io** (no scheme, repository name, or path). Do not change the apex domain's existing records. Configure the custom domain in GitHub **before** adding DNS. Once DNS resolves and GitHub issues a certificate, enable **Enforce HTTPS**. DNS and certificate issuance can take time.

GitHub account authentication and access to the domain provider are required. Verify domain ownership in your GitHub account's Pages settings when possible to protect against domain takeover.

## Python browser tests

Use `uv` from PyPI. Dependencies are declared in each script using PEP 723:

```sh
uv run tools/make_icons.py
uv run --with 'playwright>=1.57,<2' python -m playwright install chromium webkit
uv run tests/test_app.py
```

This checkout also has a project-local `uv` at `.tools/bin/uv`; use that path if `uv` is not on your PATH.

All browser tests are headless and use the Playwright iPhone 17 Pro profile. Portrait Safari's usable viewport is 402 × 681, not the full 402 × 874 screen. Layout checks also cover installed portrait and iPhone 17 Pro landscape dimensions, with emulated notch/home-indicator safe areas. No desktop or other-phone dimensions are used.

Tests exercise Chromium and WebKit, every catalog edit/setup button, screen controls, synthetic acceleration/gyro/orientation, manual UP/DOWN, inactivity, recovery, corrections, backups, offline use, and voice decisions. No sensor simulation certifies accuracy on a real phone.

## Hands-free workouts

The grouped library contains all 29 movements in `exercises.txt`. Matrix load/increment defaults are editable estimates (4.54, 6.80 or 9.07 kg), not a claim that every Basic-Fit machine has the same stack. Assisted machines show assistance: reducing that number makes the exercise harder.

Automatic tracking waits for one continuous second of stillness before every set, ignoring holder movements. The next set's elapsed time remains stopped until armed. Recovery can satisfy this check before a rep starts the next set; tapping Resume checks again. Gravity-only sensors use stable gravity readings, and missing samples or detected rotation cannot satisfy the gate.

After arming, fused phone orientation and gyro rotation detect roughly 15 degrees of change from the settled starting pose. Rotation is processed before rep acceleration: removal movements are suppressed, the set finishes into recovery, and another stillness check is required. Starting pose and gyro samples are kept only in memory. Motion/manual fallback still works if orientation sensors are unavailable; automatic tilt recovery cannot be guaranteed without usable sensor data.

Small holder rotations no longer discard acceleration samples or clear an armed rep cycle. Fresh fused orientation is preferred over accumulated gyro drift; gyro-only fallback requires actual accumulated angular change, not a single nonzero rate. Settling tolerates bounded rotation noise but restarts after roughly 3 degrees of change. These tolerances are heuristics, not physical-phone calibration.

Settings → Rep sensitivity autosaves a 0.75x–2.00x slider, with a more sensitive 1.25x default. Higher sensitivity lowers movement thresholds without weakening stillness, duration, or relative-peak rebound guards. It can admit more noise; adjust it for your actual machine and phone.

The `fix/smooth-rep-detection` branch recalibrates small acceleration offsets after stable idle readings between cycles. It does not integrate velocity, so this is bias correction rather than a true zero-velocity update. After a recognized top hold and sustained return, 200ms of near-zero filtered acceleration can complete a smooth rep without a strong final braking lobe. A top hold alone still does not count; gaps and partial cycles are rejected. Quiet acceleration alone cannot prove a phone is stationary, and physical-phone accuracy remains unverified.

After a recorded rep, three seconds of stillness finishes the set. Rest also ends the set and enters the same rest screen. Rest counts upward; the configured duration is a suggestion, not an automatic start. A one-time cue marks suggested rest completion. Resume or a completed motion/manual rep starts the next set and counts that rep. Finish workout remains available throughout rest, including after the suggested time. Missing samples are not treated as stillness. Manual mode, including explicit unavailable-sensor fallback, uses UP then DOWN for one rep. Inactivity can be changed or disabled in Settings.

Load belongs to the set, not the rep. Adjustments are available only between recognized motion cycles or manual UP/DOWN strokes. Changing load after recorded reps closes that set and starts an empty set at the new load; repeated adjustments before any reps reuse the empty set. During Rest, changing load prepares the next set without resuming tracking. Automatic sets still require the stillness gate. Legacy mixed-load history migrates into consecutive single-load sets, preserving reps, timing and machine positions; obsolete mixed-set advice is discarded. Each rep retains its machine-position snapshot, but has no load field. Exercise editing supports multiple named position settings and machine-only notes. Empty sets and completed workouts with no remaining sets do not enter saved/exported history.

Setup puts load, reps, and sets first, with increment, rest, and input mode under Advanced settings. Previous actual sets and saved machine reminders appear alongside setup. History, previous-workout selection and coach comparisons use chronological training dates rather than import order. Exercise archiving preserves settings, history, and conversation; permanent deletion requires archiving first and removes only that exercise and its associated records. Set and workout deletions offer a 15-second targeted undo. Settings shows the last backup export and new recorded reps; Overview reminds you after 100 new reps. Hash-based screen URLs, history filters, workout summaries, and exercise setup support browser navigation, Back/Forward and reload.

The default target is five sets, but it is guidance: 6/5 and beyond continue until you explicitly finish the workout. Keep the app visible; backgrounding ends the current set into Rest and stops timers until Resume. Reloaded workouts also open in Rest. Screen wake lock is requested where available. Clearing workout history preserves your customized library; resetting all data restores the complete base library.

Finishing enters Rest and asks for mandatory exercise difficulty from 1 (very easy) to 10 (maximum effort). Set effort is strictly optional, available during Rest or later in history. Feedback is saved in history/backups and included in coach context. Discard the current workout from the finish dialog, or discard a saved workout from its summary with confirmation; neither deletes the exercise library or other workouts. New workouts retain their local training date so date filtering, daily recommendations, and calendar-week counts agree; older records migrate from their start timestamp.

Settings save immediately without a submit button. Invalid or empty numeric edits preserve the last valid value. Spoken cues use the saved volume independently of Web Audio availability; the test button previews audio even when workout-start cues are disabled. Your phone's media volume still controls overall loudness.

Settings → Spoken voice selects a browser-exposed TTS voice and saves it automatically. Delayed voice lists refresh without losing other settings; unavailable saved voices fall back to the browser default. Download enhanced voices through the iPhone's Accessibility speech settings; Safari does not necessarily expose every installed voice. Online voices are labeled and may use the browser's speech provider. Mobile text controls use at least 16px to prevent iOS focus zoom while preserving pinch zoom.

## Local coach

The coach automatically loads and caches **WebLLM 0.2.84 / Qwen2.5-0.5B**. It probes worker WebGPU before loading and falls back to foreground WebGPU when workers cannot use the GPU or fail to initialize. This addresses browsers that expose WebGPU in the window but not in workers. A 4096-token context and 128-token prefill chunks reduce memory peaks and yield more frequently in foreground mode. The Coach screen displays the selected backend and actual failure details; per-set failures also preserve the error.

Installation is optional: coaching runs in a regular HTTPS browser tab as well as an installed PWA. Installing does not remove WebGPU or device-memory requirements.

It chooses q4f16 when the relevant adapters support `shader-f16`, otherwise q4f32. Approximately **280 MB of weights**, runtime/tokenizer downloads, and roughly **1 GB or more GPU memory** are needed. Downloads come from a public CDN and model provider; inference and prompts stay local. Preparation is automatic, without model-download controls. Loading or unavailable AI does not disable tracking, recorded progress, assistance explanations, saved-data last-set reviews, or next-exercise suggestions. Automatic saved-data reviews and recommendations appear immediately during initialization; model readiness can enhance unanswered advice later. Structured prompt reduction also covers final JSON messages, preserving eligible exercise indices and prioritizing their context. A browser with no usable WebGPU adapter cannot run WebLLM; no remote inference service is substituted.

One schema-constrained inference runs after each completed set, never after each rep. Safe actions and reasons are constrained to recorded facts; numeric load changes use one machine increment, with assistance semantics and declined increases respected. Suggestions and explicit button/spoken responses persist with their source set and appear in history/backups. Accepted changes never rewrite recorded reps.

Coach has four practical question buttons: **Plan my session**, **Review my progress**, **Review my last set**, and **What should I do next?** Progress totals/comparisons and assistance explanations are calculated from saved data and known machine semantics, not invented by the model. The model selects bounded plans, reviews completed-set loads, and chooses eligible next exercises. Other wording is mapped to these actions; this small model is not a reliable general fitness or medical adviser. Answers stay visible in the conversation or live question dialog, rather than disappearing into a toast.

Finishing an exercise automatically requests a next-exercise recommendation. It follows remaining accepted-plan items, excludes archived exercises and exercises already completed today, uses saved setup values, and preserves difficulty feedback and accepted/declined recommendations. **Set up** opens an editable setup without starting it; **Choose another exercise** keeps you in control. The recommendation remains in the finish summary, Overview and Coach after reload. Persistent plan-completion identity, future sessions, templates, and true multi-exercise sessions are specialist todos. If AI fails, a clearly labelled saved-data suggestion remains usable.

Run only tests relevant to a change. Both browser suites disable speech and route Web Audio through a zero-gain output; Chromium also uses `--mute-audio`. Browser tests remain headless and exclusively at iPhone 17 Pro dimensions.

Plans use model-selected exercises with saved loads, targets and rests. Regularly exceeding planned sets can increase the next session's set target. Historical data contributes to lifetime summaries; recent detailed work and the latest response per advice type are prioritized within a bounded prompt. Input uses UTF-8 byte count as a conservative upper bound for Qwen byte-BPE tokens, reserving chat-template overhead and output space for both inference attempts. Context remains valid structured JSON when reduced, and omitted records are not treated as absent history. Complete raw history remains locally stored.

Voice yes/no and dictation require separate consent because browser speech recognition may use its provider's servers. Accept/Decline and text remain available.

Run actual hardware-GPU inference tests (headless Chromium with the iPhone 17 Pro profile on macOS, caches models under ignored `.tools/`):

```sh
.tools/bin/uv run tests/test_model.py
```

These tests use real model outputs and fake successful/missed-target histories, declined suggestions, assistance loads, and future plans. They use the Mac's Metal GPU rather than slow software rendering. Phone model compatibility still needs the hardware checks below.

## Required hardware release gate

**Target-phone sensors, microphone and mobile GPU compatibility remain unverified on physical phones.** Real inference (float16/float32), automatic loading and offline reuse are tested on the Mac's Metal GPU in headless mobile emulation, not an iPhone GPU. Physical checks should use iPhone 17 Pro/current iOS Safari. Verify:

- Permission granted/denied, missing sensor streams, orientation changes, background/resume, app installation, and interrupted-session recovery.
- First complete rep, fast/slow cycles, top holds/rebounds, incomplete movements, noisy handling, inactivity, rest transitions, and accuracy across the library. The uncalibrated acceleration heuristic may need adjustment based on these results; it is not a universal or clinically accurate counter.
- Audio activation, mute, pause, cue/background ducking, interruptions, voice privacy/permissions, and text fallback.
- Local model download, memory, WebGPU inference, cancellation/stale results, cache removal, and offline model reuse.
- Storage failures, export/import recovery, destructive confirmations, and portrait/landscape safe areas.

Browser rep durations and cadence are approximate. The app never estimates movement position or distance and does not control other apps' audio.
