import { BASE_EXERCISES, canonicalName } from "./catalog";
import type {
  AppData,
  ImportReport,
  LoadResult,
  Position,
  Proposal,
  Rep,
  Settings,
  WorkoutSession,
  WorkoutSet,
} from "./model";
import { parseData } from "./validation";
import { migrateGymSessions } from "./sessions";
import { localDate, uid } from "./time";
export { localDate, uid } from "./time";

export const KEY = "gym-bro-v1";
export const bounds = (value: unknown, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
export function makeSet(values: Pick<WorkoutSet, "target" | "load" | "rest">): WorkoutSet {
  return {
    id: uid(),
    target: values.target,
    load: values.load,
    rest: values.rest,
    restTaken: 0,
    reps: [],
    duration: 0,
    finished: false,
  };
}
export function chronological(sessions: WorkoutSession[]): WorkoutSession[] {
  return [...sessions].sort(
    (a, b) =>
      (a.trainingDate || localDate(a.date)).localeCompare(b.trainingDate || localDate(b.date)) ||
      Date.parse(a.date) - Date.parse(b.date),
  );
}
export function recoverActive(data: AppData): AppData {
  const a = data.active;
  if (!a) return data;
  const s = data.sessions.find((s) => s.id === a.sessionId);
  if (!s) throw new Error("Invalid active session.");
  if (!s.sets[a.setIndex]) s.sets.push(makeSet(a));
  const set = s.sets[a.setIndex];
  if (!set) throw new Error("Invalid active set.");
  set.finished = true;
  a.phase = "rest";
  a.restPaused = true;
  a.blocked = true;
  a.manualPhase = "up";
  return data;
}
export function snapshot(data: AppData): AppData {
  const out = structuredClone(data);
  for (const s of out.sessions) {
    if (s.nextExercise)
      for (const key of ["exerciseId", "response", "setup"] as const)
        if (s.nextExercise[key] === undefined) delete s.nextExercise[key];
    if (s.id === out.active?.sessionId) {
      const current = s.sets[out.active.setIndex];
      s.sets = s.sets.filter((set) => set.reps.length);
      out.active.setIndex = current?.reps.length
        ? s.sets.findIndex((set) => set.id === current.id)
        : s.sets.length;
    } else s.sets = s.sets.filter((set) => set.reps.length);
  }
  out.sessions = chronological(
    out.sessions.filter((s) => s.id === out.active?.sessionId || s.sets.length),
  );
  return out;
}
export function defaults(): AppData {
  return {
    version: 1,
    catalogVersion: 2,
    exercises: structuredClone(BASE_EXERCISES).map((e) => ({
      ...e,
      archived: false,
      notes: "",
      positions: [{ id: "seat", label: "Seat", value: "" }],
    })),
    sessions: [],
    gymSessions: [],
    templates: [],
    active: null,
    conversation: [],
    plan: [],
    planSession: null,
    settings: {
      muted: false,
      volume: 0.6,
      tones: true,
      speech: true,
      background: false,
      mode: "auto",
      inactivity: 3,
      sensitivity: 1.25,
      voice: false,
      spokenVoice: "",
      coachAutoLoad: true,
      events: { start: true, set: true, rest: true, target: true, coach: true },
      instructions: "",
      goals: "Build strength and train consistently.",
    },
  };
}
export function migrate(data: AppData): AppData {
  for (const e of data.exercises) {
    const base = BASE_EXERCISES.find((b) => canonicalName(b.name) === canonicalName(e.name));
    e.group ??= base?.group || "Custom";
    e.sets ??= 5;
    e.assisted ??= base?.assisted || false;
    e.archived ??= false;
    e.notes ??= "";
    e.positions ??= [{ id: "seat", label: "Seat", value: "" }];
  }
  if (!data.catalogVersion || data.catalogVersion < 2) {
    for (const base of BASE_EXERCISES) {
      if (!data.exercises.some((e) => canonicalName(e.name) === canonicalName(base.name))) {
        data.exercises.push({
          ...base,
          id: data.exercises.some((e) => e.id === base.id) ? uid() : base.id,
        });
      }
    }
    data.catalogVersion = 2;
  }
  const preferences = defaults().settings;
  for (const key of Object.keys(preferences) as (keyof Settings)[]) {
    if (data.settings[key] === undefined) Object.assign(data.settings, { [key]: preferences[key] });
  }
  for (const s of data.sessions) {
    s.trainingDate ??= localDate(s.date);
    const activeIndex = s.id === data.active?.sessionId ? data.active.setIndex : -1;
    const sets: WorkoutSet[] = [];
    s.sets.forEach((set, index) => {
      const groups: { load: number; reps: Rep[] }[] = [];
      for (const rep of set.reps) {
        const load = rep.load ?? set.load;
        if (!groups.length || groups.at(-1)?.load !== load) groups.push({ load, reps: [] });
        const { load: _legacyLoad, ...record } = rep;
        groups.at(-1)!.reps.push({ ...record, positions: rep.positions || [] });
      }
      if (!groups.length) groups.push({ load: set.load, reps: [] });
      let offset = 0;
      groups.forEach((group, n) => {
        const end = n === groups.length - 1 ? set.duration : group.reps.at(-1)!.at;
        const record = {
          ...set,
          id: n ? uid() : set.id,
          load: group.load,
          duration: Math.max(0, end - offset),
          reps: group.reps.map((r) => ({ ...r, at: r.at - offset })),
          finished: n < groups.length - 1 || set.finished,
        };
        if (groups.length > 1) {
          // Advice about the old mixed-load set no longer describes these sets.
          delete record.coach;
          if (n < groups.length - 1) {
            record.restTaken = 0;
            delete record.effort;
          }
        }
        sets.push(record);
        offset = end;
      });
      if (index === activeIndex && data.active) {
        data.active.setIndex = sets.length - 1;
        data.active.elapsed = sets.at(-1)!.duration;
      }
    });
    s.sets = sets;
    if (s.id !== data.active?.sessionId) s.sets = s.sets.filter((set) => set.reps.length);
  }
  const emptySessions = data.sessions.filter(
    (s) => s.id !== data.active?.sessionId && !s.sets.length,
  );
  data.sessions = chronological(
    data.sessions.filter((s) => s.id === data.active?.sessionId || s.sets.length),
  );
  data.planSession ??= data.plan.length ? { id: uid(), completedAt: null } : null;
  for (const item of data.plan) {
    item.id ??= uid();
    item.state ??= "pending";
    if (
      item.state === "completed" &&
      emptySessions.some(
        (s) =>
          s.planId === data.planSession?.id &&
          s.planItemId === item.id &&
          s.exerciseId === item.exerciseId,
      ) &&
      !data.sessions.some(
        (s) =>
          s.completedAt &&
          s.sets.length &&
          s.planId === data.planSession?.id &&
          s.planItemId === item.id,
      )
    ) {
      item.state = data.planSession?.completedAt ? "skipped" : "pending";
    }
    if (
      item.state === "active" &&
      !data.sessions.some(
        (s) =>
          s.id === data.active?.sessionId &&
          s.planId === data.planSession?.id &&
          s.planItemId === item.id,
      )
    ) {
      item.state = data.sessions.some(
        (s) =>
          s.completedAt &&
          s.sets.length &&
          s.planId === data.planSession?.id &&
          s.planItemId === item.id,
      )
        ? "completed"
        : "pending";
    }
  }
  if (data.active) {
    const active = data.active;
    data.active.mode ??= "auto";
    data.active.manualPhase = "up";
    data.active.idleMs = 0;
    data.active.plannedSets ??=
      data.sessions.find((s) => s.id === active.sessionId)?.targetSets || 5;
    data.active.positions ??= structuredClone(
      data.exercises.find(
        (e) => e.id === data.sessions.find((s) => s.id === active.sessionId)?.exerciseId,
      )?.positions || [],
    );
    data.active.restPaused ??= false;
    if (["paused", "ready"].includes(data.active.phase)) recoverActive(data);
  }
  migrateGymSessions(data);
  return data;
}
function assert(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
function text(value: unknown, max = 20000): value is string {
  return typeof value === "string" && value.length <= max;
}
function safeId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
}
function ids(items: { id?: string }[]) {
  return new Set(items.map((x) => x.id)).size === items.length;
}
function positions(value: Position[]) {
  return (
    Array.isArray(value) &&
    value.length <= 20 &&
    ids(value) &&
    value.every((p) => safeId(p.id) && text(p.label, 60) && p.label.trim() && text(p.value, 100))
  );
}
export function validate(value: unknown): AppData {
  const data = parseData(value);
  assert(data && data.version === 1, "Unsupported or incomplete backup.");
  assert(
    Array.isArray(data.exercises) && data.exercises.length <= 500 && ids(data.exercises),
    "Invalid exercise library.",
  );
  for (const e of data.exercises) {
    assert(
      safeId(e.id) && text(e.name, 100) && e.name.trim() && text(e.instructions),
      "Invalid exercise.",
    );
    assert(
      bounds(e.load, 0, 1000) &&
        bounds(e.increment, 0.25, 100) &&
        Number.isInteger(e.target) &&
        bounds(e.target, 1, 100) &&
        bounds(e.rest, 0, 1800),
      "Exercise values are outside supported bounds.",
    );
    assert(e.group === undefined || text(e.group, 100), "Invalid exercise group.");
    assert(
      e.sets === undefined || (Number.isInteger(e.sets) && bounds(e.sets, 1, 20)),
      "Invalid target sets.",
    );
    assert(
      e.assisted === undefined || typeof e.assisted === "boolean",
      "Invalid assistance setting.",
    );
    assert(e.archived === undefined || typeof e.archived === "boolean", "Invalid archive setting.");
    assert(e.notes === undefined || text(e.notes), "Invalid machine notes.");
    assert(e.positions === undefined || positions(e.positions), "Invalid machine positions.");
  }
  assert(
    Array.isArray(data.sessions) && data.sessions.length <= 10000 && ids(data.sessions),
    "Invalid sessions.",
  );
  const exerciseIds = new Set(data.exercises.map((e) => e.id));
  assert(ids(data.gymSessions) && ids(data.templates), "Duplicate session or template identity.");
  assert(
    data.templates.every((template) =>
      template.exercises.every((item) => item.state === "pending" || item.state === "skipped"),
    ),
    "Invalid template exercise state.",
  );
  assert(
    data.gymSessions.filter((gym) => gym.state === "active").length <= 1,
    "Only one gym session may be active.",
  );
  for (const record of [...data.gymSessions, ...data.templates])
    assert(
      record.exercises.every((item) => exerciseIds.has(item.exerciseId)),
      "Invalid session exercise association.",
    );
  for (const gym of data.gymSessions)
    assert(
      (gym.state === "completed" || gym.state === "skipped") === (gym.completedAt !== null) &&
        (gym.state !== "active" || gym.startedAt !== null),
      "Invalid gym session state.",
    );
  assert(
    Array.isArray(data.plan) &&
      data.plan.length <= 20 &&
      data.plan.every(
        (i) =>
          exerciseIds.has(i.exerciseId) &&
          Number.isInteger(i.sets) &&
          bounds(i.sets, 1, 20) &&
          Number.isInteger(i.target) &&
          bounds(i.target, 1, 100) &&
          bounds(i.load, 0, 1000) &&
          bounds(i.rest, 0, 1800),
      ),
    "Invalid workout plan.",
  );
  assert(
    ids(data.plan.filter((i) => i.id !== undefined)) &&
      data.plan.every(
        (i) =>
          (i.id === undefined || safeId(i.id)) &&
          (i.state === undefined ||
            ["pending", "active", "completed", "skipped"].includes(i.state)),
      ),
    "Invalid planned exercise state.",
  );
  assert(
    data.planSession == null ||
      (safeId(data.planSession.id) &&
        (data.planSession.proposalId === undefined || safeId(data.planSession.proposalId)) &&
        (data.planSession.completedAt === null ||
          Number.isFinite(Date.parse(data.planSession.completedAt)))),
    "Invalid accepted plan identity.",
  );
  const allSetIds = new Set<string>();
  const allRepIds = new Set<string>();
  for (const s of data.sessions) {
    if (s.gymSessionId !== undefined || s.gymExerciseId !== undefined) {
      const gym = data.gymSessions.find((gym) => gym.id === s.gymSessionId);
      assert(
        gym?.exercises.some(
          (item) => item.id === s.gymExerciseId && item.exerciseId === s.exerciseId,
        ),
        "Invalid gym session workout association.",
      );
    }
    assert(
      safeId(s.id) &&
        exerciseIds.has(s.exerciseId) &&
        text(s.date, 100) &&
        Number.isFinite(Date.parse(s.date)) &&
        Array.isArray(s.sets),
      "Invalid session association.",
    );
    assert(
      s.completedAt === null ||
        (text(s.completedAt, 100) && Number.isFinite(Date.parse(s.completedAt))),
      "Invalid completion date.",
    );
    assert(
      s.targetSets === undefined || (Number.isInteger(s.targetSets) && bounds(s.targetSets, 1, 20)),
      "Invalid session target.",
    );
    assert(
      (s.planId === undefined && s.planItemId === undefined) ||
        (safeId(s.planId) && safeId(s.planItemId)),
      "Invalid exercise plan association.",
    );
    assert(
      s.trainingDate === undefined ||
        (text(s.trainingDate, 10) &&
          /^\d{4}-\d{2}-\d{2}$/.test(s.trainingDate) &&
          Number.isFinite(Date.parse(s.trainingDate)) &&
          new Date(s.trainingDate).toISOString().slice(0, 10) === s.trainingDate),
      "Invalid training date.",
    );
    assert(
      s.difficulty === undefined || (Number.isInteger(s.difficulty) && bounds(s.difficulty, 1, 10)),
      "Invalid workout difficulty.",
    );
    if (s.nextExercise !== undefined) {
      const next = s.nextExercise;
      assert(
        next &&
          ["pending", "ready", "unavailable"].includes(next.status) &&
          text(next.message, 3000) &&
          next.message.trim(),
        "Invalid next exercise recommendation.",
      );
      assert(
        next.exerciseId === undefined || safeId(next.exerciseId),
        "Invalid recommended exercise.",
      );
      assert(
        next.response === undefined || ["accepted", "declined"].includes(next.response),
        "Invalid next exercise response.",
      );
      assert(next.planId == null || safeId(next.planId), "Invalid recommendation plan.");
      assert(
        next.planCompletedAt == null || Number.isFinite(Date.parse(next.planCompletedAt)),
        "Invalid recommendation plan completion.",
      );
      assert(
        next.setup === undefined ||
          (Number.isInteger(next.setup.sets) &&
            bounds(next.setup.sets, 1, 20) &&
            Number.isInteger(next.setup.target) &&
            bounds(next.setup.target, 1, 100) &&
            bounds(next.setup.load, 0, 1000) &&
            bounds(next.setup.rest, 0, 1800)),
        "Invalid recommended setup.",
      );
    }
    for (const set of s.sets) {
      assert(safeId(set.id) && !allSetIds.has(set.id), "Duplicate or invalid set.");
      allSetIds.add(set.id);
      assert(
        Number.isInteger(set.target) &&
          bounds(set.target, 1, 100) &&
          bounds(set.load, 0, 1000) &&
          bounds(set.duration, 0, 86400000) &&
          bounds(set.rest, 0, 1800) &&
          Array.isArray(set.reps) &&
          set.reps.length <= 1000 &&
          typeof set.finished === "boolean",
        "Invalid set data.",
      );
      assert(
        set.restTaken === undefined || bounds(set.restTaken, 0, 86400),
        "Invalid recorded rest.",
      );
      assert(
        set.effort === undefined || (Number.isInteger(set.effort) && bounds(set.effort, 1, 10)),
        "Invalid set effort.",
      );
      let previous = -1;
      for (const rep of set.reps) {
        assert(
          safeId(rep.id) &&
            !allRepIds.has(rep.id) &&
            bounds(rep.at, 0, 86400000) &&
            rep.at >= previous &&
            bounds(rep.duration, 0, 86400000) &&
            ["motion", "manual", "correction"].includes(rep.source),
          "Invalid rep events.",
        );
        assert(rep.at <= set.duration, "Rep timestamp exceeds set duration.");
        assert(rep.load === undefined || bounds(rep.load, 0, 1000), "Invalid rep load.");
        assert(rep.positions === undefined || positions(rep.positions), "Invalid rep positions.");
        allRepIds.add(rep.id);
        previous = rep.at;
      }
      if (set.coach !== undefined && set.coach !== null) {
        const c = set.coach;
        assert(
          ["pending", "ready", "unavailable"].includes(c.status) &&
            text(c.message) &&
            Array.isArray(c.suggestions),
          "Invalid set coaching.",
        );
        for (const suggestion of c.suggestions) {
          assert(
            suggestion.type !== "plan" && suggestion.type !== "exercise",
            "Invalid coach suggestion.",
          );
          assert(
            safeId(suggestion.id) &&
              ["load", "target", "rest", "sets"].includes(suggestion.type) &&
              exerciseIds.has(suggestion.exerciseId) &&
              bounds(
                suggestion.value,
                0,
                suggestion.type === "rest"
                  ? 1800
                  : suggestion.type === "load"
                    ? 1000
                    : suggestion.type === "sets"
                      ? 20
                      : 100,
              ) &&
              text(suggestion.reason, 1000) &&
              ["pending", "accepted", "denied"].includes(suggestion.state),
            "Invalid coach suggestion.",
          );
          assert(
            !["target", "sets"].includes(suggestion.type) ||
              (Number.isInteger(suggestion.value) && suggestion.value >= 1),
            "Invalid coach target.",
          );
          assert(
            suggestion.userResponse === undefined || text(suggestion.userResponse, 1000),
            "Invalid coach decision.",
          );
          assert(
            suggestion.decidedAt === undefined || Number.isFinite(Date.parse(suggestion.decidedAt)),
            "Invalid decision date.",
          );
        }
      }
    }
  }
  const p = data.settings;
  assert(
    p && bounds(p.volume, 0, 1) && text(p.instructions) && text(p.goals),
    "Invalid preferences.",
  );
  assert(p.spokenVoice === undefined || text(p.spokenVoice, 2000), "Invalid spoken voice.");
  assert(p.sensitivity === undefined || bounds(p.sensitivity, 0.75, 2), "Invalid rep sensitivity.");
  for (const k of ["muted", "tones", "speech", "background"] as const)
    assert(typeof p[k] === "boolean", "Invalid audio preferences.");
  for (const k of ["start", "set", "rest", "target", "coach"] as const)
    assert(typeof p.events?.[k] === "boolean", "Invalid cue preferences.");
  assert(p.mode === undefined || ["auto", "manual"].includes(p.mode), "Invalid input mode.");
  assert(p.inactivity === undefined || bounds(p.inactivity, 0, 30), "Invalid inactivity timeout.");
  for (const k of ["voice", "coachAutoLoad"] as const)
    assert(p[k] === undefined || typeof p[k] === "boolean", "Invalid automatic preferences.");
  assert(
    p.lastBackupAt === undefined ||
      (text(p.lastBackupAt, 100) && Number.isFinite(Date.parse(p.lastBackupAt))),
    "Invalid backup date.",
  );
  assert(
    p.backupReps === undefined || (Number.isInteger(p.backupReps) && p.backupReps >= 0),
    "Invalid backup size.",
  );
  assert(
    Array.isArray(data.conversation) &&
      data.conversation.length <= 2000 &&
      data.conversation.every(
        (m) =>
          ["user", "assistant"].includes(m.role) &&
          text(m.content) &&
          Number.isFinite(Date.parse(m.date)),
      ),
    "Invalid coach conversation.",
  );
  const proposalIds = new Set<string>();
  for (const m of data.conversation) {
    if (m.suggestions === undefined) continue;
    assert(
      m.role === "assistant" && Array.isArray(m.suggestions) && m.suggestions.length <= 20,
      "Invalid saved coach proposals.",
    );
    for (const s of m.suggestions) {
      assert(
        safeId(s.id) &&
          !proposalIds.has(s.id) &&
          ["pending", "accepted", "denied"].includes(s.state),
        "Invalid saved proposal identity or state.",
      );
      proposalIds.add(s.id);
      assert(
        s.userResponse === undefined || text(s.userResponse, 1000),
        "Invalid saved proposal response.",
      );
      assert(
        s.decidedAt === undefined || Number.isFinite(Date.parse(s.decidedAt)),
        "Invalid saved proposal decision date.",
      );
      assert(
        s.sourceSessionId === undefined || safeId(s.sourceSessionId),
        "Invalid proposal source.",
      );
      if (s.type === "plan") {
        assert(
          Array.isArray(s.items) &&
            s.items.length > 0 &&
            s.items.length <= 20 &&
            s.items.every(
              (i) =>
                exerciseIds.has(i.exerciseId) &&
                Number.isInteger(i.sets) &&
                bounds(i.sets, 1, 20) &&
                Number.isInteger(i.target) &&
                bounds(i.target, 1, 100) &&
                bounds(i.load, 0, 1000) &&
                bounds(i.rest, 0, 1800),
            ),
          "Invalid saved proposed plan.",
        );
      } else {
        assert(exerciseIds.has(s.exerciseId) && text(s.reason, 1000), "Invalid proposed exercise.");
        assert(
          s.type === "exercise" ||
            (["load", "target", "rest", "sets"].includes(s.type) &&
              bounds(
                s.value,
                ["target", "sets"].includes(s.type) ? 1 : 0,
                s.type === "load" ? 1000 : s.type === "rest" ? 1800 : s.type === "sets" ? 20 : 100,
              ) &&
              (!["target", "sets"].includes(s.type) || Number.isInteger(s.value))),
          "Invalid saved numeric proposal.",
        );
      }
    }
  }
  if (data.active !== null) {
    const a = data.active,
      session = data.sessions.find((s) => s.id === a.sessionId);
    assert(
      session && !session.completedAt && ["tracking", "paused", "rest", "ready"].includes(a.phase),
      "Invalid active session.",
    );
    assert(
      bounds(a.elapsed, 0, 86400000) &&
        bounds(a.restRemaining, 0, 1800) &&
        bounds(a.load, 0, 1000) &&
        bounds(a.increment, 0.25, 100) &&
        bounds(a.rest, 0, 1800) &&
        Number.isInteger(a.target) &&
        bounds(a.target, 1, 100),
      "Invalid active workout.",
    );
    assert(
      Number.isInteger(a.setIndex) && a.setIndex >= 0 && a.setIndex <= session.sets.length,
      "Invalid active set.",
    );
    assert(
      ["tracking", "paused", "rest", "ready"].includes(a.resumePhase) &&
        typeof a.blocked === "boolean",
      "Invalid recovery state.",
    );
    assert(
      a.plannedSets === undefined ||
        (Number.isInteger(a.plannedSets) && bounds(a.plannedSets, 1, 20)),
      "Invalid planned set count.",
    );
    assert(
      a.mode === undefined || ["auto", "manual"].includes(a.mode),
      "Invalid active input mode.",
    );
    assert(
      a.manualPhase === undefined || ["up", "down"].includes(a.manualPhase),
      "Invalid manual stroke.",
    );
    assert(a.idleMs === undefined || bounds(a.idleMs, 0, 86400000), "Invalid inactivity timer.");
    assert(
      a.orientationStop === undefined || typeof a.orientationStop === "boolean",
      "Invalid orientation recovery state.",
    );
    assert(a.positions === undefined || positions(a.positions), "Invalid active positions.");
    assert(
      a.restPaused === undefined || typeof a.restPaused === "boolean",
      "Invalid rest timer state.",
    );
  }
  return data;
}
export function load(): LoadResult {
  let raw;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return {
      data: defaults(),
      error:
        "Saved data cannot be accessed. Existing records have not been replaced. Restore storage access and reload, or explicitly reset/import in Settings.",
      damaged: true,
    };
  }
  if (!raw) return { data: defaults(), error: null, damaged: false };
  try {
    const data = migrate(validate(JSON.parse(raw)));
    recoverActive(data);
    return { data, error: null, damaged: false };
  } catch {
    return {
      data: defaults(),
      error:
        "Saved data could not be read. It has been preserved. Export the original file before replacing it.",
      damaged: true,
      raw,
    };
  }
}
export function merge(
  current: AppData,
  incoming: AppData,
  report: Partial<ImportReport> | null = null,
): AppData {
  const out = migrate(validate(structuredClone(current)));
  incoming = migrate(validate(structuredClone(incoming)));
  const counts = report
    ? Object.assign(report, {
        exercises: { added: 0, skipped: 0, conflicts: 0 },
        sessions: { added: 0, skipped: 0, conflicts: 0 },
      })
    : null;
  const stable = (value: unknown) =>
    JSON.stringify(value, function (key, item) {
      if (item && typeof item === "object" && !Array.isArray(item))
        return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)));
      return item;
    });
  const same = (a: unknown, b: unknown) => stable(a) === stable(b);
  const withoutId = <T extends { id: string }>({ id: _id, ...record }: T) => record;
  const exerciseMap = new Map<string, string>();
  const mappedExercise = (id: string) => {
    const mapped = exerciseMap.get(id);
    if (!mapped) throw new Error("Invalid imported exercise association.");
    return mapped;
  };
  for (const e of incoming.exercises) {
    const matching = out.exercises.find((x) => same(withoutId(x), withoutId(e)));
    if (matching) {
      exerciseMap.set(e.id, matching.id);
      if (counts) counts.exercises.skipped++;
      continue;
    }
    const conflict = out.exercises.some((x) => x.id === e.id);
    const id = conflict ? uid() : e.id;
    if (counts) counts.exercises[conflict ? "conflicts" : "added"]++;
    out.exercises.push({ ...e, id });
    exerciseMap.set(e.id, id);
  }
  const gymMap = new Map<string, string>();
  const gymBlockMap = new Map<string, string>();
  const importedGyms = new Set<string>();
  const gymIdentity = (gym: AppData["gymSessions"][number]) => ({
    name: gym.name,
    plannedDate: gym.plannedDate,
    createdAt: gym.createdAt,
    exercises: gym.exercises.map(({ id: _id, state: _state, ...item }) => item),
  });
  for (const gym of incoming.gymSessions) {
    const mapped = {
      ...gym,
      exercises: gym.exercises.map((item) => ({
        ...item,
        exerciseId: mappedExercise(item.exerciseId),
      })),
    };
    const existing = out.gymSessions.find((record) =>
      same(gymIdentity(record), gymIdentity(mapped)),
    );
    if (existing) {
      gymMap.set(gym.id, existing.id);
      mapped.exercises.forEach((item, index) => {
        gymBlockMap.set(`${gym.id}/${item.id}`, existing.exercises[index]!.id);
      });
      continue;
    }
    if (out.gymSessions.some((record) => record.id === mapped.id)) mapped.id = uid();
    if (mapped.state === "active") {
      const workouts = incoming.sessions.filter((record) => record.gymSessionId === gym.id);
      mapped.state = workouts.length ? "completed" : "pending";
      mapped.completedAt = workouts.length
        ? workouts.at(-1)!.completedAt || workouts.at(-1)!.date
        : null;
      for (const item of mapped.exercises)
        if (item.state === "active")
          item.state = workouts.some((record) => record.gymExerciseId === item.id)
            ? "completed"
            : "pending";
    }
    out.gymSessions.push(mapped);
    importedGyms.add(mapped.id);
    gymMap.set(gym.id, mapped.id);
    mapped.exercises.forEach((item) => {
      gymBlockMap.set(`${gym.id}/${item.id}`, item.id);
    });
  }
  for (const template of incoming.templates) {
    const mapped = {
      ...template,
      exercises: template.exercises.map((item) => ({
        ...item,
        exerciseId: mappedExercise(item.exerciseId),
      })),
    };
    const identity = (record: typeof mapped) => ({
      name: record.name,
      exercises: record.exercises.map(({ id: _id, state: _state, ...item }) => item),
    });
    if (out.templates.some((record) => same(identity(record), identity(mapped)))) continue;
    if (out.templates.some((record) => record.id === mapped.id)) mapped.id = uid();
    out.templates.push(mapped);
  }
  const canonicalSession = (s: WorkoutSession) => ({
    ...withoutId((({ gymSessionId: _gym, gymExerciseId: _block, ...record }) => record)(s)),
    trainingDate: s.trainingDate || localDate(s.date),
    sets: s.sets
      .filter((set) => set.reps.length)
      .map((set) => ({
        ...withoutId(set),
        finished: true,
        reps: set.reps.map((r) => ({ ...withoutId(r), positions: r.positions || [] })),
        coach: set.coach
          ? { ...set.coach, suggestions: set.coach.suggestions.map(withoutId) }
          : undefined,
      })),
  });
  const setIds = new Set(out.sessions.flatMap((s) => s.sets.map((set) => set.id)));
  const repIds = new Set(
    out.sessions.flatMap((s) => s.sets.flatMap((set) => set.reps.map((rep) => rep.id))),
  );
  const adviceIds = new Set(
    out.sessions.flatMap((s) =>
      s.sets.flatMap((set) => set.coach?.suggestions.map((a) => a.id) || []),
    ),
  );
  const sessionMap = new Map<string, string>();
  const unique = (id: string, used: Set<string>) => {
    const next = used.has(id) ? uid() : id;
    used.add(next);
    return next;
  };
  for (const s of incoming.sessions) {
    const mapped: WorkoutSession = {
      ...s,
      ...(s.gymSessionId ? { gymSessionId: gymMap.get(s.gymSessionId)! } : {}),
      ...(s.gymSessionId && s.gymExerciseId
        ? {
            gymExerciseId: gymBlockMap.get(`${s.gymSessionId}/${s.gymExerciseId}`)!,
          }
        : {}),
      ...(s.planId && gymMap.has(s.planId) ? { planId: gymMap.get(s.planId)! } : {}),
      ...(s.planId && s.planItemId && gymBlockMap.has(`${s.planId}/${s.planItemId}`)
        ? {
            planItemId: gymBlockMap.get(`${s.planId}/${s.planItemId}`)!,
          }
        : {}),
      exerciseId: mappedExercise(s.exerciseId),
      completedAt: s.completedAt || s.date,
      ...(s.nextExercise
        ? {
            nextExercise: {
              ...s.nextExercise,
              ...(s.nextExercise.exerciseId
                ? { exerciseId: mappedExercise(s.nextExercise.exerciseId) }
                : {}),
            },
          }
        : {}),
      sets: s.sets
        .filter((set) => set.reps.length)
        .map((set) => ({
          ...set,
          finished: true,
          ...(set.coach
            ? {
                coach: {
                  ...set.coach,
                  suggestions: set.coach.suggestions.map((x) => {
                    if (x.type === "plan") throw new Error("Invalid set coaching.");
                    return { ...x, exerciseId: mappedExercise(x.exerciseId) };
                  }),
                },
              }
            : {}),
        })),
    };
    const existing = out.sessions.find((x) => same(canonicalSession(x), canonicalSession(mapped)));
    if (existing) {
      sessionMap.set(s.id, existing.id);
      if (counts) counts.sessions.skipped++;
      continue;
    }
    if (counts) counts.sessions[out.sessions.some((x) => x.id === s.id) ? "conflicts" : "added"]++;
    const record = {
      ...mapped,
      id: out.sessions.some((x) => x.id === s.id) ? uid() : s.id,
      sets: mapped.sets.map((set) => ({
        ...set,
        id: unique(set.id, setIds),
        reps: set.reps.map((r) => ({ ...r, id: unique(r.id, repIds) })),
        ...(set.coach
          ? {
              coach: {
                ...set.coach,
                suggestions: set.coach.suggestions.map((x) => ({
                  ...x,
                  id: unique(x.id, adviceIds),
                })),
              },
            }
          : {}),
      })),
    };
    out.sessions.push(record);
    sessionMap.set(s.id, record.id);
  }
  const proposalMap = new Map<string, string>(),
    usedProposals = new Set(
      out.conversation.flatMap((m) => (m.suggestions || []).map((s) => s.id)),
    );
  const proposalIdentity = ({
    id: _id,
    state: _state,
    userResponse: _userResponse,
    decidedAt: _decidedAt,
    ...proposal
  }: Proposal) => proposal;
  for (const m of incoming.conversation) {
    let target = out.conversation.find(
      (x) => x.date === m.date && x.content === m.content && x.role === m.role,
    );
    if (!target) {
      target = { ...m };
      if (m.suggestions) target.suggestions = [];
      out.conversation.push(target);
    }
    if (!m.suggestions?.length) continue;
    target.suggestions ??= [];
    for (const s of m.suggestions) {
      const mapped: Proposal =
        s.type === "plan"
          ? {
              ...s,
              items: s.items.map((i) => ({ ...i, exerciseId: mappedExercise(i.exerciseId) })),
            }
          : { ...s, exerciseId: mappedExercise(s.exerciseId) };
      if (s.sourceSessionId)
        mapped.sourceSessionId = sessionMap.get(s.sourceSessionId) || s.sourceSessionId;
      const previous = target.suggestions.find((x) =>
        same(proposalIdentity(x), proposalIdentity(mapped)),
      );
      if (previous) {
        if (
          (Date.parse(mapped.decidedAt || "") || 0) > (Date.parse(previous.decidedAt || "") || 0)
        ) {
          previous.state = mapped.state;
          if (mapped.userResponse !== undefined) previous.userResponse = mapped.userResponse;
          else delete previous.userResponse;
          if (mapped.decidedAt !== undefined) previous.decidedAt = mapped.decidedAt;
        }
        proposalMap.set(s.id, previous.id);
      } else {
        mapped.id = unique(s.id, usedProposals);
        target.suggestions.push(mapped);
        proposalMap.set(s.id, mapped.id);
      }
    }
  }
  for (const gym of incoming.gymSessions) {
    const target = out.gymSessions.find((record) => record.id === gymMap.get(gym.id));
    if (target && importedGyms.has(target.id) && gym.proposalId)
      target.proposalId = proposalMap.get(gym.proposalId) || gym.proposalId;
  }
  if (!out.planSession && !out.plan.length) {
    out.plan = incoming.plan.map((item) => ({
      ...item,
      exerciseId: mappedExercise(item.exerciseId),
    }));
    out.planSession = structuredClone(incoming.planSession || null);
    if (out.planSession && gymMap.has(out.planSession.id))
      out.planSession.id = gymMap.get(out.planSession.id)!;
    if (out.planSession?.proposalId)
      out.planSession.proposalId =
        proposalMap.get(out.planSession.proposalId) || out.planSession.proposalId;
  }
  return migrate(validate(out));
}
export function recap(set: WorkoutSet) {
  const count = set.reps.length;
  const durations = set.reps
    .filter((r) => r.source === "motion" && r.duration > 0)
    .map((r) => r.duration);
  const cadence = durations.length
    ? durations.reduce((a, b) => a + b, 0) / durations.length / 1000
    : null;
  return `${count}/${set.target} reps at ${set.load} kg. ${count >= set.target ? "Target reached." : `${set.target - count} reps short of target.`}${cadence ? ` Approx. ${cadence.toFixed(1)}s per detected rep.` : ""}`;
}
