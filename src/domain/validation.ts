import { z } from "zod";
import type { AppData, CoachResult } from "./model";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const position = z.object({
  id,
  label: z
    .string()
    .max(60)
    .refine((v) => !!v.trim()),
  value: z.string().max(100),
});
const positions = z
  .array(position)
  .max(20)
  .refine((items) => new Set(items.map((p) => p.id)).size === items.length);
const setup = {
  sets: z.number().int().min(1).max(20),
  target: z.number().int().min(1).max(100),
  load: z.number().min(0).max(1000),
  rest: z.number().min(0).max(1800),
};
const plannedSetups = z
  .array(
    z.object({
      target: setup.target,
      load: setup.load,
      rest: setup.rest,
    }),
  )
  .min(1)
  .max(20)
  .optional();
const consistentSetups = (item: {
  sets: number;
  target: number;
  load: number;
  rest: number;
  setups?: { target: number; load: number; rest: number }[] | undefined;
}) =>
  !item.setups ||
  (item.setups.length === item.sets &&
    (["target", "load", "rest"] as const).every((key) => item[key] === item.setups![0]![key]));
const decision = {
  id,
  state: z.enum(["pending", "accepted", "denied"]),
  userResponse: z.string().max(1000).optional(),
  decidedAt: z.iso.datetime({ offset: true }).optional(),
  sourceSessionId: id.optional(),
};
const numeric = z.object({
  type: z.enum(["load", "target", "rest", "sets"]),
  exerciseId: id,
  value: z.number(),
  reason: z.string().max(1000),
});
const exercise = z.object({
  type: z.literal("exercise"),
  exerciseId: id,
  reason: z
    .string()
    .max(1000)
    .refine((v) => !!v.trim()),
});
const planItem = z
  .object({
    ...setup,
    setups: plannedSetups,
    exerciseId: id,
    id: id.optional(),
    state: z.enum(["pending", "active", "completed", "skipped"]).optional(),
  })
  .refine(consistentSetups);
const calendarDate = z
  .string()
  .refine(
    (value) =>
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value,
  );
const plan = z.object({
  type: z.literal("plan"),
  items: z.array(planItem).min(1).max(20),
  name: z.string().trim().min(1).max(100).optional(),
  plannedDate: calendarDate.nullable().optional(),
});
const numericProposal = numeric.extend(decision);
const proposal = z.discriminatedUnion("type", [
  numericProposal,
  exercise.extend(decision),
  plan.extend(decision),
]);
const status = z.enum(["pending", "ready", "unavailable"]);
const phase = z.enum(["tracking", "paused", "rest", "ready"]);
const mode = z.enum(["auto", "manual"]);
const date = z.string().refine((v) => Number.isFinite(Date.parse(v)));
const sessionExercise = z
  .object({
    ...setup,
    setups: plannedSetups,
    id,
    exerciseId: id,
    state: z.enum(["pending", "active", "completed", "skipped"]),
  })
  .refine(consistentSetups);
const sessionExercises = z
  .array(sessionExercise)
  .max(20)
  .refine((items) => new Set(items.map((item) => item.id)).size === items.length);
const schema = z.looseObject({
  version: z.literal(1),
  catalogVersion: z.number().default(0),
  exercises: z
    .array(
      z.looseObject({
        id,
        name: z
          .string()
          .max(100)
          .refine((v) => !!v.trim()),
        instructions: z.string().max(20000),
        load: z.number(),
        increment: z.number(),
        target: z.number(),
        rest: z.number(),
        group: z.string().max(100).optional(),
        sets: z.number().optional(),
        assisted: z.boolean().optional(),
        archived: z.boolean().optional(),
        notes: z.string().max(20000).optional(),
        positions: positions.optional(),
      }),
    )
    .max(500),
  sessions: z
    .array(
      z.looseObject({
        id,
        exerciseId: id,
        date,
        completedAt: date.nullable(),
        trainingDate: z.string().optional(),
        targetSets: z.number().optional(),
        planId: id.optional(),
        planItemId: id.optional(),
        gymSessionId: id.optional(),
        gymExerciseId: id.optional(),
        difficulty: z.number().optional(),
        nextExercise: z
          .object({
            status,
            message: z
              .string()
              .max(3000)
              .refine((v) => !!v.trim()),
            exerciseId: id.optional(),
            response: z.enum(["accepted", "declined"]).optional(),
            planId: id.nullish(),
            planCompletedAt: date.nullish(),
            setup: z.object(setup).optional(),
          })
          .optional(),
        sets: z.array(
          z.looseObject({
            id,
            target: z.number(),
            load: z.number(),
            rest: z.number(),
            restTaken: z.number().default(0),
            duration: z.number(),
            finished: z.boolean(),
            effort: z.number().optional(),
            reps: z
              .array(
                z.looseObject({
                  id,
                  at: z.number(),
                  duration: z.number(),
                  source: z.enum(["motion", "manual", "correction"]),
                  load: z.number().optional(),
                  positions: positions.default([]),
                }),
              )
              .max(1000),
            coach: z
              .object({
                status,
                message: z.string().max(20000),
                suggestions: z.array(numericProposal),
                savedData: z.boolean().optional(),
              })
              .nullish(),
          }),
        ),
      }),
    )
    .max(10000),
  gymSessions: z
    .array(
      z.object({
        id,
        name: z.string().trim().min(1).max(100),
        planned: z.boolean().default(true),
        proposalId: id.optional(),
        plannedDate: calendarDate.nullable(),
        trainingDate: calendarDate.optional(),
        createdAt: date,
        startedAt: date.nullable(),
        completedAt: date.nullable(),
        state: z.enum(["pending", "active", "completed", "skipped"]),
        exercises: sessionExercises,
      }),
    )
    .max(10000)
    .default([]),
  templates: z
    .array(
      z.object({
        id,
        name: z.string().trim().min(1).max(100),
        exercises: sessionExercises,
      }),
    )
    .max(500)
    .default([]),
  plan: z.array(planItem).max(20),
  planSession: z.object({ id, proposalId: id.optional(), completedAt: date.nullable() }).nullish(),
  active: z
    .looseObject({
      sessionId: id,
      setIndex: z.number(),
      phase,
      resumePhase: phase,
      elapsed: z.number(),
      restRemaining: z.number(),
      load: z.number(),
      increment: z.number(),
      rest: z.number(),
      target: z.number(),
      blocked: z.boolean(),
      plannedSets: z.number().optional(),
      mode: mode.optional(),
      manualPhase: z.enum(["up", "down"]).optional(),
      idleMs: z.number().optional(),
      orientationStop: z.boolean().optional(),
      positions: positions.optional(),
      restPaused: z.boolean().optional(),
    })
    .nullable(),
  settings: z.looseObject({
    volume: z.number(),
    muted: z.boolean(),
    tones: z.boolean(),
    speech: z.boolean(),
    background: z.boolean(),
    instructions: z.string().max(20000),
    goals: z.string().max(20000),
    events: z.object({
      start: z.boolean(),
      set: z.boolean(),
      rest: z.boolean(),
      target: z.boolean(),
      coach: z.boolean(),
    }),
    mode: mode.optional(),
    inactivity: z.number().optional(),
    sensitivity: z.number().optional(),
    voice: z.boolean().optional(),
    spokenVoice: z.string().max(2000).optional(),
    coachAutoLoad: z.boolean().optional(),
    lastBackupAt: date.optional(),
    backupReps: z.number().int().nonnegative().optional(),
  }),
  conversation: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(20000),
        date,
        suggestions: z.array(proposal).max(20).optional(),
        source: z.enum(["saved-data", "model"]).optional(),
      }),
    )
    .max(2000),
});

/** Structural validation precedes the store's association, range and migration checks. */
export function parseData(value: unknown): AppData {
  // Legacy optional defaults are filled by migrate(), after all v1 checks pass.
  const result = schema.safeParse(value);
  if (!result.success) {
    const positions = result.error.issues.some((issue) => issue.path.includes("positions"));
    throw new Error(positions ? "Invalid machine positions." : "Invalid backup data.", {
      cause: result.error,
    });
  }
  return result.data as AppData;
}

export function parseCoachResult(value: unknown): CoachResult {
  return z
    .object({
      message: z
        .string()
        .min(1)
        .max(3000)
        .refine((v) => !!v.trim()),
      suggestions: z.array(z.discriminatedUnion("type", [numeric, exercise, plan])).max(20),
      setup: z.object(setup).optional(),
      action: z.enum(["hold", "increase", "decrease"]).optional(),
      savedData: z.boolean().optional(),
      selection: z
        .discriminatedUnion("type", [
          z.object({ type: z.literal("existing"), proposalId: id }),
          z.object({
            type: z.literal("suggested"),
            suggestionIndex: z.number().int().min(0).max(19),
          }),
        ])
        .optional(),
    })
    .parse(value) as CoachResult;
}
