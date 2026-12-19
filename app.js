import { KEY, uid, defaults, load, validate, migrate, merge, recap, bounds } from "./store.js";
import { GROUPS } from "./catalog.js";
import { RepDetector, OrientationGuard } from "./detector.js";
import { AudioCues } from "./audio.js";
import { LocalCoach, nextExerciseOptions, nextExerciseAdvice, suggestedSets } from "./coach.js";

const loaded = load();
let data = loaded.data, damaged = loaded.damaged, storageError = loaded.error;
let savedRaw = loaded.raw;
let page = data.active ? "live" : "home", historyExercise = "", historyDate = "";
let lastTick = performance.now(), sensorSeen = 0, sensorStarted = 0, detectorOrigin = null, segmentElapsed = 0;
let streamState = "waiting", suggestions = [], coachStatus = "", recognition = null, installPrompt = null;
let pendingCoachMessage = null;
let librarySearch = "", libraryGroup = "", lastMovement = 0, lastSample = null, motionGranted = false;
let manualStarted = 0, wakeLock = null, voiceWanted = false, voiceRestart = null;
const coachJobs = new Set();
const orientation = new OrientationGuard();
const app = document.querySelector("#app"), dialog = document.querySelector("#dialog");
const coach = new LocalCoach(), audio = new AudioCues(data.settings);
const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const time = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const date = value => new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const fullDate = value => new Date(value).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
const exercise = id => data.exercises.find(e => e.id === id);
const session = () => data.sessions.find(s => s.id === data.active?.sessionId);
const currentSet = () => session()?.sets[data.active?.setIndex];
const icon = name => {
  const paths = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    bar: '<path d="M4 8v8m4-11v14m8-14v14m4-11v8M8 12h8"/>',
    history: '<path d="M3 11a9 9 0 1 1 2 7M3 4v7h7m2-4v5l3 2"/>',
    spark: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5ZM20 2v4m-2-2h4"/>',
    settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>',
    arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    sound: '<path d="m11 5-6 4H2v6h3l6 4ZM15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
    mute: '<path d="m11 5-6 4H2v6h3l6 4Zm5 4 6 6m0-6-6 6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
    edit: '<path d="m14 5 5 5M4 20l5-1L21 7a2 2 0 0 0-4-4L5 15Z"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8"/>',
    download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>'
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.bar}</svg>`;
};
function notify(message) {
  const toast = document.querySelector("#toast");
  message = typeof message === "string" ? message.trim() : "";
  clearTimeout(notify.timer);
  toast.textContent = message; toast.hidden = !message;
  toast.classList.toggle("show", !!message);
  if (message) notify.timer = setTimeout(() => { toast.classList.remove("show"); toast.hidden = true; }, 6000);
}
function save(invalidate = false) {
  if (invalidate) coach.invalidate();
  coach.liveContext = data;
  if (damaged) { storageError = "Original saved data is preserved. Export it in Settings, then explicitly replace or reset it before changes can be saved."; updateStorage(); return false; }
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    storageError = null; updateStorage(); return true;
  } catch {
    storageError = "Changes could not be saved: local storage is unavailable or full. Keep this page open and export a backup.";
    updateStorage(); return false;
  }
}
function updateStorage() {
  const el = document.querySelector("#storage-warning");
  if (el) { el.hidden = !storageError; el.textContent = storageError || ""; }
}
function nav() {
  return [["home", "grid", "Overview"], ["exercises", "bar", "Exercises"], ["history", "history", "History"], ["coach", "spark", "Coach"], ["settings", "settings", "Settings"]].map(([id, glyph, label]) =>
    `<button class="nav-item ${page === id ? "selected" : ""}" data-page="${id}" ${page === id ? 'aria-current="page"' : ""}>${icon(glyph)}<span>${label}</span></button>`).join("");
}
function render() {
  const active = data.active;
  app.innerHTML = `<aside class="sidebar"><a class="brand" href="./" aria-label="Gym Bro overview">${icon("bar")}<span>gym<span class="brand-light">bro</span><b>.</b></span></a>
    <div class="nav-caption">YOUR TRAINING SPACE</div><nav aria-label="Main navigation">${nav()}</nav>
    <div class="sidebar-bottom"><div class="privacy-mark">${icon("lock")}<span>Just you. Just your data.</span></div><p>Built for the work.<br>Not the distractions.</p><span class="version">GYM BRO / V1.0</span></div></aside>
    <div class="workspace"><header class="topbar"><a class="mobile-brand" href="./">gymbro<b>.</b></a><span class="breadcrumb">YOUR TRAINING / <strong>${page === "live" ? "LIVE WORKOUT" : page.toUpperCase()}</strong></span>
      <div class="top-actions">${active && page !== "live" ? '<button class="pill live-pill" data-page="live"><i></i> Back to workout</button>' : ""}
      <button class="icon-button" data-action="mute" aria-label="${data.settings.muted ? "Unmute audio" : "Mute audio"}">${icon(data.settings.muted ? "mute" : "sound")}</button></div></header>
      <div id="storage-warning" class="storage-warning" role="alert" ${storageError ? "" : "hidden"}>${escape(storageError)}</div>
      <main id="main" class="${page === "coach" ? "coach-page" : ""}">${page === "home" ? home() : page === "exercises" ? exercisesPage() : page === "history" ? historyPage() : page === "coach" ? coachPage() : page === "settings" ? settingsPage() : livePage()}</main>
      <footer class="footer"><span>Small steps. Stronger you.</span><span>${icon("lock")} Stored on this device</span></footer></div>
      <nav class="mobile-nav" aria-label="Mobile navigation">${nav()}</nav>`;
  document.body.classList.toggle("in-workout", page === "live");
  updateLive();
}
function heading(eyebrow, title, subtitle, action = "") {
  return `<div class="page-heading"><div><span class="eyebrow">${eyebrow}</span><h1>${title}</h1><p>${subtitle}</p></div>${action}</div>`;
}
function stats() {
  const completed = data.sessions.filter(s => s.completedAt && s.sets.length);
  const sets = completed.flatMap(s => s.sets);
  const reps = sets.reduce((n, s) => n + s.reps.length, 0);
  const week = completed.filter(s => Date.now() - Date.parse(s.date) < 7 * 86400000).length;
  const hit = sets.length ? Math.round(sets.filter(s => s.reps.length >= s.target).length / sets.length * 100) : 0;
  return `<div class="stats"><article><span>THIS WEEK ${icon("clock")}</span><strong>${week}<small> sessions</small></strong><p>${week ? "Keep showing up." : "A fresh start awaits."}</p></article><article><span>TOTAL REPS ${icon("bar")}</span><strong>${reps}<small> reps</small></strong><p>Every one is progress.</p></article><article><span>TARGET CONSISTENCY ${icon("check")}</span><strong>${hit}<small>%</small></strong><p>${sets.length ? `${sets.length} recorded sets` : "Your story starts here."}</p></article></div>`;
}
function home() {
  const recent = data.sessions.filter(s => s.completedAt).slice(-3).reverse();
  return `${heading("LET'S PUT IN THE WORK", "Make every rep count<span class=\"lime-dot\">.</span>", "Your training, without the noise. Ready when you are.", `<span class="date-label">${fullDate(new Date())}</span>`)}
    <section class="hero"><div class="hero-copy"><span class="hero-tag"><i></i> BUILT FOR YOUR NEXT BEST</span><h2>Show up.<br>Get stronger.</h2><p>Pick your exercise. Find your rhythm.<br>We'll keep count.</p><button class="button primary" data-action="${data.active ? "resume-view" : "choose"}">${data.active ? "Return to workout" : "Start a workout"} ${icon("arrow")}</button><span class="hero-footnote">${icon("lock")} No account. No cloud. All yours.</span></div>
      <div class="hero-art" aria-hidden="true"><div class="orbit orbit-one"></div><div class="orbit orbit-two"></div><div class="orbit orbit-three"></div><div class="art-label">FOCUS ON<br><b>THE NEXT REP.</b></div><div class="art-counter">01<span>/ ONE REP AT A TIME</span></div><span class="art-plus">+</span></div></section>
    ${stats()}
    ${nextExercisePanel(data.sessions.findLast(s => s.completedAt && new Date(s.completedAt).toDateString() === new Date().toDateString()))}
    ${data.plan.length ? `<section class="panel plan-panel"><div class="section-heading"><h2>Your accepted plan</h2><span class="badge">YOUR CALL</span></div>${data.plan.map((i, n) => `<div class="plan-row"><span class="number">${String(n + 1).padStart(2, "0")}</span><div><strong>${escape(exercise(i.exerciseId)?.name)}</strong><p>${i.sets} sets · ${i.target} reps · ${i.load} kg · ${i.rest}s rest</p></div><button class="button small" data-action="plan-start" data-index="${n}">Set up ${icon("arrow")}</button></div>`).join("")}</section>` : ""}
    <div class="section-heading"><div><h2>Your exercise library</h2><p>A familiar starting point. Make it your own.</p></div><button class="text-button" data-page="exercises">View all ${icon("arrow")}</button></div>
    <div class="exercise-grid">${data.exercises.slice(0, 4).map(exerciseCard).join("") || empty("Your next chapter", "Add an exercise to start training.", '<button class="button" data-action="add-exercise">Add exercise</button>')}</div>
    <div class="dashboard-bottom"><section class="panel"><div class="section-heading"><h2>Recent activity</h2><button class="text-button" data-page="history">History ${icon("arrow")}</button></div>${recent.length ? recent.map(sessionRow).join("") : `<div class="empty-activity">${icon("history")}<div><strong>A clean slate. A stronger start.</strong><p>Your completed workouts will appear here.</p></div></div>`}</section>
    <section class="coach-teaser"><span class="eyebrow">${icon("spark")} IN YOUR CORNER</span><h2>A little guidance.<br>A lot of potential.</h2><p>Automatic, private coaching after every set.</p><button class="text-button" data-page="coach">Meet your coach ${icon("arrow")}</button><span class="teaser-note">MODEL LOADS AUTOMATICALLY · TRACKING ALWAYS WORKS</span></section></div>`;
}
function exerciseCard(e, index) {
  const sessions = data.sessions.filter(s => s.exerciseId === e.id && s.completedAt && s.sets.length);
  const last = sessions.at(-1), lastSet = last?.sets.at(-1);
  const best = Math.max(0, ...sessions.flatMap(s => s.sets.map(set => set.load)));
  return `<article class="exercise-card"><div class="exercise-top"><span class="exercise-icon tone-${index % 4}">${icon("bar")}</span><button class="icon-button" data-action="edit-exercise" data-id="${e.id}" aria-label="Edit ${escape(e.name)}">${icon("edit")}</button></div><span class="card-category">STRENGTH / MACHINE</span><h3>${escape(e.name)}</h3><p class="exercise-last">${last ? `Last trained ${date(last.date)} · ${lastSet.reps.length} reps` : "No sessions yet. Let's change that."}</p><div class="exercise-values"><span><strong>${e.load}<small> kg</small></strong><span>STARTING LOAD</span></span><span><strong>${e.target}<small> reps</small></strong><span>YOUR TARGET</span></span></div><div class="exercise-bottom"><span>${best ? `Best recorded · ${best} kg` : `+${e.increment} kg increments`}</span><button class="round-button" data-action="setup" data-id="${e.id}" aria-label="Start ${escape(e.name)}">${icon("arrow")}</button></div></article>`;
}
function exercisesPage() {
  return `${heading("YOUR MOVEMENTS", "Built around you.", "Matrix starting estimates. Adjust the load and increment to your actual machine.", '<button class="button" data-action="add-exercise">' + icon("plus") + ' Add exercise</button>')}
    <div class="filter-row"><label>Find an exercise<input id="library-search" type="search" value="${escape(librarySearch)}"></label><label>Muscle group<select id="library-group"><option value="">All groups</option>${[...new Set([...GROUPS, ...data.exercises.map(e => e.group)])].map(g => `<option ${g === libraryGroup ? "selected" : ""}>${escape(g)}</option>`).join("")}</select></label><button class="text-button" data-action="clear-library-filters">Clear filters</button></div>
    <div id="library-results">${groupedLibrary()}</div>`;
}
function groupedLibrary(chooser = false) {
  const items = data.exercises.filter(e => (!libraryGroup || e.group === libraryGroup) && e.name.toLowerCase().includes(librarySearch.toLowerCase()));
  return [...new Set(items.map(e => e.group || "Custom"))].map(group => `<section class="library-group"><h2>${escape(group)} <small>${items.filter(e => (e.group || "Custom") === group).length}</small></h2>${items.filter(e => (e.group || "Custom") === group).map(e => `<article class="library-row"><div><strong>${escape(e.name)}</strong><small>${e.load} kg${e.assisted ? " assistance" : ""} · ${e.sets} × ${e.target} · ${e.rest}s rest · ${e.increment} kg step</small></div>${!chooser ? `<button class="icon-button" data-action="edit-exercise" data-id="${e.id}" aria-label="Edit ${escape(e.name)}">${icon("edit")}</button>` : ""}<button class="round-button" data-action="setup" data-id="${e.id}" aria-label="Start ${escape(e.name)}">${icon("arrow")}</button></article>`).join("")}</section>`).join("") || empty("No matching exercises", "Change your filters or add an exercise.");
}
function empty(title, copy, button = "") { return `<div class="empty-state">${icon("bar")}<h2>${title}</h2><p>${copy}</p>${button}</div>`; }
function sessionRow(s) {
  const sets = s.sets, total = sets.reduce((n, set) => n + set.reps.length, 0);
  return `<button class="session-row" data-action="session" data-id="${s.id}"><span class="session-symbol">${icon("bar")}</span><span><strong>${escape(exercise(s.exerciseId)?.name || "Exercise")}</strong><small>${date(s.date)} · ${sets.length} sets · ${total} reps</small></span><span class="session-load">${sets.length ? Math.max(...sets.map(set => set.load)) : 0}<small> kg</small></span>${icon("arrow")}</button>`;
}
function historyPage() {
  const sessions = data.sessions.filter(s => s.completedAt && (!historyExercise || s.exerciseId === historyExercise) && (!historyDate || s.date.slice(0, 10) === historyDate)).reverse();
  const allSets = sessions.flatMap(s => s.sets);
  const trend = sessions.slice(0, 8).reverse();
  return `${heading("THE WORK ADDS UP", "Your training story.", "Recorded progress. Honest feedback. Timing is approximate.")}
    <div class="filter-row"><label>Exercise<select id="history-exercise"><option value="">All exercises</option>${data.exercises.map(e => `<option value="${e.id}" ${e.id === historyExercise ? "selected" : ""}>${escape(e.name)}</option>`).join("")}</select></label><label>Date<input id="history-date" type="date" value="${escape(historyDate)}"></label><button class="text-button" data-action="clear-filters">Clear filters</button></div>
    ${sessions.length ? `<div class="history-summary"><section class="panel"><span class="eyebrow">${historyExercise ? "LOAD OVER TIME" : "RECENT SESSION LOADS · MIXED EXERCISES"}</span><div class="trend-chart">${trend.map(s => { const value = Math.max(0, ...s.sets.map(set => set.load)); const max = Math.max(1, ...allSets.map(set => set.load)); return `<div><span>${value} kg</span><i style="height:${Math.max(3, value / max * 100)}px"></i><small>${date(s.date)}</small></div>`; }).join("")}</div></section><section class="panel"><span class="eyebrow">RECORDED CONSISTENCY</span><h2>${allSets.length ? Math.round(allSets.filter(s => s.reps.length >= s.target).length / allSets.length * 100) : 0}% targets reached</h2><p>${allSets.reduce((n, s) => n + s.reps.length, 0)} reps across ${allSets.length} sets.</p><p>${cadenceText(allSets)}</p></section></div><section class="panel history-list">${sessions.map(sessionRow).join("")}</section>` : empty("Nothing here. Yet.", "Finish a workout and come back to see the work you've put in.", '<button class="button" data-action="choose">Start a workout</button>')}`;
}
function cadenceText(sets) {
  const times = sets.flatMap(s => s.reps.filter(r => r.source === "motion" && r.duration > 0).map(r => r.duration));
  if (!times.length) return "No detected cadence recorded.";
  const average = times.reduce((a, b) => a + b, 0) / times.length;
  const deviation = Math.sqrt(times.reduce((n, t) => n + (t - average) ** 2, 0) / times.length);
  return `Approx. ${(average / 1000).toFixed(1)}s mean rep cycle; ${(deviation / 1000).toFixed(1)}s variation.`;
}
function livePage() {
  if (!data.active) { page = "home"; return home(); }
  const a = data.active, e = exercise(session().exerciseId), set = currentSet();
  const resting = ["rest", "ready"].includes(a.phase) || (a.phase === "paused" && set.finished);
  return `<section class="live-shell"><div class="live-heading"><div><span class="eyebrow">YOUR WORKOUT / SET ${a.setIndex + 1}/${a.plannedSets || 5}</span><h1>${escape(e.name)}</h1></div><span class="badge">${resting ? "RECOVERY" : "IN SESSION"}</span></div>
    <div class="live-status" id="live-status" role="status"></div>
    <div class="rep-display"><span class="eyebrow">${resting ? "PAUSE / REST" : "REPS COMPLETED"}</span><div class="rep-number" id="rep-count">${resting ? time(Math.floor(set.restTaken || 0) * 1000) : set.reps.length}</div><span class="rep-goal">${resting ? `REST ELAPSED · ${a.rest}s suggested` : `of ${set.target} target reps`}</span><div class="rep-progress"><i id="rep-progress" style="width:${Math.min(100, set.reps.length / set.target * 100)}%"></i></div></div>
    <div class="live-metrics"><div><span>${resting ? "NEXT SET LOAD" : "CURRENT LOAD"}</span><div class="load-controls"><button data-action="load-minus" aria-label="Decrease load">−</button><button class="load-value" data-action="exact-load" aria-label="Edit exact load"><b id="live-load">${resting ? a.load : set.load}</b><small> kg</small></button><button data-action="load-plus" aria-label="Increase load">+</button></div></div><div class="elapsed"><span>${resting ? "LAST SET TIME" : "ACTIVE SET TIME"}</span><strong id="elapsed">${time(a.elapsed)}</strong><small>Approximate timing</small></div></div>
    ${a.mode === "manual" ? `<button class="button primary manual-stroke" data-action="manual-stroke" ${a.phase === "paused" ? "disabled" : ""}>${a.manualPhase === "down" ? "DOWN" : "UP"}</button>` : `<button class="text-button switch-manual" data-action="manual-mode">Use manual UP / DOWN</button>`}
    ${resting ? `<div class="live-actions"><button class="button primary" data-action="${a.phase === "paused" ? "resume" : "next-set"}">Resume ${icon("arrow")}</button><button class="button secondary" data-action="finish-workout">Finish workout</button></div>` :
      `<div class="correction-row"><button class="text-button" data-action="undo-rep">↶ Undo last rep</button><button class="text-button" data-action="add-rep">+ Correct missed rep</button></div><div class="live-actions"><button class="button secondary" data-action="${a.phase === "paused" ? "resume" : "pause"}">${a.phase === "paused" ? "Resume" : "Pause"}</button><button class="button primary" data-action="finish-set">Finish set ${icon("check")}</button></div>`}
    <div id="set-advice">${setAdvice()}</div><div class="live-bottom"><button class="text-button" data-action="voice">${icon("mic")} ${voiceWanted ? "Stop voice" : "Voice yes / no"}</button><button class="text-button" data-action="live-coach">${icon("spark")} Ask coach</button><button class="text-button" data-action="mute">${icon(data.settings.muted ? "mute" : "sound")} ${data.settings.muted ? "Muted" : "Audio on"}</button>${resting ? "" : '<button class="text-button" data-action="finish-workout">Finish workout</button>'}</div></section>`;
}
function setAdvice() {
  const sets = session()?.sets || [];
  const set = [...sets].reverse().find(s => s.coach);
  if (!set) return "";
  return `<div class="set-advice"><p>${escape(set.coach.message)}</p>${set.coach.suggestions.filter(s => s.state === "pending").map(s => `<div class="advice-actions"><button class="button small" data-action="set-decision" data-id="${s.id}" data-decision="accepted">Accept</button><button class="button secondary small" data-action="set-decision" data-id="${s.id}" data-decision="denied">Decline</button></div>`).join("")}</div>`;
}
function coachPage() {
  return `${heading("IN YOUR CORNER", "Train with intention.", "A private, on-device coach. Advice, not autopilot.")}
    <div class="coach-layout"><section class="panel coach-chat"><div class="section-heading"><h2>${icon("spark")} Your coach</h2><span class="badge">${coach.engine ? "ON-DEVICE" : coach.loading ? "LOADING" : "UNAVAILABLE"}</span></div>
    ${!coach.engine ? `<div class="model-notice"><h3>${navigator.gpu ? "Your coach loads automatically." : "AI coaching is unavailable."}</h3><p>${navigator.gpu ? "Qwen 2.5 0.5B: approximately 280 MB of cached weights, plus runtime and tokenizer. WebGPU and about 1 GB GPU memory are needed. Downloads come from the model provider and a public package CDN; workouts and prompts never leave this device. Tracking works while loading or if AI is unavailable." : "This browser has no WebGPU. All workout features remain available. No remote model is used."}</p><button class="button" data-action="enable-model" ${!navigator.gpu || coach.loading ? "disabled" : ""}>${coach.loading ? "Loading local coach" : "Retry local coach"} ${icon("download")}</button></div>` : ""}
    <p id="coach-status" class="coach-status" role="status">${escape(coachStatus)}</p>
    <div class="coach-prompts" aria-label="Suggested coach questions">${["Plan my session", "Review my progress", "Review my last set", "What should I do next?"].map(message => `<button class="button secondary small" data-action="coach-prompt" data-message="${message}" ${coach.loading ? "disabled" : ""}>${message}</button>`).join("")}</div>
    <div class="coach-content">${nextExercisePanel(data.sessions.findLast(s => s.completedAt && new Date(s.completedAt).toDateString() === new Date().toDateString()))}
    <div class="messages">${data.conversation.length ? data.conversation.slice(-30).map(m => `<div class="message ${m.role}"><span>${m.role === "user" ? "YOU" : "GYM BRO COACH"}</span><p>${escape(m.content)}</p></div>`).join("") : `<div class="coach-welcome"><h3>${coach.engine ? "Ready to help you train." : "Your training, made practical."}</h3><p>Choose a question above. I can build an editable session, report your recorded progress, review your last set's load, or choose your next exercise. Finish an exercise to get a next-step recommendation automatically.</p></div>`}</div>
    ${suggestions.map((s, i) => `<div class="suggestion"><strong>${s.type === "plan" ? "Proposed session" : s.type === "exercise" ? "Next exercise" : `${s.type} suggestion`}</strong><p>${s.type === "plan" ? s.items.map(item => `${escape(exercise(item.exerciseId)?.name)}: ${item.sets} × ${item.target} at ${item.load} kg, ${item.rest}s rest`).join("<br>") : s.type === "exercise" ? `${escape(exercise(s.exerciseId)?.name)} · ${suggestedSets(data, s.exerciseId)} sets × ${exercise(s.exerciseId)?.target} reps · ${exercise(s.exerciseId)?.load} kg. ${escape(s.reason)}` : `${escape(exercise(s.exerciseId)?.name)}: ${s.value}${s.type === "load" ? " kg" : s.type === "rest" ? "s" : " reps"}. ${escape(s.reason)}`}</p><button class="button small" data-action="accept-suggestion" data-index="${i}">${s.type === "exercise" ? "Set up exercise" : "Accept suggestion"}</button></div>`).join("")}
    </div><form id="coach-form" class="coach-input"><label class="sr-only" for="coach-message">Message your coach</label><input id="coach-message" name="message" placeholder="What are we working on?" required maxlength="2000"><button class="icon-button" type="button" data-action="dictate" aria-label="Dictate coach message">${icon("mic")}</button><button class="round-button" type="submit" aria-label="Send message">${icon("arrow")}</button></form></section>
    <aside><section class="panel context-panel"><span class="eyebrow">A LITTLE CONTEXT</span><h3>Guidance grounded<br>in your work.</h3><p>${data.exercises.length} exercises in your library<br>${data.sessions.filter(s => s.completedAt).length} completed sessions</p><div class="context-divider"></div><p>Your coach sees recorded sets, loads, targets, and approximate rep cadence.</p><p>Suggestions never change a workout until you accept them.</p><span class="privacy-mark">${icon("lock")} Private by design</span></section><section class="coach-grounding"><h3>Not a medical professional.</h3><p>Stop if you feel pain or dizziness. Use your judgment and seek qualified guidance when needed.</p></section></aside></div>`;
}
function settingsPage() {
  const p = data.settings;
  return `${heading("MAKE IT YOURS", "Less friction. More focus.", "Preferences, privacy, and the things that keep you moving.")}
    <div class="settings-grid"><form id="settings-form" class="panel settings-panel"><h2>Hands-free tracking</h2><label class="field">Rep input mode<select name="mode"><option value="auto" ${p.mode === "auto" ? "selected" : ""}>Automatic motion · manual fallback</option><option value="manual" ${p.mode === "manual" ? "selected" : ""}>Manual UP / DOWN</option></select></label><label class="field">Finish set after inactivity (seconds)<input name="inactivity" type="number" min="0" max="30" step="any" value="${p.inactivity}"></label><p class="fine-print">Default: 3 seconds of stillness after a rep. Set 0 to disable. Pause also ends the set. Recovery counts upward until Resume or a completed rep starts the next set; the rest target is only a suggestion. The exercise never ends automatically; 6/5 and beyond are allowed. Keep the app visible and the phone securely attached.</p>
    <label class="field">Rep sensitivity<input id="sensitivity" name="sensitivity" type="range" min="0.75" max="2" step="0.05" value="${p.sensitivity}"><output id="sensitivity-value" for="sensitivity">${p.sensitivity.toFixed(2)}x</output></label><p class="fine-print">Default: 1.25x, slightly more sensitive than the original detector. Higher catches smaller movements but can count more noise. Stillness and rebound safeguards remain active. Tilting the phone out of its holder ends the set; hold it still for 1 second before every new set.</p>
    <h2>Audio & cues</h2><p>Enable audio with a tap. Visual controls always work.</p>
    ${toggle("muted", "Mute all app audio", p.muted)}${toggle("tones", "Short tones", p.tones)}${toggle("speech", "Spoken cues", p.speech)}${toggle("background", "App background focus tone", p.background)}
    <label class="field">Volume<input type="range" name="volume" min="0" max="1" step="0.05" value="${p.volume}"></label><label class="field">Spoken voice<select name="spokenVoice" id="spoken-voice">${voiceOptions()}</select></label><p class="fine-print">Only voices exposed by this browser can be selected. Download enhanced voices in iPhone Accessibility speech settings, then reopen the app. Some downloaded voices may not be available to Safari. Voices marked online may use the browser's speech provider.</p><fieldset><legend>Play cues for</legend>${Object.entries({start:"Workout start",set:"Set completion",rest:"Rest completion",target:"Target milestone",coach:"Coach messages"}).map(([k, label]) => toggle(`event-${k}`, label, p.events[k])).join("")}</fieldset><p class="fine-print">App-controlled background audio ducks during cues and smoothly restores. Gym Bro cannot control music or audio in other apps.</p><button type="button" class="button secondary" data-action="test-audio">Enable & test audio</button>
    <h2 class="settings-subheading">Coach instructions</h2><label class="field">Training goals<textarea name="goals" maxlength="20000">${escape(p.goals)}</textarea></label><label class="field">Global instructions<textarea name="instructions" maxlength="20000" placeholder="What should your coach keep in mind?">${escape(p.instructions)}</textarea></label><p class="fine-print">Changes save automatically. Voice volume also depends on your phone's media volume.</p></form>
    <div><section class="panel settings-panel"><h2>Your data stays yours.</h2><p>Exercises, workouts, preferences, instructions, and conversations are stored in this browser's localStorage. No account, analytics, or cloud sync. Private browsing and clearing browser data can remove records.</p><div class="button-stack"><button class="button secondary" data-action="export" ${damaged ? "disabled" : ""}>${icon("download")} Export complete backup</button>${damaged && savedRaw !== undefined ? '<button class="button secondary" data-action="export-original">Export unreadable original data</button>' : ""}<label class="button secondary file-label">${icon("plus")} Import backup<input id="import-file" type="file" accept=".json,application/json"></label><button class="button secondary" data-action="persist-storage">Request persistent storage</button></div><p class="fine-print">Imports are validated and previewed. Choose merge or replace, then explicitly confirm. Model files are not included in backups.</p></section>
    <section class="panel settings-panel"><h2>Install & offline</h2><p>Use Chrome's Install app, or Safari's Share → Add to Home Screen. Installation is optional, including for coaching. The coach requires usable WebGPU and enough device memory in both Safari and the installed app. After the first successful load, the workout app works offline. Motion requires HTTPS (localhost works for development).</p><button class="button secondary" data-action="install">Install Gym Bro</button></section>
    <section class="panel settings-panel"><h2>Clear local content</h2><p>Download a backup before removing anything. Resetting restores the full base exercise library.</p><div class="button-stack"><button class="button secondary" data-action="clear-history">Clear workout history</button><button class="button secondary" data-action="clear-conversation">Clear coach conversation</button><button class="button secondary" data-action="clear-model">Remove downloaded model</button><button class="button danger" data-action="delete-all">Reset all local data</button></div></section></div></div>`;
}
function toggle(name, label, checked) { return `<label class="toggle-row"><span>${label}</span><input type="checkbox" name="${name}" ${checked ? "checked" : ""}><span class="toggle" aria-hidden="true"></span></label>`; }
function voiceOptions() {
  const voices = audio.voices(), selected = data.settings.spokenVoice || "";
  return `<option value="">Browser default</option>${selected && !voices.some(v => v.voiceURI === selected) ? `<option value="${escape(selected)}" selected>Saved voice unavailable · using browser default</option>` : ""}${voices.map(v => `<option value="${escape(v.voiceURI)}" ${selected === v.voiceURI ? "selected" : ""}>${escape(v.name)} · ${escape(v.lang)}${v.localService ? "" : " · online"}</option>`).join("")}`;
}
window.speechSynthesis?.addEventListener?.("voiceschanged", () => {
  const select = document.querySelector("#spoken-voice");
  if (select) select.innerHTML = voiceOptions();
});
function openDialog(title, body, onSubmit) {
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<div class="dialog-heading"><h2>${title}</h2><button class="icon-button" data-action="close-dialog" aria-label="Close dialog">${icon("close")}</button></div>${body}`;
  dialog.onsubmit = onSubmit ? event => { event.preventDefault(); onSubmit(new FormData(event.target), event.target); } : null;
  dialog.showModal();
}
function confirmAction(title, message, button, action) {
  openDialog(title, `<p>${message}</p><form class="dialog-actions"><button type="button" class="button secondary" data-action="close-dialog">Cancel</button><button class="button ${/delete|remove|replace/i.test(button) ? "danger" : ""}" type="submit">${button}</button></form>`, () => { dialog.close(); action(); });
}
function fields(e) {
  return `<div class="form-grid"><label class="field">Starting load (kg)<input name="load" type="number" min="0" max="1000" step="any" required value="${e.load}"></label><label class="field">Load increment (kg)<input name="increment" type="number" min="0.25" max="100" step="any" required value="${e.increment}"></label><label class="field">Target reps<input name="target" type="number" min="1" max="100" step="1" required value="${e.target}"></label><label class="field">Target sets<input name="sets" type="number" min="1" max="20" step="1" required value="${e.sets || 5}"></label><label class="field">Rest (seconds)<input name="rest" type="number" min="0" max="1800" step="any" required value="${e.rest}"></label></div>`;
}
function numericValues(form) { return Object.fromEntries(["load", "increment", "target", "sets", "rest"].map(k => [k, Number(form.get(k))])); }
function validValues(v) { return bounds(v.load, 0, 1000) && bounds(v.increment, 0.25, 100) && Number.isInteger(v.target) && bounds(v.target, 1, 100) && Number.isInteger(v.sets) && bounds(v.sets, 1, 20) && bounds(v.rest, 0, 1800); }
function editExercise(id) {
  const existing = exercise(id), e = existing || { name: "", load: 20, increment: 2.5, target: 10, rest: 60, instructions: "" };
  openDialog(existing ? "Make it your own" : "Add an exercise", `<form id="exercise-form"><label class="field">Exercise name<input name="name" maxlength="100" required value="${escape(e.name)}" placeholder="e.g. Seated cable row"></label>${fields(e)}<label class="field">Exercise-specific coach instructions<textarea name="instructions" maxlength="20000">${escape(e.instructions)}</textarea></label><div class="dialog-actions">${existing ? `<button type="button" class="text-button danger-text" data-action="delete-exercise" data-id="${e.id}">Delete exercise</button>` : ""}<button class="button" type="submit">Save exercise</button></div></form>`, form => {
    const values = numericValues(form), name = String(form.get("name")).trim();
    if (!name || !validValues(values)) return notify("Please check the exercise values.");
    if (existing) Object.assign(existing, values, { name, instructions: String(form.get("instructions")) });
    else data.exercises.push({ id: uid(), name, group: "Custom", assisted: false, instructions: String(form.get("instructions")), ...values });
    dialog.close(); save(true); render();
  });
}
function chooseExercise() {
  if (data.active) { page = "live"; render(); return; }
  librarySearch = ""; libraryGroup = "";
  openDialog("What are we training?", `<label class="field">Find an exercise<input id="library-search" type="search"></label><div id="library-results" class="choose-list">${groupedLibrary(true)}</div><button class="text-button" data-action="add-exercise">+ Add an exercise</button>`);
}
function setup(id, planIndex = null) {
  if (data.active) { notify("Finish your current workout before starting another."); page = "live"; render(); return; }
  const e = exercise(id); if (!e) return;
  const plan = planIndex !== null ? data.plan[planIndex] : null;
  openDialog(escape(e.name), `<span class="eyebrow">SET UP. THEN GET TO WORK.</span><form id="setup-form">${fields({ ...e, ...plan })}<label class="field">Rep input mode<select name="mode"><option value="auto" ${data.settings.mode === "auto" ? "selected" : ""}>Automatic motion · manual fallback</option><option value="manual" ${data.settings.mode === "manual" ? "selected" : ""}>Manual UP / DOWN</option></select></label><p class="fine-print">Motion permission is requested only when you start. Attach the phone securely. Default: 3 seconds of stillness ends a set; recovery lasts until Resume or a rep starts the next. Target sets are guidance, never an automatic stop.</p><button class="button full-width" type="submit">Start workout ${icon("arrow")}</button></form>`, async form => {
    const values = numericValues(form); if (!validValues(values)) return notify("Please check your workout values.");
    if (damaged) return notify("Recover your preserved data in Settings before starting a workout.");
    // The permission request must happen synchronously within this submit gesture.
    const mode = String(form.get("mode"));
    const permission = mode === "manual" ? null : requestMotion();
    audio.activate().then(ok => { if (!ok) notify("Audio unavailable. Visual workout controls still work."); });
    Object.assign(e, values);
    const s = { id: uid(), exerciseId: id, targetSets: values.sets, date: new Date().toISOString(), completedAt: null, sets: [makeSet(values)] };
    data.sessions.push(s);
    data.active = { sessionId: s.id, phase: "tracking", resumePhase: "tracking", elapsed: 0, restRemaining: 0, setIndex: 0, blocked: mode !== "manual", mode, manualPhase: "up", idleMs: 0, plannedSets: values.sets, ...values };
    if (plan) { data.active.plannedSets = plan.sets; data.plan.splice(planIndex, 1); }
    dialog.close(); page = "live"; save(); render();
    if (permission) await handlePermission(permission); else useManual();
    requestWakeLock();
    if (data.active) audio.cue("start", "Workout started.");
  });
}
function makeSet(v) { return { id: uid(), target: v.target, load: v.load, rest: v.rest, restTaken: 0, reps: [], duration: 0, finished: false }; }
function requestMotion() {
  if (!window.isSecureContext) return Promise.resolve("insecure");
  if (!window.DeviceMotionEvent) return Promise.resolve("unsupported");
  try {
    const motion = typeof DeviceMotionEvent.requestPermission === "function" ? DeviceMotionEvent.requestPermission() : Promise.resolve("granted");
    if (typeof window.DeviceOrientationEvent?.requestPermission === "function") DeviceOrientationEvent.requestPermission().catch(() => {});
    return motion;
  }
  catch { return Promise.resolve("denied"); }
}
async function handlePermission(promise) {
  let permission;
  try { permission = await promise; } catch { permission = "denied"; }
  if (!data.active) return;
  if (permission !== "granted") {
    useManual(permission === "insecure" ? "Motion needs HTTPS." : permission === "unsupported" ? "Motion unavailable." : "Motion permission denied.");
    return;
  }
  motionGranted = true;
  startSensor();
}
const detector = new RepDetector(event => {
  const a = data.active;
  if (!a || !["tracking", "rest", "ready"].includes(a.phase) || a.blocked) return;
  const fromRest = a.phase !== "tracking";
  if (fromRest) { nextSet(true); detectorOrigin = event.timestamp - event.duration; segmentElapsed = 0; }
  const set = currentSet();
  const at = Math.max(set.reps.at(-1)?.at || 0, fromRest ? event.duration : segmentElapsed + event.timestamp - detectorOrigin);
  a.elapsed = Math.max(a.elapsed, at);
  set.duration = a.elapsed;
  recordRep(at, event.duration, "motion");
}, () => { lastMovement = performance.now(); if (data.active) data.active.idleMs = 0; }, data.settings.sensitivity);
function recordRep(at, duration, source) {
  const set = currentSet(), a = data.active;
  if (!a || a.phase !== "tracking" || set.finished) return;
  set.reps.push({ id: uid(), at, duration, source });
  a.elapsed = Math.max(a.elapsed, at); set.duration = a.elapsed; a.idleMs = 0;
  lastMovement = performance.now();
  save(); updateLive();
  if (set.reps.length === set.target) { audio.cue("target", "Target reached."); notify("Target reached. Strong work."); }
}
function useManual(reason = "") {
  const a = data.active; if (!a) return;
  stopSensor(); a.mode = "manual"; a.manualPhase = "up"; a.blocked = false; a.idleMs = 0;
  streamState = reason ? `${reason} Manual UP / DOWN enabled.` : "Manual UP / DOWN · two clicks per rep.";
  lastMovement = lastTick = performance.now(); save(); render();
}
function manualStroke() {
  const a = data.active; if (!a || a.mode !== "manual" || a.phase === "paused") return;
  if (a.manualPhase === "up") {
    manualStarted = performance.now(); a.manualPhase = "down"; a.idleMs = 0; lastMovement = manualStarted;
  } else {
    const duration = Math.max(1, performance.now() - manualStarted);
    if (["rest", "ready"].includes(a.phase)) nextSet(true);
    a.manualPhase = "up"; recordRep(Math.max(a.elapsed, duration, currentSet().reps.at(-1)?.at || 0), duration, "manual");
  }
  save(); render();
}
function startSensor() {
  orientation.reset(); waitForSet();
  sensorSeen = 0; sensorStarted = performance.now(); streamState = "waiting";
  data.active.blocked = true; lastTick = lastMovement = performance.now(); lastSample = null;
  window.removeEventListener("devicemotion", motion);
  window.addEventListener("devicemotion", motion);
  window.removeEventListener("deviceorientation", phoneOrientation);
  window.addEventListener("deviceorientation", phoneOrientation);
  save(); render();
}
function waitForSet() {
  detector.reset(); detector.setSensitivity(data.settings.sensitivity); detector.waitForStillness();
  orientation.disarm(); detectorOrigin = null; segmentElapsed = data.active.elapsed;
  data.active.blocked = true; data.active.idleMs = 0; streamState = "settling";
  lastMovement = performance.now();
}
function handleRotation(state) {
  const a = data.active;
  if (!state || !a || a.mode !== "auto" || !["tracking", "rest", "ready"].includes(a.phase)) return false;
  if (state !== "changed" && a.phase === "tracking" && !a.blocked) return false;
  if (state === "changed" && a.phase === "tracking" && !a.blocked) {
    finishSet(true); notify("Phone tilted. Set finished. Hold still before your next set."); return true;
  }
  if (a.blocked || a.phase !== "tracking") {
    detector.waitForStillness(); orientation.disarm(); detectorOrigin = null;
    a.blocked = true; streamState = "settling";
  } else detector.clearCycle();
  lastMovement = performance.now(); a.idleMs = 0; updateLive(); return true;
}
function phoneOrientation(event) { handleRotation(orientation.poseChange(event)); }
function motion(event) {
  const a = data.active;
  if (!a || a.mode !== "auto" || !["tracking", "rest", "ready"].includes(a.phase)) return;
  if (!Number.isFinite(event.timeStamp)) return;
  const rotation = orientation.push(event.timeStamp, event.rotationRate);
  if (rotation) {
    sensorSeen = performance.now();
    if (handleRotation(rotation)) return;
  }
  const direct = event.acceleration, fallback = event.accelerationIncludingGravity;
  const source = direct && [direct.x, direct.y, direct.z].every(Number.isFinite) ? direct : fallback;
  if (!source || ![source.x, source.y, source.z].every(Number.isFinite) || !Number.isFinite(event.timeStamp)) return;
  sensorSeen = performance.now();
  if (lastSample === null || event.timeStamp - lastSample > 700) lastMovement = sensorSeen;
  lastSample = event.timeStamp;
  const wasArmed = detector.armed;
  if (!wasArmed) {
    detector.push({ t: event.timeStamp, x: source.x, y: source.y, z: source.z, gravity: source !== direct });
    if (!detector.armed) { streamState = "settling"; updateLive(); return; }
    orientation.arm(event.timeStamp);
    lastMovement = sensorSeen;
  }
  if (detectorOrigin === null) {
    detectorOrigin = event.timeStamp; segmentElapsed = a.elapsed; lastTick = performance.now();
    a.blocked = false; streamState = "live"; save(); updateLive();
  }
  if (wasArmed) detector.push({ t: event.timeStamp, x: source.x, y: source.y, z: source.z, gravity: source !== direct });
  a.idleMs = Math.max(0, sensorSeen - lastMovement);
  if (a.phase === "tracking" && currentSet().reps.length && data.settings.inactivity > 0
    && a.idleMs >= data.settings.inactivity * 1000) finishSet();
}
function stopSensor() {
  window.removeEventListener("devicemotion", motion); window.removeEventListener("deviceorientation", phoneOrientation);
  detector.reset(); orientation.reset(); detectorOrigin = null; lastSample = null;
}
function tick() {
  const now = performance.now(), delta = now - lastTick; lastTick = now;
  const a = data.active; if (!a) return;
  if (a.mode === "auto" && ["tracking", "rest", "ready"].includes(a.phase)
    && ((sensorSeen && now - sensorSeen > 1800) || (!sensorSeen && sensorStarted && now - sensorStarted > 4500))) {
    useManual("Motion stream unavailable."); return;
  }
  if (delta > 2000 && (a.phase === "tracking" || a.phase === "rest")) {
    a.resumePhase = a.phase; a.phase = "paused";
    a.blocked = true; stopSensor(); audio.stop(); save(); render(); return;
  }
  if (a.phase === "tracking" && !a.blocked) { a.elapsed += delta; currentSet().duration = a.elapsed; }
  if (a.phase === "tracking" && a.mode === "manual" && a.manualPhase === "up" && currentSet().reps.length
    && data.settings.inactivity > 0 && now - lastMovement >= data.settings.inactivity * 1000) { finishSet(); return; }
  if (a.phase === "rest") {
    currentSet().restTaken = Math.min(86400, (currentSet().restTaken || 0) + delta / 1000);
    a.restRemaining = Math.max(0, a.rest - currentSet().restTaken);
  }
  updateLive();
}
function updateLive() {
  if (page !== "live" || !data.active) return;
  const a = data.active, set = currentSet(), rest = ["rest", "ready"].includes(a.phase) || (a.phase === "paused" && set.finished);
  const status = document.querySelector("#live-status");
  if (status) {
    status.classList.toggle("warning", a.blocked);
    status.textContent = a.phase === "paused" ? "Tracking suspended. Timers, motion, voice and audio stopped. Tap Resume when ready." : a.mode === "auto" && a.blocked ? streamState === "settling" ? `${a.orientationStop ? "Phone tilted. Set finished. " : ""}Hold the phone still for 1 second before counting. Handling movements are ignored.` : "Waiting for motion data. Manual fallback is available." : rest ? "Pause / rest. Tap Resume or finish one rep to start the next set." : a.mode === "manual" ? streamState : `Motion connected · ${data.settings.inactivity ? `${data.settings.inactivity}-second stillness finishes a set` : "Inactivity finish disabled"}`;
  }
  const count = document.querySelector("#rep-count"); if (count) count.textContent = rest ? time(Math.floor(set.restTaken || 0) * 1000) : set.reps.length;
  const elapsed = document.querySelector("#elapsed"); if (elapsed) elapsed.textContent = time(a.elapsed);
  const bar = document.querySelector("#rep-progress"); if (bar) bar.style.width = `${Math.min(100, set.reps.length / set.target * 100)}%`;
  const load = document.querySelector("#live-load"); if (load) load.textContent = rest ? a.load : set.load;
}
function pause() {
  if (!data.active || !["tracking", "rest", "ready"].includes(data.active.phase)) return;
  tick(); if (!data.active || data.active.phase === "paused") return;
  data.active.resumePhase = data.active.phase; data.active.phase = "paused";
  stopSensor(); audio.stop(); stopVoice(); wakeLock?.release(); save(); render();
}
async function resume() {
  if (!data.active) return;
  const a = data.active, permission = a.mode === "manual" ? null : requestMotion();
  a.phase = a.resumePhase === "paused" ? "tracking" : a.resumePhase; a.blocked = a.mode !== "manual";
  a.manualPhase = "up"; a.idleMs = 0; lastTick = lastMovement = performance.now();
  audio.activate(); if (permission) await handlePermission(permission); else { streamState = "Manual UP / DOWN · two clicks per rep."; save(); render(); }
  if (data.active?.phase === "rest" && currentSet().finished) nextSet();
  requestWakeLock();
}
function finishSet(orientationStop = false) {
  if (!data.active || currentSet().finished) return;
  const a = data.active, set = currentSet();
  set.duration = a.elapsed; set.finished = true; a.phase = "rest"; a.restRemaining = a.rest; a.manualPhase = "up";
  a.orientationStop = orientationStop;
  lastTick = performance.now();
  if (a.mode === "auto") waitForSet(); else detector.clearCycle();
  exercise(session().exerciseId).load = a.load;
  audio.cue("set", "Set complete."); save(); render(); queueSetCoach(session().id, set.id);
}
function nextSet(preserveCycle = false) {
  const a = data.active; if (!a || !["rest", "ready"].includes(a.phase)) return;
  session().sets.push(makeSet(a)); a.setIndex++; a.elapsed = 0; a.phase = "tracking"; a.restRemaining = 0;
  a.idleMs = 0; a.manualPhase = "up"; lastTick = lastMovement = performance.now();
  a.orientationStop = false;
  detectorOrigin = detector.last; segmentElapsed = 0;
  if (!preserveCycle) {
    if (a.mode === "auto") waitForSet();
    else { detector.reset(); detectorOrigin = null; }
  }
  if (a.mode === "auto" && !motionGranted) useManual("Motion access must be resumed with a tap.");
  audio.cue("rest", "Next set.");
  save(); render();
}
function finishWorkout() {
  if (!data.active) return;
  pause();
  openDialog("Finish this workout?", `<p>Your workout is paused while you decide. Save your sets and feedback, or discard only this workout. Your exercise library and earlier workouts remain.</p><form id="finish-workout-form"><label class="field">How difficult was it?<select name="difficulty" required><option value="">Choose difficulty</option>${Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}">${i + 1}${i === 0 ? " · Very easy" : i === 4 ? " · Moderate" : i === 7 ? " · Hard" : i === 9 ? " · Maximum effort" : ""}</option>`).join("")}</select></label><div class="dialog-actions"><button type="button" class="text-button danger-text" data-action="discard-workout" data-id="${session().id}">Discard workout</button><button type="button" class="button secondary" data-action="close-dialog">Cancel</button><button type="submit" class="button">Finish workout</button></div></form>`, form => {
    const difficulty = Number(form.get("difficulty"));
    if (!Number.isInteger(difficulty) || !bounds(difficulty, 1, 10) || !data.active) return;
    dialog.close();
    stopSensor(); audio.stop(); stopVoice(); wakeLock?.release();
    const s = session(), set = currentSet(); set.finished = true; set.duration = data.active.elapsed;
    s.difficulty = difficulty;
    s.completedAt = new Date().toISOString(); exercise(s.exerciseId).load = data.active.load;
    queueSetCoach(s.id, set.id);
    data.active = null; save(); page = "history"; render(); queueNextExercise(s.id); showSession(s.id);
  });
}
function discardWorkout(id) {
  const discard = () => {
    if (data.active?.sessionId === id) {
      stopSensor(); audio.stop(); stopVoice(); wakeLock?.release(); data.active = null;
    }
    data.sessions = data.sessions.filter(s => s.id !== id);
    dialog.close(); save(true); page = data.active ? "live" : "history"; render();
    notify("Workout discarded. Your exercise library and earlier workouts are unchanged.");
  };
  if (!data.sessions.some(s => s.id === id)) return;
  if (data.active?.sessionId === id) discard();
  else confirmAction("Discard this workout?", "This removes only this workout, its reps and feedback. Your exercise library and other workouts remain.", "Discard workout", discard);
}
function changeLoad(value) {
  const a = data.active; if (!a || !bounds(value, 0, 1000)) return notify("Load must be between 0 and 1,000 kg.");
  a.load = Math.round(value * 100) / 100;
  if (!currentSet().finished) currentSet().load = a.load;
  save(); updateLive();
}
function correctRep(remove) {
  if (!data.active || currentSet().finished) return;
  tick(); const set = currentSet();
  if (remove) {
    if (!set.reps.length) return notify("No rep to undo.");
    set.reps.pop();
  } else {
    const at = Math.max(data.active.elapsed, set.reps.at(-1)?.at || 0);
    set.reps.push({ id: uid(), at, duration: 0, source: "correction" });
    set.duration = Math.max(set.duration, at);
  }
  detector.clearCycle(); data.active.idleMs = 0; lastMovement = performance.now();
  save(); updateLive(); notify(remove ? "Last rep removed." : "Correction added. Not an automatic detection; cadence is unknown.");
}
async function requestWakeLock() {
  try { if (data.active && !document.hidden && navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen"); } catch { /* Tracking still works without a wake lock. */ }
}
async function queueSetCoach(sessionId, setId) {
  const key = `${sessionId}/${setId}`;
  const find = () => data.sessions.find(s => s.id === sessionId)?.sets.find(s => s.id === setId);
  const set = find();
  if (!set || coachJobs.has(key) || set.coach?.status === "ready") return;
  coachJobs.add(key);
  set.coach = { status: "pending", message: coach.loading ? "Local coach loading; this set is queued." : "Reviewing this set on your device…", suggestions: [] };
  save(); updateAdvice();
  try {
    if (coach.loadingPromise) await coach.loadingPromise;
    let result = await coach.afterSet(structuredClone(data), sessionId, setId);
    if (!result && find()) result = await coach.afterSet(structuredClone(data), sessionId, setId);
    const source = find(); if (!source) return;
    if (!result) throw new Error("History changed; this advice was discarded.");
    source.coach = { status: "ready", message: result.message, suggestions: result.suggestions.map(s => ({ ...s, id: uid(), state: "pending" })) };
    save(); updateAdvice();
    if (data.active?.phase !== "paused") audio.cue("coach", `${result.message} Say yes or no if voice is enabled.`);
  } catch (error) {
    const source = find();
    if (source) { source.coach = { status: "unavailable", message: `Coach unavailable: ${error.message.slice(0, 600)} ${recap(source)} Keep the current load unless you choose otherwise.`, suggestions: [] }; save(); updateAdvice(); }
    coachStatus = error.message;
  } finally {
    coachJobs.delete(key);
    if (pendingCoachMessage && !coach.busy) { const message = pendingCoachMessage; pendingCoachMessage = null; sendCoach(message); }
  }
}
function updateAdvice() {
  const el = document.querySelector("#set-advice"); if (el) el.innerHTML = setAdvice();
  for (const set of data.sessions.flatMap(s => s.sets)) {
    const saved = document.querySelector(`[data-saved-advice="${set.id}"]`);
    if (saved) saved.innerHTML = historyCoach(set);
  }
}
function nextExercisePanel(s) {
  if (!s) return "";
  const next = s.nextExercise;
  const e = exercise(next?.exerciseId);
  return `<div data-next-exercise="${s.id}">${next ? `<section class="suggestion next-exercise"><h3>Next exercise</h3><p role="status">${escape(next.message)}</p>${e ? `<button class="button small" data-action="recommended-next" data-session="${s.id}" data-id="${e.id}">Set up ${escape(e.name)}</button>` : ""}<button class="button secondary small" data-action="choose-next-alternative" data-session="${s.id}">Choose another exercise</button>${next.response ? `<p>You ${next.response} this recommendation.</p>` : ""}</section>` : ""}</div>`;
}
async function queueNextExercise(sessionId) {
  const key = `${sessionId}/next`;
  const find = () => data.sessions.find(s => s.id === sessionId && s.completedAt);
  if (!find() || coachJobs.has(key)) return;
  coachJobs.add(key);
  find().nextExercise = { status: "pending", message: "Choosing your next exercise on this device…" };
  save();
  try {
    if (coach.loadingPromise) await coach.loadingPromise;
    const result = await coach.nextExercise(structuredClone(data), sessionId);
    if (!find()) return;
    if (!result) throw new Error("Workout history changed. Request a new recommendation.");
    find().nextExercise = { status: "ready", message: result.message, exerciseId: result.suggestions[0]?.exerciseId, response: find().nextExercise?.response };
    if (!data.active) audio.cue("coach", result.message);
  } catch (error) {
    if (!find()) return;
    const options = nextExerciseOptions(data), fallback = nextExerciseAdvice(data, options.candidates[0], options.planned, sessionId);
    find().nextExercise = { status: "unavailable", exerciseId: fallback.suggestions[0]?.exerciseId, response: find().nextExercise?.response,
      message: `Saved-data suggestion (local AI unavailable). ${fallback.message}` };
    coachStatus = error.message || "The local coach could not choose an exercise.";
  } finally {
    coachJobs.delete(key);
    if (find()) {
      save();
      document.querySelectorAll(`[data-next-exercise="${sessionId}"]`).forEach(el => { el.outerHTML = nextExercisePanel(find()); });
    }
    if (pendingCoachMessage && !coach.busy) { const message = pendingCoachMessage; pendingCoachMessage = null; sendCoach(message); }
  }
}
function historyCoach(set) {
  return !set.coach ? "" : `<p><strong>Coach:</strong> ${escape(set.coach.message)}</p>${set.coach.suggestions.map(s =>
    `<p>${escape(s.type)}: ${s.value} · ${escape(s.state)}${s.userResponse ? ` · You: ${escape(s.userResponse)}` : ""}</p>${s.state === "pending" ? `<div class="advice-actions"><button class="button small" data-action="set-decision" data-id="${s.id}" data-decision="accepted">Accept</button><button class="button secondary small" data-action="set-decision" data-id="${s.id}" data-decision="denied">Decline</button></div>` : ""}`).join("")}`;
}
function decideSet(id, state, response = state === "accepted" ? "Accepted with button." : "Declined with button.") {
  const source = data.sessions.flatMap(s => s.sets).find(set => set.coach?.suggestions.some(s => s.id === id));
  const suggestion = source?.coach.suggestions.find(s => s.id === id);
  if (!suggestion || suggestion.state !== "pending") return;
  Object.assign(suggestion, { state, userResponse: response.slice(0, 1000), decidedAt: new Date().toISOString() });
  if (state === "accepted") {
    const e = exercise(suggestion.exerciseId); e[suggestion.type] = suggestion.value;
    const a = data.active;
    if (a && session().exerciseId === e.id && suggestion.type !== "sets") {
      a[suggestion.type] = suggestion.value;
      if (suggestion.type === "load" && !currentSet().finished && currentSet().reps.length === 0) currentSet().load = suggestion.value;
    }
  }
  save(true); updateLive(); updateAdvice();
  notify(state === "accepted" ? "Accepted. Saved for the next set or session; recorded reps are unchanged." : "Declined. Your response is saved with this set.");
}
function stopVoice() {
  voiceWanted = false; clearTimeout(voiceRestart);
  const current = recognition; recognition = null;
  if (current) { current.onend = current.onerror = null; current.abort(); }
}
function listenForDecisions() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) return notify("Voice recognition unavailable. Use Accept / Decline buttons.");
  voiceWanted = true;
  try {
    recognition = new SpeechRecognition(); recognition.lang = navigator.language; recognition.interimResults = false;
    recognition.onresult = event => {
      const text = event.results[0][0].transcript.trim();
      const pending = [...(session()?.sets || [])].reverse().flatMap(s => s.coach?.suggestions || []).find(s => s.state === "pending");
      if (!pending) return notify("No pending suggestion. Your next set is still tracking.");
      if (/^(yes|yeah|yep|accept|okay|ok|sure)\b/i.test(text)) decideSet(pending.id, "accepted", text);
      else if (/^(no|nope|deny|decline|reject)\b/i.test(text)) decideSet(pending.id, "denied", text);
      else notify("Say yes or no, or use the buttons.");
    };
    recognition.onerror = () => { stopVoice(); render(); notify("Microphone unavailable. Use Accept / Decline buttons."); };
    recognition.onend = () => { if (voiceWanted && !document.hidden && data.active?.phase !== "paused") voiceRestart = setTimeout(listenForDecisions, 400); };
    recognition.start();
  } catch { stopVoice(); notify("Voice recognition unavailable. Use the buttons."); }
}
function toggleVoice() {
  if (voiceWanted) { stopVoice(); render(); return; }
  if (data.active?.phase === "paused") return notify("Resume before enabling voice.");
  confirmAction("Enable hands-free yes / no?", "Your browser may send microphone audio to its speech provider for transcription. This is optional and is not guaranteed to be on-device. Say yes to accept or no to decline the latest set suggestion. Buttons remain available.", "Enable voice", () => { listenForDecisions(); render(); });
}
function showSession(id) {
  const s = data.sessions.find(s => s.id === id); if (!s) return;
  const e = exercise(s.exerciseId);
  const previous = data.sessions.filter(x => x.exerciseId === s.exerciseId && x.id !== s.id && x.completedAt && Date.parse(x.date) <= Date.parse(s.date)).flatMap(x => x.sets.map(set => set.load));
  const best = Math.max(0, ...s.sets.map(set => set.load));
  openDialog(escape(e?.name), `<div class="session-dialog"><p>${fullDate(s.date)} · ${s.sets.length} sets · ${s.sets.reduce((n, set) => n + set.reps.length, 0)} reps</p>${best > Math.max(0, ...previous) && previous.length ? `<div class="personal-best">${icon("spark")} New recorded load best: ${best} kg</div>` : ""}<p class="fine-print">${cadenceText(s.sets)} Browser timing is approximate, not a movement measurement.</p>${s.sets.map((set, index) => `<article class="set-history"><div class="section-heading"><h3>Set ${index + 1}</h3><button class="text-button" data-action="edit-set" data-session="${s.id}" data-id="${set.id}">Edit set ${icon("edit")}</button></div><p>${escape(recap(set))}</p><p class="fine-print">Active time ${time(set.duration)} · Planned rest ${set.rest}s · Recorded rest ${set.restTaken === undefined ? "unknown" : `~${Math.round(set.restTaken)}s`}${index > 0 && set.load !== s.sets[index - 1].load ? ` · Load ${set.load > s.sets[index - 1].load ? "increased" : "decreased"} from ${s.sets[index - 1].load} kg` : ""}</p><div class="rep-chips">${set.reps.map((rep, n) => `<span title="${rep.source === "correction" ? "Manual correction" : "Detected motion cycle"}">#${n + 1} <b>${rep.source === "correction" ? "corrected" : `~${(rep.duration / 1000).toFixed(1)}s`}</b><small>@ ~${time(rep.at)}</small></span>`).join("") || '<span>No reps recorded</span>'}</div></article>`).join("")}<p class="session-next">${s.sets.some(set => set.reps.length < set.target) ? "Next time: consider holding the load while you work toward your target." : s.sets.length ? "Targets reached. Consider a small load increase next time if it feels appropriate." : "No sets remain in this session."}</p></div>`);
  dialog.querySelectorAll(".set-history").forEach((el, index) => el.insertAdjacentHTML("beforeend", `<div data-saved-advice="${s.sets[index].id}">${historyCoach(s.sets[index])}</div>`));
  if (s.difficulty !== undefined) dialog.querySelector(".session-dialog").insertAdjacentHTML("afterbegin", `<p><strong>Difficulty: ${s.difficulty}/10</strong></p>`);
  dialog.querySelector(".session-dialog").insertAdjacentHTML("beforeend", `<button type="button" class="text-button danger-text" data-action="discard-workout" data-id="${s.id}">Discard workout</button>`);
  dialog.querySelector(".session-dialog").insertAdjacentHTML("beforeend", nextExercisePanel(s));
}
function editSet(sessionId, setId) {
  const s = data.sessions.find(s => s.id === sessionId), set = s?.sets.find(x => x.id === setId);
  if (!set || data.active?.sessionId === sessionId) return notify("Finish the workout before editing saved sets.");
  openDialog("Correct this set", `<form id="edit-set-form"><div class="form-grid"><label class="field">Actual load (kg)<input name="load" type="number" min="0" max="1000" step="any" required value="${set.load}"></label><label class="field">Target reps<input name="target" type="number" min="1" max="100" step="1" required value="${set.target}"></label></div><p class="fine-print">Adjust approximate rep duration or remove a false detection. Rep numbering, summaries, and coach context are recalculated.</p><div class="rep-edit-list">${set.reps.map((r, n) => `<div><span>Rep ${n + 1}<small>${r.source === "motion" ? "Detected" : "Correction"} · ~${time(r.at)}</small></span><label>Seconds<input aria-label="Rep ${n + 1} duration in seconds" name="duration-${r.id}" type="number" min="0" max="86400" step="any" value="${r.duration / 1000}"></label><label class="remove-rep"><input name="remove-${r.id}" type="checkbox">Remove</label></div>`).join("")}</div><label class="field">Add missed reps (no measured cadence)<input name="add" type="number" min="0" max="100" step="1" value="0"></label><div class="dialog-actions"><button class="text-button danger-text" type="button" data-action="delete-set" data-session="${s.id}" data-id="${set.id}">Delete whole set</button><button class="button" type="submit">Save corrections</button></div></form>`, form => {
    const load = Number(form.get("load")), target = Number(form.get("target")), add = Number(form.get("add"));
    const edited = set.reps.filter(r => !form.has(`remove-${r.id}`)).map(r => ({ ...r, duration: Number(form.get(`duration-${r.id}`)) * 1000 }));
    if (!bounds(load, 0, 1000) || !bounds(target, 1, 100) || !Number.isInteger(target) || !bounds(add, 0, 100) || !Number.isInteger(add) || !edited.every(r => bounds(r.duration, 0, 86400000))) return notify("Check the corrected values.");
    for (let i = 0; i < add; i++) edited.push({ id: uid(), at: set.duration, duration: 0, source: "correction" });
    Object.assign(set, { load, target, reps: edited, coach: undefined });
    refreshWorkingLoad(s.exerciseId); save(true); render(); showSession(s.id);
  });
}
function refreshWorkingLoad(id) {
  const last = data.sessions.filter(s => s.exerciseId === id).flatMap(s => s.sets).at(-1);
  if (last) exercise(id).load = last.load;
}
function exportData(original = false) {
  let content;
  if (original) content = savedRaw || "";
  else { if (data.active) tick(); content = JSON.stringify(data, null, 2); }
  const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = `gym-bro-${original ? "recovery-" : ""}${new Date().toISOString().slice(0, 10)}.json`; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function importFile(file) {
  if (!file) return;
  let incoming;
  try { if (file.size > 20000000) throw new Error("Backup exceeds 20 MB."); incoming = migrate(validate(JSON.parse(await file.text()))); }
  catch (error) { return notify(`Import rejected. ${error.message} Existing data is unchanged.`); }
  if (data.active) return notify("Finish the current workout before importing a backup.");
  openDialog("Preview your backup", `<p><strong>${incoming.exercises.length} exercises · ${incoming.sessions.length} sessions · ${incoming.sessions.flatMap(s => s.sets).length} sets · ${incoming.conversation.length} coach messages.</strong></p><form id="import-form"><label class="field">Import mode<select name="mode"><option value="merge" ${damaged ? "disabled" : ""}>Merge — keep current data; add incoming records</option><option value="replace" ${damaged ? "selected" : ""}>Replace — overwrite all current app data</option></select></label><p class="fine-print">Merge preserves current preferences and active state, keeps identical records, and copies changed records with new IDs. Incoming unfinished sessions become historical. Replace restores the full backup and pauses any active set. Download a backup before replacing.</p><label class="confirm-checkbox"><input name="confirm" type="checkbox" required>I understand the selected mode and confirm this import.</label><button class="button full-width" type="submit">Confirm import</button></form>`, form => {
    try {
      const next = form.get("mode") === "replace" ? structuredClone(incoming) : merge(data, incoming);
      if (next.active) { next.active.resumePhase = next.active.phase; next.active.phase = "paused"; next.active.blocked = true; }
      validate(next);
      localStorage.setItem(KEY, JSON.stringify(next));
      stopSensor(); stopVoice(); audio.stop(); data = next; audio.settings = data.settings; damaged = false; storageError = null;
      coach.invalidate(); suggestions = []; dialog.close(); page = data.active ? "live" : "home"; render(); notify("Backup imported and saved on this device.");
    } catch (error) { notify(`Import could not be saved. Existing data is unchanged. ${error.message}`); }
  });
}
async function sendCoach(message) {
  if (!message.trim()) return;
  if (!coach.engine) { notify("AI coaching is unavailable. Enable the local model first. Nothing is uploaded."); return; }
  if (coach.busy) { pendingCoachMessage = message; notify("Latest question queued. Workout tracking continues."); return; }
  const snapshot = structuredClone(data);
  data.conversation.push({ role: "user", content: message.trim(), date: new Date().toISOString() });
  save(); coachStatus = "Thinking on your device… Workout tracking continues.";
  const reply = document.querySelector("#live-coach-reply");
  if (reply) reply.textContent = coachStatus;
  if (page === "coach") render();
  try {
    const result = await coach.ask(message.trim(), snapshot);
    if (!result) {
      coachStatus = "Workout context changed. Stale response discarded; ask again for up-to-date advice.";
      if (reply?.isConnected) reply.textContent = coachStatus; else if (page !== "coach") notify(coachStatus);
    }
    else {
      data.conversation.push({ role: "assistant", content: result.message, date: new Date().toISOString() });
      suggestions = result.suggestions; save(); coachStatus = "Ready for your next question.";
      if (data.active?.phase !== "paused") audio.cue("coach", result.message);
      if (reply?.isConnected) reply.textContent = result.message;
      else if (page !== "coach") notify(result.message);
    }
  } catch (error) {
    coachStatus = error.message || "The local coach could not answer. Try a suggested question.";
    if (reply?.isConnected) reply.textContent = coachStatus; else notify(coachStatus);
  }
  if (page === "coach") { render(); const messages = document.querySelector(".coach-content"); messages.scrollTop = messages.scrollHeight; }
  if (pendingCoachMessage) { const queued = pendingCoachMessage; pendingCoachMessage = null; sendCoach(queued); }
}
async function enableModel() {
    data.settings.coachAutoLoad = true; save();
    coachStatus = "Checking WebGPU and loading the cached local model…";
    try {
      const loading = coach.enable(progress => { coachStatus = progress.text; const el = document.querySelector("#coach-status"); if (el) el.textContent = coachStatus; });
      if (page === "coach") render();
      await loading;
      coachStatus = "Ready. Choose an action or ask a question below.";
    } catch (error) { coachStatus = error.message; }
    if (page === "coach") render();
}
function acceptSuggestion(index) {
  const s = suggestions[index]; if (!s) return;
  if (s.type === "exercise") {
    if (data.active) return notify("Finish your current exercise before setting up the next one.");
    data.conversation.push({ role: "user", content: `Accepted next exercise: ${exercise(s.exerciseId).name}.`, date: new Date().toISOString() });
    suggestions.splice(index, 1); save(); setup(s.exerciseId, data.plan.findIndex(i => i.exerciseId === s.exerciseId));
  } else if (s.type === "plan") {
    confirmAction("Accept this session plan?", "This saves the proposed exercise order, sets, targets, loads, and rest. It will not start a workout or change an active set. You can edit each setup before starting.", "Accept plan", () => { data.plan = structuredClone(s.items); suggestions.splice(index, 1); save(); page = "home"; render(); });
  } else {
    const e = exercise(s.exerciseId);
    confirmAction(`Accept ${s.type} suggestion?`, `${escape(e.name)} will use ${s.value}${s.type === "load" ? " kg" : s.type === "rest" ? " seconds" : " reps"} as its saved preference. The active set and its load will not change.`, "Accept suggestion", () => { e[s.type] = s.value; suggestions.splice(index, 1); save(); render(); });
  }
}
function dictate() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) return notify("Voice input unavailable. Type your message instead.");
  confirmAction("Enable browser dictation?", "Your browser's speech recognition may send microphone audio to its provider for transcription. Gym Bro cannot guarantee on-device dictation. No workout data is sent by this app. Choose Cancel to keep using text.", "Enable dictation", () => {
    try {
      stopVoice();
      recognition = new SpeechRecognition(); recognition.lang = navigator.language; recognition.interimResults = false;
      recognition.onresult = event => { const input = document.querySelector("#coach-message") || document.querySelector("#live-coach-message"); if (input) input.value = event.results[0][0].transcript; };
      recognition.onerror = () => notify("Microphone access or dictation unavailable. Use text instead.");
      recognition.start(); notify("Listening. Rep tracking continues.");
    } catch { notify("Voice input unavailable. Use text instead."); }
  });
}
document.addEventListener("click", async event => {
  const button = event.target.closest("[data-action], [data-page]");
  if (!button) return;
  if (button.dataset.page) {
    if (dialog.open) dialog.close(); page = button.dataset.page; render(); window.scrollTo(0, 0); return;
  }
  const { action, id } = button.dataset;
  switch (action) {
    case "close-dialog": dialog.close(); break;
    case "choose": chooseExercise(); break;
    case "clear-library-filters": librarySearch = ""; libraryGroup = ""; render(); break;
    case "resume-view": page = "live"; render(); break;
    case "add-exercise": editExercise(); break;
    case "edit-exercise": editExercise(id); break;
    case "setup": setup(id); break;
    case "coach-prompt": await sendCoach(button.dataset.message); break;
    case "recommended-next": {
      if (data.active) return notify("Finish your current exercise before setting up the next one.");
      const source = data.sessions.find(s => s.id === button.dataset.session);
      if (!source || source.nextExercise?.exerciseId !== id || !exercise(id)) return;
      source.nextExercise.response = "accepted"; save();
      setup(id, data.plan.findIndex(i => i.exerciseId === id)); break;
    }
    case "choose-next-alternative": {
      const source = data.sessions.find(s => s.id === button.dataset.session);
      if (source?.nextExercise) { source.nextExercise.response = "declined"; save(); }
      chooseExercise(); break;
    }
    case "plan-start": setup(data.plan[Number(button.dataset.index)].exerciseId, Number(button.dataset.index)); break;
    case "delete-exercise": {
      const e = exercise(id), count = data.sessions.filter(s => s.exerciseId === id).length;
      confirmAction(`Delete ${escape(e.name)}?`, `This removes the exercise, its settings and instructions, ${count} associated sessions with all their sets and reps, related planned items, and the coach conversation (which may reference this exercise). Other exercises and their sessions remain.`, "Delete exercise", () => {
        if (session()?.exerciseId === id) { stopSensor(); audio.stop(); data.active = null; }
        data.exercises = data.exercises.filter(e => e.id !== id); data.sessions = data.sessions.filter(s => s.exerciseId !== id);
        data.plan = data.plan.filter(i => i.exerciseId !== id); data.conversation = []; suggestions = []; pendingCoachMessage = null;
        stopVoice(); save(true); page = "exercises"; render();
      }); break;
    }
    case "pause": finishSet(); break;
    case "resume": await resume(); break;
    case "manual-mode": useManual(); break;
    case "manual-stroke": manualStroke(); break;
    case "voice": toggleVoice(); break;
    case "set-decision": decideSet(id, button.dataset.decision); break;
    case "finish-set": finishSet(); break;
    case "next-set": await nextSet(); break;
    case "finish-workout": finishWorkout(); break;
    case "discard-workout": discardWorkout(id); break;
    case "load-minus": changeLoad(data.active.load - data.active.increment); break;
    case "load-plus": changeLoad(data.active.load + data.active.increment); break;
    case "exact-load":
      openDialog("Set the exact load", `<form><label class="field">Load (kg)<input name="load" type="number" min="0" max="1000" step="any" required value="${data.active.load}"></label><button class="button full-width" type="submit">Apply load</button></form>`, form => { const value = Number(form.get("load")); if (!bounds(value, 0, 1000)) return; changeLoad(value); dialog.close(); }); break;
    case "undo-rep": correctRep(true); break;
    case "add-rep": correctRep(false); break;
    case "session": showSession(id); break;
    case "edit-set": editSet(button.dataset.session, id); break;
    case "delete-set": {
      const s = data.sessions.find(s => s.id === button.dataset.session);
      confirmAction("Delete this whole set?", "This permanently removes this set, its load, and all its rep events. Other sets remain. Summaries and coach context will be recalculated.", "Delete set", () => { s.sets = s.sets.filter(set => set.id !== id); refreshWorkingLoad(s.exerciseId); save(true); render(); showSession(s.id); }); break;
    }
    case "clear-filters": historyExercise = ""; historyDate = ""; render(); break;
    case "mute": data.settings.muted = !data.settings.muted; if (data.settings.muted) audio.stop(); else if (data.active?.phase !== "paused") await audio.activate(); save(); render(); break;
    case "test-audio": {
      if (data.active?.phase === "paused") return notify("Resume your workout before playing audio.");
      const activation = audio.activate();
      audio.cue("start", "Ready when you are.", true);
      const activated = await activation;
      if (!data.settings.speech && activated) audio.cue("start", "Ready when you are.", true);
      notify(data.settings.muted ? "Audio is muted. Unmute to hear cues." : activated || (data.settings.speech && window.speechSynthesis) ? "Audio enabled. Use your phone's media volume for loudness." : "Audio unavailable. Visual controls still work.");
      break;
    }
    case "export": exportData(); break;
    case "export-original": exportData(true); break;
    case "delete-all":
      confirmAction("Reset all local app data?", "Export a backup first. This removes workouts, reps, custom exercise changes, preferences, plans and coach messages, then restores all 29 base exercises. Downloaded model assets are separate.", "Reset all local data", () => {
        try { localStorage.removeItem(KEY); } catch { return notify("Unable to delete local data: storage access is blocked."); }
        stopSensor(); stopVoice(); audio.stop(); wakeLock?.release(); data = defaults(); audio.settings = data.settings; damaged = false; storageError = null; suggestions = []; pendingCoachMessage = null; coach.invalidate(); page = "home"; save(); render(); notify("Data reset. The full 29-exercise library is restored.");
        if (navigator.gpu && !coach.engine && !coach.loading) enableModel();
      }); break;
    case "clear-history": confirmAction("Clear workout history?", "This removes workouts, rep events, per-set coaching decisions, plans and coach messages. Your customized exercises, loads and preferences remain.", "Clear history", () => {
      stopSensor(); stopVoice(); audio.stop(); wakeLock?.release(); data.sessions = []; data.active = null; data.plan = []; data.conversation = []; suggestions = []; pendingCoachMessage = null;
      save(true); render(); notify("Workout history cleared. Your exercise library is unchanged.");
    }); break;
    case "clear-conversation": confirmAction("Clear coach conversation?", "All locally saved coach messages will be removed. Exercises and workouts remain.", "Clear conversation", () => { data.conversation = []; suggestions = []; pendingCoachMessage = null; save(true); render(); }); break;
    case "enable-model": enableModel(); break;
    case "clear-model": confirmAction("Remove the downloaded model?", "This unloads the local coach and removes its browser-managed model assets. Workouts and conversations remain. The runtime CDN is contacted to load the cache-removal helper; no workout data is sent.", "Remove model", async () => {
      try { await coach.clear(); data.settings.coachAutoLoad = false; save(); coachStatus = "Downloaded model removed. Retry local coach to download again."; notify(coachStatus); } catch (error) { notify(`Could not confirm model removal: ${error.message}`); } render();
    }); break;
    case "accept-suggestion": acceptSuggestion(Number(button.dataset.index)); break;
    case "dictate": dictate(); break;
    case "live-coach": openDialog("In your corner", `<p>${coach.engine ? "Ask a question. Rep tracking continues while your coach thinks." : "AI coaching is not enabled. You can write a message locally and enable the optional model from Coach."}</p><div id="live-coach-reply" role="status"></div><form id="live-coach-form"><label class="field">Message<textarea id="live-coach-message" name="message" required maxlength="2000"></textarea></label><div class="dialog-actions"><button class="icon-button" type="button" data-action="dictate" aria-label="Dictate message">${icon("mic")}</button><button class="button" type="submit">${coach.engine ? "Ask coach" : "Save message locally"}</button></div></form>`, form => {
      const message = String(form.get("message"));
      if (coach.engine) sendCoach(message);
      else { data.conversation.push({ role: "user", content: message, date: new Date().toISOString() }); save(); notify("Message saved locally. No inference or upload occurred."); }
    }); break;
    case "persist-storage": try { notify(await navigator.storage?.persist?.() ? "Persistent storage granted. Still keep backups." : "Persistent storage was not granted. Keep regular backups."); } catch { notify("Persistent storage unavailable. Keep regular backups."); } break;
    case "install": if (installPrompt) { await installPrompt.prompt(); installPrompt = null; } else notify("Chrome: browser menu → Install app. Safari: Share → Add to Home Screen."); break;
  }
});
document.addEventListener("change", event => {
  if (event.target.closest("#settings-form")) saveSettings(event.target);
  if (event.target.name?.startsWith("remove-")) {
    const duration = document.querySelector(`[name="duration-${event.target.name.slice(7)}"]`);
    if (duration) duration.disabled = event.target.checked;
  }
  if (event.target.id === "library-group") { libraryGroup = event.target.value; document.querySelector("#library-results").innerHTML = groupedLibrary(); }
  if (event.target.id === "history-exercise") { historyExercise = event.target.value; render(); }
  if (event.target.id === "history-date") { historyDate = event.target.value; render(); }
  if (event.target.id === "import-file") {
    const file = event.target.files[0];
    event.target.value = "";
    importFile(file);
  }
});
document.addEventListener("input", event => {
  if (event.target.closest("#settings-form")) saveSettings(event.target);
  if (event.target.id === "library-search") { librarySearch = event.target.value; document.querySelector("#library-results").innerHTML = groupedLibrary(dialog.open); }
});
function saveSettings(input) {
  if (!input.checkValidity() || (input.type === "number" && input.value === "")) return;
  const p = data.settings, name = input.name;
  if (name.startsWith("event-")) p.events[name.slice(6)] = input.checked;
  else if (input.type === "checkbox") p[name] = input.checked;
  else p[name] = input.type === "number" || input.type === "range" ? Number(input.value) : input.value;
  if (name === "sensitivity") {
    detector.setSensitivity(p.sensitivity); detector.clearCycle();
    document.querySelector("#sensitivity-value").value = `${p.sensitivity.toFixed(2)}x`;
  }
  if (p.muted || data.active?.phase === "paused") audio.stop(); else audio.sync();
  if (name === "muted") {
    const button = document.querySelector(".top-actions [data-action='mute']");
    button.setAttribute("aria-label", p.muted ? "Unmute audio" : "Mute audio");
    button.innerHTML = icon(p.muted ? "mute" : "sound");
  }
  save(true);
}
document.addEventListener("submit", event => {
  if (event.target.id === "settings-form") event.preventDefault();
  if (event.target.id === "coach-form") { event.preventDefault(); const message = new FormData(event.target).get("message"); event.target.reset(); sendCoach(String(message)); }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (data.active && data.active.phase !== "paused") pause();
    audio.stop(); stopVoice();
  }
});
window.addEventListener("pagehide", () => { if (data.active && data.active.phase !== "paused") pause(); save(); audio.stop(); stopVoice(); });
window.addEventListener("beforeinstallprompt", event => { event.preventDefault(); installPrompt = event; });
window.addEventListener("storage", event => {
  if (event.key !== KEY) return;
  stopSensor(); stopVoice(); audio.stop(); coach.invalidate();
  const latest = load(); data = latest.data; damaged = latest.damaged; storageError = latest.error;
  savedRaw = latest.raw;
  audio.settings = data.settings; page = data.active ? "live" : page; render(); notify("Data changed in another window. Any active workout is paused here.");
});
setInterval(tick, 100);
setInterval(() => { if (data.active && !damaged) save(false); }, 3000);
if (!storageError) save(false);
render();
if (data.settings.coachAutoLoad && navigator.gpu && !damaged) enableModel();
else if (!navigator.gpu) coachStatus = "WebGPU is not exposed by this browser. Update iOS/Safari and reopen the HTTPS app. Tracking and manual controls still work.";
for (const s of data.sessions) if (s.completedAt && s.nextExercise?.status === "pending" && !damaged) queueNextExercise(s.id);
if ("serviceWorker" in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController && !data.active) location.reload(); });
  navigator.serviceWorker.register("./sw.js").catch(() => notify("Offline setup failed. Online workout tracking still works."));
}
