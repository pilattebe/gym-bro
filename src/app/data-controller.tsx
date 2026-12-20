import type { AppData, MergeReport, PlanItem, WorkoutSession } from "../domain/model";
import {
  bounds,
  chronological,
  localDate,
  merge,
  migrate,
  recoverActive,
  snapshot,
  validate,
} from "../domain/store";
import type { WorkoutNumbers } from "../ui/context";
import type { AppContext } from "./context";
import { errorMessage } from "./errors";
export function createDataController(
  context: () => AppContext,
): Pick<
  AppContext,
  | "backupInfo"
  | "updatePlanItem"
  | "finishPlan"
  | "numericValues"
  | "validValues"
  | "refreshWorkingLoad"
  | "removeEmptySession"
  | "deleteSavedSet"
  | "exportData"
  | "importFile"
> {
  function backupInfo(): {
    reps: number;
    newReps: number;
    text: string;
  } {
    const { date, state: runtime } = context();
    const reps = runtime.data.sessions
      .filter((s) => s.completedAt)
      .reduce((n, s) => n + s.sets.reduce((count, set) => count + set.reps.length, 0), 0);
    const newReps = Math.max(0, reps - (runtime.data.settings.backupReps || 0));
    return {
      reps,
      newReps,
      text: runtime.data.settings.lastBackupAt
        ? `Last backup exported ${date(runtime.data.settings.lastBackupAt)}. ${newReps} new recorded reps since then.`
        : "No backup exported yet. Keep a copy outside this browser.",
    };
  }
  function updatePlanItem(
    s: WorkoutSession | undefined,
    state: NonNullable<PlanItem["state"]>,
  ): void {
    const { state: runtime } = context();
    const gym = runtime.data.gymSessions.find((gym) => gym.id === s?.gymSessionId);
    const block = gym?.exercises.find((item) => item.id === s?.gymExerciseId);
    if (block) block.state = gym?.state === "completed" && state === "pending" ? "skipped" : state;
    if (!s || !runtime.data.planSession || s.planId !== runtime.data.planSession.id) return;
    const item = runtime.data.plan.find(
      (i) => i.id === s.planItemId && i.exerciseId === s.exerciseId,
    );
    if (item)
      item.state = runtime.data.planSession.completedAt && state === "pending" ? "skipped" : state;
  }
  function finishPlan(): void {
    const { confirmAction, notify, render, save, state: runtime } = context();
    if (!runtime.data.planSession || runtime.data.planSession.completedAt) return;
    if (runtime.data.active)
      return notify("Finish your current exercise before finishing the session plan.");
    confirmAction(
      "Finish this session plan?",
      "Completed exercises remain saved. All remaining planned exercises will be marked skipped; this does not delete history or start training.",
      "Finish plan",
      async () => {
        if (!runtime.data.planSession) return;
        for (const item of runtime.data.plan)
          if (item.state === "pending" || item.state === "active") item.state = "skipped";
        runtime.data.planSession.completedAt = new Date().toISOString();
        const gym = runtime.data.gymSessions.find((gym) => gym.id === runtime.data.planSession?.id);
        if (gym) {
          gym.exercises = runtime.data.plan.map((item) => ({
            ...item,
            id: item.id!,
            state: item.state || "skipped",
          }));
          gym.state = "completed";
          gym.completedAt = runtime.data.planSession.completedAt;
        }
        runtime.data.conversation.push({
          role: "user",
          date: runtime.data.planSession.completedAt,
          content: `Finished accepted session plan: ${runtime.data.plan.filter((i) => i.state === "completed").length} completed, ${runtime.data.plan.filter((i) => i.state === "skipped").length} skipped.`,
        });
        await save(true);
        render();
      },
    );
  }
  function numericValues(form: FormData): WorkoutNumbers {
    return {
      load: Number(form.get("load")),
      increment: Number(form.get("increment")),
      target: Number(form.get("target")),
      sets: Number(form.get("sets")),
      rest: Number(form.get("rest")),
    };
  }
  function validValues(v: WorkoutNumbers): boolean {
    return (
      bounds(v.load, 0, 1000) &&
      bounds(v.increment, 0.25, 100) &&
      Number.isInteger(v.target) &&
      bounds(v.target, 1, 100) &&
      Number.isInteger(v.sets) &&
      bounds(v.sets, 1, 20) &&
      bounds(v.rest, 0, 1800)
    );
  }
  function refreshWorkingLoad(id: string): void {
    const { exercise, state: runtime } = context();
    const last = chronological(runtime.data.sessions)
      .filter((s) => s.exerciseId === id && s.completedAt)
      .flatMap((s) => s.sets)
      .at(-1);
    const e = exercise(id);
    if (last && e) e.load = last.load;
  }
  function removeEmptySession(s: WorkoutSession): void {
    const { state: runtime, updatePlanItem } = context();
    if (s.sets.length || runtime.data.active?.sessionId === s.id) return;
    updatePlanItem(s, "pending");
    runtime.data.sessions = runtime.data.sessions.filter((x) => x.id !== s.id);
  }
  function deleteSavedSet(s: WorkoutSession | undefined, id: string | undefined): void {
    const {
      dialog,
      exercise,
      navigate,
      notify,
      offerUndo,
      refreshWorkingLoad,
      removeEmptySession,
      save,
      state: runtime,
      updatePlanItem,
    } = context();
    if (!s) return notify("This workout is no longer available.");
    const original = structuredClone(s),
      index = s.sets.findIndex((set) => set.id === id);
    if (index < 0 || runtime.data.active?.sessionId === s.id) return;
    s.sets.splice(index, 1);
    delete s.nextExercise;
    removeEmptySession(s);
    refreshWorkingLoad(s.exerciseId);
    save(true);
    dialog.close();
    navigate(
      "history",
      s.sets.length
        ? {
            sessionId: s.id,
          }
        : {},
    );
    offerUndo("Set deleted.", () => {
      if (!exercise(original.exerciseId))
        return notify("Restore the exercise before undoing this deletion.");
      const current = runtime.data.sessions.find((x) => x.id === s.id);
      if (current)
        current.sets.splice(Math.min(index, current.sets.length), 0, original.sets[index]!);
      else
        runtime.data.sessions.push({
          ...original,
          sets: [original.sets[index]!],
        });
      runtime.data.sessions = chronological(runtime.data.sessions);
      updatePlanItem(original, "completed");
      refreshWorkingLoad(original.exerciseId);
      save(true);
      navigate("history", {
        sessionId: s.id,
      });
      return true;
    });
  }
  function exportData(original = false): void {
    const { backupInfo, render, save, savedRaw, state: runtime, tick } = context();
    let content;
    if (original) content = savedRaw || "";
    else {
      if (runtime.data.active) tick();
      runtime.data.settings.lastBackupAt = new Date().toISOString();
      runtime.data.settings.backupReps = backupInfo().reps;
      content = JSON.stringify(snapshot(runtime.data), null, 2);
      save(false, null);
      const freshness = document.querySelector<HTMLElement>("#backup-freshness");
      if (freshness) freshness.textContent = backupInfo().text;
      if (runtime.page === "home") render();
    }
    const url = URL.createObjectURL(
      new Blob([content], {
        type: "application/json",
      }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `gym-bro-${original ? "recovery-" : ""}${localDate()}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function importFile(file: File | undefined): Promise<void> {
    const {
      audio,
      coach,
      dialog,
      escape,
      lifetime,
      notify,
      openDialog,
      persistence,
      render,
      state: runtime,
      stopSensor,
      stopVoice,
      updateStorage,
      views,
    } = context();
    if (!file) return;
    let incoming: AppData;
    try {
      if (file.size > 20000000) throw new Error("Backup exceeds 20 MB.");
      incoming = migrate(validate(JSON.parse(await file.text())));
    } catch (error) {
      return notify(`Import rejected. ${errorMessage(error)} Existing data is unchanged.`);
    }
    if (runtime.data.active) return notify("Finish the current workout before importing a backup.");
    const changes: Partial<MergeReport> = {};
    let mergeError = "";
    if (!runtime.damaged)
      try {
        merge(runtime.data, incoming, changes);
      } catch (error) {
        mergeError = errorMessage(error);
      }
    openDialog(
      "Preview your backup",
      () => (
        <>
          <p>
            <strong>
              {incoming.exercises.length}
              {" exercises \xB7 "}
              {incoming.sessions.length}
              {" sessions \xB7 "}
              {incoming.sessions.flatMap((s) => s.sets).length}
              {" sets \xB7 "}
              {incoming.conversation.length}
              {" coach messages."}
            </strong>
          </p>
          <form id={"import-form"}>
            <label class={"field"}>
              {"Import mode"}
              <select name={"mode"}>
                <option
                  value={"merge"}
                  {...(runtime.damaged || mergeError
                    ? {
                        disabled: true,
                      }
                    : {})}
                >
                  {"Merge \u2014 keep current data"}
                </option>
                <option
                  value={"replace"}
                  {...(runtime.damaged || mergeError
                    ? {
                        selected: true,
                      }
                    : {})}
                >
                  {"Replace all current data"}
                </option>
              </select>
            </label>
            <div id={"import-changes"}></div>
            <p class={"fine-print"}>
              {
                "Merge preserves current preferences, skips previously imported records even after a conflict was copied, and remaps exercise references. Incoming unfinished sessions become historical. Zero-rep sets are ignored. Replace restores the backup with any active workout in Rest. Download a backup before replacing."
              }
            </p>
            <label class={"confirm-checkbox"}>
              <input name={"confirm"} type={"checkbox"} required />
              {"I understand the selected mode and confirm this import."}
            </label>
            <button class={"button full-width"} type={"submit"}>
              {"Confirm import"}
            </button>
          </form>
        </>
      ),
      async (form, root) => {
        const submit = root.querySelector<HTMLButtonElement>("[type='submit']")!;
        submit.disabled = true;
        runtime.pendingSaves++;
        updateStorage();
        try {
          const next =
            form.get("mode") === "replace"
              ? structuredClone(incoming)
              : merge(runtime.data, incoming);
          recoverActive(next);
          validate(next);
          await persistence.replace(next);
          stopSensor();
          stopVoice();
          audio.stop();
          runtime.data = next;
          audio.settings = runtime.data.settings;
          runtime.damaged = false;
          runtime.storageError = null;
          runtime.unsaved = false;
          runtime.needsFullSave = false;
          runtime.undoAction = null;
          coach.invalidate();
          dialog.close();
          runtime.page = runtime.data.active ? "live" : "home";
          render();
          notify("Backup imported and saved on this device.");
        } catch (error) {
          submit.disabled = false;
          notify(`Import could not be saved. Existing data is unchanged. ${errorMessage(error)}`);
        } finally {
          runtime.pendingSaves--;
          updateStorage();
        }
      },
    );
    const mode = dialog.querySelector<HTMLInputElement>("[name=mode]")!;
    const updatePreview = () => {
      views.mount(dialog.querySelector<HTMLElement>("#import-changes")!, () =>
        mode.value === "merge" ? (
          Object.entries(changes).map(([kind, counts]) => (
            <p>
              <strong>
                {escape(kind)}
                {":"}
              </strong>{" "}
              {counts.added}
              {" new \xB7 "}
              {counts.conflicts}
              {" copied conflicts \xB7 "}
              {counts.skipped}
              {" skipped duplicates"}
            </p>
          ))
        ) : (
          <>
            <p>
              {"Replace "}
              {runtime.data.exercises.length}
              {" current exercises and "}
              {runtime.data.sessions.length}
              {" workouts with this backup's records."}
            </p>
            {mergeError ? (
              <p>
                {"Merge is unavailable: "}
                {escape(mergeError)}
              </p>
            ) : (
              ""
            )}
          </>
        ),
      );
    };
    mode.addEventListener("change", updatePreview, {
      signal: lifetime.signal,
    });
    updatePreview();
  }
  return {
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
  };
}
