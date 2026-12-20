import type { JSX } from "@solidjs/web";
import type { ViewContext } from "../ui/context";
export function createOverviewViews(context: () => ViewContext) {
  function stats(): JSX.Element {
    const { data, icon, localDate } = context();
    const completed = data.sessions.filter((s) => s.completedAt && s.sets.length);
    const sets = completed.flatMap((s) => s.sets);
    const reps = sets.reduce((n, s) => n + s.reps.length, 0);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const week = completed.filter(
      (s) =>
        (s.trainingDate || localDate(s.date)) >= localDate(start) &&
        (s.trainingDate || localDate(s.date)) <= localDate(),
    ).length;
    const hit = sets.length
      ? Math.round((sets.filter((s) => s.reps.length >= s.target).length / sets.length) * 100)
      : 0;
    return (
      <div class={"stats"}>
        <article>
          <span>
            {"THIS WEEK "}
            {icon("clock")}
          </span>
          <strong>
            {week}
            <small>{" sessions"}</small>
          </strong>
          <p>{week ? "Sessions this week." : "No sessions this week."}</p>
        </article>
        <article>
          <span>
            {"TOTAL REPS "}
            {icon("bar")}
          </span>
          <strong>
            {reps}
            <small>{" reps"}</small>
          </strong>
          <p>{"Reps recorded."}</p>
        </article>
        <article>
          <span>
            {"TARGET CONSISTENCY "}
            {icon("check")}
          </span>
          <strong>
            {hit}
            <small>{"%"}</small>
          </strong>
          <p>{sets.length ? `${sets.length} recorded sets` : "No sets recorded yet."}</p>
        </article>
      </div>
    );
  }
  function home(): JSX.Element {
    const {
      availableExercises,
      backupInfo,
      chronological,
      data,
      empty,
      escape,
      exerciseCard,
      fullDate,
      heading,
      icon,
      nextExercisePanel,
      planPanel,
      sessionRow,
      stats,
      todaySession,
    } = context();
    const recent = chronological(data.sessions)
      .filter((s) => s.completedAt && s.sets.length)
      .slice(-3)
      .reverse();
    return (
      <>
        {heading(
          "OVERVIEW",
          <>
            {"Your workouts"}
            <span class={"lime-dot"}>{"."}</span>
          </>,
          "Track sessions, reps, and progress.",
          <span class={"date-label"}>{fullDate(new Date())}</span>,
        )}
        {"\n    "}
        <section class={"hero"}>
          <div class={"hero-copy"}>
            <span class={"hero-tag"}>
              <i></i>
              {" WORKOUT TRACKER"}
            </span>
            <h2>{"Ready to train?"}</h2>
            <p>{"Choose an exercise to get started."}</p>
            <button class={"button primary"} data-action={data.active ? "resume-view" : "choose"}>
              {data.active ? "Return to workout" : "Start a workout"} {icon("arrow")}
            </button>
            <span class={"hero-footnote"}>
              {icon("lock")}
              {" Data stays on this device."}
            </span>
          </div>
          {"\n      "}
          <div class={"hero-art"} aria-hidden={"true"}>
            <div class={"orbit orbit-one"}></div>
            <div class={"orbit orbit-two"}></div>
            <div class={"orbit orbit-three"}></div>
            <div class={"art-label"}>
              {"WORKOUT"}
              <br />
              <b>{"TRACKER"}</b>
            </div>
            <div class={"art-counter"}>
              {"01"}
              <span>{"/ SESSION"}</span>
            </div>
            <span class={"art-plus"}>{"+"}</span>
          </div>
        </section>
        {"\n    "}
        {stats()}
        {"\n"}
        {backupInfo().newReps >= 100 ? (
          <section class={"panel backup-reminder"}>
            <p>{escape(backupInfo().text)}</p>
            <button class={"button secondary small"} data-action={"export"}>
              {"Export backup"}
            </button>
          </section>
        ) : (
          ""
        )}
        {"\n    "}
        {nextExercisePanel(todaySession())}
        {"\n    "}
        {planPanel()}
        {"\n    "}
        <div class={"section-heading"}>
          <div>
            <h2>{"Exercise library"}</h2>
            <p>{"Manage your exercises."}</p>
          </div>
          <button class={"text-button"} data-page={"exercises"}>
            {"View all "}
            {icon("arrow")}
          </button>
        </div>
        {"\n    "}
        <div class={"exercise-grid"}>
          {availableExercises().length
            ? availableExercises().slice(0, 4).map(exerciseCard)
            : empty(
                "No exercises yet",
                "Add an exercise to get started.",
                <button class={"button"} data-action={"add-exercise"}>
                  {"Add exercise"}
                </button>,
              )}
        </div>
        {"\n    "}
        <div class={"dashboard-bottom"}>
          <section class={"panel"}>
            <div class={"section-heading"}>
              <h2>{"Recent activity"}</h2>
              <button class={"text-button"} data-page={"history"}>
                {"History "}
                {icon("arrow")}
              </button>
            </div>
            {recent.length ? (
              recent.map(sessionRow)
            ) : (
              <div class={"empty-activity"}>
                {icon("history")}
                <div>
                  <strong>{"No completed workouts yet."}</strong>
                  <p>{"Completed workouts will appear here."}</p>
                </div>
              </div>
            )}
          </section>
          {"\n    "}
          <section class={"coach-teaser"}>
            <span class={"eyebrow"}>
              {icon("spark")}
              {" COACH"}
            </span>
            <h2>{"Workout suggestions"}</h2>
            <p>{"Review sets and get suggestions based on your saved workouts."}</p>
            <button class={"text-button"} data-page={"coach"}>
              {"Open coach "}
              {icon("arrow")}
            </button>
          </section>
        </div>
      </>
    );
  }
  function planPanel(): JSX.Element {
    const { data, escape, exercise, icon } = context();
    if (!data.planSession && !data.plan.length) return "";
    const finished = !!data.planSession?.completedAt;
    const completed = data.plan.filter((i) => i.state === "completed").length;
    return (
      <section class={"panel plan-panel"}>
        <div class={"section-heading"}>
          <h2>{finished ? "Session plan complete" : "Your accepted plan"}</h2>
          <span class={"badge"}>
            {completed}
            {"/"}
            {data.plan.length}
            {" DONE"}
          </span>
        </div>
        {data.plan.map((i, n) => (
          <div class={"plan-row"} data-plan-item={i.id}>
            <span class={"number"}>{String(n + 1).padStart(2, "0")}</span>
            <div>
              <strong>{escape(exercise(i.exerciseId)?.name)}</strong>
              <p>
                {i.sets}
                {" sets \xB7 "}
                {i.target}
                {" reps \xB7 "}
                {i.load}
                {" kg \xB7 "}
                {i.rest}
                {"s rest"}
              </p>
            </div>
            {!finished && (i.state || "pending") === "pending" ? (
              <button
                class={"button small"}
                data-action={"plan-start"}
                data-index={n}
                {...(exercise(i.exerciseId)?.archived
                  ? {
                      disabled: true,
                    }
                  : {})}
              >
                {"Set up "}
                {icon("arrow")}
              </button>
            ) : i.state === "active" && data.active ? (
              <button class={"button small"} data-action={"resume-view"}>
                {"Return to workout"}
              </button>
            ) : (
              <span class={"badge"}>{escape(i.state || "pending")}</span>
            )}
          </div>
        ))}
        {!finished ? (
          <>
            <p>
              {
                "Finishing this plan marks any remaining exercises as skipped. You can still choose exercises yourself."
              }
            </p>
            <button class={"button secondary small"} data-action={"finish-plan"}>
              {"Finish session plan"}
            </button>
          </>
        ) : (
          ""
        )}
      </section>
    );
  }
  return { stats, home, planPanel };
}
