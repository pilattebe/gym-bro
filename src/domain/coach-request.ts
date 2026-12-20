import type { AppData, Exercise } from "./model";
import { localDate } from "./time";

type Focus =
  "chest" | "shoulders" | "back" | "legs" | "glutes" | "arms" | "core" | "push" | "pull" | "upper";
const focuses: [Focus, RegExp][] = [
  ["chest", /\b(chest|pectorals?|pecs)\b/i],
  ["shoulders", /\b(shoulders?|delts?)\b/i],
  ["back", /\bback\b/i],
  ["legs", /\b(legs?|lower[- ]body|quads?|hamstrings?|calves)\b/i],
  ["glutes", /\bglutes?\b/i],
  ["arms", /\b(arms?|biceps|triceps)\b/i],
  ["core", /\b(core|abs|abdominals?)\b/i],
  ["push", /\bpush\b/i],
  ["pull", /\bpull\b/i],
  ["upper", /\bupper[- ]body\b/i],
];
const planning =
  /\b(plan|routine|queue|schedule)\b|(?:build|make|create|suggest|design|prepare).*(?:session|workout)/i;
const review =
  /\b(progress|last set|next set|review|weight|load|pain|injury)\b|\bwhat.*(?:do|train).*next\b/i;

function matches(exercise: Exercise, focus: Focus): boolean {
  const name = exercise.name.toLowerCase();
  switch (focus) {
    case "chest":
      return exercise.group === "Chest & Shoulders" && /chest|pectoral/.test(name);
    case "shoulders":
      return exercise.group === "Chest & Shoulders" && /shoulder|delt|lateral/.test(name);
    case "back":
      return exercise.group === "Back" || /assisted pull-up/.test(name);
    case "legs":
      return exercise.group === "Legs & Glutes";
    case "glutes":
      return exercise.group === "Legs & Glutes" && /glute|hip thrust|rotary hip/.test(name);
    case "arms":
      return exercise.group === "Arms & Bodyweight Assist" && !/pull-up/.test(name);
    case "core":
      return exercise.group === "Core";
    case "push":
      return (
        matches(exercise, "chest") ||
        matches(exercise, "shoulders") ||
        /triceps|assisted dip/.test(name)
      );
    case "pull":
      return matches(exercise, "back") || /biceps|rear delt/.test(name);
    case "upper":
      return ["Chest & Shoulders", "Back", "Arms & Bodyweight Assist"].includes(exercise.group);
  }
}

function requestedDate(
  text: string,
  now: Date,
): { date: string | null; mentioned: boolean; problem?: string } {
  const exact = text.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  if (exact) {
    const parsed = new Date(`${exact}T12:00:00`);
    return Number.isFinite(parsed.getTime()) && localDate(parsed) === exact
      ? { date: exact, mentioned: true }
      : {
          date: null,
          mentioned: true,
          problem: "That date isn't valid. Which day should I plan the session for?",
        };
  }
  const day = new Date(now);
  if (/\btoday\b/i.test(text)) return { date: localDate(day), mentioned: true };
  if (/\btomorrow\b/i.test(text)) {
    day.setDate(day.getDate() + 1);
    return { date: localDate(day), mentioned: true };
  }
  const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const weekday = text
    .toLowerCase()
    .match(/\b(?:(next|this)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (weekday) {
    const delta = (weekdays.indexOf(weekday[2]!) - day.getDay() + 7) % 7;
    day.setDate(day.getDate() + (delta || (weekday[1] === "next" ? 7 : 0)));
    return { date: localDate(day), mentioned: true };
  }
  if (/\b(next week|next month|weekend)\b/i.test(text))
    return { date: null, mentioned: true, problem: "Which date should I use for this session?" };
  return { date: null, mentioned: false };
}

export interface SessionRequest {
  indices: number[];
  requested: number[];
  fullBody: boolean;
  name: string;
  plannedDate: string | null;
  problem?: string;
}

export function sessionRequest(
  message: string,
  data: AppData,
  force = false,
  now = new Date(),
): SessionRequest | null {
  let text = message.toLowerCase();
  const excludedExercises = new Set<number>();
  const requested = data.exercises
    .map((exercise, index) => ({ exercise, index }))
    .filter(({ exercise }) => !exercise.archived)
    .sort((a, b) => b.exercise.name.length - a.exercise.name.length)
    .filter(({ exercise, index }) => {
      const name = exercise.name.toLowerCase();
      const start = text.indexOf(name);
      if (start < 0) return false;
      const excluded = /\b(?:no|not|without|avoid|skip)\s+(?:the\s+)?$/.test(text.slice(0, start));
      text = text.replace(name, " ");
      if (excluded) excludedExercises.add(index);
      return !excluded;
    })
    .map(({ index }) => index);
  const excludedText =
    text
      .match(
        /\b(?:no|not|without|avoid|skip)\s+(?:the\s+)?(?:chest|shoulders?|back|legs?|glutes?|arms?|core|push|pull|upper[- ]body|lower[- ]body)\b/g,
      )
      ?.join(" ") || "";
  const positiveText = text.replace(
    /\b(?:no|not|without|avoid|skip)\s+(?:the\s+)?(?:chest|shoulders?|back|legs?|glutes?|arms?|core|push|pull|upper[- ]body|lower[- ]body)\b/g,
    " ",
  );
  const focus = focuses.filter(([, pattern]) => pattern.test(positiveText)).map(([value]) => value);
  const excluded = focuses
    .filter(([, pattern]) => pattern.test(excludedText))
    .map(([value]) => value);
  const correction =
    /\b(i said|i meant|instead|rather|actually)\b/i.test(message) ||
    /^(?:no[, ]+)?(?:legs?|back|chest|arms?|shoulders?|core)[.!? ]*$/i.test(message);
  const previousPlan = data.conversation.some(
    (entry) =>
      entry.role === "assistant" &&
      entry.suggestions?.some((suggestion) => suggestion.type === "plan"),
  );
  const explicit = planning.test(message);
  if (
    !force &&
    !explicit &&
    (review.test(message) ||
      !(
        focus.length &&
        (/\b(train|training|do|session|workout|focus|want)\b/i.test(message) ||
          (correction && previousPlan))
      ))
  )
    return null;
  if (!focus.length && !requested.length && !/\bfull[- ]body\b/i.test(message)) {
    focus.push(
      ...focuses
        .filter(([, pattern]) => pattern.test(data.settings.instructions))
        .map(([value]) => value),
    );
  }
  let schedule = requestedDate(message, now);
  if (correction && !schedule.mentioned) {
    for (const entry of [...data.conversation].reverse()) {
      if (entry.role !== "user") continue;
      const date = requestedDate(entry.content, new Date(entry.date));
      if (
        date.mentioned &&
        (planning.test(entry.content) ||
          /\b(train|training|do|session|workout)\b/i.test(entry.content))
      ) {
        schedule = date;
        break;
      }
    }
  }
  const fullBody = /\bfull[- ]body\b/i.test(message) || !focus.length;
  const indices = data.exercises.flatMap((exercise, index) =>
    !exercise.archived &&
    !excludedExercises.has(index) &&
    !excluded.some((value) => matches(exercise, value)) &&
    (requested.includes(index) || fullBody || focus.some((value) => matches(exercise, value)))
      ? [index]
      : [],
  );
  const label = fullBody
    ? "Full-body"
    : focus.map((value) => value[0]!.toUpperCase() + value.slice(1)).join(" & ");
  return {
    indices,
    requested: requested.filter((index) => indices.includes(index)),
    fullBody,
    name: `${label} session`,
    plannedDate: schedule.date,
    ...(schedule.problem ? { problem: schedule.problem } : {}),
  };
}
