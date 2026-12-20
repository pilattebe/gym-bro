import { defaults, uid } from "../domain/store";
import type { InstallPromptEvent } from "../services/browser-types";
import type { AppContext } from "./context";
export function bindEvents(context: () => AppContext) {
  const {
    acceptSuggestion,
    audio,
    betweenReps,
    changeLoad,
    chooseExercise,
    coach,
    confirmAction,
    correctRep,
    decideSet,
    deleteSavedSet,
    dialog,
    dictate,
    discardWorkout,
    editEffort,
    editExercise,
    editPositions,
    editSet,
    enableModel,
    escape,
    exercise,
    exportData,
    finishPlan,
    finishSet,
    finishWorkout,
    groupedLibrary,
    handleSessionAction,
    icon,
    importFile,
    leaveForRest,
    lifetime,
    manualStroke,
    navigate,
    nextSet,
    notify,
    openDialog,
    pendingProposals,
    persistence,
    positionFields,
    readRoute,
    recordNextResponse,
    recordProposalDecision,
    render,
    resume,
    save,
    saveSettings,
    sendCoach,
    session,
    setup,
    showSession,
    state: runtime,
    stopSensor,
    stopVoice,
    toggleVoice,
    updateStorage,
    useManual,
    views,
  } = context();
  window.addEventListener("popstate", readRoute, {
    signal: lifetime.signal,
  });
  window.addEventListener("hashchange", readRoute, {
    signal: lifetime.signal,
  });
  dialog.addEventListener(
    "close",
    () => {
      if (dialog.open) return;
      const params = new URLSearchParams(location.hash.split("?")[1]);
      if (params.has("session") || params.has("setup")) {
        params.delete("session");
        params.delete("setup");
        history.replaceState(
          {
            page: runtime.page,
          },
          "",
          `#/${runtime.page}${params.size ? `?${params}` : ""}`,
        );
      }
      const heading = document.querySelector<HTMLElement>("#main h1");
      heading?.setAttribute("tabindex", "-1");
      heading?.focus({
        preventScroll: true,
      });
    },
    {
      signal: lifetime.signal,
    },
  );
  document.addEventListener(
    "click",
    async (event) => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLButtonElement>("[data-action], [data-page]");
      if (!button) return;
      if (button.dataset.page) {
        event.preventDefault();
        navigate(button.dataset.page);
        return;
      }
      const { action, id } = button.dataset;
      if (action && handleSessionAction(action, button)) return;
      switch (action) {
        case "close-dialog":
          dialog.close();
          break;
        case "retry-save":
          if (await save(true)) notify("All changes saved on this device.");
          break;
        case "undo-delete": {
          const restore = runtime.undoAction;
          if (restore?.() === true) {
            runtime.undoAction = null;
            clearTimeout(runtime.undoTimer);
            notify("Deletion undone.");
          }
          break;
        }
        case "choose":
          chooseExercise();
          break;
        case "clear-library-filters":
          runtime.librarySearch = "";
          runtime.libraryGroup = "";
          render();
          break;
        case "resume-view":
          navigate("live");
          break;
        case "toggle-archive":
          runtime.libraryArchived = !runtime.libraryArchived;
          render();
          break;
        case "add-position": {
          const fields = dialog.querySelector<HTMLElement>("#position-fields")!;
          if (fields.children.length >= 20)
            return notify("Up to 20 machine position settings are supported.");
          const holder = document.createElement("div");
          views.mount(holder, () =>
            positionFields(
              [
                {
                  id: uid(),
                  label: "Position",
                  value: "",
                },
              ],
              true,
            ),
          );
          const position = holder.firstElementChild?.firstElementChild;
          if (position) fields.append(position);
          break;
        }
        case "remove-position":
          button.closest<HTMLElement>("[data-position-id]")!.remove();
          break;
        case "live-positions":
          editPositions();
          break;
        case "set-effort":
          editEffort();
          break;
        case "add-exercise":
          editExercise();
          break;
        case "edit-exercise":
          editExercise(id);
          break;
        case "setup":
          setup(id);
          break;
        case "coach-prompt":
          await sendCoach(button.dataset.message);
          break;
        case "recommended-next": {
          if (runtime.data.active)
            return notify("Finish your current exercise before setting up the next one.");
          const source = runtime.data.sessions.find((s) => s.id === button.dataset.session);
          const e = exercise(id);
          if (!source || source.nextExercise?.exerciseId !== id || !e) return;
          const response = `Accepted next exercise: ${e.name}.`;
          recordNextResponse(source, "accepted", response);
          runtime.data.conversation.push({
            role: "user",
            content: response,
            date: new Date().toISOString(),
          });
          save(true);
          setup(
            id,
            runtime.data.plan.findIndex((i) => i.exerciseId === id),
          );
          break;
        }
        case "choose-next-alternative": {
          const source = runtime.data.sessions.find((s) => s.id === button.dataset.session);
          if (source?.nextExercise?.exerciseId) {
            const response = `Declined next exercise: ${exercise(source.nextExercise.exerciseId)?.name}.`;
            recordNextResponse(source, "denied", response);
            runtime.data.conversation.push({
              role: "user",
              content: response,
              date: new Date().toISOString(),
            });
            save(true);
          }
          chooseExercise();
          break;
        }
        case "plan-start":
          setup(
            runtime.data.plan[Number(button.dataset.index)]?.exerciseId,
            Number(button.dataset.index),
          );
          break;
        case "finish-plan":
          finishPlan();
          break;
        case "archive-exercise": {
          const e = exercise(id);
          if (!e) break;
          if (session()?.exerciseId === id)
            return notify("Finish this workout before archiving the exercise.");
          confirmAction(
            `Archive ${escape(e.name)}?`,
            "This hides the exercise from active choices. All workout history, machine settings, notes and coach conversations remain. Restore it from Archived exercises.",
            "Archive exercise",
            () => {
              e.archived = true;
              save(true);
              render();
            },
          );
          break;
        }
        case "restore-exercise": {
          const e = exercise(id);
          if (!e) break;
          e.archived = false;
          dialog.close();
          runtime.libraryArchived = false;
          save(true);
          render();
          break;
        }
        case "delete-exercise": {
          const e = exercise(id),
            count = runtime.data.sessions.filter((s) => s.exerciseId === id).length;
          if (!e) break;
          if (!e.archived) return notify("Archive an exercise before permanently deleting it.");
          confirmAction(
            `Permanently delete ${escape(e.name)}?`,
            `This removes this exercise, its settings and notes, ${count} associated sessions with their sets and reps, and related planned items. Other exercises, workouts, and the coach conversation remain. Export a backup first.`,
            "Permanently delete",
            () => {
              if (session()?.exerciseId === id) {
                stopSensor();
                audio.stop();
                runtime.data.active = null;
              }
              runtime.data.exercises = runtime.data.exercises.filter((e) => e.id !== id);
              runtime.data.sessions = runtime.data.sessions.filter((s) => s.exerciseId !== id);
              for (const record of [...runtime.data.gymSessions, ...runtime.data.templates])
                record.exercises = record.exercises.filter((item) => item.exerciseId !== id);
              runtime.data.plan = runtime.data.plan.filter((i) => i.exerciseId !== id);
              for (const s of runtime.data.sessions) {
                if (s.nextExercise?.exerciseId === id) delete s.nextExercise;
                for (const set of s.sets)
                  if (set.coach)
                    set.coach.suggestions = set.coach.suggestions.filter(
                      (a) => a.type === "plan" || a.exerciseId !== id,
                    );
              }
              for (const m of runtime.data.conversation)
                if (m.suggestions)
                  m.suggestions = m.suggestions.filter((s) => {
                    if (s.type !== "plan") return s.exerciseId !== id;
                    s.items = s.items.filter((i) => i.exerciseId !== id);
                    return s.items.length;
                  });
              runtime.pendingCoachMessage = null;
              stopVoice();
              save(true);
              runtime.page = "exercises";
              render();
            },
          );
          break;
        }
        case "rest":
          finishSet();
          break;
        case "resume":
          await resume();
          break;
        case "manual-mode":
          useManual();
          break;
        case "manual-stroke":
          manualStroke();
          break;
        case "voice":
          toggleVoice();
          break;
        case "set-decision":
          if (button.dataset.decision === "accepted" || button.dataset.decision === "denied")
            decideSet(id, button.dataset.decision);
          break;
        case "finish-set":
          finishSet();
          break;
        case "next-set":
          await nextSet();
          break;
        case "finish-workout":
          finishWorkout();
          break;
        case "discard-workout":
          discardWorkout(id);
          break;
        case "load-minus":
          if (!runtime.data.active) break;
          changeLoad(runtime.data.active.load - runtime.data.active.increment);
          break;
        case "load-plus":
          if (!runtime.data.active) break;
          changeLoad(runtime.data.active.load + runtime.data.active.increment);
          break;
        case "exact-load":
          if (!runtime.data.active) break;
          if (!betweenReps()) return notify("Change load only between reps.");
          openDialog(
            "Set the exact load",
            () => (
              <form>
                <label class={"field"}>
                  {"Load (kg)"}
                  <input
                    name={"load"}
                    type={"number"}
                    min={"0"}
                    max={"1000"}
                    step={"any"}
                    required
                    value={runtime.data.active?.load}
                  />
                </label>
                <button class={"button full-width"} type={"submit"}>
                  {"Apply load"}
                </button>
              </form>
            ),
            (form) => {
              const value = Number(form.get("load"));
              if (changeLoad(value)) dialog.close();
            },
          );
          break;
        case "undo-rep":
          correctRep(true);
          break;
        case "add-rep":
          correctRep(false);
          break;
        case "session":
          showSession(id);
          break;
        case "edit-set":
          editSet(button.dataset.session, id);
          break;
        case "delete-set": {
          const s = runtime.data.sessions.find((s) => s.id === button.dataset.session);
          if (!s) return notify("This workout is no longer available.");
          confirmAction(
            "Delete this whole set?",
            "This removes this set, its load, and all its rep events. Other sets remain. You can undo for 15 seconds.",
            "Delete set",
            () =>
              deleteSavedSet(
                runtime.data.sessions.find((current) => current.id === s.id),
                id,
              ),
          );
          break;
        }
        case "clear-filters":
          runtime.historyExercise = "";
          runtime.historyDate = "";
          navigate("history");
          break;
        case "mute":
          runtime.data.settings.muted = !runtime.data.settings.muted;
          if (runtime.data.settings.muted) audio.stop();
          else if (!runtime.data.active?.restPaused) await audio.activate();
          save();
          render();
          break;
        case "test-audio": {
          if (runtime.data.active?.restPaused)
            return notify("Resume your workout before playing audio.");
          const activation = audio.activate();
          audio.cue("start", "Ready when you are.", true);
          const activated = await activation;
          if (!runtime.data.settings.speech && activated)
            audio.cue("start", "Ready when you are.", true);
          notify(
            runtime.data.settings.muted
              ? "Audio is muted. Unmute to hear cues."
              : activated || (runtime.data.settings.speech && window.speechSynthesis)
                ? "Audio enabled. Use your phone's media volume for loudness."
                : "Audio unavailable. Visual controls still work.",
          );
          break;
        }
        case "export":
          exportData();
          break;
        case "export-original":
          exportData(true);
          break;
        case "delete-all":
          confirmAction(
            "Reset all local app data?",
            "Export a backup first. This removes workouts, reps, custom exercise changes, preferences, plans and coach messages, then restores all 29 base exercises. Downloaded model assets are separate.",
            "Reset all local data",
            async () => {
              const next = defaults();
              runtime.pendingSaves++;
              updateStorage();
              try {
                await persistence.replace(next);
              } catch {
                return notify(
                  "Unable to reset data: storage access is blocked. Existing data is unchanged.",
                );
              } finally {
                runtime.pendingSaves--;
                updateStorage();
              }
              stopSensor();
              stopVoice();
              audio.stop();
              runtime.wakeLock?.release();
              runtime.data = next;
              audio.settings = runtime.data.settings;
              runtime.damaged = false;
              runtime.storageError = null;
              runtime.unsaved = false;
              runtime.needsFullSave = false;
              runtime.undoAction = null;
              runtime.pendingCoachMessage = null;
              coach.invalidate();
              navigate("home", {
                replace: true,
              });
              notify("Data reset. The full 29-exercise library is restored.");
              if (navigator.gpu && !coach.engine && !coach.loading) enableModel();
            },
          );
          break;
        case "clear-history":
          confirmAction(
            "Clear workout history?",
            "This removes workouts, rep events, per-set coaching decisions, plans and coach messages. Your customized exercises, loads and preferences remain.",
            "Clear history",
            () => {
              stopSensor();
              stopVoice();
              audio.stop();
              runtime.wakeLock?.release();
              runtime.data.sessions = [];
              runtime.data.gymSessions = runtime.data.gymSessions.filter(
                (gym) => gym.state === "pending",
              );
              runtime.data.active = null;
              runtime.data.plan = [];
              runtime.data.planSession = null;
              runtime.data.conversation = [];
              runtime.undoAction = null;
              runtime.pendingCoachMessage = null;
              save(true);
              render();
              notify("Workout history cleared. Your exercise library is unchanged.");
            },
          );
          break;
        case "clear-conversation":
          confirmAction(
            "Clear coach conversation?",
            "All locally saved coach messages and proposals will be removed. Accepted plans, exercises and workouts remain.",
            "Clear conversation",
            () => {
              runtime.data.conversation = [];
              runtime.pendingCoachMessage = null;
              save(true);
              render();
            },
          );
          break;
        case "accept-suggestion":
          acceptSuggestion(Number(button.dataset.index));
          break;
        case "decline-suggestion": {
          const s = pendingProposals()[Number(button.dataset.index)];
          if (!s) break;
          recordProposalDecision(
            s,
            "denied",
            s.type === "plan"
              ? "Declined proposed session plan."
              : `Declined ${exercise(s.exerciseId)?.name} ${s.type} suggestion.`,
          );
          save(true);
          render();
          break;
        }
        case "dictate":
          dictate();
          break;
        case "live-coach":
          openDialog(
            "Ask coach",
            () => (
              <>
                <p>
                  {
                    "Ask about your progress, last set, or next exercise. Rep tracking continues while the coach responds."
                  }
                </p>
                <div id={"live-coach-reply"} role={"status"}></div>
                <form id={"live-coach-form"}>
                  <label class={"field"}>
                    {"Message"}
                    <textarea
                      id={"live-coach-message"}
                      name={"message"}
                      required
                      maxlength={"2000"}
                    ></textarea>
                  </label>
                  <div class={"dialog-actions"}>
                    <button
                      class={"icon-button"}
                      type={"button"}
                      data-action={"dictate"}
                      aria-label={"Dictate message"}
                    >
                      {icon("mic")}
                    </button>
                    <button class={"button"} type={"submit"}>
                      {"Ask coach"}
                    </button>
                  </div>
                </form>
              </>
            ),
            (form) => {
              const message = String(form.get("message"));
              sendCoach(message);
            },
          );
          break;
        case "persist-storage":
          try {
            notify(
              (await navigator.storage?.persist?.())
                ? "Persistent storage granted. Still keep backups."
                : "Persistent storage was not granted. Keep regular backups.",
            );
          } catch {
            notify("Persistent storage unavailable. Keep regular backups.");
          }
          break;
        case "install":
          if (runtime.installPrompt) {
            await runtime.installPrompt.prompt();
            runtime.installPrompt = null;
          } else notify("Chrome: browser menu → Install app. Safari: Share → Add to Home Screen.");
          break;
      }
    },
    {
      signal: lifetime.signal,
    },
  );
  document.addEventListener(
    "change",
    (event) => {
      if (!(
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement ||
        event.target instanceof HTMLTextAreaElement
      ))
        return;
      if (event.target.closest<HTMLFormElement>("#settings-form")) saveSettings(event.target);
      if (event.target.name?.startsWith("remove-")) {
        const duration = document.querySelector<HTMLInputElement>(
          `[name="duration-${event.target.name.slice(7)}"]`,
        );
        if (duration && event.target instanceof HTMLInputElement)
          duration.disabled = event.target.checked;
      }
      if (event.target.id === "library-group") {
        runtime.libraryGroup = event.target.value;
        views.mount(document.querySelector<HTMLElement>("#library-results")!, () =>
          groupedLibrary(),
        );
      }
      if (event.target.id === "history-exercise") {
        runtime.historyExercise = event.target.value;
        navigate("history", {
          replace: true,
          focus: false,
        });
      }
      if (event.target.id === "history-date") {
        runtime.historyDate = event.target.value;
        navigate("history", {
          replace: true,
          focus: false,
        });
      }
      if (event.target.id === "import-file" && event.target instanceof HTMLInputElement) {
        const file = event.target.files?.[0];
        event.target.value = "";
        importFile(file);
      }
    },
    {
      signal: lifetime.signal,
    },
  );
  document.addEventListener(
    "input",
    (event) => {
      if (!(
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement ||
        event.target instanceof HTMLTextAreaElement
      ))
        return;
      if (event.target.closest<HTMLFormElement>("#settings-form")) saveSettings(event.target);
      if (event.target.id === "library-search") {
        runtime.librarySearch = event.target.value;
        views.mount(document.querySelector<HTMLElement>("#library-results")!, () =>
          groupedLibrary(dialog.open),
        );
      }
    },
    {
      signal: lifetime.signal,
    },
  );
  document.addEventListener(
    "submit",
    (event) => {
      if (!(event.target instanceof HTMLFormElement)) return;
      if (event.target.id === "settings-form") event.preventDefault();
      if (event.target.id === "coach-form") {
        event.preventDefault();
        const message = new FormData(event.target).get("message");
        event.target.reset();
        sendCoach(String(message));
      }
    },
    {
      signal: lifetime.signal,
    },
  );
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) {
        leaveForRest();
        audio.stop();
        stopVoice();
      }
    },
    {
      signal: lifetime.signal,
    },
  );
  window.addEventListener(
    "pagehide",
    () => {
      leaveForRest();
      save();
      audio.stop();
      stopVoice();
    },
    {
      signal: lifetime.signal,
    },
  );
  window.addEventListener(
    "beforeunload",
    (event) => {
      if (!runtime.pendingSaves && !runtime.unsaved) return;
      event.preventDefault();
      event.returnValue = "";
    },
    {
      signal: lifetime.signal,
    },
  );
  window.addEventListener(
    "beforeinstallprompt",
    (event: Event) => {
      if (!("prompt" in event) || typeof event.prompt !== "function") return;
      event.preventDefault();
      runtime.installPrompt = event as InstallPromptEvent;
    },
    {
      signal: lifetime.signal,
    },
  );
}
