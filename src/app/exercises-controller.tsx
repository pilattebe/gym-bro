import type { Exercise, MachinePosition, WorkoutSession } from "../domain/model";
import { attachWorkout } from "../domain/sessions";
import { chronological, localDate, makeSet, uid } from "../domain/store";
import type { AppContext } from "./context";
export function createExercisesController(
  context: () => AppContext,
): Pick<
  AppContext,
  "readPositions" | "editPositions" | "editExercise" | "chooseExercise" | "setup"
> {
  function readPositions(
    form: FormData,
    root: ParentNode,
    editable: boolean = false,
  ): MachinePosition[] {
    const { state: runtime } = context();
    return [...root.querySelectorAll<HTMLElement>("[data-position-id]")].map((el) => {
      const id = el.dataset.positionId || uid();
      return {
        id,
        label: editable
          ? String(form.get(`position-label-${id}`)).trim()
          : runtime.data.active?.positions.find((p) => p.id === id)?.label || "Position",
        value: String(form.get(`position-value-${id}`)).trim(),
      };
    });
  }
  function editPositions(): void {
    const {
      betweenReps,
      dialog,
      exercise,
      notify,
      openDialog,
      positionFields,
      readPositions,
      render,
      save,
      session,
      state: runtime,
    } = context();
    if (!runtime.data.active) return;
    if (!betweenReps()) return notify("Change machine positions only between reps.");
    openDialog(
      "Machine positions",
      () => (
        <form>
          {positionFields(runtime.data.active?.positions)}
          <p class={"fine-print"}>
            {"These settings are saved with each rep. Change them only between reps."}
          </p>
          <button class={"button full-width"} type={"submit"}>
            {"Apply positions"}
          </button>
        </form>
      ),
      (form, root) => {
        if (!runtime.data.active) return;
        if (!betweenReps()) return notify("Finish this rep before changing positions.");
        runtime.data.active.positions = readPositions(form, root);
        const e = exercise(session()?.exerciseId);
        if (e) e.positions = structuredClone(runtime.data.active.positions);
        dialog.close();
        save();
        render();
      },
    );
  }
  function editExercise(id?: string | undefined): void {
    const {
      dialog,
      escape,
      exercise,
      fields,
      notify,
      numericValues,
      openDialog,
      positionFields,
      readPositions,
      render,
      save,
      state: runtime,
      validValues,
    } = context();
    const existing = exercise(id),
      e: Exercise = existing || {
        group: "Custom",
        assisted: false,
        archived: false,
        sets: 5,
        id: "",
        name: "",
        load: 20,
        increment: 2.5,
        target: 10,
        rest: 60,
        instructions: "",
        notes: "",
        positions: [
          {
            id: "seat",
            label: "Seat",
            value: "",
          },
        ],
      };
    openDialog(
      existing ? "Edit exercise" : "Add an exercise",
      () => (
        <form id={"exercise-form"}>
          <label class={"field"}>
            {"Exercise name"}
            <input
              name={"name"}
              maxlength={"100"}
              required
              value={escape(e.name)}
              placeholder={"e.g. Seated cable row"}
            />
          </label>
          {fields(
            e,
            <>
              <h3>{"Machine positions"}</h3>
              {positionFields(e.positions, true)}
              <button type={"button"} class={"text-button"} data-action={"add-position"}>
                {"+ Add position setting"}
              </button>
              <label class={"field"}>
                {"Machine notes"}
                <textarea
                  name={"notes"}
                  maxlength={"20000"}
                  placeholder={"Setup reminders, machine details\u2026"}
                >
                  {escape(e.notes)}
                </textarea>
              </label>
              <p class={"fine-print"}>{"Notes stay with this machine, not in workout history."}</p>
              <label class={"field"}>
                {"Exercise-specific coach instructions"}
                <textarea name={"instructions"} maxlength={"20000"}>
                  {escape(e.instructions)}
                </textarea>
              </label>
            </>,
          )}
          <div class={"dialog-actions"}>
            {existing ? (
              <>
                <button
                  type={"button"}
                  class={"text-button"}
                  data-action={e.archived ? "restore-exercise" : "archive-exercise"}
                  data-id={e.id}
                >
                  {e.archived ? "Restore exercise" : "Archive exercise"}
                </button>
                {e.archived ? (
                  <button
                    type={"button"}
                    class={"text-button danger-text"}
                    data-action={"delete-exercise"}
                    data-id={e.id}
                  >
                    {"Permanently delete"}
                  </button>
                ) : (
                  ""
                )}
              </>
            ) : (
              ""
            )}
            <button class={"button"} type={"submit"}>
              {"Save exercise"}
            </button>
          </div>
        </form>
      ),
      (form, root) => {
        const values = numericValues(form),
          name = String(form.get("name")).trim();
        if (!name || !validValues(values)) return notify("Please check the exercise values.");
        const details = {
          name,
          instructions: String(form.get("instructions")),
          notes: String(form.get("notes")),
          positions: readPositions(form, root, true),
        };
        if (details.positions.some((p) => !p.label))
          return notify("Give every machine position a name, or remove the empty setting.");
        if (existing) Object.assign(existing, values, details);
        else
          runtime.data.exercises.push({
            id: uid(),
            group: "Custom",
            assisted: false,
            archived: false,
            ...details,
            ...values,
          });
        dialog.close();
        save(true);
        render();
      },
    );
  }
  function chooseExercise(): void {
    const { groupedLibrary, openDialog, render, state: runtime } = context();
    if (runtime.data.active) {
      runtime.page = "live";
      render();
      return;
    }
    runtime.librarySearch = "";
    runtime.libraryGroup = "";
    openDialog("Choose an exercise", () => (
      <>
        <label class={"field"}>
          {"Find an exercise"}
          <input id={"library-search"} type={"search"} />
        </label>
        <div id={"library-results"} class={"choose-list"}>
          {groupedLibrary(true)}
        </div>
        <button class={"text-button"} data-action={"add-exercise"}>
          {"+ Add an exercise"}
        </button>
      </>
    ));
  }
  function setup(id: string | undefined, planIndex: number | null = null): void {
    const {
      audio,
      date,
      dialog,
      escape,
      exercise,
      fields,
      handlePermission,
      icon,
      navigate,
      notify,
      numericValues,
      openDialog,
      positionSummary,
      render,
      requestMotion,
      requestWakeLock,
      save,
      state: runtime,
      useManual,
      validValues,
      views,
    } = context();
    if (!id) return;
    if (runtime.data.active) {
      notify("Finish your current workout before starting another.");
      runtime.page = "live";
      render();
      return;
    }
    const e = exercise(id);
    if (!e) return;
    if (e.archived) return notify("Restore this exercise before starting it.");
    const index =
      planIndex === null
        ? runtime.data.plan.findIndex((i) => i.exerciseId === id && i.state === "pending")
        : planIndex;
    const candidate = runtime.data.plan[index];
    const plan =
      !runtime.data.planSession?.completedAt &&
      candidate &&
      candidate.exerciseId === id &&
      (candidate.state || "pending") === "pending"
        ? candidate
        : null;
    const params = new URLSearchParams(location.hash.split("?")[1]);
    if (params.get("setup") !== id) {
      params.delete("session");
      params.set("setup", id);
      history.pushState(
        {
          ...history.state,
          page: runtime.page,
          setupId: id,
        },
        "",
        `#/${runtime.page}?${params}`,
      );
    }
    const previous = chronological(runtime.data.sessions).findLast(
      (s) => s.exerciseId === id && s.completedAt && s.sets.length,
    );
    const lastResults = () =>
      previous ? (
        <aside class={"previous-workout"}>
          <strong>
            {"Last workout \xB7 "}
            {date(previous)}
          </strong>
          {previous.sets.map((set, i) => (
            <p>
              {"Set "}
              {i + 1}
              {": "}
              {set.reps.length}
              {" reps \xB7 "}
              {set.load}
              {" kg"}
              {set.effort ? ` · effort ${set.effort}/10` : ""}
            </p>
          ))}
        </aside>
      ) : (
        ""
      );
    const reminders = () =>
      e.notes || e.positions.some((p) => p.value) ? (
        <aside class={"machine-reminders"}>
          <strong>{"Machine reminders"}</strong>
          {e.positions.some((p) => p.value) ? (
            <p>{positionSummary(e.positions.filter((p) => p.value))}</p>
          ) : (
            ""
          )}
          {e.notes ? <p class={"machine-notes"}>{escape(e.notes)}</p> : ""}
        </aside>
      ) : (
        ""
      );
    openDialog(
      escape(e.name),
      () => (
        <>
          <span class={"eyebrow"}>{"WORKOUT SETTINGS"}</span>
          <form id={"setup-form"}>
            {fields(
              {
                ...e,
                ...plan,
              },
              <label class={"field"}>
                {"Rep input mode"}
                <select name={"mode"}>
                  <option
                    value={"auto"}
                    {...(runtime.data.settings.mode === "auto"
                      ? {
                          selected: true,
                        }
                      : {})}
                  >
                    {"Automatic motion \xB7 manual fallback"}
                  </option>
                  <option
                    value={"manual"}
                    {...(runtime.data.settings.mode === "manual"
                      ? {
                          selected: true,
                        }
                      : {})}
                  >
                    {"Manual UP / DOWN"}
                  </option>
                </select>
              </label>,
            )}
            {lastResults()}
            <p class={"fine-print"}>
              {
                "Attach the phone securely. Motion permission is requested only when you start. Rest begins after 3 seconds of stillness or when you choose Rest; Resume or a completed rep starts the next set. Target sets never stop you automatically."
              }
            </p>
            <button class={"button full-width"} type={"submit"}>
              {"Start workout "}
              {icon("arrow")}
            </button>
          </form>
        </>
      ),
      async (form) => {
        const values = numericValues(form);
        if (!validValues(values)) return notify("Please check your workout values.");
        if (runtime.damaged)
          return notify("Recover your preserved data in Settings before starting a workout.");
        // The permission request must happen synchronously within this submit gesture.
        const mode = form.get("mode") === "manual" ? "manual" : "auto";
        const permission = mode === "manual" ? null : requestMotion();
        audio.activate().then((ok) => {
          if (!ok) notify("Audio unavailable. Visual workout controls still work.");
        });
        Object.assign(e, values);
        if (plan?.setups) {
          if (plan.sets !== values.sets) delete plan.setups;
          else
            for (const key of ["target", "load", "rest"] as const)
              if (values[key] !== plan[key])
                for (const setup of plan.setups) setup[key] = values[key];
          Object.assign(plan, values);
        }
        const s: WorkoutSession = {
          id: uid(),
          exerciseId: id,
          targetSets: values.sets,
          date: new Date().toISOString(),
          trainingDate: localDate(),
          completedAt: null,
          sets: [makeSet(values)],
        };
        try {
          attachWorkout(runtime.data, s, plan);
        } catch (error) {
          return notify(error instanceof Error ? error.message : "The session could not start.");
        }
        runtime.data.sessions.push(s);
        runtime.data.active = {
          sessionId: s.id,
          phase: "tracking",
          resumePhase: "tracking",
          restPaused: false,
          elapsed: 0,
          restRemaining: 0,
          setIndex: 0,
          blocked: mode !== "manual",
          mode,
          manualPhase: "up",
          idleMs: 0,
          plannedSets: values.sets,
          positions: structuredClone(e.positions),
          ...values,
        };
        dialog.close();
        save();
        navigate("live");
        if (permission) await handlePermission(permission);
        else useManual();
        requestWakeLock();
        if (runtime.data.active) audio.cue("start", "Workout started.");
      },
    );
    views.append(
      dialog.querySelector<HTMLElement>("#setup-form .advanced-settings")!,
      "afterend",
      reminders,
    );
  }
  return {
    readPositions,
    editPositions,
    editExercise,
    chooseExercise,
    setup,
  };
}
