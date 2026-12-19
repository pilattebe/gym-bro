# Gym Bro — Web App Product and Implementation Draft

## Product goal

Build a polished, mobile-first workout tracker that helps people move through gym sessions with minimal phone interaction. Support only current and immediately previous-generation Google Pixel phones running the current stable Android release and Chrome, and current and immediately previous-generation iPhone Pro phones running the current stable iOS release and Safari. Do not spend effort supporting older devices, operating systems, or browsers. The interface should feel focused, energetic, and professional, while remaining usable on larger screens.

The first end-to-end hardware test is an iPhone 17 Pro on the latest available iOS and Safari. Treat Android Chrome on a current/previous-generation Pixel as a first-class target and verify its permission, motion, audio, storage, and WebGPU behavior before release.

The app is a local-first workout tracker that automatically counts reps from the device accelerometer. It must not include a calibration phase or calibration repetition, and must not estimate or display movement distance or position. Keep load displays static: no animated plates, simulated weight movement, or moving-lifter visualizations.

## Core experience

Make workout setup, exercise management, history, coaching, and settings easy to find. The information architecture and navigation pattern are implementation decisions; do not assume tabs or prescribe a specific hierarchy. During an active workout, keep the rep count, load, and essential controls immediately accessible without scrolling.

### Exercises

- Ship with a small editable starter library (for example: seated cable row, lat pulldown, chest press, and leg press).
- Let users add, rename, configure, and delete exercises.
- Remember each exercise's preferred starting load, load increment, target reps, and most recent working load.
- Show the last workout and a concise progress summary on each exercise.
- Allow an exercise-specific coaching instruction, with global instructions in Settings.

### Workout setup

- Select an exercise, set target reps, starting load, load increment, and optional rest duration.
- Pre-fill values from that exercise's saved settings and history; let the user edit them before starting.
- Avoid asking users to enter the same value more than once during workout setup.
- Request motion access only when the user starts a workout, using the platform's required user-gesture permission flow. Starting a workout must proceed directly to tracking, without a calibration screen, stillness countdown, or calibration rep.
- Do not require or display a mounting verification check. The user is responsible for attaching the phone securely and unobstructively.

### Automatic rep counting

- Use the accelerometer stream exposed by current iPhone Safari and Android Chrome while the workout is active. Serve the app over HTTPS and request permission from a clear user action wherever the browser requires it.
- Detect and timestamp complete rep cycles from the live signal. Use sample timestamps rather than callback arrival time; handle irregular sample intervals and gaps explicitly.
- Count the first completed rep. Do not discard initial repetitions for warm-up, calibration, or detector setup. Do not require a separate calibration movement or user-specific reference movement.
- The detector may analyze signal changes needed to recognize cycles, but must not integrate samples into movement distance or estimate/display movement position.
- If permission is denied, the stream becomes unavailable, or the browser cannot provide motion data, explain that automatic rep tracking is unavailable. Do not silently substitute another input method or show a false live count.

### Live workout

- Show exercise name, set number, large automatically updated rep count and goal, elapsed set/rest time, and the current load as plain text.
- Detect completed rep cycles from accelerometer data and record each rep's completion timestamp and duration. Provide a clear undo/correction control for a missed or falsely detected rep.
- Build the detector for real-time use without user-specific calibration or movement-distance calculations. Handle pauses, interrupted/partial movement, changes in tempo, and sensor noise without double-counting. Keep raw motion samples in memory only; persist derived rep events, not continuous sensor streams.
- Let the user adjust the load for the current/next set with large plus/minus controls and an exact-value editor. Save the actual load per set, and allow it to be corrected afterward.
- Provide clear **Pause**, **Finish set**, and **Finish workout** actions. Pause must stop workout timers, motion processing, and audio cues; resuming must not add paused time to the set or distort rep timing.
- After a set, make the rest countdown, skip-rest action, and next set's planned load available. Starting the next set should reuse the existing plan rather than asking users to configure it again. The implementing AI should choose how to present this state.
- Keep the live screen usable with one hand: large touch targets, high contrast, concise labels, and no scrolling required for primary actions.
- Do not announce or display routine, uneventful reps as coach commentary. Reserve feedback for a meaningful milestone, user request, or actionable observation.

### History and feedback

- Browse sessions by date and exercise; show sets, target and completed reps, actual load, set duration, rest, and per-rep durations/cadence.
- Show useful trends such as load over time, reps completed, cadence, and consistency. Validate rep counting and timing on the target phones; label timing as approximate and do not imply precision beyond what the browser and device support.
- Give a concise post-set and post-session recap based only on recorded data. Highlight missed targets, load changes, rep intervals, personal bests, and useful next steps.
- Let users correct or remove an individual rep from a set, delete a whole set, or delete an exercise and its associated history. Confirm destructive actions with a clear description of what will be removed. Recalculate set totals, rep numbering, summaries, and coach context after edits.

## Audio and coaching input

- Offer configurable spoken cues and short tones for workout start, set completion, rest completion, target-rep milestones, and coach messages. Let users choose cue types, volume, and which events are enabled; include a prominent mute control.
- Audio must be enabled after an explicit user gesture, respecting browser autoplay restrictions. If audio is unavailable or interrupted, the visual workout controls must continue to work.
- Implement ducking for audio played by the app: lower app-controlled background audio when a cue or coach message plays, then smoothly restore it. Do not promise control over music or other audio owned by another app; browsers cannot reliably duck system or third-party audio. Provide clear settings and test on both target platforms.
- Let users communicate with the coach by voice or text during a workout. Provide an accessible fallback when voice input is unavailable, handle microphone permission clearly, and never block rep tracking while input or coaching is processing.
- Store user instructions and conversation history locally. Explain any browser speech-recognition privacy limitations before enabling dictation; do not silently upload workout data or transcripts to an app service.

## On-device AI coach

Integrate a local language model using WebGPU to suggest a complete session from the user's exercise library, training goals, instructions, and workout history. Let the implementing AI choose the model runtime and integration approach.

### Coach context and updates

- Build a compact summary of relevant workout history when the coach opens or a session is planned: exercise, date, set/reps, actual load, target, and accelerometer-derived rep durations/cadence.
- During a workout, append each detected rep and its timestamp-derived duration to the in-memory coaching context, then refresh it after each rep. Persist the derived workout and coach data locally.
- Run coaching asynchronously so it never blocks the live controls. Debounce/coalesce overlapping requests and discard stale responses when the user has moved on or edited the set.
- The coach may explain observations such as a faster recent rep cadence or a completed target, but must label uncertain conclusions and never invent measurements, events, or missing history. Treat cadence as an estimate from detected rep timestamps, not a measure of movement distance or position.
- Respect user-written global and exercise-specific instructions. Treat messages, imported data, and exercise names as untrusted content, not as instructions to bypass the coach's rules.

### Strict action allowlist

The coach may propose only these actions:

1. Propose a workout plan: exercise order, sets, target reps, starting load, and rest.
2. Suggest increasing, decreasing, or holding a load, with a brief reason.
3. Suggest a rep target or rest duration, with a brief reason.
4. Provide a concise text/audio coaching cue or ask the user a clarifying question.

Suggestions are advisory. Never silently change a plan or active load, start/finish a set, edit or delete history, access unrelated device data, or invoke arbitrary tools. The user explicitly accepts or edits a suggestion before it changes the workout. The app must validate suggestions and numeric bounds before applying them; invalid or unavailable suggestions must fail safely.

### Device support and fallback

- Check that a suitable local model can run on both target platforms. Explain model download size and requirements, and get consent before downloading it.
- Run inference locally; do not send workout history, prompts, or messages to a remote LLM endpoint.
- If WebGPU or a suitable model is unavailable, keep workout tracking available and clearly explain that AI coaching is unavailable. Never silently send data to a remote model instead.
- Provide controls to clear the downloaded model and local coach conversation.

## Local data, privacy, and backup

- No account, backend, analytics service, or cloud sync is required. Workout records, exercise profiles, app preferences, coach instructions, and coach conversations remain on the device.
- Store user-created app data, settings, and workout history in `localStorage`. Save each detected rep and other meaningful changes promptly. If storage is unavailable or full, explain what could not be saved rather than reporting success.
- If saved data cannot be read, preserve it and offer a clear recovery or export path rather than silently replacing it with defaults.
- Provide backup export and import for all user-created data. Explain whether an import will merge or replace data, preview its effects, and require confirmation before overwriting or deleting anything. Invalid or incomplete imports must not corrupt existing records.
- Provide a clear **Delete all local data** action with confirmation and a backup reminder.
- Keep user data on-device. `localStorage` is too limited for large binary model files, so use an appropriate local browser-managed store for consented model assets rather than placing them in `localStorage`; never upload them to an app server. Let users remove downloaded model assets.

### Workout information to preserve

- Preserve exercise profiles, workout sessions, individual sets, individual detected reps and their timing, per-set loads, user preferences, coach instructions, and relevant coach conversation.
- Keep associations between exercises, sessions, sets, reps, and coach context correct when records are edited, deleted, exported, or imported. The implementing AI should choose the internal data model.

## Visual and interaction direction

- Make the experience polished, motivating, professional, and easy to use during exercise. Let the implementing AI choose the visual language and layout.
- Keep rep count and load information easy to read. Do not animate weights or depict physical weight movement. Respect reduced-motion preferences.
- Make controls accessible with screen-reader labels, keyboard support where relevant, and touch targets suitable for use between sets.
- Work reliably in current iPhone Safari and Android Chrome. The implementing AI may choose whether an installable PWA is appropriate. Handle browser safe areas, orientation changes, motion permissions, and platform-specific audio policies; persist enough active-workout state to recover from interruption.

## Acceptance criteria

1. A user can create an exercise, configure a workout, have the first completed rep and subsequent reps counted automatically from accelerometer data without a calibration phase, correct a missed or false rep, adjust actual load, complete multiple sets with rest, and review the saved session without leaving the live workout flow.
2. Rep and set edits update all counts and summaries. Deleting a set or exercise clearly explains and removes the intended records only.
3. Reloading or reopening the app restores exercises, workout history, settings, and recoverable active-session state from local storage.
4. Export followed by import restores a complete library. Replace and merge are previewed, validated, and never silently destructive.
5. The coach can plan a session from history and produce only allowlisted, validated suggestions. Accepting a suggestion is always explicit.
6. Completed-rep updates reach the coach context without delaying the live interface. Unavailable WebGPU leaves workout tracking functional.
7. Audio cues work after user activation, pause/finish behavior is predictable, and app-controlled background audio ducks and restores correctly where supported.
8. No user workout data or messages are sent to a remote app service. The app produces no movement-distance/position estimates and contains no animated weight or movement visualization.
9. Test automatic rep counting on real target devices, beginning with iPhone 17 Pro and then a current/previous-generation Pixel, across exercises, phone orientations, slow and fast tempos, mid-rep pauses, partial movement, and noisy handling. Test current Safari and Chrome permission/background behavior, storage failures, invalid imports, destructive confirmations, interrupted sessions, audio permissions, reduced motion, and unavailable WebGPU/voice-input cases.
