import type { ExercisePlanItem, GymSession, SessionTemplate } from "../domain/model";
import { activateGymSession, createGymSession, sessionExercises } from "../domain/sessions";
import { validate } from "../domain/store";
import { uid } from "../domain/time";
import { validateEditedList } from "../domain/session-editing";
import { sessionEditor } from "../features/session-editor";
import { nextExerciseAdvice, nextExerciseOptions } from "../services/coach";
import type { SessionDraft } from "../features/session-editor";
import type { SessionEditorAI } from "../features/session-editor";
import { editSessionList } from "../services/session-editor";
import type { AppContext } from "./context";
import { errorMessage } from "./errors";

export function createSessionsController(
  context: () => AppContext,
): Pick<AppContext, "handleSessionAction" | "queueSessionPlan"> {
  let editor: {
    draft: SessionDraft;
    template: boolean;
    id?: string;
    label: string;
    start: boolean;
    singleExercise: boolean;
    ai: SessionEditorAI;
  } | null = null;

  function commit(gymId?: string): void {
    const { save, render, state: runtime } = context();
    const gym = runtime.data.gymSessions.find((gym) => gym.id === gymId && gym.state === "active");
    const source =
      gym &&
      runtime.data.sessions.findLast(
        (workout) => workout.gymSessionId === gym.id && workout.completedAt && workout.sets.length,
      );
    if (source && !runtime.data.active) {
      const options = nextExerciseOptions(runtime.data);
      const result = nextExerciseAdvice(
        runtime.data,
        options.candidates[0],
        options.planned,
        source.id,
      );
      const next = result.suggestions.find((suggestion) => suggestion.type === "exercise");
      const previous = source.nextExercise;
      source.nextExercise = {
        status: "unavailable",
        message: `Based on your saved workouts, ${result.message.charAt(0).toLowerCase()}${result.message.slice(1)}`,
        ...(next ? { exerciseId: next.exerciseId } : {}),
        ...(result.setup ? { setup: result.setup } : {}),
        ...(previous?.exerciseId === next?.exerciseId && previous?.response
          ? { response: previous.response }
          : {}),
        planId: gym!.id,
        planCompletedAt: gym!.completedAt,
      };
    }
    save(true);
    render();
  }

  function queueSessionPlan(
    items: ExercisePlanItem[],
    name = "Coach session",
    plannedDate: string | null = null,
  ): GymSession {
    const { state: runtime } = context();
    if (runtime.data.gymSessions.length >= 10000) throw new Error("The session queue is full.");
    const gym = createGymSession(name, items, plannedDate);
    runtime.data.gymSessions.push(gym);
    if (!runtime.data.gymSessions.some((session) => session.state === "active")) {
      runtime.data.plan = gym.exercises;
      runtime.data.planSession = {
        id: gym.id,
        ...(gym.proposalId ? { proposalId: gym.proposalId } : {}),
        completedAt: null,
      };
    }
    return gym;
  }

  function readDraft(form: FormData): void {
    if (!editor) return;
    editor.draft.name = String(form.get("name") || "").trim();
    editor.draft.plannedDate = String(form.get("plannedDate") || "") || null;
    editor.ai.request = String(form.get("ai-request") || "");
    for (const item of editor.draft.exercises) {
      if (item.state === "completed" || item.state === "active") continue;
      const before = structuredClone(item);
      item.exerciseId = String(form.get(`exercise-${item.id}`) || item.exerciseId);
      for (const key of ["sets", "target", "load", "rest"] as const)
        item[key] = Number(form.get(`${key}-${item.id}`));
      if (
        item.exerciseId !== before.exerciseId ||
        (["sets", "target", "load", "rest"] as const).some((key) => item[key] !== before[key])
      )
        delete item.setups;
      else if (item.setups) {
        item.setups = item.setups.map((setup, index) => ({
          target: Number(form.get(`planned-target-${item.id}-${index}`) ?? setup.target),
          load: Number(form.get(`planned-load-${item.id}-${index}`) ?? setup.load),
          rest: Number(form.get(`planned-rest-${item.id}-${index}`) ?? setup.rest),
        }));
        Object.assign(item, item.setups[0]);
      }
    }
  }

  function showEditor(): void {
    const { dialog, notify, openDialog, setup, state: runtime } = context();
    const current = editor;
    if (!current) return;
    openDialog(
      current.template
        ? "Session template"
        : current.singleExercise
          ? "Start your session"
          : "Plan your session",
      () =>
        sessionEditor(
          current.draft,
          runtime.data.exercises,
          current.template,
          current.label,
          current.template ? undefined : current.ai,
          current.singleExercise,
        ),
      (form) => {
        readDraft(form);
        if (!current.draft.exercises.some((item) => item.state !== "skipped"))
          return notify("Include at least one exercise.");
        const data = structuredClone(runtime.data);
        let gymId = current.id;
        try {
          if (current.template) {
            const record: SessionTemplate = {
              id: current.id || uid(),
              name: current.draft.name,
              exercises: current.draft.exercises,
            };
            const index = data.templates.findIndex((template) => template.id === current.id);
            if (current.id && index < 0)
              throw new Error("This template was removed in another window.");
            if (index < 0) data.templates.push(record);
            else data.templates[index] = record;
          } else {
            const existing = data.gymSessions.find((gym) => gym.id === current.id);
            if (current.id && !existing)
              throw new Error("This session was removed in another window.");
            if (existing && !["pending", "active"].includes(existing.state))
              throw new Error("This session has already ended.");
            if (
              existing &&
              data.sessions.find((workout) => workout.id === data.active?.sessionId)
                ?.gymSessionId === existing.id
            )
              throw new Error("Finish your current exercise before editing its session.");
            if (existing) Object.assign(existing, current.draft, { planned: true });
            else {
              const gym = createGymSession(current.draft.name, [], current.draft.plannedDate);
              gym.exercises = structuredClone(current.draft.exercises);
              if (current.start) activateGymSession(data, gym);
              data.gymSessions.push(gym);
              gymId = gym.id;
            }
            const selected = data.gymSessions.find((gym) => gym.id === data.planSession?.id);
            if (selected) data.plan = selected.exercises;
          }
          runtime.data = validate(data);
        } catch (error) {
          return notify(errorMessage(error));
        }
        editor = null;
        dialog.close();
        commit(current.template ? undefined : gymId);
        if (current.start) {
          const first = runtime.data.plan.findIndex((item) => item.state === "pending");
          if (first >= 0) setup(runtime.data.plan[first]!.exerciseId, first);
        }
      },
    );
  }

  function edit(
    template: boolean,
    record?: GymSession | SessionTemplate,
    duplicate = false,
    start = false,
  ): void {
    const { state: runtime, notify } = context();
    const first = runtime.data.exercises.find((exercise) => !exercise.archived);
    if (!first && !record) return notify("Add an exercise to the library first.");
    const exercises = record
      ? structuredClone(record.exercises)
      : start
        ? []
        : sessionExercises([{ ...first!, exerciseId: first!.id }]);
    if (duplicate)
      for (const item of exercises) {
        item.id = uid();
        if (item.state !== "skipped") item.state = "pending";
      }
    editor = {
      template,
      start: start && !record,
      singleExercise: start,
      ai: { request: "", busy: false, status: "" },
      ...(record && !duplicate ? { id: record.id } : {}),
      label: template
        ? "Save template"
        : record && !duplicate
          ? "Save session"
          : start
            ? "Start session"
            : "Queue session",
      draft: {
        name: record
          ? `${record.name}${duplicate && template ? " copy" : ""}`
          : template
            ? "New template"
            : "Gym session",
        plannedDate: record && "plannedDate" in record && !duplicate ? record.plannedDate : null,
        exercises,
      },
    };
    showEditor();
  }

  async function editWithAI(): Promise<void> {
    const { coach, dialog, sendCoach, state: runtime } = context();
    const current = editor;
    const form = dialog.querySelector<HTMLFormElement>("#session-editor");
    if (!current || current.template || current.ai.busy || !form) return;
    readDraft(new FormData(form));
    const snapshot = JSON.stringify(current.draft);
    const request = current.ai.request;
    current.ai.busy = true;
    current.ai.status = "Updating this exercise list...";
    showEditor();
    try {
      const result = await editSessionList(
        coach,
        request,
        structuredClone(current.draft.exercises),
        structuredClone(runtime.data),
      );
      const latest = dialog.querySelector<HTMLFormElement>("#session-editor");
      if (editor !== current || !dialog.open || !latest) return;
      readDraft(new FormData(latest));
      if (JSON.stringify(current.draft) !== snapshot) {
        current.ai.status = "Your draft changed while AI was working. Send the request again.";
      } else {
        current.draft.exercises = validateEditedList(
          result.items,
          current.draft.exercises,
          runtime.data,
        );
        current.ai.status =
          result.source === "saved-data"
            ? "Updated from your saved workout data. Review the list."
            : "Exercise list updated. Review the changes.";
        if (current.ai.request === request) current.ai.request = "";
      }
    } catch (error) {
      const latest = dialog.querySelector<HTMLFormElement>("#session-editor");
      if (editor !== current || !dialog.open || !latest) return;
      readDraft(new FormData(latest));
      current.ai.status = errorMessage(error);
    } finally {
      current.ai.busy = false;
      if (editor === current && dialog.open && dialog.querySelector("#session-editor"))
        showEditor();
      if (runtime.pendingCoachMessage && !coach.busy) {
        const message = runtime.pendingCoachMessage;
        runtime.pendingCoachMessage = null;
        void sendCoach(message);
      }
    }
  }

  function handleEditor(action: string, index: number): void {
    const { dialog, state: runtime } = context();
    if (!editor) return;
    const form = dialog.querySelector<HTMLFormElement>("#session-editor");
    if (!form) return;
    readDraft(new FormData(form));
    const items = editor.draft.exercises;
    if (action === "gym-editor-add" && items.length < 20) {
      const exercise = runtime.data.exercises.find((exercise) => !exercise.archived);
      if (exercise) items.push(...sessionExercises([{ ...exercise, exerciseId: exercise.id }]));
    } else {
      const item = items[index];
      if (!item || item.state === "completed" || item.state === "active") return;
      if (action === "gym-editor-remove") items.splice(index, 1);
      else if (action === "gym-editor-skip")
        item.state = item.state === "skipped" ? "pending" : "skipped";
      else {
        const target = index + (action === "gym-editor-up" ? -1 : 1);
        const neighbor = items[target];
        if (!neighbor || neighbor.state === "completed" || neighbor.state === "active") return;
        items[index] = neighbor;
        items[target] = item;
      }
    }
    showEditor();
  }

  function handleSessionAction(action: string, button: HTMLElement): boolean {
    if (!action.startsWith("gym-") && !action.startsWith("template-")) return false;
    const { state: runtime, notify, confirmAction, setup, navigate } = context();
    if (runtime.damaged) {
      notify("Recover your preserved data in Settings before changing sessions.");
      return true;
    }
    const id = button.dataset.id;
    const index = Number(button.dataset.index);
    const gym = runtime.data.gymSessions.find((gym) => gym.id === id);
    const template = runtime.data.templates.find((template) => template.id === id);
    try {
      if (action === "gym-editor-ai") void editWithAI();
      else if (action.startsWith("gym-editor-")) handleEditor(action, index);
      else if (action === "gym-new") edit(false);
      else if (action === "gym-new-start")
        edit(
          false,
          runtime.data.gymSessions.find((gym) => gym.state === "active"),
          false,
          true,
        );
      else if (action === "template-new") edit(true);
      else if (action === "template-edit" && template) edit(true, template);
      else if (action === "template-duplicate" && template) edit(true, template, true);
      else if (action === "template-queue" && template) {
        edit(
          false,
          { ...template, exercises: template.exercises.filter((item) => item.state !== "skipped") },
          true,
        );
      } else if (action === "template-delete" && template) {
        confirmAction(
          "Delete this template?",
          "Queued sessions and recorded workouts will remain unchanged.",
          "Delete template",
          () => {
            runtime.data.templates = runtime.data.templates.filter((record) => record.id !== id);
            commit();
          },
        );
      } else if (gym) {
        if (action === "gym-edit") edit(false, gym);
        else if (action === "gym-save-template") edit(true, gym, true);
        else if (action === "gym-repeat") edit(false, gym, true);
        else if (action === "gym-start") {
          activateGymSession(runtime.data, gym);
          commit();
          navigate("home");
        } else if (action === "gym-exercise-start") {
          if (gym.state !== "active") throw new Error("Start this session first.");
          const item = gym.exercises[index];
          if (!item || item.state !== "pending")
            throw new Error("This exercise is no longer pending.");
          runtime.data.plan = gym.exercises;
          runtime.data.planSession = {
            id: gym.id,
            ...(gym.proposalId ? { proposalId: gym.proposalId } : {}),
            completedAt: null,
          };
          setup(item.exerciseId, index);
        } else if (action === "gym-exercise-skip") {
          const item = gym.exercises[index];
          if (runtime.data.active || gym.state !== "active" || item?.state !== "pending")
            throw new Error("Finish the current exercise before changing the session.");
          item.state = "skipped";
          runtime.data.plan = gym.exercises;
          commit(gym.id);
        } else if (action === "gym-finish" || action === "gym-skip") {
          if (action === "gym-finish" && (runtime.data.active || gym.state !== "active"))
            throw new Error("Finish your current exercise before finishing the session.");
          if (action === "gym-skip" && gym.state !== "pending")
            throw new Error("Only a queued session can be skipped.");
          confirmAction(
            action === "gym-finish" ? "Finish this session?" : "Skip this session?",
            "Recorded exercises remain saved. Remaining exercises will be marked skipped.",
            action === "gym-finish" ? "Finish session" : "Skip session",
            () => {
              const current = runtime.data.gymSessions.find((record) => record.id === id);
              if (!current || runtime.data.active || !["pending", "active"].includes(current.state))
                return notify("The session changed. Review it before continuing.");
              for (const item of current.exercises)
                if (item.state === "pending") item.state = "skipped";
              current.state = action === "gym-finish" ? "completed" : "skipped";
              current.completedAt = new Date().toISOString();
              if (runtime.data.planSession?.id === current.id) {
                runtime.data.plan = current.exercises;
                runtime.data.planSession.completedAt = current.completedAt;
              }
              commit();
              navigate("history");
            },
          );
        } else if (action === "gym-up" || action === "gym-down") {
          const queue = runtime.data.gymSessions.filter((record) => record.state === "pending");
          const position = queue.indexOf(gym);
          const neighbor = queue[position + (action === "gym-up" ? -1 : 1)];
          if (gym.state !== "pending" || !neighbor) return true;
          const first = runtime.data.gymSessions.indexOf(gym);
          const second = runtime.data.gymSessions.indexOf(neighbor);
          runtime.data.gymSessions[first] = neighbor;
          runtime.data.gymSessions[second] = gym;
          commit();
        }
      }
    } catch (error) {
      notify(errorMessage(error));
    }
    return true;
  }
  return { handleSessionAction, queueSessionPlan };
}
