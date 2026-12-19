import { BASE_EXERCISES, canonicalName } from "./catalog.js";

export const KEY = "gym-bro-v1";
export const uid = () => crypto.randomUUID();
export const bounds = (value, min, max) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
export function defaults() {
  return {
    version: 1,
    catalogVersion: 2, exercises: structuredClone(BASE_EXERCISES),
    sessions: [], active: null, conversation: [], plan: [],
    settings: { muted: false, volume: 0.6, tones: true, speech: true, background: false, mode: "auto", inactivity: 3, sensitivity: 1.25, voice: false, spokenVoice: "", coachAutoLoad: true,
      events: { start: true, set: true, rest: true, target: true, coach: true }, instructions: "", goals: "Build strength and train consistently." }
  };
}
export function migrate(data) {
  for (const e of data.exercises) {
    const base = BASE_EXERCISES.find(b => canonicalName(b.name) === canonicalName(e.name));
    e.group ??= base?.group || "Custom";
    e.sets ??= 5;
    e.assisted ??= base?.assisted || false;
  }
  if (!data.catalogVersion || data.catalogVersion < 2) {
    for (const base of BASE_EXERCISES) {
      if (!data.exercises.some(e => canonicalName(e.name) === canonicalName(base.name))) {
        data.exercises.push({ ...base, id: data.exercises.some(e => e.id === base.id) ? uid() : base.id });
      }
    }
    data.catalogVersion = 2;
  }
  for (const [key, value] of Object.entries(defaults().settings)) data.settings[key] ??= value;
  if (data.active) {
    data.active.mode ??= "auto";
    data.active.manualPhase = "up";
    data.active.idleMs = 0;
    data.active.plannedSets ??= data.sessions.find(s => s.id === data.active.sessionId)?.targetSets || 5;
  }
  return data;
}
function assert(ok, message) { if (!ok) throw new Error(message); }
function text(value, max = 20000) { return typeof value === "string" && value.length <= max; }
function safeId(value) { return typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value); }
function ids(items) { return new Set(items.map(x => x.id)).size === items.length; }
export function validate(data) {
  assert(data && data.version === 1, "Unsupported or incomplete backup.");
  assert(Array.isArray(data.exercises) && data.exercises.length <= 500 && ids(data.exercises), "Invalid exercise library.");
  for (const e of data.exercises) {
    assert(safeId(e.id) && text(e.name, 100) && e.name.trim() && text(e.instructions), "Invalid exercise.");
    assert(bounds(e.load, 0, 1000) && bounds(e.increment, 0.25, 100) && Number.isInteger(e.target) && bounds(e.target, 1, 100) && bounds(e.rest, 0, 1800), "Exercise values are outside supported bounds.");
    assert(e.group === undefined || text(e.group, 100), "Invalid exercise group.");
    assert(e.sets === undefined || (Number.isInteger(e.sets) && bounds(e.sets, 1, 20)), "Invalid target sets.");
    assert(e.assisted === undefined || typeof e.assisted === "boolean", "Invalid assistance setting.");
  }
  assert(Array.isArray(data.sessions) && data.sessions.length <= 10000 && ids(data.sessions), "Invalid sessions.");
  const exerciseIds = new Set(data.exercises.map(e => e.id));
  assert(Array.isArray(data.plan) && data.plan.length <= 20 && data.plan.every(i => exerciseIds.has(i.exerciseId) && Number.isInteger(i.sets) && bounds(i.sets, 1, 20) && Number.isInteger(i.target) && bounds(i.target, 1, 100) && bounds(i.load, 0, 1000) && bounds(i.rest, 0, 1800)), "Invalid workout plan.");
  const allSetIds = new Set();
  const allRepIds = new Set();
  for (const s of data.sessions) {
    assert(safeId(s.id) && exerciseIds.has(s.exerciseId) && text(s.date, 100) && Number.isFinite(Date.parse(s.date)) && Array.isArray(s.sets), "Invalid session association.");
    assert(s.completedAt === null || (text(s.completedAt, 100) && Number.isFinite(Date.parse(s.completedAt))), "Invalid completion date.");
    assert(s.targetSets === undefined || (Number.isInteger(s.targetSets) && bounds(s.targetSets, 1, 20)), "Invalid session target.");
    assert(s.difficulty === undefined || (Number.isInteger(s.difficulty) && bounds(s.difficulty, 1, 10)), "Invalid workout difficulty.");
    if (s.nextExercise !== undefined) {
      const next = s.nextExercise;
      assert(next && ["pending", "ready", "unavailable"].includes(next.status) && text(next.message, 3000) && next.message.trim(), "Invalid next exercise recommendation.");
      assert(next.exerciseId === undefined || safeId(next.exerciseId), "Invalid recommended exercise.");
      assert(next.response === undefined || ["accepted", "declined"].includes(next.response), "Invalid next exercise response.");
    }
    for (const set of s.sets) {
      assert(safeId(set.id) && !allSetIds.has(set.id), "Duplicate or invalid set.");
      allSetIds.add(set.id);
      assert(Number.isInteger(set.target) && bounds(set.target, 1, 100) && bounds(set.load, 0, 1000) && bounds(set.duration, 0, 86400000) && bounds(set.rest, 0, 1800) && Array.isArray(set.reps) && set.reps.length <= 1000 && typeof set.finished === "boolean", "Invalid set data.");
      assert(set.restTaken === undefined || bounds(set.restTaken, 0, 86400), "Invalid recorded rest.");
      let previous = -1;
      for (const rep of set.reps) {
        assert(safeId(rep.id) && !allRepIds.has(rep.id) && bounds(rep.at, 0, 86400000) && rep.at >= previous && bounds(rep.duration, 0, 86400000) && ["motion", "manual", "correction"].includes(rep.source), "Invalid rep events.");
        assert(rep.at <= set.duration, "Rep timestamp exceeds set duration.");
        allRepIds.add(rep.id); previous = rep.at;
      }
      if (set.coach !== undefined && set.coach !== null) {
        const c = set.coach;
        assert(["pending", "ready", "unavailable"].includes(c.status) && text(c.message) && Array.isArray(c.suggestions), "Invalid set coaching.");
        for (const suggestion of c.suggestions) {
          assert(safeId(suggestion.id) && ["load", "target", "rest", "sets"].includes(suggestion.type) && exerciseIds.has(suggestion.exerciseId)
            && bounds(suggestion.value, 0, suggestion.type === "rest" ? 1800 : suggestion.type === "load" ? 1000 : suggestion.type === "sets" ? 20 : 100)
            && text(suggestion.reason, 1000) && ["pending", "accepted", "denied"].includes(suggestion.state), "Invalid coach suggestion.");
          assert(!["target", "sets"].includes(suggestion.type) || (Number.isInteger(suggestion.value) && suggestion.value >= 1), "Invalid coach target.");
          assert(suggestion.userResponse === undefined || text(suggestion.userResponse, 1000), "Invalid coach decision.");
          assert(suggestion.decidedAt === undefined || Number.isFinite(Date.parse(suggestion.decidedAt)), "Invalid decision date.");
        }
      }
    }
  }
  const p = data.settings;
  assert(p && bounds(p.volume, 0, 1) && text(p.instructions) && text(p.goals), "Invalid preferences.");
  assert(p.spokenVoice === undefined || text(p.spokenVoice, 2000), "Invalid spoken voice.");
  assert(p.sensitivity === undefined || bounds(p.sensitivity, 0.75, 2), "Invalid rep sensitivity.");
  for (const k of ["muted", "tones", "speech", "background"]) assert(typeof p[k] === "boolean", "Invalid audio preferences.");
  for (const k of ["start", "set", "rest", "target", "coach"]) assert(typeof p.events?.[k] === "boolean", "Invalid cue preferences.");
  assert(p.mode === undefined || ["auto", "manual"].includes(p.mode), "Invalid input mode.");
  assert(p.inactivity === undefined || bounds(p.inactivity, 0, 30), "Invalid inactivity timeout.");
  for (const k of ["voice", "coachAutoLoad"]) assert(p[k] === undefined || typeof p[k] === "boolean", "Invalid automatic preferences.");
  assert(Array.isArray(data.conversation) && data.conversation.length <= 2000 && data.conversation.every(m => ["user", "assistant"].includes(m.role) && text(m.content) && Number.isFinite(Date.parse(m.date))), "Invalid coach conversation.");
  if (data.active !== null) {
    const a = data.active, session = data.sessions.find(s => s.id === a.sessionId);
    assert(session && !session.completedAt && ["tracking", "paused", "rest", "ready"].includes(a.phase), "Invalid active session.");
    assert(bounds(a.elapsed, 0, 86400000) && bounds(a.restRemaining, 0, 1800) && bounds(a.load, 0, 1000) && bounds(a.increment, 0.25, 100) && bounds(a.rest, 0, 1800) && Number.isInteger(a.target) && bounds(a.target, 1, 100), "Invalid active workout.");
    assert(Number.isInteger(a.setIndex) && a.setIndex >= 0 && a.setIndex < session.sets.length, "Invalid active set.");
    assert(["tracking", "paused", "rest", "ready"].includes(a.resumePhase) && typeof a.blocked === "boolean", "Invalid recovery state.");
    assert(a.plannedSets === undefined || (Number.isInteger(a.plannedSets) && bounds(a.plannedSets, 1, 20)), "Invalid planned set count.");
    assert(a.mode === undefined || ["auto", "manual"].includes(a.mode), "Invalid active input mode.");
    assert(a.manualPhase === undefined || ["up", "down"].includes(a.manualPhase), "Invalid manual stroke.");
    assert(a.idleMs === undefined || bounds(a.idleMs, 0, 86400000), "Invalid inactivity timer.");
    assert(a.orientationStop === undefined || typeof a.orientationStop === "boolean", "Invalid orientation recovery state.");
  }
  return data;
}
export function load() {
  let raw;
  try { raw = localStorage.getItem(KEY); }
  catch { return { data: defaults(), error: "Saved data cannot be accessed. Existing records have not been replaced. Restore storage access and reload, or explicitly reset/import in Settings.", damaged: true }; }
  if (!raw) return { data: defaults(), error: null, damaged: false };
  try {
    const data = migrate(validate(JSON.parse(raw)));
    if (data.active) {
      if (["tracking", "rest", "ready"].includes(data.active.phase)) {
        data.active.resumePhase = data.active.phase;
        data.active.phase = "paused";
      }
      data.active.blocked = true;
    }
    return { data, error: null, damaged: false };
  } catch {
    return { data: defaults(), error: "Saved data could not be read. It has been preserved. Export the original file before replacing it.", damaged: true, raw };
  }
}
export function merge(current, incoming) {
  const out = structuredClone(current);
  const exerciseMap = new Map();
  for (const e of incoming.exercises) {
    const existing = out.exercises.find(x => x.id === e.id);
    if (existing && JSON.stringify(existing) === JSON.stringify(e)) { exerciseMap.set(e.id, e.id); continue; }
    const id = existing ? uid() : e.id;
    out.exercises.push({ ...e, id }); exerciseMap.set(e.id, id);
  }
  for (const s of incoming.sessions) {
    const existing = out.sessions.find(x => x.id === s.id);
    if (existing && JSON.stringify(existing) === JSON.stringify(s) && exerciseMap.get(s.exerciseId) === s.exerciseId) continue;
    out.sessions.push({ ...s, id: uid(), exerciseId: exerciseMap.get(s.exerciseId), completedAt: s.completedAt || s.date,
      sets: s.sets.map(set => ({ ...set, id: uid(), finished: true,
        coach: set.coach ? { ...set.coach, suggestions: set.coach.suggestions.map(x => ({ ...x, id: uid(), exerciseId: exerciseMap.get(x.exerciseId) })) } : undefined,
        reps: set.reps.map(r => ({ ...r, id: uid() })) })) });
  }
  for (const m of incoming.conversation) if (!out.conversation.some(x => x.date === m.date && x.content === m.content && x.role === m.role)) out.conversation.push(m);
  out.plan.push(...incoming.plan.map(i => ({ ...i, exerciseId: exerciseMap.get(i.exerciseId) })));
  return migrate(validate(out));
}
export function recap(set) {
  const count = set.reps.length;
  const durations = set.reps.filter(r => r.source === "motion" && r.duration > 0).map(r => r.duration);
  const cadence = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length / 1000 : null;
  return `${count}/${set.target} reps at ${set.load} kg. ${count >= set.target ? "Target reached." : `${set.target - count} reps short of target.`}${cadence ? ` Approx. ${cadence.toFixed(1)}s per detected rep.` : ""}`;
}
