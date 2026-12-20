import { z } from "zod";
import type { AppData, SessionExercise, WorkoutSession } from "./model";
import { gymTrainingDate, sessionExercises } from "./sessions";
import { localDate } from "./time";

export const editedListSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        item: z.number().int().min(0).nullable(),
        exercise: z.number().int().min(0),
        sets: z.number().int().min(1).max(20),
        target: z.number().int().min(1).max(100),
        load: z.number().min(0).max(1000),
        rest: z.number().min(0).max(1800),
        state: z.enum(["pending", "active", "completed", "skipped"]),
        setups: z
          .array(
            z.strictObject({
              target: z.number().int().min(1).max(100),
              load: z.number().min(0).max(1000),
              rest: z.number().min(0).max(1800),
            }),
          )
          .min(1)
          .max(20)
          .nullable(),
      }),
    )
    .max(20),
});

export const recordedExercise = (item: SessionExercise): boolean =>
  item.state === "active" || item.state === "completed";
const sameExercise = (a: SessionExercise, b: SessionExercise): boolean =>
  (["id", "exerciseId", "sets", "target", "load", "rest", "state"] as const).every(
    (key) => a[key] === b[key],
  ) && JSON.stringify(a.setups || null) === JSON.stringify(b.setups || null);

export function validateEditedList(
  items: SessionExercise[],
  current: SessionExercise[],
  data: AppData,
): SessionExercise[] {
  if (items.length > 20 || new Set(items.map((item) => item.id)).size !== items.length)
    throw new Error("A session supports up to 20 distinct exercise blocks.");
  for (const item of items) {
    const exercise = data.exercises.find((exercise) => exercise.id === item.exerciseId);
    const previous = current.find((previous) => previous.id === item.id);
    if (!exercise || (exercise.archived && previous?.exerciseId !== exercise.id))
      throw new Error("The list contains an unavailable exercise.");
    if (recordedExercise(item) && (!previous || !recordedExercise(previous)))
      throw new Error("The editor cannot create recorded exercises.");
    if (
      item.setups &&
      (item.setups.length !== item.sets ||
        ["target", "load", "rest"].some(
          (key) =>
            item[key as "target" | "load" | "rest"] !==
            item.setups![0]![key as "target" | "load" | "rest"],
        ))
    )
      throw new Error("Set-by-set settings must match the set count and first set.");
    if (previous) {
      const before = (list: SessionExercise[]) =>
        list
          .slice(
            0,
            list.findIndex((row) => row.id === item.id),
          )
          .filter(recordedExercise)
          .map((row) => row.id)
          .join(",");
      if (before(items) !== before(current))
        throw new Error("Recorded exercises must stay in their original order.");
    }
  }
  for (const item of current.filter(recordedExercise)) {
    const edited = items.find((row) => row.id === item.id);
    if (!edited || !sameExercise(edited, item))
      throw new Error("Recorded exercises cannot be changed or removed.");
  }
  return items;
}

export function parseEditedList(
  value: unknown,
  current: SessionExercise[],
  data: AppData,
  request = "",
): SessionExercise[] {
  const parsed = editedListSchema.safeParse(value);
  if (!parsed.success)
    throw new Error("AI returned an invalid exercise list. Nothing was changed.");
  const items = parsed.data.items.map((row) => {
    const exercise = data.exercises[row.exercise];
    const previous = row.item === null ? undefined : current[row.item];
    if (!exercise || (row.item !== null && !previous))
      throw new Error("AI returned an unknown exercise or list item. Nothing was changed.");
    const item = sessionExercises([
      {
        exerciseId: exercise.id,
        sets: row.sets,
        target: row.target,
        load: row.load,
        rest: row.rest,
        ...(row.setups ? { setups: row.setups } : {}),
      },
    ])[0]!;
    item.state = row.state;
    if (previous) item.id = previous.id;
    return item;
  });
  validateEditedList(items, current, data);
  const mixed = /\b(change|edit|adjust|replace|increase|decrease|lower|raise|swap)\b/i.test(
    request,
  );
  const adding =
    /^\s*(add|append|include)\b/i.test(request) &&
    !mixed &&
    !/\b(remove|delete|drop|exclude)\b/i.test(request) &&
    !/^\s*add\s+(?:[\d.]+|another|one|two)\s+(?:kg|sets?|reps?)\b/i.test(request);
  const removing =
    /^\s*(remove|delete|drop|exclude|avoid)\b/i.test(request) &&
    !mixed &&
    !/\b(add|append|include)\b/i.test(request);
  if (adding || removing) {
    const retained = items.filter((item) => current.some((previous) => previous.id === item.id));
    if (
      (adding && retained.length !== current.length) ||
      (removing && retained.length !== items.length) ||
      retained.some(
        (item) =>
          !sameExercise(
            item,
            current.find((previous) => previous.id === item.id)!,
          ),
      ) ||
      retained.map((item) => item.id).join(",") !==
        current
          .filter((item) => retained.some((previous) => previous.id === item.id))
          .map((item) => item.id)
          .join(",")
    )
      throw new Error("AI changed unrelated exercises. Nothing was changed.");
  }
  return items;
}

export function historyDate(message: string, now = new Date()): string | null {
  if (!/\b(same|copy|repeat|last|previous)\b/i.test(message)) return null;
  const exact = message.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  if (exact) {
    const date = new Date(`${exact}T12:00:00`);
    if (!Number.isFinite(date.getTime()) || localDate(date) !== exact)
      throw new Error("That historical date is not valid.");
    return exact;
  }
  const weekday = message
    .toLowerCase()
    .match(/\b(last|previous)\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  const date = new Date(now);
  if (weekday) {
    const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    const delta = (date.getDay() - days.indexOf(weekday[2]!) + 7) % 7;
    date.setDate(date.getDate() - (delta || 7));
    return localDate(date);
  }
  if (/\byesterday\b/i.test(message)) {
    date.setDate(date.getDate() - 1);
    return localDate(date);
  }
  return null;
}

export function historicalExercises(data: AppData, date: string): SessionExercise[] {
  const visits: { date: string; workouts: WorkoutSession[] }[] = [];
  for (const gym of data.gymSessions) {
    if (gymTrainingDate(gym) !== date) continue;
    const workouts = gym.exercises
      .filter((item) => item.state !== "skipped")
      .flatMap((item) =>
        data.sessions
          .filter(
            (workout) =>
              workout.gymSessionId === gym.id &&
              workout.gymExerciseId === item.id &&
              workout.completedAt,
          )
          .sort((a, b) => a.date.localeCompare(b.date)),
      );
    visits.push({ date: gym.startedAt || gym.createdAt, workouts });
  }
  for (const workout of data.sessions) {
    if (
      workout.completedAt &&
      !workout.gymSessionId &&
      (workout.trainingDate || localDate(workout.date)) === date
    )
      visits.push({ date: workout.date, workouts: [workout] });
  }
  return visits
    .sort((a, b) => a.date.localeCompare(b.date))
    .flatMap((visit) =>
      visit.workouts.flatMap((workout) => {
        const setups = workout.sets
          .filter((set) => set.reps.length)
          .map(({ target, load, rest }) => ({ target, load, rest }));
        if (!setups.length) return [];
        if (setups.length > 20)
          throw new Error("A recorded exercise exceeds the 20-set planning limit.");
        return sessionExercises([
          {
            exerciseId: workout.exerciseId,
            sets: setups.length,
            ...setups[0]!,
            setups,
          },
        ]);
      }),
    );
}

export function savedListEdit(
  message: string,
  current: SessionExercise[],
  data: AppData,
  history: SessionExercise[],
): SessionExercise[] | null {
  if (history.length && !/\b(but|except|without|remove|change|adjust)\b/i.test(message)) {
    const replacing = !/\b(add|append|include)\b/i.test(message);
    return validateEditedList(
      [...(replacing ? current.filter(recordedExercise) : current), ...history],
      current,
      data,
    );
  }
  if (/^\s*(add|append|include)\b/i.test(message) && !history.length) {
    let remaining = message.toLowerCase();
    const selected: { exercise: AppData["exercises"][number]; index: number }[] = [];
    for (const exercise of data.exercises
      .filter((exercise) => !exercise.archived)
      .sort((a, b) => b.name.length - a.name.length)) {
      const index = remaining.indexOf(exercise.name.toLowerCase());
      if (index < 0) continue;
      selected.push({ exercise, index });
      remaining =
        remaining.slice(0, index) +
        " ".repeat(exercise.name.length) +
        remaining.slice(index + exercise.name.length);
    }
    remaining = remaining
      .replace(/\b(add|append|include|and|the|exercise|exercises|please)\b/g, "")
      .replace(/[,.!?]/g, "")
      .trim();
    if (selected.length && !remaining)
      return validateEditedList(
        [
          ...current,
          ...sessionExercises(
            selected
              .sort((a, b) => a.index - b.index)
              .map(({ exercise }) => ({ ...exercise, exerciseId: exercise.id })),
          ),
        ],
        current,
        data,
      );
  }
  if (
    /\b(remove|delete|drop|exclude|avoid|pain|hurts?)\b/i.test(message) &&
    !/\b(add|replace|change|adjust|not|no|except|but|keep|leave|without)\b/i.test(message)
  ) {
    let focusText = message.toLowerCase();
    const names: string[] = [];
    for (const exercise of [...data.exercises].sort((a, b) => b.name.length - a.name.length)) {
      const name = exercise.name.toLowerCase();
      if (!focusText.includes(name)) continue;
      names.push(exercise.id);
      focusText = focusText.replaceAll(name, " ".repeat(name.length));
    }
    const patterns: [RegExp, RegExp][] = [
      [/\btriceps?\b/i, /triceps|dip|chest press|shoulder press|bench press/i],
      [/\bbiceps?\b/i, /biceps|curl|row|pull-up|pulldown/i],
      [/\barms?\b/i, /biceps|triceps|dip/i],
      [/\bback\b/i, /row|pulldown|pull-up/i],
      [/\bchest\b/i, /chest|pectoral|bench press/i],
      [/\bshoulders?\b/i, /shoulder|delt|lateral raise/i],
      [/\b(legs?|quads?|hamstrings?|calves)\b/i, /leg|calf|hip thrust|rotary hip/i],
    ];
    const selected = patterns.filter(([pattern]) => pattern.test(focusText));
    const removeAll =
      /^\s*(remove|delete|drop|exclude)\s+(?:all(?:\s+(?:the\s+)?exercises)?|everything)(?:\s+(?:for\s+)?today)?[\s.!]*$/i.test(
        message,
      );
    if (!names.length && !selected.length && !removeAll) return null;
    return validateEditedList(
      current.filter((item) => {
        if (recordedExercise(item)) return true;
        const exercise = data.exercises.find((exercise) => exercise.id === item.exerciseId);
        return (
          !names.includes(item.exerciseId) &&
          !selected.some(([, pattern]) => pattern.test(exercise?.name || "")) &&
          !removeAll
        );
      }),
      current,
      data,
    );
  }
  return null;
}
