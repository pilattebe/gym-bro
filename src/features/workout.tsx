import type { JSX } from "@solidjs/web";
import type { WorkoutSession } from "../domain/model";
import type { ViewContext } from "../ui/context";
export function createWorkoutViews(context: () => ViewContext) {
  function livePage(): JSX.Element {
    const {
      currentSet,
      data,
      escape,
      exercise,
      home,
      icon,
      positionSummary,
      session,
      setAdvice,
      time,
      voiceWanted,
    } = context();
    if (!data.active) {
      return home();
    }
    const a = data.active,
      e = exercise(session()!.exerciseId),
      set = currentSet()!;
    const resting = a.phase === "rest";
    return (
      <section class={"live-shell"}>
        <div class={"live-heading"}>
          <div>
            <span class={"eyebrow"}>
              {"YOUR WORKOUT / SET "}
              {a.setIndex + 1}
              {"/"}
              {a.plannedSets || 5}
            </span>
            <h1>{escape(e?.name)}</h1>
          </div>
          <span class={"badge"}>{resting ? "RECOVERY" : "IN SESSION"}</span>
        </div>
        {"\n    "}
        <div class={"live-status"} id={"live-status"} role={"status"}></div>
        {"\n    "}
        <div class={"rep-display"}>
          <span class={"eyebrow"}>{resting ? "REST" : "REPS COMPLETED"}</span>
          <div class={"rep-number"} id={"rep-count"}>
            {resting ? time(Math.floor(set.restTaken || 0) * 1000) : set.reps.length}
          </div>
          <span class={"rep-goal"}>
            {resting ? `REST ELAPSED · ${a.rest}s suggested` : `of ${set.target} target reps`}
          </span>
          <div class={"rep-progress"}>
            <i
              id={"rep-progress"}
              style={"" + "width:" + Math.min(100, (set.reps.length / set.target) * 100) + "%"}
            ></i>
          </div>
        </div>
        {"\n    "}
        <div class={"live-metrics"}>
          <div>
            <span>{resting ? "NEXT SET LOAD" : "CURRENT LOAD"}</span>
            <div class={"load-controls"}>
              <button data-action={"load-minus"} aria-label={"Decrease load"}>
                {"\u2212"}
              </button>
              <button
                class={"load-value"}
                data-action={"exact-load"}
                aria-label={"Edit exact load"}
              >
                <b id={"live-load"}>{a.load}</b>
                <small>{" kg"}</small>
              </button>
              <button data-action={"load-plus"} aria-label={"Increase load"}>
                {"+"}
              </button>
            </div>
          </div>
          <div class={"elapsed"}>
            <span>{resting ? "LAST SET TIME" : "ACTIVE SET TIME"}</span>
            <strong id={"elapsed"}>{time(a.elapsed)}</strong>
            <small>{"Approximate timing"}</small>
          </div>
        </div>
        {"\n    "}
        <button class={"text-button position-button"} data-action={"live-positions"}>
          {positionSummary(a.positions)} {icon("edit")}
        </button>
        {"\n    "}
        {a.mode === "manual" ? (
          <button
            class={"button primary manual-stroke"}
            data-action={"manual-stroke"}
            {...(a.restPaused
              ? {
                  disabled: true,
                }
              : {})}
          >
            {a.manualPhase === "down" ? "DOWN" : "UP"}
          </button>
        ) : (
          <button class={"text-button switch-manual"} data-action={"manual-mode"}>
            {"Use manual UP / DOWN"}
          </button>
        )}
        {"\n    "}
        {resting ? (
          <div class={"live-actions"}>
            <button class={"button primary"} data-action={"resume"}>
              {"Resume "}
              {icon("arrow")}
            </button>
            <button class={"button secondary"} data-action={"finish-workout"}>
              {"Finish workout"}
            </button>
          </div>
        ) : (
          <>
            <div class={"correction-row"}>
              <button class={"text-button"} data-action={"undo-rep"}>
                {"\u21B6 Undo last rep"}
              </button>
              <button class={"text-button"} data-action={"add-rep"}>
                {"+ Correct missed rep"}
              </button>
            </div>
            <div class={"live-actions"}>
              <button class={"button secondary"} data-action={"rest"}>
                {"Rest"}
              </button>
              <button class={"button primary"} data-action={"finish-set"}>
                {"Finish set "}
                {icon("check")}
              </button>
            </div>
          </>
        )}
        {"\n    "}
        <div id={"set-advice"}>{setAdvice()}</div>
        <div class={"live-bottom"}>
          <button class={"text-button"} data-action={"voice"}>
            {icon("mic")} {voiceWanted ? "Stop voice" : "Voice yes / no"}
          </button>
          <button class={"text-button"} data-action={"live-coach"}>
            {icon("spark")}
            {" Ask coach"}
          </button>
          <button class={"text-button"} data-action={"mute"}>
            {icon(data.settings.muted ? "mute" : "sound")}{" "}
            {data.settings.muted ? "Muted" : "Audio on"}
          </button>
          {resting ? (
            <button class={"text-button"} data-action={"set-effort"}>
              {"Set effort (optional)"}
            </button>
          ) : (
            <button class={"text-button"} data-action={"finish-workout"}>
              {"Finish workout"}
            </button>
          )}
        </div>
      </section>
    );
  }
  function setAdvice(): JSX.Element {
    const { escape, session } = context();
    const sets = session()?.sets || [];
    const set = [...sets].reverse().find((s) => s.coach);
    if (!set?.coach) return "";
    const suggestion = set.coach.suggestions.find((suggestion) => suggestion.state === "pending");
    const summary = set.coach.message.split(/(?<=[.!?])\s+/)[0] || set.coach.message;
    return (
      <div class={"set-advice"}>
        <p>
          <strong>
            {set.coach.savedData || set.coach.status === "unavailable"
              ? "Saved data: "
              : set.coach.status === "pending"
                ? "Preparing: "
                : "Model: "}
          </strong>
          {escape(summary.length > 120 ? `${summary.slice(0, 117)}...` : summary)}
          {suggestion && "value" in suggestion
            ? ` ${suggestion.type === "target" ? "Target reps" : suggestion.type}: ${suggestion.value}${suggestion.type === "load" ? " kg" : suggestion.type === "rest" ? "s" : ""}.`
            : ""}
        </p>
        {set.coach.suggestions
          .filter((s) => s.state === "pending")
          .map((s) => (
            <div class={"advice-actions"}>
              <button
                class={"button small"}
                data-action={"set-decision"}
                data-id={s.id}
                data-decision={"accepted"}
              >
                {"Accept"}
              </button>
              <button
                class={"button secondary small"}
                data-action={"set-decision"}
                data-id={s.id}
                data-decision={"denied"}
              >
                {"Decline"}
              </button>
            </div>
          ))}
      </div>
    );
  }
  function nextExercisePanel(s: WorkoutSession | undefined): JSX.Element {
    const { data, escape, exercise, nextExerciseOptions } = context();
    if (!s) return "";
    const next = s.nextExercise;
    const e = exercise(next?.exerciseId);
    const eligible = e && nextExerciseOptions(data).candidates.includes(data.exercises.indexOf(e));
    return (
      <div data-next-exercise={s.id}>
        {next ? (
          <section class={"suggestion next-exercise"}>
            <span class="badge">
              {next.status === "pending"
                ? "Preparing advice"
                : next.status === "unavailable"
                  ? "Saved workout data"
                  : "On-device model"}
            </span>
            <h3>{"Next exercise"}</h3>
            <p role={"status"}>{escape(next.message)}</p>
            {eligible ? (
              <button
                class={"button small"}
                data-action={"recommended-next"}
                data-session={s.id}
                data-id={e.id}
              >
                {"Set up "}
                {escape(e.name)}
              </button>
            ) : (
              ""
            )}
            <button
              class={"button secondary small"}
              data-action={"choose-next-alternative"}
              data-session={s.id}
            >
              {"Choose another exercise"}
            </button>
            {next.response ? (
              <p>
                {"You "}
                {next.response}
                {" this recommendation."}
              </p>
            ) : (
              ""
            )}
          </section>
        ) : (
          ""
        )}
      </div>
    );
  }
  return { livePage, setAdvice, nextExercisePanel };
}
