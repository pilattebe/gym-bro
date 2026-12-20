import type {
  AppData,
  ExercisePlanItem,
  GymSession,
  SessionExercise,
  WorkoutSession,
} from "./model";
import { localDate, uid } from "./time";

export function sessionExercises(items: ExercisePlanItem[]): SessionExercise[] {
  return items.map((item) => ({
    exerciseId: item.exerciseId,
    sets: item.sets,
    target: item.target,
    load: item.load,
    rest: item.rest,
    ...(item.setups ? { setups: structuredClone(item.setups) } : {}),
    id: uid(),
    state: "pending",
  }));
}

export function createGymSession(
  name: string,
  items: ExercisePlanItem[],
  plannedDate: string | null = null,
): GymSession {
  return {
    id: uid(),
    name,
    planned: true,
    plannedDate,
    createdAt: new Date().toISOString(),
    startedAt: null,
    completedAt: null,
    state: "pending",
    exercises: sessionExercises(items),
  };
}

export function gymWorkouts(data: AppData, gym: GymSession): WorkoutSession[] {
  return data.sessions.filter((workout) => workout.gymSessionId === gym.id);
}

export function gymSummary(data: AppData, gym: GymSession) {
  const workouts = gymWorkouts(data, gym).filter((workout) => workout.completedAt);
  const sets = workouts.flatMap((workout) => workout.sets).filter((set) => set.reps.length);
  return {
    exercises: workouts.filter((workout) => workout.sets.some((set) => set.reps.length)).length,
    sets: sets.length,
    reps: sets.reduce((count, set) => count + set.reps.length, 0),
    targetsMet: sets.filter((set) => set.reps.length >= set.target).length,
  };
}

export function activateGymSession(data: AppData, gym: GymSession): void {
  const active = data.gymSessions.find((session) => session.state === "active");
  if (data.active || (active && active.id !== gym.id))
    throw new Error("Finish your current session before starting another.");
  if (!["pending", "active"].includes(gym.state))
    throw new Error("This session has already ended.");
  gym.state = "active";
  gym.startedAt ??= new Date().toISOString();
  gym.trainingDate ??= localDate(gym.startedAt);
  data.plan = gym.exercises;
  data.planSession = {
    id: gym.id,
    ...(gym.proposalId ? { proposalId: gym.proposalId } : {}),
    completedAt: null,
  };
}

export function attachWorkout(
  data: AppData,
  workout: WorkoutSession,
  item?: ExercisePlanItem | null,
): void {
  let gym = data.gymSessions.find((session) => session.state === "active");
  if (!gym) {
    gym = data.gymSessions.find(
      (session) => session.id === data.planSession?.id && session.state === "pending",
    );
  }
  if (!gym) {
    gym = createGymSession("Gym session", item ? [item] : []);
    gym.planned = !!item;
    data.gymSessions.push(gym);
  }
  activateGymSession(data, gym);
  let block = gym.exercises.find(
    (exercise) =>
      exercise.exerciseId === workout.exerciseId &&
      exercise.state === "pending" &&
      (!item?.id || exercise.id === item.id),
  );
  if (!block) {
    if (gym.exercises.length >= 20) throw new Error("A session supports up to 20 exercises.");
    const exercise = data.exercises.find((exercise) => exercise.id === workout.exerciseId);
    if (!exercise) throw new Error("The exercise no longer exists.");
    block = sessionExercises([{ ...exercise, exerciseId: exercise.id }])[0]!;
    gym.exercises.push(block);
  }
  block.state = "active";
  if (item?.setups) block.setups = structuredClone(item.setups);
  else delete block.setups;
  block.sets = workout.targetSets || block.sets;
  if (workout.sets[0]) {
    block.target = workout.sets[0].target;
    block.load = workout.sets[0].load;
    block.rest = workout.sets[0].rest;
  }
  workout.gymSessionId = gym.id;
  workout.gymExerciseId = block.id;
  workout.planId = gym.id;
  workout.planItemId = block.id;
}

export function overrideFutureSetups(
  data: AppData,
  workout: WorkoutSession,
  key: "target" | "load" | "rest",
  value: number,
): void {
  const active = data.active;
  if (!active || active.sessionId !== workout.id) return;
  const blocks = [
    data.gymSessions
      .find((gym) => gym.id === workout.gymSessionId)
      ?.exercises.find((item) => item.id === workout.gymExerciseId),
    data.plan.find((item) => item.id === workout.gymExerciseId || item.id === workout.planItemId),
  ];
  const from = active.setIndex + (workout.sets[active.setIndex]?.reps.length ? 1 : 0);
  for (const block of blocks) {
    if (!block?.setups) continue;
    for (const setup of block.setups.slice(from)) setup[key] = value;
    if (from === 0) block[key] = value;
  }
}

export function migrateGymSessions(data: AppData): void {
  data.gymSessions ??= [];
  data.templates ??= [];
  if (data.planSession && !data.gymSessions.some((gym) => gym.id === data.planSession?.id)) {
    const workouts = data.sessions.filter((workout) => workout.planId === data.planSession?.id);
    const gym = createGymSession("Session plan", []);
    gym.id = data.planSession.id;
    if (data.planSession.proposalId) gym.proposalId = data.planSession.proposalId;
    gym.exercises = data.plan.map((item) => ({
      ...item,
      id: item.id || uid(),
      state: item.state || "pending",
    }));
    const proposal = data.conversation.find((message) =>
      message.suggestions?.some((suggestion) => suggestion.id === data.planSession?.proposalId),
    );
    gym.createdAt =
      workouts[0]?.date ||
      data.planSession.completedAt ||
      proposal?.date ||
      "1970-01-01T00:00:00.000Z";
    gym.startedAt = workouts[0]?.date || null;
    if (workouts[0]?.trainingDate) gym.trainingDate = workouts[0].trainingDate;
    gym.completedAt = data.planSession.completedAt;
    gym.state = gym.completedAt ? "completed" : workouts.length ? "active" : "pending";
    data.gymSessions.push(gym);
  }
  for (const workout of data.sessions) {
    if (workout.gymSessionId) continue;
    let gym = data.gymSessions.find((gym) => gym.id === workout.planId);
    if (!gym) {
      const exercise = data.exercises.find((exercise) => exercise.id === workout.exerciseId);
      gym = createGymSession(exercise?.name || "Gym session", []);
      // Stable identities keep repeated imports of legacy backups idempotent.
      gym.id = workout.planId || workout.id;
      gym.planned = !!workout.planId;
      gym.createdAt = workout.date;
      gym.startedAt = workout.date;
      if (workout.trainingDate) gym.trainingDate = workout.trainingDate;
      gym.completedAt = workout.completedAt;
      gym.state =
        workout.id === data.active?.sessionId
          ? "active"
          : workout.completedAt
            ? "completed"
            : "pending";
      data.gymSessions.push(gym);
    }
    let block = gym.exercises.find((block) => block.id === workout.planItemId);
    if (!block) {
      const set = workout.sets[0];
      block = {
        id: workout.planItemId || workout.id,
        exerciseId: workout.exerciseId,
        sets: workout.targetSets || Math.max(1, workout.sets.length),
        target: set?.target || 10,
        load: set?.load || 0,
        rest: set?.rest || 60,
        state:
          workout.id === data.active?.sessionId
            ? "active"
            : workout.completedAt
              ? "completed"
              : "pending",
      };
      gym.exercises.push(block);
    }
    workout.gymSessionId = gym.id;
    workout.gymExerciseId = block.id;
  }
  for (const gym of data.gymSessions) {
    const records = gymWorkouts(data, gym);
    if (records.some((workout) => workout.id === data.active?.sessionId)) {
      gym.state = "active";
      gym.completedAt = null;
    } else if (gym.state === "active" && data.active) {
      gym.state = "pending";
    } else if (gym.state === "completed" && records.some((workout) => !workout.completedAt)) {
      gym.state = "pending";
      gym.completedAt = null;
    }
    for (const block of gym.exercises) {
      const workouts = records.filter((workout) => workout.gymExerciseId === block.id);
      if (
        block.state === "completed" &&
        !workouts.some((workout) => workout.completedAt && workout.sets.length)
      )
        block.state = gym.state === "completed" || gym.state === "skipped" ? "skipped" : "pending";
      if ((gym.state === "completed" || gym.state === "skipped") && block.state === "pending")
        block.state = "skipped";
      if (block.state !== "active") continue;
      block.state = workouts.some((workout) => workout.id === data.active?.sessionId)
        ? "active"
        : workouts.some((workout) => workout.completedAt && workout.sets.length)
          ? "completed"
          : gym.state === "completed"
            ? "skipped"
            : "pending";
    }
  }
  const current =
    data.gymSessions.find((gym) => gym.state === "active") ||
    data.gymSessions.find((gym) => gym.id === data.planSession?.id);
  if (current) {
    if (!current.proposalId && data.planSession?.id === current.id && data.planSession.proposalId)
      current.proposalId = data.planSession.proposalId;
    data.plan = current.exercises;
    data.planSession = {
      id: current.id,
      ...(current.proposalId ? { proposalId: current.proposalId } : {}),
      completedAt: current.completedAt,
    };
  }
}

export function gymTrainingDate(gym: GymSession): string {
  return (
    gym.trainingDate ||
    (gym.startedAt ? localDate(gym.startedAt) : gym.plannedDate || localDate(gym.createdAt))
  );
}
