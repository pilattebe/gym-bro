export type InputMode = "auto" | "manual";
export type WorkoutPhase = "tracking" | "paused" | "rest" | "ready";
export type ProposalState = "pending" | "accepted" | "denied";
export type AdviceStatus = "pending" | "ready" | "unavailable";
export type CueEvent = "start" | "set" | "rest" | "target" | "coach";
export interface Position {
  id: string;
  label: string;
  value: string;
}
export type MachinePosition = Position;
export interface ExerciseSetup {
  sets: number;
  target: number;
  load: number;
  rest: number;
}
export interface Exercise extends ExerciseSetup {
  id: string;
  name: string;
  group: string;
  increment: number;
  assisted: boolean;
  instructions: string;
  archived: boolean;
  notes: string;
  positions: Position[];
}
export interface Rep {
  id: string;
  at: number;
  duration: number;
  source: "motion" | "manual" | "correction";
  positions: Position[];
  /** Read only during migration of v1 mixed-load sets. */
  load?: number;
}
export interface ProposalDecision {
  id: string;
  state: ProposalState;
  userResponse?: string;
  decidedAt?: string;
  sourceSessionId?: string;
}
export interface NumericSuggestion {
  type: "load" | "target" | "rest" | "sets";
  exerciseId: string;
  value: number;
  reason: string;
}
export interface ExerciseSuggestion {
  type: "exercise";
  exerciseId: string;
  reason: string;
}
export interface PlanSuggestion {
  type: "plan";
  items: ExercisePlanItem[];
  name?: string;
  plannedDate?: string | null;
}
export type Suggestion = NumericSuggestion | ExerciseSuggestion | PlanSuggestion;
export type NumericProposal = NumericSuggestion & ProposalDecision;
export type Proposal = Suggestion & ProposalDecision;
export interface ExercisePlanItem extends ExerciseSetup {
  exerciseId: string;
  setups?: Pick<ExerciseSetup, "target" | "load" | "rest">[];
  id?: string;
  state?: "pending" | "active" | "completed" | "skipped";
}
export type PlanItem = ExercisePlanItem;
export interface PlanSession {
  id: string;
  proposalId?: string;
  completedAt: string | null;
}
export interface CoachResult {
  message: string;
  suggestions: Suggestion[];
  setup?: ExerciseSetup;
  action?: "hold" | "increase" | "decrease";
  savedData?: boolean;
  selection?:
    { type: "existing"; proposalId: string } | { type: "suggested"; suggestionIndex: number };
}
export interface SetCoaching {
  status: AdviceStatus;
  message: string;
  suggestions: Proposal[];
  savedData?: boolean;
}
export interface NextExerciseRecommendation {
  status: AdviceStatus;
  message: string;
  exerciseId?: string | undefined;
  response?: "accepted" | "declined" | undefined;
  planId?: string | null | undefined;
  planCompletedAt?: string | null | undefined;
  setup?: ExerciseSetup | undefined;
}
export interface WorkoutSet {
  id: string;
  target: number;
  load: number;
  rest: number;
  restTaken: number;
  reps: Rep[];
  duration: number;
  finished: boolean;
  effort?: number;
  coach?: SetCoaching | null;
}
export interface WorkoutSession {
  id: string;
  exerciseId: string;
  date: string;
  trainingDate?: string;
  completedAt: string | null;
  sets: WorkoutSet[];
  targetSets?: number;
  planId?: string;
  planItemId?: string;
  gymSessionId?: string;
  gymExerciseId?: string;
  difficulty?: number;
  nextExercise?: NextExerciseRecommendation;
}
export interface ActiveWorkout {
  sessionId: string;
  setIndex: number;
  phase: WorkoutPhase;
  resumePhase: WorkoutPhase;
  elapsed: number;
  restRemaining: number;
  load: number;
  increment: number;
  rest: number;
  target: number;
  blocked: boolean;
  plannedSets: number;
  mode: InputMode;
  manualPhase: "up" | "down";
  idleMs: number;
  orientationStop?: boolean;
  positions: Position[];
  restPaused: boolean;
  restCuePlayed?: boolean;
  nextLoad?: number;
}
export type SessionState = "pending" | "active" | "completed" | "skipped";
export interface SessionExercise extends ExerciseSetup {
  id: string;
  exerciseId: string;
  state: SessionState;
  setups?: Pick<ExerciseSetup, "target" | "load" | "rest">[];
}
export interface GymSession {
  id: string;
  name: string;
  planned: boolean;
  proposalId?: string;
  plannedDate: string | null;
  trainingDate?: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  state: SessionState;
  exercises: SessionExercise[];
}
export interface SessionTemplate {
  id: string;
  name: string;
  exercises: SessionExercise[];
}
export interface Settings {
  muted: boolean;
  volume: number;
  tones: boolean;
  speech: boolean;
  background: boolean;
  mode: InputMode;
  inactivity: number;
  sensitivity: number;
  voice: boolean;
  spokenVoice: string;
  coachAutoLoad: boolean;
  events: Record<CueEvent, boolean>;
  instructions: string;
  goals: string;
  lastBackupAt?: string;
  backupReps?: number;
}
export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
  date: string;
  suggestions?: Proposal[];
  source?: "saved-data" | "model";
}
export interface AppData {
  version: 1;
  catalogVersion: number;
  exercises: Exercise[];
  sessions: WorkoutSession[];
  gymSessions: GymSession[];
  templates: SessionTemplate[];
  active: ActiveWorkout | null;
  conversation: ConversationMessage[];
  plan: ExercisePlanItem[];
  planSession: PlanSession | null;
  settings: Settings;
}
export interface LoadResult {
  data: AppData;
  error: string | null;
  damaged: boolean;
  raw?: string;
}
export interface ImportCounts {
  added: number;
  skipped: number;
  conflicts: number;
}
export interface ImportReport {
  exercises: ImportCounts;
  sessions: ImportCounts;
}
export type MergeReport = ImportReport;
export interface MotionSample {
  t: number;
  x: number;
  y: number;
  z: number;
  gravity?: boolean;
}
export interface DetectedRep {
  timestamp: number;
  duration: number;
}
