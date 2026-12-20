import { bounds, chronological, recap, recoverActive, uid } from "../domain/store";
import type { AppContext } from "./context";
export function createHistoryController(
  context: () => AppContext,
): Pick<AppContext, "showSession" | "editSet" | "editEffort" | "finishWorkout" | "discardWorkout"> {
  function showSession(id: string | undefined): void {
    const {
      cadenceText,
      dialog,
      escape,
      exercise,
      fullDate,
      historyCoach,
      icon,
      nextExercisePanel,
      openDialog,
      positionSummary,
      state: runtime,
      time,
      views,
    } = context();
    const s = runtime.data.sessions.find((s) => s.id === id);
    if (!s) return;
    const params = new URLSearchParams(location.hash.split("?")[1]);
    if (params.get("session") !== id) {
      params.set("session", s.id);
      history.pushState(
        {
          ...history.state,
          sessionId: id,
        },
        "",
        `#/${runtime.page}?${params}`,
      );
    }
    const e = exercise(s.exerciseId);
    const previous = runtime.data.sessions
      .filter(
        (x) =>
          x.exerciseId === s.exerciseId &&
          x.id !== s.id &&
          x.completedAt &&
          Date.parse(x.date) <= Date.parse(s.date),
      )
      .flatMap((x) => x.sets.map((set) => set.load));
    const best = Math.max(0, ...s.sets.map((set) => set.load));
    openDialog(escape(e?.name), () => (
      <div class={"session-dialog"}>
        <p>
          {fullDate(s)}
          {" \xB7 "}
          {s.sets.length}
          {" sets \xB7 "}
          {s.sets.reduce((n, set) => n + set.reps.length, 0)}
          {" reps"}
        </p>
        {best > Math.max(0, ...previous) && previous.length ? (
          <div class={"personal-best"}>
            {icon("spark")}
            {" New recorded load best: "}
            {best}
            {" kg"}
          </div>
        ) : (
          ""
        )}
        <p class={"fine-print"}>
          {cadenceText(s.sets)}
          {" Browser timing is approximate, not a movement measurement."}
        </p>
        {s.sets.map((set, index) => (
          <article class={"set-history"}>
            <div class={"section-heading"}>
              <h3>
                {"Set "}
                {index + 1}
              </h3>
              <button
                class={"text-button"}
                data-action={"edit-set"}
                data-session={s.id}
                data-id={set.id}
              >
                {"Edit set "}
                {icon("edit")}
              </button>
            </div>
            <p>{escape(recap(set))}</p>
            <p class={"fine-print"}>
              {"Active time "}
              {time(set.duration)}
              {" \xB7 Planned rest "}
              {set.rest}
              {"s \xB7 Recorded rest "}
              {set.restTaken === undefined ? "unknown" : `~${Math.round(set.restTaken)}s`}
              {index > 0 && set.load !== s.sets[index - 1]!.load
                ? ` · Load ${set.load > s.sets[index - 1]!.load ? "increased" : "decreased"} from ${s.sets[index - 1]!.load} kg`
                : ""}
            </p>
            <div class={"rep-chips"}>
              {set.reps.map((rep, n) => (
                <span
                  title={
                    rep.source === "correction" ? "Manual correction" : "Detected motion cycle"
                  }
                >
                  {"#"}
                  {n + 1}{" "}
                  <b>
                    {rep.source === "correction"
                      ? "corrected"
                      : `~${(rep.duration / 1000).toFixed(1)}s`}
                  </b>
                  <small>
                    {"@ ~"}
                    {time(rep.at)}
                  </small>
                </span>
              )) || <span>{"No reps recorded"}</span>}
            </div>
          </article>
        ))}
        <p class={"session-next"}>
          {s.sets.some((set) => set.reps.length < set.target)
            ? "Next time: consider holding the load while you work toward your target."
            : s.sets.length
              ? "Targets reached. Consider a small load increase next time if it feels appropriate."
              : "No sets remain in this session."}
        </p>
      </div>
    ));
    dialog
      .querySelectorAll<HTMLElement>(".set-history")
      .forEach((el, index) =>
        views.append(el, "beforeend", () => (
          <div data-saved-advice={s.sets[index]!.id}>{historyCoach(s.sets[index]!)}</div>
        )),
      );
    if (s.difficulty !== undefined)
      views.append(dialog.querySelector<HTMLElement>(".session-dialog")!, "afterbegin", () => (
        <p>
          <strong>
            {"Difficulty: "}
            {s.difficulty}
            {"/10"}
          </strong>
        </p>
      ));
    dialog.querySelectorAll<HTMLElement>(".set-history").forEach((el, i) => {
      const set = s.sets[i]!;
      if (set.effort !== undefined)
        views.append(el, "beforeend", () => (
          <p>
            {"Set effort: "}
            {set.effort}
            {"/10"}
          </p>
        ));
      el.querySelectorAll<HTMLElement>(".rep-chips > span").forEach((chip, n) => {
        const rep = set.reps[n]!;
        if (rep.positions?.length)
          views.append(chip, "beforeend", () => <small>{positionSummary(rep.positions)}</small>);
      });
    });
    views.append(dialog.querySelector<HTMLElement>(".session-dialog")!, "beforeend", () => (
      <button
        type={"button"}
        class={"text-button danger-text"}
        data-action={"discard-workout"}
        data-id={s.id}
      >
        {"Discard workout"}
      </button>
    ));
    views.append(dialog.querySelector<HTMLElement>(".session-dialog")!, "beforeend", () =>
      nextExercisePanel(s),
    );
  }
  function editSet(sessionId: string | undefined, setId: string | undefined): void {
    const {
      deleteSavedSet,
      dialog,
      effortField,
      notify,
      openDialog,
      refreshWorkingLoad,
      render,
      save,
      showSession,
      state: runtime,
      time,
      views,
    } = context();
    const s = runtime.data.sessions.find((s) => s.id === sessionId),
      set = s?.sets.find((x) => x.id === setId);
    if (!s) return;
    if (!set || runtime.data.active?.sessionId === sessionId)
      return notify("Finish the workout before editing saved sets.");
    openDialog(
      "Correct this set",
      () => (
        <form id={"edit-set-form"}>
          <div class={"form-grid"}>
            <label class={"field"}>
              {"Actual load (kg)"}
              <input
                name={"load"}
                type={"number"}
                min={"0"}
                max={"1000"}
                step={"any"}
                required
                value={set.load}
              />
            </label>
            <label class={"field"}>
              {"Target reps"}
              <input
                name={"target"}
                type={"number"}
                min={"1"}
                max={"100"}
                step={"1"}
                required
                value={set.target}
              />
            </label>
          </div>
          <p class={"fine-print"}>
            {
              "Adjust approximate rep duration or remove a false detection. Rep numbering, summaries, and coach context are recalculated."
            }
          </p>
          <div class={"rep-edit-list"}>
            {set.reps.map((r, n) => (
              <div>
                <span>
                  {"Rep "}
                  {n + 1}
                  <small>
                    {r.source === "motion" ? "Detected" : "Correction"}
                    {" \xB7 ~"}
                    {time(r.at)}
                  </small>
                </span>
                <label>
                  {"Seconds"}
                  <input
                    aria-label={"" + "Rep " + (n + 1) + " duration in seconds"}
                    name={"" + "duration-" + r.id}
                    type={"number"}
                    min={"0"}
                    max={"86400"}
                    step={"any"}
                    value={r.duration / 1000}
                  />
                </label>
                <label class={"remove-rep"}>
                  <input name={"" + "remove-" + r.id} type={"checkbox"} />
                  {"Remove"}
                </label>
              </div>
            ))}
          </div>
          <label class={"field"}>
            {"Add missed reps (no measured cadence)"}
            <input name={"add"} type={"number"} min={"0"} max={"100"} step={"1"} value={"0"} />
          </label>
          <div class={"dialog-actions"}>
            <button
              class={"text-button danger-text"}
              type={"button"}
              data-action={"delete-set"}
              data-session={s.id}
              data-id={set.id}
            >
              {"Delete whole set"}
            </button>
            <button class={"button"} type={"submit"}>
              {"Save corrections"}
            </button>
          </div>
        </form>
      ),
      (form) => {
        const load = Number(form.get("load")),
          target = Number(form.get("target")),
          add = Number(form.get("add"));
        const edited = set.reps
          .filter((r) => !form.has(`remove-${r.id}`))
          .map((r) => ({
            ...r,
            duration: Number(form.get(`duration-${r.id}`)) * 1000,
          }));
        if (
          !bounds(load, 0, 1000) ||
          !bounds(target, 1, 100) ||
          !Number.isInteger(target) ||
          !bounds(add, 0, 100) ||
          !Number.isInteger(add) ||
          !edited.every((r) => bounds(r.duration, 0, 86400000))
        )
          return notify("Check the corrected values.");
        for (let i = 0; i < add; i++)
          edited.push({
            id: uid(),
            at: set.duration,
            duration: 0,
            source: "correction",
            positions: structuredClone(edited.at(-1)?.positions || []),
          });
        if (!edited.length) return deleteSavedSet(s, set.id);
        Object.assign(set, {
          load,
          target,
          reps: edited,
          coach: undefined,
        });
        const effort = form.get("effort");
        if (effort) set.effort = Number(effort);
        else delete set.effort;
        delete s.nextExercise;
        refreshWorkingLoad(s.exerciseId);
        save(true);
        render();
        showSession(s.id);
      },
    );
    views.append(dialog.querySelector<HTMLFormElement>(".form-grid")!, "afterend", () =>
      effortField(set.effort),
    );
  }
  function editEffort(): void {
    const { currentSet, dialog, effortField, notify, openDialog, render, save } = context();
    const set = currentSet()!;
    if (!set?.reps.length || !set.finished)
      return notify("Optional effort is available after a recorded set.");
    openDialog(
      "Set effort",
      () => (
        <form>
          {effortField(set.effort)}
          <p class={"fine-print"}>{"Entirely optional. You can also add it later in history."}</p>
          <button class={"button full-width"} type={"submit"}>
            {"Save effort"}
          </button>
        </form>
      ),
      (form) => {
        const effort = Number(form.get("effort"));
        if (effort) set.effort = effort;
        else delete set.effort;
        dialog.close();
        save(true);
        render();
      },
    );
  }
  function finishWorkout(): void {
    const {
      audio,
      currentSet,
      dialog,
      exercise,
      leaveForRest,
      notify,
      openDialog,
      queueNextExercise,
      render,
      save,
      session,
      showSession,
      state: runtime,
      stopSensor,
      stopVoice,
      updatePlanItem,
    } = context();
    if (!runtime.data.active) return;
    leaveForRest();
    openDialog(
      "Finish this workout?",
      () => (
        <>
          <p>
            {
              "Rest while you decide. Save your sets and feedback, or discard only this workout. Zero-rep sets are ignored. Your exercise library and earlier workouts remain."
            }
          </p>
          <form id={"finish-workout-form"}>
            <label class={"field"}>
              {"How difficult was it?"}
              <select name={"difficulty"} required>
                <option value={""}>{"Choose difficulty"}</option>
                {Array.from(
                  {
                    length: 10,
                  },
                  (_, i) => (
                    <option value={i + 1}>
                      {i + 1}
                      {i === 0
                        ? " · Very easy"
                        : i === 4
                          ? " · Moderate"
                          : i === 7
                            ? " · Hard"
                            : i === 9
                              ? " · Maximum effort"
                              : ""}
                    </option>
                  ),
                )}
              </select>
            </label>
            <div class={"dialog-actions"}>
              <button
                type={"button"}
                class={"text-button danger-text"}
                data-action={"discard-workout"}
                data-id={session()!.id}
              >
                {"Discard workout"}
              </button>
              <button type={"button"} class={"button secondary"} data-action={"close-dialog"}>
                {"Cancel"}
              </button>
              <button type={"submit"} class={"button"}>
                {"Finish workout"}
              </button>
            </div>
          </form>
        </>
      ),
      (form) => {
        const difficulty = Number(form.get("difficulty"));
        if (!Number.isInteger(difficulty) || !bounds(difficulty, 1, 10) || !runtime.data.active)
          return;
        dialog.close();
        stopSensor();
        audio.stop();
        stopVoice();
        runtime.wakeLock?.release();
        const s = session()!,
          set = currentSet()!;
        set.finished = true;
        set.duration = runtime.data.active.elapsed;
        s.difficulty = difficulty;
        s.completedAt = new Date().toISOString();
        const e = exercise(s.exerciseId);
        if (e) e.load = runtime.data.active.load;
        s.sets = s.sets.filter((set) => set.reps.length);
        updatePlanItem(s, s.sets.length ? "completed" : "pending");
        if (!s.sets.length)
          runtime.data.sessions = runtime.data.sessions.filter((x) => x.id !== s.id);
        runtime.data.active = null;
        save();
        runtime.page = "history";
        render();
        if (s.sets.length) {
          queueNextExercise(s.id);
          showSession(s.id);
        } else notify("No reps recorded. Nothing was added to history.");
      },
    );
  }
  function discardWorkout(id: string | undefined): void {
    const {
      audio,
      confirmAction,
      dialog,
      exercise,
      navigate,
      notify,
      offerUndo,
      render,
      save,
      state: runtime,
      stopSensor,
      stopVoice,
      updatePlanItem,
    } = context();
    const discard = () => {
      const removed = structuredClone(runtime.data.sessions.find((s) => s.id === id));
      if (!removed) return;
      const active =
        runtime.data.active?.sessionId === id ? structuredClone(runtime.data.active) : null;
      updatePlanItem(
        runtime.data.sessions.find((s) => s.id === id),
        "pending",
      );
      if (runtime.data.active?.sessionId === id) {
        stopSensor();
        audio.stop();
        stopVoice();
        runtime.wakeLock?.release();
        runtime.data.active = null;
      }
      runtime.data.sessions = runtime.data.sessions.filter((s) => s.id !== id);
      dialog.close();
      save(true);
      runtime.page = runtime.data.active ? "live" : "history";
      render();
      offerUndo("Workout discarded. Your earlier workouts are unchanged.", () => {
        if (!exercise(removed.exerciseId))
          return notify("Restore the exercise before undoing this deletion.");
        if (active && runtime.data.active)
          return notify("Finish your current workout before restoring the discarded workout.");
        runtime.data.sessions.push(removed);
        runtime.data.sessions = chronological(runtime.data.sessions);
        if (active) {
          runtime.data.active = active;
          recoverActive(runtime.data);
        }
        updatePlanItem(removed, active ? "active" : "completed");
        save(true);
        navigate(
          active ? "live" : "history",
          active
            ? {}
            : {
                sessionId: removed.id,
              },
        );
        return true;
      });
    };
    if (!runtime.data.sessions.some((s) => s.id === id)) return;
    if (runtime.data.active?.sessionId === id) discard();
    else
      confirmAction(
        "Discard this workout?",
        "This removes only this workout, its reps and feedback. Your exercise library and other workouts remain.",
        "Discard workout",
        discard,
      );
  }
  return {
    showSession,
    editSet,
    editEffort,
    finishWorkout,
    discardWorkout,
  };
}
