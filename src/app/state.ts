import type { AppData, LoadResult } from "../domain/model";
import type { InstallPromptEvent, SpeechRecognitionInstance } from "../services/browser-types";

export type PageName =
  "home" | "exercises" | "history" | "progress" | "coach" | "settings" | "live";

export interface ApplicationState {
  data: AppData;
  damaged: boolean;
  storageError: string | null;
  page: PageName;
  historyExercise: string;
  historyDate: string;
  librarySearch: string;
  libraryGroup: string;
  libraryArchived: boolean;
  coachStatus: string;
  pendingCoachMessage: string | null;
  pendingSaves: number;
  unsaved: boolean;
  needsFullSave: boolean;
  saveAttempt: number;
  lastFailedSave: number;
  undoAction: (() => boolean | void) | null;
  notifyTimer: ReturnType<typeof setTimeout> | undefined;
  undoTimer: ReturnType<typeof setTimeout> | undefined;
  serviceWorkerRegistration: ServiceWorkerRegistration | undefined;
  lastTick: number;
  sensorSeen: number;
  sensorStarted: number;
  detectorOrigin: number | null;
  segmentElapsed: number;
  streamState: string;
  lastMovement: number;
  lastSample: number | null;
  motionGranted: boolean;
  manualStarted: number;
  wakeLock: WakeLockSentinel | null;
  recognition: SpeechRecognitionInstance | null;
  installPrompt: InstallPromptEvent | null;
  voiceWanted: boolean;
  voiceRestart: ReturnType<typeof setTimeout> | null;
}

export function createApplicationState(loaded: LoadResult): ApplicationState {
  return {
    data: loaded.data,
    damaged: loaded.damaged,
    storageError: loaded.error,
    page: loaded.data.active ? "live" : "home",
    historyExercise: "",
    historyDate: "",
    librarySearch: "",
    libraryGroup: "",
    libraryArchived: false,
    coachStatus: "",
    pendingCoachMessage: null,
    pendingSaves: 0,
    unsaved: false,
    needsFullSave: false,
    saveAttempt: 0,
    lastFailedSave: 0,
    undoAction: null,
    notifyTimer: undefined,
    undoTimer: undefined,
    serviceWorkerRegistration: undefined,
    lastTick: performance.now(),
    sensorSeen: 0,
    sensorStarted: 0,
    detectorOrigin: null,
    segmentElapsed: 0,
    streamState: "waiting",
    lastMovement: 0,
    lastSample: null,
    motionGranted: false,
    manualStarted: 0,
    wakeLock: null,
    recognition: null,
    installPrompt: null,
    voiceWanted: false,
    voiceRestart: null,
  };
}
