import type { JSX } from "@solidjs/web";
import type { WorkoutSession, WorkoutSet } from "../domain/model";
import type { ViewContext } from "../ui/context";

export function createHistoryViews(context: () => ViewContext) {
  function sessionRow(workout: WorkoutSession): JSX.Element {
    const { date, exercise, icon } = context();
    const sets = workout.sets;
    return (
      <button class="session-row" data-action="session" data-id={workout.id}>
        <span class="session-symbol">{icon("bar")}</span>
        <span>
          <strong>{exercise(workout.exerciseId)?.name || "Exercise"}</strong>
          <small>
            {date(workout)} · {sets.length} sets · {sets.reduce((n, set) => n + set.reps.length, 0)}{" "}
            reps
          </small>
        </span>
        <span class="session-load">
          {Math.max(0, ...sets.map((set) => set.load))}
          <small> kg</small>
        </span>
        {icon("arrow")}
      </button>
    );
  }

  function cadenceText(sets: WorkoutSet[]): string {
    const times = sets.flatMap((set) =>
      set.reps
        .filter((rep) => rep.source === "motion" && rep.duration > 0)
        .map((rep) => rep.duration),
    );
    if (!times.length) return "No detected cadence recorded.";
    const average = times.reduce((a, b) => a + b, 0) / times.length;
    const deviation = Math.sqrt(
      times.reduce((n, time) => n + (time - average) ** 2, 0) / times.length,
    );
    return `Approx. ${(average / 1000).toFixed(1)}s mean rep cycle; ${(deviation / 1000).toFixed(1)}s variation.`;
  }

  function historyCoach(set: WorkoutSet): JSX.Element {
    if (!set.coach) return "";
    return (
      <>
        <span class="badge">
          {set.coach.savedData || set.coach.status === "unavailable"
            ? "Saved workout data"
            : set.coach.status === "pending"
              ? "Preparing advice"
              : "On-device model"}
        </span>
        <p>
          <strong>Coach:</strong> {set.coach.message}
        </p>
        {set.coach.suggestions.map((suggestion) => (
          <>
            <p>
              {suggestion.type}: {"value" in suggestion ? suggestion.value : ""} ·{" "}
              {suggestion.state}
              {suggestion.userResponse ? ` · You: ${suggestion.userResponse}` : ""}
            </p>
            {suggestion.state === "pending" ? (
              <div class="advice-actions">
                <button
                  class="button small"
                  data-action="set-decision"
                  data-id={suggestion.id}
                  data-decision="accepted"
                >
                  Accept
                </button>
                <button
                  class="button secondary small"
                  data-action="set-decision"
                  data-id={suggestion.id}
                  data-decision="denied"
                >
                  Decline
                </button>
              </div>
            ) : (
              ""
            )}
          </>
        ))}
      </>
    );
  }
  return { sessionRow, cadenceText, historyCoach };
}
