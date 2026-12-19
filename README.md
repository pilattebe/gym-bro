# Gym Bro

A dependency-free, mobile-first PWA. Workouts, exercise profiles, settings, plans, and coach conversations stay in localStorage; raw accelerometer samples are never persisted. The app shell installs and works offline.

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

The build uses `python3 tools/build_site.py` to package only the app assets into `_site`. Tooling environments, tests, the draft, and local server files are never included in the website artifact. Run the packaging checks with `uv run python tests/test_build.py`.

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

Tests exercise Chromium and WebKit with synthetic motion samples, first-rep detection, multiple sets, pause/recovery, actual loads, corrections, CRUD, backups, storage errors, offline use, responsive controls, reduced motion, and unavailable AI/dictation. No sensor simulation certifies accuracy on a real phone.

## Local coach

The optional coach uses **WebLLM 0.2.84** and **Qwen2.5-0.5B-Instruct-q4f16_1-MLC** in a Web Worker. The published model contains approximately **280 MB of weights**, plus runtime/tokenizer files; WebLLM estimates roughly **945 MB of GPU memory**. Explicit consent precedes downloads from a public CDN and the model provider. Inference is local, never a remote LLM request. WebGPU/device memory limitations can prevent it from running. The UI reports this and leaves tracking available. Compatibility and inference performance need hardware verification.

Model assets live in browser-managed caches, not localStorage. The model-removal control uses WebLLM's cache API. Suggestions are allowlisted, bounded, advisory, and require explicit acceptance. Dictation has separate consent because browser speech recognition may use a provider's servers; text is always available.

## Required hardware release gate

**Not yet verified on physical hardware.** Start with iPhone 17 Pro/current iOS Safari, then current/previous-generation Pixel/current Android Chrome, and immediately previous-generation iPhone Pro. Verify:

- Permission granted/denied, missing sensor streams, orientation changes, background/resume, app installation, and interrupted-session recovery.
- First complete rep, fast/slow cycles, mid-rep pauses, incomplete movements, noisy handling, and accuracy across the starter exercises. The uncalibrated three-lobe acceleration heuristic may need adjustment based on these results; it is not a universal or clinically accurate counter.
- Audio activation, mute, pause, cue/background ducking, interruptions, voice privacy/permissions, and text fallback.
- Local model download, memory, WebGPU inference, cancellation/stale results, cache removal, and offline model reuse.
- Storage failures, export/import recovery, destructive confirmations, and portrait/landscape safe areas.

Browser rep durations and cadence are approximate. The app never estimates movement position or distance and does not control other apps' audio.
