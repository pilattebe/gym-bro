import type { AppData, Position, WorkoutSet } from "./model";

function positionKey(positions: Position[]): string {
  return JSON.stringify(
    positions
      .map(({ id, value }) => [id, value.trim()])
      .sort(([a], [b]) => (a || "").localeCompare(b || "")),
  );
}

function comparableKey(set: WorkoutSet): string | null {
  const positions = new Set(set.reps.map((rep) => positionKey(rep.positions)));
  return positions.size === 1 ? `${set.load}/${set.target}/${[...positions][0]}` : null;
}

export function exerciseProgress(data: AppData, exerciseId: string) {
  const workouts = data.sessions
    .filter((workout) => workout.exerciseId === exerciseId && workout.completedAt)
    .sort(
      (a, b) =>
        (a.trainingDate || a.date).localeCompare(b.trainingDate || b.date) ||
        Date.parse(a.date) - Date.parse(b.date),
    );
  const records = workouts.flatMap((workout) =>
    workout.sets.filter((set) => set.finished && set.reps.length).map((set) => ({ workout, set })),
  );
  const latest = records.at(-1);
  const key = latest ? comparableKey(latest.set) : null;
  const previous = key
    ? records.findLast(
        (record) => record.workout.id !== latest?.workout.id && comparableKey(record.set) === key,
      )
    : undefined;
  return {
    workouts: workouts.length,
    sets: records.length,
    reps: records.reduce((count, record) => count + record.set.reps.length, 0),
    targetsMet: records.filter((record) => record.set.reps.length >= record.set.target).length,
    latest,
    previous,
    comparable: !!previous,
    repChange: latest && previous ? latest.set.reps.length - previous.set.reps.length : null,
  };
}
