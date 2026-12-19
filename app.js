import { KEY, uid, defaults, load, validate, merge, recap, bounds } from "./store.js";
import { RepDetector } from "./detector.js";
import { AudioCues } from "./audio.js";
import { LocalCoach, context } from "./coach.js";

const loaded = load();
let data = loaded.data, damaged = loaded.damaged, storageError = loaded.error;
let savedRaw = loaded.raw;
let page = data.active ? "live" : "home", historyExercise = "", historyDate = "";
let lastTick = performance.now(), sensorSeen = 0, sensorStarted = 0, detectorOrigin = null, segmentElapsed = 0;
let streamState = "waiting", suggestions = [], coachStatus = "", recognition = null, installPrompt = null;
let pendingCoachMessage = null;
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
  toast.textContent = message; toast.classList.add("show");
  clearTimeout(notify.timer); notify.timer = setTimeout(() => toast.classList.remove("show"), 6000);
}
function save(invalidate = true) {
  if (invalidate) coach.invalidate();
  coach.liveContext = context(data);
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
      <div class="top-actions">${active && page !== "live" ? '<button class="pill live-pill" data-page="live"><i></i> Back to workout</button>' : '<span class="local-pill"><i></i> LOCAL-FIRST</span>'}
      <button class="icon-button" data-action="mute" aria-label="${data.settings.muted ? "Unmute audio" : "Mute audio"}">${icon(data.settings.muted ? "mute" : "sound")}</button></div></header>
      <div id="storage-warning" class="storage-warning" role="alert" ${storageError ? "" : "hidden"}>${escape(storageError)}</div>
      <main id="main">${page === "home" ? home() : page === "exercises" ? exercisesPage() : page === "history" ? historyPage() : page === "coach" ? coachPage() : page === "settings" ? settingsPage() : livePage()}</main>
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
    ${data.plan.length ? `<section class="panel plan-panel"><div class="section-heading"><h2>Your accepted plan</h2><span class="badge">YOUR CALL</span></div>${data.plan.map((i, n) => `<div class="plan-row"><span class="number">${String(n + 1).padStart(2, "0")}</span><div><strong>${escape(exercise(i.exerciseId)?.name)}</strong><p>${i.sets} sets · ${i.target} reps · ${i.load} kg · ${i.rest}s rest</p></div><button class="button small" data-action="plan-start" data-index="${n}">Set up ${icon("arrow")}</button></div>`).join("")}</section>` : ""}
    <div class="section-heading"><div><h2>Your exercise library</h2><p>A familiar starting point. Make it your own.</p></div><button class="text-button" data-page="exercises">View all ${icon("arrow")}</button></div>
    <div class="exercise-grid">${data.exercises.slice(0, 4).map(exerciseCard).join("") || empty("Your next chapter", "Add an exercise to start training.", '<button class="button" data-action="add-exercise">Add exercise</button>')}</div>
    <div class="dashboard-bottom"><section class="panel"><div class="section-heading"><h2>Recent activity</h2><button class="text-button" data-page="history">History ${icon("arrow")}</button></div>${recent.length ? recent.map(sessionRow).join("") : `<div class="empty-activity">${icon("history")}<div><strong>A clean slate. A stronger start.</strong><p>Your completed workouts will appear here.</p></div></div>`}</section>
    <section class="coach-teaser"><span class="eyebrow">${icon("spark")} IN YOUR CORNER</span><h2>A little guidance.<br>A lot of potential.</h2><p>Plan your next session with a private,<br>on-device coach.</p><button class="text-button" data-page="coach">Meet your coach ${icon("arrow")}</button><span class="teaser-note">OPTIONAL MODEL DOWNLOAD</span></section></div>`;
}
function exerciseCard(e, index) {
  const sessions = data.sessions.filter(s => s.exerciseId === e.id && s.completedAt && s.sets.length);
  const last = sessions.at(-1), lastSet = last?.sets.at(-1);
  const best = Math.max(0, ...sessions.flatMap(s => s.sets.map(set => set.load)));
  return `<article class="exercise-card"><div class="exercise-top"><span class="exercise-icon tone-${index % 4}">${icon("bar")}</span><button class="icon-button" data-action="edit-exercise" data-id="${e.id}" aria-label="Edit ${escape(e.name)}">${icon("edit")}</button></div><span class="card-category">STRENGTH / MACHINE</span><h3>${escape(e.name)}</h3><p class="exercise-last">${last ? `Last trained ${date(last.date)} · ${lastSet.reps.length} reps` : "No sessions yet. Let's change that."}</p><div class="exercise-values"><span><strong>${e.load}<small> kg</small></strong><span>STARTING LOAD</span></span><span><strong>${e.target}<small> reps</small></strong><span>YOUR TARGET</span></span></div><div class="exercise-bottom"><span>${best ? `Best recorded · ${best} kg` : `+${e.increment} kg increments`}</span><button class="round-button" data-action="setup" data-id="${e.id}" aria-label="Start ${escape(e.name)}">${icon("arrow")}</button></div></article>`;
}
function exercisesPage() {
  return `${heading("YOUR MOVEMENTS", "Built around you.", "Keep your favorites close. Refine the details as you grow.", '<button class="button" data-action="add-exercise">' + icon("plus") + ' Add exercise</button>')}<div class="exercise-grid">${data.exercises.map(exerciseCard).join("") || empty("An empty library", "Add your first exercise to get started.")}</div>`;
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
  const resting = a.phase === "rest" || a.phase === "ready";
  return `<section class="live-shell"><div class="live-heading"><div><span class="eyebrow">YOUR WORKOUT / SET ${a.setIndex + 1}${a.plannedSets ? ` OF ${a.plannedSets}` : ""}</span><h1>${escape(e.name)}</h1></div><span class="badge">${resting ? "RECOVERY" : "IN SESSION"}</span></div>
    <div class="live-status" id="live-status" role="status"></div>
    <div class="rep-display"><span class="eyebrow">${resting ? "TAKE A BREATHER" : "REPS COMPLETED"}</span><div class="rep-number" id="rep-count">${resting ? time(Math.ceil(a.restRemaining) * 1000) : set.reps.length}</div><span class="rep-goal">${resting ? "REST REMAINING" : `of ${set.target} target reps`}</span><div class="rep-progress"><i id="rep-progress" style="width:${Math.min(100, set.reps.length / set.target * 100)}%"></i></div></div>
    <div class="live-metrics"><div><span>${resting ? "NEXT SET LOAD" : "CURRENT LOAD"}</span><div class="load-controls"><button data-action="load-minus" aria-label="Decrease load">−</button><button class="load-value" data-action="exact-load" aria-label="Edit exact load"><b id="live-load">${resting ? a.load : set.load}</b><small> kg</small></button><button data-action="load-plus" aria-label="Increase load">+</button></div></div><div class="elapsed"><span>${resting ? "LAST SET TIME" : "ACTIVE SET TIME"}</span><strong id="elapsed">${time(a.elapsed)}</strong><small>Approximate timing</small></div></div>
    ${resting ? `<p class="set-recap">${escape(recap(set))}</p><div class="live-actions"><button class="button primary" data-action="next-set">${a.phase === "rest" ? "Skip rest & start next set" : "Start next set"} ${icon("arrow")}</button><button class="button secondary" data-action="finish-workout">Finish workout</button></div>` :
      `<div class="correction-row"><button class="text-button" data-action="undo-rep">↶ Undo last rep</button><button class="text-button" data-action="add-rep">+ Correct missed rep</button></div><div class="live-actions"><button class="button secondary" data-action="${a.phase === "paused" ? "resume" : "pause"}">${a.phase === "paused" ? "Resume" : "Pause"}</button><button class="button primary" data-action="finish-set">Finish set ${icon("check")}</button></div><button class="finish-workout text-button" data-action="finish-workout">Finish workout</button>`}
    <div class="live-bottom"><button class="text-button" data-action="live-coach">${icon("spark")} Ask coach</button><button class="text-button" data-action="mute">${icon(data.settings.muted ? "mute" : "sound")} ${data.settings.muted ? "Muted" : "Audio on"}</button></div></section>`;
}
function coachPage() {
  return `${heading("IN YOUR CORNER", "Train with intention.", "A private, on-device coach. Advice, not autopilot.")}
    <div class="coach-layout"><section class="panel coach-chat"><div class="section-heading"><h2>${icon("spark")} Your coach</h2><span class="badge">${coach.engine ? "ON-DEVICE" : "NOT ENABLED"}</span></div>
    ${!coach.engine ? `<div class="model-notice"><h3>${navigator.gpu ? "Your coach stays on your device." : "AI coaching is unavailable."}</h3><p>${navigator.gpu ? "Optional Qwen 2.5 0.5B model: approximately 280 MB of weights, plus runtime and tokenizer files. About 1 GB of GPU memory is required. Downloads come from the model provider and a public package CDN. Workout data and messages are never sent to an LLM service. Current Safari/Chrome WebGPU is required; device compatibility is checked at download time." : "This browser has no WebGPU. All workout features remain available. No remote model is used."}</p><button class="button" data-action="enable-model" ${!navigator.gpu ? "disabled" : ""}>Enable local coach ${icon("download")}</button></div>` : ""}
    <p id="coach-status" class="coach-status" role="status">${escape(coachStatus)}</p>
    <div class="messages">${data.conversation.length ? data.conversation.slice(-30).map(m => `<div class="message ${m.role}"><span>${m.role === "user" ? "YOU" : "GYM BRO COACH"}</span><p>${escape(m.content)}</p></div>`).join("") : `<div class="coach-welcome">${icon("spark")}<h3>Your goals. Your pace.</h3><p>Ask for a complete session, a load suggestion,<br>or a little perspective on your progress.</p></div>`}</div>
    ${suggestions.map((s, i) => `<div class="suggestion"><strong>${s.type === "plan" ? "Proposed session" : `${s.type} suggestion`}</strong><p>${s.type === "plan" ? s.items.map(item => `${escape(exercise(item.exerciseId)?.name)}: ${item.sets} × ${item.target} at ${item.load} kg, ${item.rest}s rest`).join("<br>") : `${escape(exercise(s.exerciseId)?.name)}: ${s.value}${s.type === "load" ? " kg" : s.type === "rest" ? "s" : " reps"}. ${escape(s.reason)}`}</p><button class="button small" data-action="accept-suggestion" data-index="${i}">Accept suggestion</button></div>`).join("")}
    <form id="coach-form" class="coach-input"><label class="sr-only" for="coach-message">Message your coach</label><input id="coach-message" name="message" placeholder="What are we working on?" required maxlength="2000"><button class="icon-button" type="button" data-action="dictate" aria-label="Dictate coach message">${icon("mic")}</button><button class="round-button" type="submit" aria-label="Send message">${icon("arrow")}</button></form></section>
    <aside><section class="panel context-panel"><span class="eyebrow">A LITTLE CONTEXT</span><h3>Guidance grounded<br>in your work.</h3><p>${data.exercises.length} exercises in your library<br>${data.sessions.filter(s => s.completedAt).length} completed sessions</p><div class="context-divider"></div><p>Your coach sees recorded sets, loads, targets, and approximate rep cadence.</p><p>Suggestions never change a workout until you accept them.</p><span class="privacy-mark">${icon("lock")} Private by design</span></section><section class="coach-grounding"><h3>Not a medical professional.</h3><p>Stop if you feel pain or dizziness. Use your judgment and seek qualified guidance when needed.</p></section></aside></div>`;
}
function settingsPage() {
  const p = data.settings;
  return `${heading("MAKE IT YOURS", "Less friction. More focus.", "Preferences, privacy, and the things that keep you moving.")}
    <div class="settings-grid"><form id="settings-form" class="panel settings-panel"><h2>Audio & cues</h2><p>Enable audio with a tap. Visual controls always work.</p>
    ${toggle("muted", "Mute all app audio", p.muted)}${toggle("tones", "Short tones", p.tones)}${toggle("speech", "Spoken cues", p.speech)}${toggle("background", "App background focus tone", p.background)}
    <label class="field">Volume<input type="range" name="volume" min="0" max="1" step="0.05" value="${p.volume}"></label><fieldset><legend>Play cues for</legend>${Object.entries({start:"Workout start",set:"Set completion",rest:"Rest completion",target:"Target milestone",coach:"Coach messages"}).map(([k, label]) => toggle(`event-${k}`, label, p.events[k])).join("")}</fieldset><p class="fine-print">App-controlled background audio ducks during cues and smoothly restores. Gym Bro cannot control music or audio in other apps.</p><button type="button" class="button secondary" data-action="test-audio">Enable & test audio</button>
    <h2 class="settings-subheading">Coach instructions</h2><label class="field">Training goals<textarea name="goals" maxlength="20000">${escape(p.goals)}</textarea></label><label class="field">Global instructions<textarea name="instructions" maxlength="20000" placeholder="What should your coach keep in mind?">${escape(p.instructions)}</textarea></label><button class="button" type="submit">Save preferences</button></form>
    <div><section class="panel settings-panel"><h2>Your data stays yours.</h2><p>Exercises, workouts, preferences, instructions, and conversations are stored in this browser's localStorage. No account, analytics, or cloud sync. Private browsing and clearing browser data can remove records.</p><div class="button-stack"><button class="button secondary" data-action="export" ${damaged ? "disabled" : ""}>${icon("download")} Export complete backup</button>${damaged && savedRaw !== undefined ? '<button class="button secondary" data-action="export-original">Export unreadable original data</button>' : ""}<label class="button secondary file-label">${icon("plus")} Import backup<input id="import-file" type="file" accept=".json,application/json"></label><button class="button secondary" data-action="persist-storage">Request persistent storage</button></div><p class="fine-print">Imports are validated and previewed. Choose merge or replace, then explicitly confirm. Model files are not included in backups.</p></section>
    <section class="panel settings-panel"><h2>Install & offline</h2><p>Use Chrome's Install app, or Safari's Share → Add to Home Screen. After the first successful load, the workout app works offline. Motion requires HTTPS (localhost works for development).</p><button class="button secondary" data-action="install">Install Gym Bro</button></section>
    <section class="panel settings-panel"><h2>Clear local content</h2><p>Download a backup before removing anything.</p><div class="button-stack"><button class="button secondary" data-action="clear-conversation">Clear coach conversation</button><button class="button secondary" data-action="clear-model">Remove downloaded model</button><button class="button danger" data-action="delete-all">Delete all local data</button></div></section></div></div>`;
}
function toggle(name, label, checked) { return `<label class="toggle-row"><span>${label}</span><input type="checkbox" name="${name}" ${checked ? "checked" : ""}><span class="toggle" aria-hidden="true"></span></label>`; }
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
  return `<div class="form-grid"><label class="field">Starting load (kg)<input name="load" type="number" min="0" max="1000" step="0.25" required value="${e.load}"></label><label class="field">Load increment (kg)<input name="increment" type="number" min="0.25" max="100" step="0.25" required value="${e.increment}"></label><label class="field">Target reps<input name="target" type="number" min="1" max="100" step="1" required value="${e.target}"></label><label class="field">Rest (seconds)<input name="rest" type="number" min="0" max="1800" step="1" required value="${e.rest}"></label></div>`;
}
function numericValues(form) { return Object.fromEntries(["load", "increment", "target", "rest"].map(k => [k, Number(form.get(k))])); }
function validValues(v) { return bounds(v.load, 0, 1000) && bounds(v.increment, 0.25, 100) && Number.isInteger(v.target) && bounds(v.target, 1, 100) && bounds(v.rest, 0, 1800); }
function editExercise(id) {
  const existing = exercise(id), e = existing || { name: "", load: 20, increment: 2.5, target: 10, rest: 60, instructions: "" };
  openDialog(existing ? "Make it your own" : "Add an exercise", `<form id="exercise-form"><label class="field">Exercise name<input name="name" maxlength="100" required value="${escape(e.name)}" placeholder="e.g. Seated cable row"></label>${fields(e)}<label class="field">Exercise-specific coach instructions<textarea name="instructions" maxlength="20000">${escape(e.instructions)}</textarea></label><div class="dialog-actions">${existing ? `<button type="button" class="text-button danger-text" data-action="delete-exercise" data-id="${e.id}">Delete exercise</button>` : ""}<button class="button" type="submit">Save exercise</button></div></form>`, form => {
    const values = numericValues(form), name = String(form.get("name")).trim();
    if (!name || !validValues(values)) return notify("Please check the exercise values.");
    if (existing) Object.assign(existing, values, { name, instructions: String(form.get("instructions")) });
    else data.exercises.push({ id: uid(), name, instructions: String(form.get("instructions")), ...values });
    dialog.close(); save(); render();
  });
}
function chooseExercise() {
  if (data.active) { page = "live"; render(); return; }
  openDialog("What are we training?", `<p>Pick an exercise to set up your workout.</p><div class="choose-list">${data.exercises.map(e => `<button class="session-row" data-action="setup" data-id="${e.id}">${icon("bar")}<span><strong>${escape(e.name)}</strong><small>${e.load} kg · ${e.target} reps</small></span>${icon("arrow")}</button>`).join("")}</div><button class="text-button" data-action="add-exercise">+ Add an exercise</button>`);
}
function setup(id, planIndex = null) {
  if (data.active) { notify("Finish your current workout before starting another."); page = "live"; render(); return; }
  const e = exercise(id); if (!e) return;
  const plan = planIndex !== null ? data.plan[planIndex] : null;
  openDialog(escape(e.name), `<span class="eyebrow">SET UP. THEN GET TO WORK.</span><form id="setup-form">${fields({ ...e, ...plan })}<p class="fine-print">Auto-count uses your phone's accelerometer. Motion access is requested only when you start. Attach your phone securely. No calibration or mounting check.</p><p class="fine-print">Rep detection and timing are estimates. Corrections are always available. ${plan ? `Planned: ${plan.sets} sets.` : ""}</p><button class="button full-width" type="submit">Start workout ${icon("arrow")}</button></form>`, async form => {
    const values = numericValues(form); if (!validValues(values)) return notify("Please check your workout values.");
    if (damaged) return notify("Recover your preserved data in Settings before starting a workout.");
    // The permission request must happen synchronously within this submit gesture.
    const permission = requestMotion();
    audio.activate().then(ok => { if (!ok) notify("Audio unavailable. Visual workout controls still work."); });
    Object.assign(e, values);
    const s = { id: uid(), exerciseId: id, date: new Date().toISOString(), completedAt: null, sets: [makeSet(values)] };
    data.sessions.push(s);
    data.active = { sessionId: s.id, phase: "tracking", resumePhase: "tracking", elapsed: 0, restRemaining: 0, setIndex: 0, blocked: true, ...values };
    if (plan) { data.active.plannedSets = plan.sets; data.plan.splice(planIndex, 1); }
    dialog.close(); page = "live"; save(); render();
    await handlePermission(permission);
    if (data.active) audio.cue("start", "Workout started.");
  });
}
function makeSet(v) { return { id: uid(), target: v.target, load: v.load, rest: v.rest, restTaken: 0, reps: [], duration: 0, finished: false }; }
function requestMotion() {
  if (!window.isSecureContext) return Promise.resolve("insecure");
  if (!window.DeviceMotionEvent) return Promise.resolve("unsupported");
  try { return typeof DeviceMotionEvent.requestPermission === "function" ? DeviceMotionEvent.requestPermission() : Promise.resolve("granted"); }
  catch { return Promise.resolve("denied"); }
}
async function handlePermission(promise) {
  let permission;
  try { permission = await promise; } catch { permission = "denied"; }
  if (!data.active) return;
  if (permission !== "granted") {
    streamState = permission === "insecure" ? "HTTPS is required for automatic rep tracking." : permission === "unsupported" ? "This browser cannot provide motion data." : "Motion permission denied.";
    data.active.blocked = true; data.active.phase = "paused"; audio.stop(); save(); render(); return;
  }
  startSensor();
}
const detector = new RepDetector(event => {
  const a = data.active;
  if (!a || a.phase !== "tracking" || a.blocked) return;
  const set = currentSet();
  const at = Math.max(set.reps.at(-1)?.at || 0, segmentElapsed + event.timestamp - detectorOrigin);
  a.elapsed = Math.max(a.elapsed, at);
  set.duration = a.elapsed;
  set.reps.push({ id: uid(), at, duration: event.duration, source: "motion" });
  save(false); updateLive();
  if (set.reps.length === set.target) { audio.cue("target", "Target reached. Finish when you're ready."); notify("Target reached. Strong work."); }
});
function startSensor() {
  detector.reset(); detectorOrigin = null; segmentElapsed = data.active.elapsed;
  sensorSeen = 0; sensorStarted = performance.now(); streamState = "waiting";
  data.active.blocked = true; lastTick = performance.now();
  window.removeEventListener("devicemotion", motion);
  window.addEventListener("devicemotion", motion);
  save(); render();
}
function motion(event) {
  const a = data.active;
  if (!a || a.phase !== "tracking") return;
  const direct = event.acceleration, fallback = event.accelerationIncludingGravity;
  const source = direct && [direct.x, direct.y, direct.z].every(Number.isFinite) ? direct : fallback;
  if (!source || ![source.x, source.y, source.z].every(Number.isFinite) || !Number.isFinite(event.timeStamp)) return;
  sensorSeen = performance.now();
  if (detectorOrigin === null) {
    detectorOrigin = event.timeStamp; segmentElapsed = a.elapsed; lastTick = performance.now();
    a.blocked = false; streamState = "live"; save(); updateLive();
  }
  detector.push({ t: event.timeStamp, x: source.x, y: source.y, z: source.z, gravity: source !== direct });
}
function stopSensor() { window.removeEventListener("devicemotion", motion); detector.reset(); detectorOrigin = null; }
function tick() {
  const now = performance.now(), delta = now - lastTick; lastTick = now;
  const a = data.active; if (!a) return;
  if (a.phase === "tracking" && ((sensorSeen && now - sensorSeen > 1800) || (!sensorSeen && sensorStarted && now - sensorStarted > 4500))) {
    streamState = "Motion stream unavailable. Automatic rep tracking has stopped.";
    a.phase = "paused"; a.blocked = true; stopSensor(); audio.stop(); save(); render(); return;
  }
  if (delta > 2000 && (a.phase === "tracking" || a.phase === "rest")) {
    a.resumePhase = a.phase === "rest" ? "paused" : "tracking"; a.phase = a.phase === "rest" ? "ready" : "paused";
    a.blocked = true; stopSensor(); audio.stop(); save(); render(); return;
  }
  if (a.phase === "tracking" && !a.blocked) { a.elapsed += delta; currentSet().duration = a.elapsed; }
  if (a.phase === "rest") {
    currentSet().restTaken = Math.min(a.rest, (currentSet().restTaken || 0) + Math.min(a.restRemaining, delta / 1000));
    a.restRemaining = Math.max(0, a.restRemaining - delta / 1000);
    if (a.restRemaining === 0) { a.phase = "ready"; save(); audio.cue("rest", "Rest complete. Ready for your next set."); render(); }
  }
  updateLive();
}
function updateLive() {
  if (page !== "live" || !data.active) return;
  const a = data.active, set = currentSet(), rest = ["rest", "ready"].includes(a.phase);
  const status = document.querySelector("#live-status");
  if (status) {
    status.classList.toggle("warning", a.blocked && !rest);
    status.textContent = rest ? "Set saved. Start the next set when you're ready." : a.phase === "paused" ? (streamState !== "live" && streamState !== "waiting" ? `${streamState} Automatic rep tracking unavailable. Resume to retry permission or access.` : "Paused. Timers, motion, and audio are stopped. Tap Resume when ready.") : a.blocked ? "Waiting for motion data. Automatic rep tracking is not yet available." : "Motion connected · Automatic rep tracking";
  }
  const count = document.querySelector("#rep-count"); if (count) count.textContent = rest ? time(Math.ceil(a.restRemaining) * 1000) : set.reps.length;
  const elapsed = document.querySelector("#elapsed"); if (elapsed) elapsed.textContent = time(a.elapsed);
  const bar = document.querySelector("#rep-progress"); if (bar) bar.style.width = `${Math.min(100, set.reps.length / set.target * 100)}%`;
  const load = document.querySelector("#live-load"); if (load) load.textContent = rest ? a.load : set.load;
}
function pause() {
  if (!data.active || data.active.phase !== "tracking") return;
  tick(); if (data.active.phase !== "tracking") return;
  data.active.phase = "paused"; stopSensor(); audio.stop(); save(); render();
}
async function resume() {
  if (!data.active) return;
  const permission = requestMotion();
  data.active.phase = "tracking"; data.active.blocked = true; lastTick = performance.now();
  audio.activate(); await handlePermission(permission);
}
function finishSet() {
  if (!data.active || currentSet().finished) return;
  tick(); stopSensor();
  const a = data.active, set = currentSet();
  set.duration = a.elapsed; set.finished = true; a.phase = a.rest > 0 ? "rest" : "ready"; a.restRemaining = a.rest;
  exercise(session().exerciseId).load = set.load;
  audio.cue("set", "Set complete."); save(); render();
}
async function nextSet() {
  const a = data.active; if (!a || !["rest", "ready"].includes(a.phase)) return;
  const permission = requestMotion();
  tick();
  session().sets.push(makeSet(a)); a.setIndex++; a.elapsed = 0; a.phase = "tracking"; a.blocked = true; a.restRemaining = 0;
  audio.activate(); await handlePermission(permission);
}
function finishWorkout() {
  if (!data.active) return;
  confirmAction("Finish this workout?", "Your sets, actual loads, and rep events will be saved. The active set will end and all timers, motion processing, and audio will stop.", "Finish workout", () => {
    tick(); stopSensor(); audio.stop(); recognition?.abort();
    const s = session(), set = currentSet(); set.finished = true; set.duration = data.active.elapsed;
    s.completedAt = new Date().toISOString(); exercise(s.exerciseId).load = set.load;
    data.active = null; save(); page = "history"; render(); showSession(s.id);
  });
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
  detector.clearCycle(); save(); updateLive(); notify(remove ? "Last rep removed." : "Correction added. Not an automatic detection; cadence is unknown.");
}
function showSession(id) {
  const s = data.sessions.find(s => s.id === id); if (!s) return;
  const e = exercise(s.exerciseId);
  const previous = data.sessions.filter(x => x.exerciseId === s.exerciseId && x.id !== s.id && x.completedAt && Date.parse(x.date) <= Date.parse(s.date)).flatMap(x => x.sets.map(set => set.load));
  const best = Math.max(0, ...s.sets.map(set => set.load));
  openDialog(escape(e?.name), `<div class="session-dialog"><p>${fullDate(s.date)} · ${s.sets.length} sets · ${s.sets.reduce((n, set) => n + set.reps.length, 0)} reps</p>${best > Math.max(0, ...previous) && previous.length ? `<div class="personal-best">${icon("spark")} New recorded load best: ${best} kg</div>` : ""}<p class="fine-print">${cadenceText(s.sets)} Browser timing is approximate, not a movement measurement.</p>${s.sets.map((set, index) => `<article class="set-history"><div class="section-heading"><h3>Set ${index + 1}</h3><button class="text-button" data-action="edit-set" data-session="${s.id}" data-id="${set.id}">Edit set ${icon("edit")}</button></div><p>${escape(recap(set))}</p><p class="fine-print">Active time ${time(set.duration)} · Planned rest ${set.rest}s · Recorded rest ${set.restTaken === undefined ? "unknown" : `~${Math.round(set.restTaken)}s`}${index > 0 && set.load !== s.sets[index - 1].load ? ` · Load ${set.load > s.sets[index - 1].load ? "increased" : "decreased"} from ${s.sets[index - 1].load} kg` : ""}</p><div class="rep-chips">${set.reps.map((rep, n) => `<span title="${rep.source === "correction" ? "Manual correction" : "Detected motion cycle"}">#${n + 1} <b>${rep.source === "correction" ? "corrected" : `~${(rep.duration / 1000).toFixed(1)}s`}</b><small>@ ~${time(rep.at)}</small></span>`).join("") || '<span>No reps recorded</span>'}</div></article>`).join("")}<p class="session-next">${s.sets.some(set => set.reps.length < set.target) ? "Next time: consider holding the load while you work toward your target." : s.sets.length ? "Targets reached. Consider a small load increase next time if it feels appropriate." : "No sets remain in this session."}</p></div>`);
}
function editSet(sessionId, setId) {
  const s = data.sessions.find(s => s.id === sessionId), set = s?.sets.find(x => x.id === setId);
  if (!set || data.active?.sessionId === sessionId) return notify("Finish the workout before editing saved sets.");
  openDialog("Correct this set", `<form id="edit-set-form"><div class="form-grid"><label class="field">Actual load (kg)<input name="load" type="number" min="0" max="1000" step="0.25" required value="${set.load}"></label><label class="field">Target reps<input name="target" type="number" min="1" max="100" step="1" required value="${set.target}"></label></div><p class="fine-print">Adjust approximate rep duration or remove a false detection. Rep numbering, summaries, and coach context are recalculated.</p><div class="rep-edit-list">${set.reps.map((r, n) => `<div><span>Rep ${n + 1}<small>${r.source === "motion" ? "Detected" : "Correction"} · ~${time(r.at)}</small></span><label>Seconds<input aria-label="Rep ${n + 1} duration in seconds" name="duration-${r.id}" type="number" min="0" max="86400" step="0.01" value="${r.duration / 1000}"></label><label class="remove-rep"><input name="remove-${r.id}" type="checkbox">Remove</label></div>`).join("")}</div><label class="field">Add missed reps (no measured cadence)<input name="add" type="number" min="0" max="100" step="1" value="0"></label><div class="dialog-actions"><button class="text-button danger-text" type="button" data-action="delete-set" data-session="${s.id}" data-id="${set.id}">Delete whole set</button><button class="button" type="submit">Save corrections</button></div></form>`, form => {
    const load = Number(form.get("load")), target = Number(form.get("target")), add = Number(form.get("add"));
    const edited = set.reps.filter(r => !form.has(`remove-${r.id}`)).map(r => ({ ...r, duration: Number(form.get(`duration-${r.id}`)) * 1000 }));
    if (!bounds(load, 0, 1000) || !bounds(target, 1, 100) || !Number.isInteger(target) || !bounds(add, 0, 100) || !Number.isInteger(add) || !edited.every(r => bounds(r.duration, 0, 86400000))) return notify("Check the corrected values.");
    for (let i = 0; i < add; i++) edited.push({ id: uid(), at: set.duration, duration: 0, source: "correction" });
    Object.assign(set, { load, target, reps: edited });
    refreshWorkingLoad(s.exerciseId); save(); render(); showSession(s.id);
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
  try { if (file.size > 20000000) throw new Error("Backup exceeds 20 MB."); incoming = validate(JSON.parse(await file.text())); }
  catch (error) { return notify(`Import rejected. ${error.message} Existing data is unchanged.`); }
  if (data.active) return notify("Finish the current workout before importing a backup.");
  openDialog("Preview your backup", `<p><strong>${incoming.exercises.length} exercises · ${incoming.sessions.length} sessions · ${incoming.sessions.flatMap(s => s.sets).length} sets · ${incoming.conversation.length} coach messages.</strong></p><form id="import-form"><label class="field">Import mode<select name="mode"><option value="merge" ${damaged ? "disabled" : ""}>Merge — keep current data; add incoming records</option><option value="replace" ${damaged ? "selected" : ""}>Replace — overwrite all current app data</option></select></label><p class="fine-print">Merge preserves current preferences and active state, keeps identical records, and copies changed records with new IDs. Incoming unfinished sessions become historical. Replace restores the full backup and pauses any active set. Download a backup before replacing.</p><label class="confirm-checkbox"><input name="confirm" type="checkbox" required>I understand the selected mode and confirm this import.</label><button class="button full-width" type="submit">Confirm import</button></form>`, form => {
    try {
      const next = form.get("mode") === "replace" ? structuredClone(incoming) : merge(data, incoming);
      if (next.active) { next.active.phase = next.active.phase === "tracking" ? "paused" : next.active.phase; next.active.blocked = true; }
      validate(next);
      localStorage.setItem(KEY, JSON.stringify(next));
      stopSensor(); audio.stop(); data = next; audio.settings = data.settings; damaged = false; storageError = null;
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
  if (page === "coach") render();
  try {
    const result = await coach.ask(message.trim(), snapshot);
    if (!result) { coachStatus = "Workout context changed. Stale response discarded; ask again for up-to-date advice."; }
    else {
      data.conversation.push({ role: "assistant", content: result.message, date: new Date().toISOString() });
      suggestions = result.suggestions; save(); coachStatus = "";
      if (data.active?.phase !== "paused") audio.cue("coach", result.message);
      if (page !== "coach") notify(result.message);
    }
  } catch (error) { coachStatus = error.message; notify(error.message); }
  if (page === "coach") render();
  if (pendingCoachMessage) { const queued = pendingCoachMessage; pendingCoachMessage = null; sendCoach(queued); }
}
async function enableModel() {
  confirmAction("Download the on-device coach?", "Download Qwen 2.5 0.5B (approximately 280 MB of weights, plus runtime and tokenizer files) from the model provider and public CDN. About 1 GB of GPU memory and WebGPU are required. Assets are cached in browser-managed storage, not localStorage. Inference stays local. Compatibility and actual size depend on your browser; a failed download never switches to a remote model.", "Download model", async () => {
    coachStatus = "Checking WebGPU and downloading local model…"; if (page === "coach") render();
    try {
      await coach.enable(progress => { coachStatus = progress.text; const el = document.querySelector("#coach-status"); if (el) el.textContent = coachStatus; });
      coachStatus = "Local coach is ready. Inference runs on this device.";
    } catch (error) { coachStatus = error.message; }
    if (page === "coach") render();
  });
}
function acceptSuggestion(index) {
  const s = suggestions[index]; if (!s) return;
  if (s.type === "plan") {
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
    case "resume-view": page = "live"; render(); break;
    case "add-exercise": editExercise(); break;
    case "edit-exercise": editExercise(id); break;
    case "setup": setup(id); break;
    case "plan-start": setup(data.plan[Number(button.dataset.index)].exerciseId, Number(button.dataset.index)); break;
    case "delete-exercise": {
      const e = exercise(id), count = data.sessions.filter(s => s.exerciseId === id).length;
      confirmAction(`Delete ${escape(e.name)}?`, `This removes the exercise, its settings and instructions, ${count} associated sessions with all their sets and reps, related planned items, and the coach conversation (which may reference this exercise). Other exercises and their sessions remain.`, "Delete exercise", () => {
        if (session()?.exerciseId === id) { stopSensor(); audio.stop(); data.active = null; }
        data.exercises = data.exercises.filter(e => e.id !== id); data.sessions = data.sessions.filter(s => s.exerciseId !== id);
        data.plan = data.plan.filter(i => i.exerciseId !== id); data.conversation = []; suggestions = [];
        save(); page = "exercises"; render();
      }); break;
    }
    case "pause": pause(); break;
    case "resume": await resume(); break;
    case "finish-set": finishSet(); break;
    case "next-set": await nextSet(); break;
    case "finish-workout": finishWorkout(); break;
    case "load-minus": changeLoad(data.active.load - data.active.increment); break;
    case "load-plus": changeLoad(data.active.load + data.active.increment); break;
    case "exact-load":
      openDialog("Set the exact load", `<form><label class="field">Load (kg)<input name="load" type="number" min="0" max="1000" step="0.25" required value="${data.active.load}"></label><button class="button full-width" type="submit">Apply load</button></form>`, form => { const value = Number(form.get("load")); if (!bounds(value, 0, 1000)) return; changeLoad(value); dialog.close(); }); break;
    case "undo-rep": correctRep(true); break;
    case "add-rep": correctRep(false); break;
    case "session": showSession(id); break;
    case "edit-set": editSet(button.dataset.session, id); break;
    case "delete-set": {
      const s = data.sessions.find(s => s.id === button.dataset.session);
      confirmAction("Delete this whole set?", "This permanently removes this set, its load, and all its rep events. Other sets remain. Summaries and coach context will be recalculated.", "Delete set", () => { s.sets = s.sets.filter(set => set.id !== id); refreshWorkingLoad(s.exerciseId); save(); render(); showSession(s.id); }); break;
    }
    case "clear-filters": historyExercise = ""; historyDate = ""; render(); break;
    case "mute": data.settings.muted = !data.settings.muted; if (data.settings.muted) audio.stop(); else if (data.active?.phase !== "paused") await audio.activate(); save(); render(); break;
    case "test-audio": if (data.active?.phase === "paused") return notify("Resume your workout before playing audio.");
      if (await audio.activate()) { audio.cue("start", "Ready when you are."); notify(data.settings.muted ? "Audio is muted. Unmute to hear cues." : "Audio enabled."); } else notify("Audio unavailable. Visual controls still work."); break;
    case "export": exportData(); break;
    case "export-original": exportData(true); break;
    case "delete-all":
      confirmAction("Delete all local app data?", "Export a backup first. This removes every exercise, workout, rep, preference, plan, and coach message on this device. Downloaded model assets are separate; remove them with the model control.", "Delete all local data", () => {
        try { localStorage.removeItem(KEY); } catch { return notify("Unable to delete local data: storage access is blocked."); }
        stopSensor(); audio.stop(); recognition?.abort(); data = defaults(); data.exercises = []; audio.settings = data.settings; damaged = false; storageError = null; suggestions = []; coach.invalidate(); page = "home"; save(); render(); notify("All user-created app data removed.");
      }); break;
    case "clear-conversation": confirmAction("Clear coach conversation?", "All locally saved coach messages will be removed. Exercises and workouts remain.", "Clear conversation", () => { data.conversation = []; suggestions = []; save(); render(); }); break;
    case "enable-model": enableModel(); break;
    case "clear-model": confirmAction("Remove the downloaded model?", "This unloads the local coach and removes its browser-managed model assets. Workouts and conversations remain. The runtime CDN is contacted to load the cache-removal helper; no workout data is sent.", "Remove model", async () => {
      try { await coach.clear(); coachStatus = "Downloaded model removed."; notify(coachStatus); } catch (error) { notify(`Could not confirm model removal: ${error.message}`); } render();
    }); break;
    case "accept-suggestion": acceptSuggestion(Number(button.dataset.index)); break;
    case "dictate": dictate(); break;
    case "live-coach": openDialog("In your corner", `<p>${coach.engine ? "Ask a question. Rep tracking continues while your coach thinks." : "AI coaching is not enabled. You can write a message locally and enable the optional model from Coach."}</p><form id="live-coach-form"><label class="field">Message<textarea id="live-coach-message" name="message" required maxlength="2000"></textarea></label><div class="dialog-actions"><button class="icon-button" type="button" data-action="dictate" aria-label="Dictate message">${icon("mic")}</button><button class="button" type="submit">${coach.engine ? "Ask coach" : "Save message locally"}</button></div></form>`, form => {
      const message = String(form.get("message")); dialog.close();
      if (coach.engine) sendCoach(message);
      else { data.conversation.push({ role: "user", content: message, date: new Date().toISOString() }); save(); notify("Message saved locally. No inference or upload occurred."); }
    }); break;
    case "persist-storage": try { notify(await navigator.storage?.persist?.() ? "Persistent storage granted. Still keep backups." : "Persistent storage was not granted. Keep regular backups."); } catch { notify("Persistent storage unavailable. Keep regular backups."); } break;
    case "install": if (installPrompt) { await installPrompt.prompt(); installPrompt = null; } else notify("Chrome: browser menu → Install app. Safari: Share → Add to Home Screen."); break;
  }
});
document.addEventListener("change", event => {
  if (event.target.id === "history-exercise") { historyExercise = event.target.value; render(); }
  if (event.target.id === "history-date") { historyDate = event.target.value; render(); }
  if (event.target.id === "import-file") {
    const file = event.target.files[0];
    event.target.value = "";
    importFile(file);
  }
});
document.addEventListener("submit", event => {
  if (event.target.id === "settings-form") {
    event.preventDefault(); const form = new FormData(event.target), p = data.settings;
    for (const k of ["muted", "tones", "speech", "background"]) p[k] = form.has(k);
    p.volume = Number(form.get("volume")); p.goals = String(form.get("goals")); p.instructions = String(form.get("instructions"));
    for (const k of ["start", "set", "rest", "target", "coach"]) p.events[k] = form.has(`event-${k}`);
    if (p.muted || data.active?.phase === "paused") audio.stop(); else audio.sync();
    if (save()) notify("Preferences saved."); render();
  }
  if (event.target.id === "coach-form") { event.preventDefault(); const message = new FormData(event.target).get("message"); event.target.reset(); sendCoach(String(message)); }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (data.active?.phase === "tracking") pause();
    else if (data.active?.phase === "rest") { tick(); data.active.phase = "ready"; data.active.restRemaining = 0; save(); render(); }
    audio.stop(); recognition?.abort();
  }
});
window.addEventListener("pagehide", () => { if (data.active?.phase === "tracking") pause(); save(); audio.stop(); });
window.addEventListener("beforeinstallprompt", event => { event.preventDefault(); installPrompt = event; });
window.addEventListener("storage", event => {
  if (event.key !== KEY) return;
  stopSensor(); audio.stop(); coach.invalidate();
  const latest = load(); data = latest.data; damaged = latest.damaged; storageError = latest.error;
  savedRaw = latest.raw;
  audio.settings = data.settings; page = data.active ? "live" : page; render(); notify("Data changed in another window. Any active workout is paused here.");
});
setInterval(tick, 100);
setInterval(() => { if (data.active && !damaged) save(false); }, 3000);
if (!storageError) save(false);
render();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => notify("Offline setup failed. Online workout tracking still works."));
