import type { JSX } from "@solidjs/web";
import type { WorkoutSession, WorkoutSet } from "../domain/model";
import type { ViewContext } from "../ui/context";
export function createHistoryViews(context: () => ViewContext) {
  function sessionRow(s: WorkoutSession): JSX.Element {
    const { date, escape, exercise, icon } = context();
    const sets = s.sets,
      total = sets.reduce((n, set) => n + set.reps.length, 0);
    return (
      <button class={"session-row"} data-action={"session"} data-id={s.id}>
        <span class={"session-symbol"}>{icon("bar")}</span>
        <span>
          <strong>{escape(exercise(s.exerciseId)?.name || "Exercise")}</strong>
          <small>
            {date(s)}
            {" \xB7 "}
            {sets.length}
            {" sets \xB7 "}
            {total}
            {" reps"}
          </small>
        </span>
        <span class={"session-load"}>
          {sets.length ? Math.max(...sets.map((set) => set.load)) : 0}
          <small>{" kg"}</small>
        </span>
        {icon("arrow")}
      </button>
    );
  }
  function historyPage(): JSX.Element {
    const {
      cadenceText,
      chronological,
      data,
      date,
      empty,
      escape,
      heading,
      historyDate,
      historyExercise,
      localDate,
      sessionRow,
    } = context();
    const sessions = chronological(data.sessions)
      .filter(
        (s) =>
          s.completedAt &&
          (!historyExercise || s.exerciseId === historyExercise) &&
          (!historyDate || (s.trainingDate || localDate(s.date)) === historyDate),
      )
      .reverse();
    const allSets = sessions.flatMap((s) => s.sets);
    const trend = sessions.slice(0, 8).reverse();
    return (
      <>
        {heading(
          "WORKOUT HISTORY",
          "History",
          "Completed workouts and recorded reps. Rep timing is approximate.",
        )}
        {"\n    "}
        <div class={"filter-row"}>
          <label>
            {"Exercise"}
            <select id={"history-exercise"}>
              <option value={""}>{"All exercises"}</option>
              {data.exercises.map((e) => (
                <option
                  value={e.id}
                  {...(e.id === historyExercise
                    ? {
                        selected: true,
                      }
                    : {})}
                >
                  {escape(e.name)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {"Date"}
            <input id={"history-date"} type={"date"} value={escape(historyDate)} />
          </label>
          <button class={"text-button"} data-action={"clear-filters"}>
            {"Clear filters"}
          </button>
        </div>
        {"\n    "}
        {sessions.length ? (
          <>
            <div class={"history-summary"}>
              <section class={"panel"}>
                <span class={"eyebrow"}>
                  {historyExercise ? "LOAD OVER TIME" : "RECENT SESSION LOADS · MIXED EXERCISES"}
                </span>
                <div class={"trend-chart"}>
                  {trend.map((s) => {
                    const value = Math.max(0, ...s.sets.map((set) => set.load));
                    const max = Math.max(1, ...allSets.map((set) => set.load));
                    return (
                      <div>
                        <span>
                          {value}
                          {" kg"}
                        </span>
                        <i style={"" + "height:" + Math.max(3, (value / max) * 100) + "px"}></i>
                        <small>{date(s)}</small>
                      </div>
                    );
                  })}
                </div>
              </section>
              <section class={"panel"}>
                <span class={"eyebrow"}>{"RECORDED CONSISTENCY"}</span>
                <h2>
                  {allSets.length
                    ? Math.round(
                        (allSets.filter((s) => s.reps.length >= s.target).length / allSets.length) *
                          100,
                      )
                    : 0}
                  {"% targets reached"}
                </h2>
                <p>
                  {allSets.reduce((n, s) => n + s.reps.length, 0)}
                  {" reps across "}
                  {allSets.length}
                  {" sets."}
                </p>
                <p>{cadenceText(allSets)}</p>
              </section>
            </div>
            <section class={"panel history-list"}>{sessions.map(sessionRow)}</section>
          </>
        ) : (
          empty(
            "No workouts found",
            "Finish a workout to see it in your history.",
            <button class={"button"} data-action={"choose"}>
              {"Start a workout"}
            </button>,
          )
        )}
      </>
    );
  }
  function cadenceText(sets: WorkoutSet[]) {
    const times = sets.flatMap((s) =>
      s.reps.filter((r) => r.source === "motion" && r.duration > 0).map((r) => r.duration),
    );
    if (!times.length) return "No detected cadence recorded.";
    const average = times.reduce((a, b) => a + b, 0) / times.length;
    const deviation = Math.sqrt(times.reduce((n, t) => n + (t - average) ** 2, 0) / times.length);
    return `Approx. ${(average / 1000).toFixed(1)}s mean rep cycle; ${(deviation / 1000).toFixed(1)}s variation.`;
  }
  function historyCoach(set: WorkoutSet): JSX.Element {
    const { escape } = context();
    return !set.coach ? (
      ""
    ) : (
      <>
        <p>
          <strong>{"Coach:"}</strong> {escape(set.coach.message)}
        </p>
        {set.coach.suggestions.map((s) => (
          <>
            <p>
              {escape(s.type)}
              {": "}
              {"value" in s ? s.value : ""}
              {" \xB7 "}
              {escape(s.state)}
              {s.userResponse ? ` · You: ${escape(s.userResponse)}` : ""}
            </p>
            {s.state === "pending" ? (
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
            ) : (
              ""
            )}
          </>
        ))}
      </>
    );
  }
  return { sessionRow, historyPage, cadenceText, historyCoach };
}
