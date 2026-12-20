import type { JSX } from "@solidjs/web";
import type {
  AppData,
  Exercise,
  MachinePosition,
  Proposal,
  WorkoutSession,
  WorkoutSet,
} from "../domain/model";
import type { chronological, localDate } from "../domain/store";
import type { AudioCues } from "../services/audio";
import type { LocalCoach, nextExerciseOptions, suggestedSets } from "../services/coach";

export type WorkoutNumbers = Pick<Exercise, "load" | "increment" | "target" | "sets" | "rest">;

export interface ViewContext {
  GROUPS: readonly string[];
  audio: AudioCues;
  coach: LocalCoach;
  data: AppData;
  damaged: boolean;
  savedRaw: string | undefined;
  coachStatus: string;
  historyDate: string;
  historyExercise: string;
  libraryArchived: boolean;
  libraryGroup: string;
  librarySearch: string;
  voiceWanted: boolean;
  chronological: typeof chronological;
  localDate: typeof localDate;
  nextExerciseOptions: typeof nextExerciseOptions;
  suggestedSets: typeof suggestedSets;
  availableExercises: () => Exercise[];
  backupInfo: () => { text: string; newReps: number };
  currentSet: () => WorkoutSet | undefined;
  session: () => WorkoutSession | undefined;
  todaySession: () => WorkoutSession | undefined;
  pendingProposals: () => Proposal[];
  exercise: (id: string | undefined) => Exercise | undefined;
  escape: (value: unknown) => string;
  date: (value: Date | string | WorkoutSession) => string;
  fullDate: (value: Date | string | WorkoutSession) => string;
  time: (milliseconds: number) => string;
  icon: (name: string | undefined) => JSX.Element;
  heading: (
    eyebrow: JSX.Element,
    title: JSX.Element,
    subtitle: JSX.Element,
    action?: JSX.Element,
  ) => JSX.Element;
  empty: (title: JSX.Element, copy: JSX.Element, button?: JSX.Element) => JSX.Element;
  exerciseCard: (exercise: Exercise, index: number) => JSX.Element;
  sessionRow: (session: WorkoutSession) => JSX.Element;
  cadenceText: (sets: WorkoutSet[]) => string;
  groupedLibrary: (chooser?: boolean) => JSX.Element;
  historyCoach: (set: WorkoutSet) => JSX.Element;
  nextExercisePanel: (session: WorkoutSession | undefined) => JSX.Element;
  planPanel: () => JSX.Element;
  stats: () => JSX.Element;
  home: () => JSX.Element;
  setAdvice: () => JSX.Element;
  positionSummary: (positions?: MachinePosition[]) => string;
  toggle: (name: string, label: string, checked: boolean) => JSX.Element;
  voiceOptions: () => JSX.Element;
}
