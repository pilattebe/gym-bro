import type { JSX } from "@solidjs/web";
import type {
  Exercise,
  ExercisePlanItem,
  GymSession,
  MachinePosition,
  PlanItem,
  Proposal,
  Rep,
  WorkoutSession,
} from "../domain/model";
import type { AudioCues } from "../services/audio";
import type { LocalCoach } from "../services/coach";
import type { OrientationGuard, RepDetector } from "../services/detector";
import type { Persistence } from "../services/persistence";
import type { ViewContext, WorkoutNumbers } from "../ui/context";
import type { createViewRenderer } from "../ui/render";
import type { ApplicationState } from "./state";
export interface NavigateOptions {
  replace?: boolean;
  sessionId?: string;
  setupId?: string;
  focus?: boolean;
}
export type DialogSubmit = (data: FormData, form: HTMLFormElement) => void | Promise<void>;
export interface AppCommands {
  handleSessionAction: (action: string, button: HTMLElement) => boolean;
  queueSessionPlan: (
    items: ExercisePlanItem[],
    name?: string,
    plannedDate?: string | null,
  ) => GymSession;
  notify: (message: string) => void;
  offerUndo: (message: string, restore: () => boolean | void) => void;
  save: (invalidate?: boolean, scope?: string | null | undefined) => Promise<boolean>;
  updateStorage: () => void;
  navigate: (next: string | undefined, options1?: NavigateOptions) => void;
  readRoute: () => void;
  nav: () => JSX.Element[];
  render: () => void;
  requestMotion: () => Promise<string>;
  handlePermission: (promise: Promise<string>) => Promise<void>;
  recordRep: (at: number, duration: number, source: Rep["source"]) => void;
  useManual: (reason?: string) => void;
  manualStroke: () => void;
  startSensor: () => void;
  waitForSet: () => void;
  handleRotation: (state: ReturnType<OrientationGuard["push"]>) => boolean;
  phoneOrientation: (event: DeviceOrientationEvent) => void;
  motion: (event: DeviceMotionEvent) => void;
  stopSensor: () => void;
  tick: () => void;
  updateLive: () => void;
  leaveForRest: () => void;
  resume: () => Promise<void>;
  finishSet: (orientationStop?: boolean) => void;
  nextSet: (preserveCycle?: boolean) => void;
  changeLoad: (value: number) => true | void;
  correctRep: (remove: boolean) => void;
  requestWakeLock: () => Promise<void>;
  readPositions: (form: FormData, root: ParentNode, editable?: boolean) => MachinePosition[];
  editPositions: () => void;
  editExercise: (id?: string | undefined) => void;
  chooseExercise: () => void;
  setup: (id: string | undefined, planIndex?: number | null) => void;
  showSession: (id: string | undefined) => void;
  editSet: (sessionId: string | undefined, setId: string | undefined) => void;
  editEffort: () => void;
  finishWorkout: () => void;
  discardWorkout: (id: string | undefined) => void;
  backupInfo: () => {
    reps: number;
    newReps: number;
    text: string;
  };
  updatePlanItem: (s: WorkoutSession | undefined, state: NonNullable<PlanItem["state"]>) => void;
  finishPlan: () => void;
  numericValues: (form: FormData) => WorkoutNumbers;
  validValues: (v: WorkoutNumbers) => boolean;
  refreshWorkingLoad: (id: string) => void;
  removeEmptySession: (s: WorkoutSession) => void;
  deleteSavedSet: (s: WorkoutSession | undefined, id: string | undefined) => void;
  exportData: (original?: boolean) => void;
  importFile: (file: File | undefined) => Promise<void>;
  queueSetCoach: (sessionId: string, setId: string) => Promise<void>;
  updateAdvice: () => void;
  queueNextExercise: (sessionId: string) => Promise<void>;
  decideSet: (id: string | undefined, state: Proposal["state"], response?: string) => void;
  stopVoice: () => void;
  listenForDecisions: () => void;
  toggleVoice: () => void;
  sendCoach: (message: string | undefined) => Promise<void>;
  enableModel: () => Promise<void>;
  recordProposalDecision: (s: Proposal, state: Proposal["state"], response: string) => void;
  recordNextResponse: (
    source: WorkoutSession,
    state: Proposal["state"],
    response: string,
    proposal?: Proposal | null,
  ) => void;
  acceptSuggestion: (index: number) => void;
  dictate: () => void;
  openDialog: (title: string, body: () => JSX.Element, onSubmit?: DialogSubmit | undefined) => void;
  confirmAction: (
    title: string,
    message: string,
    button: string,
    action: () => void | Promise<void>,
  ) => void;
  saveSettings: (input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) => void;
}
export interface AppContext extends AppCommands {
  state: ApplicationState;
  persistence: Persistence;
  coach: LocalCoach;
  audio: AudioCues;
  app: HTMLElement;
  dialog: HTMLDialogElement;
  views: ReturnType<typeof createViewRenderer>;
  lifetime: AbortController;
  orientation: OrientationGuard;
  detector: RepDetector;
  coachJobs: Set<string>;
  savedRaw: string | undefined;
  pages: readonly string[];
  schedule: (callback: () => void, delay: number) => ReturnType<typeof setInterval>;
  escape: ViewContext["escape"];
  time: ViewContext["time"];
  date: ViewContext["date"];
  fullDate: ViewContext["fullDate"];
  exercise: ViewContext["exercise"];
  session: ViewContext["session"];
  currentSet: ViewContext["currentSet"];
  availableExercises: ViewContext["availableExercises"];
  todaySession: ViewContext["todaySession"];
  savedProposals: () => Proposal[];
  pendingProposals: ViewContext["pendingProposals"];
  betweenReps: () => boolean;
  icon: ViewContext["icon"];
  stats: ViewContext["stats"];
  home: ViewContext["home"];
  planPanel: ViewContext["planPanel"];
  exerciseCard: ViewContext["exerciseCard"];
  exercisesPage: () => JSX.Element;
  groupedLibrary: ViewContext["groupedLibrary"];
  sessionRow: ViewContext["sessionRow"];
  historyPage: () => JSX.Element;
  progressPage: () => JSX.Element;
  cadenceText: ViewContext["cadenceText"];
  historyCoach: ViewContext["historyCoach"];
  livePage: () => JSX.Element;
  setAdvice: ViewContext["setAdvice"];
  nextExercisePanel: ViewContext["nextExercisePanel"];
  coachPage: () => JSX.Element;
  settingsPage: () => JSX.Element;
  toggle: ViewContext["toggle"];
  voiceOptions: ViewContext["voiceOptions"];
  heading: ViewContext["heading"];
  empty: ViewContext["empty"];
  positionSummary: ViewContext["positionSummary"];
  positionFields: (positions?: MachinePosition[], editable?: boolean) => JSX.Element;
  fields: (exercise: WorkoutNumbers & Partial<Exercise>, advanced?: JSX.Element) => JSX.Element;
  effortField: (value: number | undefined) => JSX.Element;
}
