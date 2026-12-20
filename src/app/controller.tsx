import type { JSX } from "@solidjs/web";
import { GROUPS } from "../domain/catalog";
import type { WorkoutSession } from "../domain/model";
import { chronological, localDate, migrate, recoverActive, validate } from "../domain/store";
import { createCoachViews } from "../features/coach";
import { createHistoryViews } from "../features/exercise-history";
import { createLibraryViews } from "../features/library";
import { createSessionViews } from "../features/sessions";
import { createProgressView } from "../features/progress";
import { createSettingsViews } from "../features/settings";
import { createWorkoutViews } from "../features/workout";
import { AudioCues } from "../services/audio";
import { LocalCoach, nextExerciseOptions, suggestedSets } from "../services/coach";
import { OrientationGuard, RepDetector } from "../services/detector";
import { Persistence } from "../services/persistence";
import { createComponentsViews } from "../ui/components";
import type { ViewContext } from "../ui/context";
import { createViewRenderer } from "../ui/render";
import { createCoachingController } from "./coaching-controller";
import type { AppContext } from "./context";
import { createDataController } from "./data-controller";
import { createDialogsController } from "./dialogs-controller";
import { bindEvents } from "./events";
import { createExercisesController } from "./exercises-controller";
import { createHistoryController } from "./history-controller";
import { createRenderingController } from "./rendering-controller";
import { createRoutingController } from "./routing-controller";
import { createSettingsController } from "./settings-controller";
import { createSessionsController } from "./sessions-controller";
import { createApplicationState } from "./state";
import { createStorageController } from "./storage-controller";
import { createWorkoutController } from "./workout-controller";
export async function startApplication(): Promise<() => void> {
  const lifetime = new AbortController();
  const views = createViewRenderer();
  function viewContext(): ViewContext {
    return {
      GROUPS,
      audio,
      availableExercises,
      backupInfo,
      cadenceText,
      chronological,
      coach,
      coachStatus: runtime.coachStatus,
      currentSet,
      damaged: runtime.damaged,
      data: runtime.data,
      date,
      empty,
      escape,
      exercise,
      exerciseCard,
      fullDate,
      groupedLibrary,
      heading,
      historyDate: runtime.historyDate,
      historyExercise: runtime.historyExercise,
      historyCoach,
      home,
      icon,
      libraryArchived: runtime.libraryArchived,
      libraryGroup: runtime.libraryGroup,
      librarySearch: runtime.librarySearch,
      localDate,
      nextExerciseOptions,
      nextExercisePanel,
      pendingProposals,
      planPanel,
      positionSummary,
      savedRaw,
      session,
      sessionRow,
      setAdvice,
      stats,
      suggestedSets,
      time,
      todaySession,
      toggle,
      voiceOptions,
      voiceWanted: runtime.voiceWanted,
    };
  }
  const { stats, home, planPanel, historyPage } = createSessionViews(viewContext);
  const progressPage = createProgressView(viewContext);
  const { exerciseCard, exercisesPage, groupedLibrary } = createLibraryViews(viewContext);
  const { sessionRow, cadenceText, historyCoach } = createHistoryViews(viewContext);
  const { livePage, setAdvice, nextExercisePanel } = createWorkoutViews(viewContext);
  const { coachPage } = createCoachViews(viewContext);
  const { settingsPage, toggle, voiceOptions } = createSettingsViews(viewContext);
  const { heading, empty, positionSummary, positionFields, fields, effortField } =
    createComponentsViews(viewContext);
  const intervals = new Set<ReturnType<typeof setInterval>>();
  function schedule(callback: () => void, delay: number) {
    const id = setInterval(callback, delay);
    intervals.add(id);
    return id;
  }
  const persistence = new Persistence();
  const loaded = await persistence.load();
  const runtime = createApplicationState(loaded);
  function appContext(): AppContext {
    return {
      acceptSuggestion,
      app,
      audio,
      availableExercises,
      backupInfo,
      betweenReps,
      cadenceText,
      changeLoad,
      chooseExercise,
      coach,
      coachJobs,
      coachPage,
      confirmAction,
      correctRep,
      currentSet,
      date,
      decideSet,
      deleteSavedSet,
      detector,
      dialog,
      dictate,
      discardWorkout,
      editEffort,
      editExercise,
      editPositions,
      editSet,
      effortField,
      empty,
      enableModel,
      escape,
      exercise,
      exerciseCard,
      exercisesPage,
      exportData,
      fields,
      finishPlan,
      finishSet,
      finishWorkout,
      fullDate,
      groupedLibrary,
      handlePermission,
      handleRotation,
      heading,
      historyCoach,
      historyPage,
      progressPage,
      handleSessionAction,
      queueSessionPlan,
      home,
      icon,
      importFile,
      leaveForRest,
      lifetime,
      listenForDecisions,
      livePage,
      manualStroke,
      motion,
      nav,
      navigate,
      nextExercisePanel,
      nextSet,
      notify,
      numericValues,
      offerUndo,
      openDialog,
      orientation,
      pages,
      pendingProposals,
      persistence,
      phoneOrientation,
      planPanel,
      positionFields,
      positionSummary,
      queueNextExercise,
      queueSetCoach,
      readPositions,
      readRoute,
      recordNextResponse,
      recordProposalDecision,
      recordRep,
      refreshWorkingLoad,
      removeEmptySession,
      render,
      requestMotion,
      requestWakeLock,
      resume,
      save,
      saveSettings,
      savedProposals,
      savedRaw,
      schedule,
      sendCoach,
      session,
      sessionRow,
      setAdvice,
      settingsPage,
      setup,
      showSession,
      startSensor,
      state: runtime,
      stats,
      stopSensor,
      stopVoice,
      tick,
      time,
      todaySession,
      toggle,
      toggleVoice,
      updateAdvice,
      updateLive,
      updatePlanItem,
      updateStorage,
      useManual,
      validValues,
      views,
      voiceOptions,
      waitForSet,
    };
  }
  const { notify, offerUndo, save, updateStorage } = createStorageController(appContext);
  const { navigate, readRoute } = createRoutingController(appContext);
  const { nav, render } = createRenderingController(appContext);
  const {
    requestMotion,
    handlePermission,
    recordRep,
    useManual,
    manualStroke,
    startSensor,
    waitForSet,
    handleRotation,
    phoneOrientation,
    motion,
    stopSensor,
    tick,
    updateLive,
    leaveForRest,
    resume,
    finishSet,
    nextSet,
    changeLoad,
    correctRep,
    requestWakeLock,
  } = createWorkoutController(appContext);
  const { readPositions, editPositions, editExercise, chooseExercise, setup } =
    createExercisesController(appContext);
  const { showSession, editSet, editEffort, finishWorkout, discardWorkout } =
    createHistoryController(appContext);
  const {
    backupInfo,
    updatePlanItem,
    finishPlan,
    numericValues,
    validValues,
    refreshWorkingLoad,
    removeEmptySession,
    deleteSavedSet,
    exportData,
    importFile,
  } = createDataController(appContext);
  const {
    queueSetCoach,
    updateAdvice,
    queueNextExercise,
    decideSet,
    stopVoice,
    listenForDecisions,
    toggleVoice,
    sendCoach,
    enableModel,
    recordProposalDecision,
    recordNextResponse,
    acceptSuggestion,
    dictate,
  } = createCoachingController(appContext);
  const { openDialog, confirmAction } = createDialogsController(appContext);
  const { saveSettings } = createSettingsController(appContext);
  const { handleSessionAction, queueSessionPlan } = createSessionsController(appContext);
  const savedRaw = loaded.raw;
  const coachJobs: Set<string> = new Set();
  const orientation = new OrientationGuard();
  const app = document.querySelector<HTMLElement>("#app")!,
    dialog = document.querySelector<HTMLDialogElement>("#dialog")!;
  const coach = new LocalCoach(),
    audio = new AudioCues(runtime.data.settings);
  const escape = (value: unknown) => String(value ?? "");
  const time = (ms: number) =>
    `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
  const dateValue = (value: Date | string | WorkoutSession) => {
    const raw =
      typeof value === "object" && !(value instanceof Date)
        ? value.trainingDate || value.date
        : value;
    return typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw)
      ? new Date(`${raw}T12:00:00`)
      : new Date(raw);
  };
  const date = (value: Date | string | WorkoutSession) =>
    dateValue(value).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  const fullDate = (value: Date | string | WorkoutSession) =>
    dateValue(value).toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
    });
  const exercise = (id: string | undefined) => runtime.data.exercises.find((e) => e.id === id);
  const session = () => runtime.data.sessions.find((s) => s.id === runtime.data.active?.sessionId);
  const currentSet = () => {
    const active = runtime.data.active;
    return active ? session()?.sets[active.setIndex] : undefined;
  };
  const availableExercises = () => runtime.data.exercises.filter((e) => !e.archived);
  const todaySession = () => {
    const gym = runtime.data.gymSessions.find((gym) => gym.state === "active");
    return chronological(runtime.data.sessions).findLast(
      (s) =>
        s.completedAt &&
        s.sets.length &&
        (gym ? s.gymSessionId === gym.id : (s.trainingDate || localDate(s.date)) === localDate()),
    );
  };
  const savedProposals = () => runtime.data.conversation.flatMap((m) => m.suggestions || []);
  const pendingProposals = () => savedProposals().filter((s) => s.state === "pending");
  const betweenReps = () =>
    !runtime.data.active ||
    (runtime.data.active.mode === "manual"
      ? runtime.data.active.manualPhase !== "down"
      : detector.axis === null);
  const icon = (name: string | undefined) => {
    const paths: Record<string, JSX.Element> = {
      grid: (
        <>
          <rect x={"3"} y={"3"} width={"7"} height={"7"} rx={"1.5"}></rect>
          <rect x={"14"} y={"3"} width={"7"} height={"7"} rx={"1.5"}></rect>
          <rect x={"3"} y={"14"} width={"7"} height={"7"} rx={"1.5"}></rect>
          <rect x={"14"} y={"14"} width={"7"} height={"7"} rx={"1.5"}></rect>
        </>
      ),
      bar: <path d={"M4 8v8m4-11v14m8-14v14m4-11v8M8 12h8"}></path>,
      history: <path d={"M3 11a9 9 0 1 1 2 7M3 4v7h7m2-4v5l3 2"}></path>,
      spark: (
        <path d={"m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5ZM20 2v4m-2-2h4"}></path>
      ),
      settings: (
        <>
          <path d={"M4 7h16M4 17h16"}></path>
          <circle cx={"9"} cy={"7"} r={"3"}></circle>
          <circle cx={"15"} cy={"17"} r={"3"}></circle>
        </>
      ),
      arrow: <path d={"M5 12h14m-6-6 6 6-6 6"}></path>,
      plus: <path d={"M12 5v14M5 12h14"}></path>,
      check: <path d={"m5 12 4 4L19 6"}></path>,
      sound: <path d={"m11 5-6 4H2v6h3l6 4ZM15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"}></path>,
      mute: <path d={"m11 5-6 4H2v6h3l6 4Zm5 4 6 6m0-6-6 6"}></path>,
      clock: (
        <>
          <circle cx={"12"} cy={"12"} r={"9"}></circle>
          <path d={"M12 7v5l3 2"}></path>
        </>
      ),
      lock: (
        <>
          <rect x={"5"} y={"10"} width={"14"} height={"11"} rx={"3"}></rect>
          <path d={"M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"}></path>
        </>
      ),
      edit: <path d={"m14 5 5 5M4 20l5-1L21 7a2 2 0 0 0-4-4L5 15Z"}></path>,
      close: <path d={"m6 6 12 12M6 18 18 6"}></path>,
      mic: (
        <>
          <rect x={"9"} y={"2"} width={"6"} height={"13"} rx={"3"}></rect>
          <path d={"M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8"}></path>
        </>
      ),
      download: <path d={"M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"}></path>,
    };
    return (
      <svg
        viewBox={"0 0 24 24"}
        fill={"none"}
        stroke={"currentColor"}
        stroke-width={"1.7"}
        stroke-linecap={"round"}
        stroke-linejoin={"round"}
        aria-hidden={"true"}
      >
        {paths[name ?? "bar"] || paths.bar}
      </svg>
    );
  };
  const pages: readonly string[] = [
    "home",
    "exercises",
    "history",
    "progress",
    "coach",
    "settings",
    "live",
  ];
  window.speechSynthesis?.addEventListener?.("voiceschanged", () => {
    const select = document.querySelector<HTMLElement>("#spoken-voice");
    if (select) views.mount(select, () => voiceOptions());
  });
  const detector = new RepDetector(
    (event) => {
      const a = runtime.data.active;
      if (!a || !["tracking", "rest", "ready"].includes(a.phase) || a.blocked) return;
      const fromRest = a.phase !== "tracking";
      if (fromRest) {
        nextSet(true);
        runtime.detectorOrigin = event.timestamp - event.duration;
        runtime.segmentElapsed = 0;
      }
      const set = currentSet()!;
      const at = Math.max(
        set.reps.at(-1)?.at || 0,
        fromRest
          ? event.duration
          : runtime.segmentElapsed + event.timestamp - (runtime.detectorOrigin ?? event.timestamp),
      );
      a.elapsed = Math.max(a.elapsed, at);
      set.duration = a.elapsed;
      recordRep(at, event.duration, "motion");
    },
    () => {
      runtime.lastMovement = performance.now();
      if (runtime.data.active) runtime.data.active.idleMs = 0;
    },
    runtime.data.settings.sensitivity,
  );
  if (persistence.channel) {
    persistence.channel.onmessage = async () => {
      if (runtime.pendingSaves || runtime.unsaved) {
        runtime.storageError =
          "Data changed in another window. Export any unsaved changes before reloading.";
        updateStorage();
        return;
      }
      stopSensor();
      stopVoice();
      audio.stop();
      coach.invalidate();
      try {
        runtime.data = recoverActive(migrate(validate(await persistence.read())));
      } catch {
        runtime.storageError =
          "Data changed in another window but could not be read. Export a backup and reload.";
        updateStorage();
        return;
      }
      audio.settings = runtime.data.settings;
      runtime.page = runtime.data.active ? "live" : runtime.page;
      render();
      notify("Data changed in another window. Tap Resume before continuing a workout here.");
    };
  }
  schedule(tick, 100);
  schedule(() => {
    if (runtime.data.active && !runtime.damaged) save(false);
  }, 3000);
  if (!runtime.storageError) save(false);
  bindEvents(appContext);
  readRoute();
  if (navigator.gpu && !runtime.damaged) enableModel();
  else if (!navigator.gpu)
    runtime.coachStatus =
      "WebGPU is not exposed by this browser. Update iOS/Safari and reopen the HTTPS app. Tracking and manual controls still work.";
  for (const s of runtime.data.sessions)
    if (s.completedAt && s.nextExercise?.status === "pending" && !runtime.damaged)
      queueNextExercise(s.id);
  if ("serviceWorker" in navigator && import.meta.env.PROD) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener(
      "controllerchange",
      () => {
        if (hadController && !runtime.data.active) location.reload();
      },
      {
        signal: lifetime.signal,
      },
    );
    navigator.serviceWorker
      .register("./sw.js")
      .then((registration) => {
        runtime.serviceWorkerRegistration = registration;
        const activate = () => {
          if (!runtime.data.active && !runtime.pendingSaves && !runtime.unsaved)
            registration.waiting?.postMessage({
              kind: "activate-update",
            });
        };
        activate();
        registration.addEventListener(
          "updatefound",
          () => registration.installing?.addEventListener("statechange", activate),
          {
            signal: lifetime.signal,
          },
        );
      })
      .catch(() => notify("Offline setup failed. Online workout tracking still works."));
  }
  return () => {
    lifetime.abort();
    for (const id of intervals) clearInterval(id);
    clearTimeout(runtime.notifyTimer);
    clearTimeout(runtime.undoTimer);
    if (runtime.voiceRestart) clearTimeout(runtime.voiceRestart ?? undefined);
    stopSensor();
    stopVoice();
    audio.stop();
    persistence.channel?.close();
    coach.invalidate();
    void runtime.wakeLock?.release();
    views.dispose();
  };
}
