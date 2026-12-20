import type { JSX } from "@solidjs/web";
import type { GymSession } from "../domain/model";
import { gymSummary, gymTrainingDate, gymWorkouts } from "../domain/sessions";
import { localDate } from "../domain/time";
import type { ViewContext } from "../ui/context";

export function createSessionViews(context: () => ViewContext) {
  function stats(): JSX.Element {
    const { data } = context();
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const visits = data.gymSessions.filter(
      (gym) => gym.state === "completed" && gymSummary(data, gym).reps > 0,
    );
    const week = visits.filter(
      (gym) => gymTrainingDate(gym) >= localDate(start) && gymTrainingDate(gym) <= localDate(),
    ).length;
    const sets = data.sessions
      .filter((workout) => workout.completedAt)
      .flatMap((workout) => workout.sets);
    return (
      <div class="stats">
        <article>
          <span>THIS WEEK</span>
          <strong>
            {week}
            <small> sessions</small>
          </strong>
          <p>Completed gym visits.</p>
        </article>
        <article>
          <span>TOTAL REPS</span>
          <strong>
            {sets.reduce((n, set) => n + set.reps.length, 0)}
            <small> reps</small>
          </strong>
          <p>Across all recorded exercises.</p>
        </article>
        <article>
          <span>TARGET CONSISTENCY</span>
          <strong>
            {sets.length
              ? Math.round(
                  (sets.filter((set) => set.reps.length >= set.target).length / sets.length) * 100,
                )
              : 0}
            <small>%</small>
          </strong>
          <p>{sets.length} recorded sets</p>
        </article>
      </div>
    );
  }

  function sessionCard(gym: GymSession, history = false): JSX.Element {
    const { data, date, exercise, sessionRow, nextExercisePanel } = context();
    const summary = gymSummary(data, gym);
    const workouts = gymWorkouts(data, gym);
    const last = workouts.findLast((workout) => workout.completedAt && workout.sets.length);
    return (
      <article class="panel gym-session" data-gym-session={gym.id}>
        <div class="section-heading">
          <div>
            <h2>{gym.name}</h2>
            <p>
              {gym.plannedDate
                ? `Planned for ${date(gym.plannedDate)}`
                : gym.startedAt
                  ? date(gymTrainingDate(gym))
                  : "No date set"}
            </p>
          </div>
          <span class="badge">{gym.state}</span>
        </div>
        {history ? (
          <p>
            {summary.exercises} exercises · {summary.sets} sets · {summary.reps} reps ·{" "}
            {summary.targetsMet}/{summary.sets} targets reached
          </p>
        ) : (
          <p>
            {gym.exercises.filter((item) => item.state === "completed").length}/
            {gym.exercises.length} exercises completed ·{" "}
            {gym.exercises.filter((item) => item.state === "skipped").length} skipped
          </p>
        )}
        <ol class="session-exercises">
          {gym.exercises.map((item, index) => (
            <li>
              <div>
                <strong>{exercise(item.exerciseId)?.name || "Exercise"}</strong>
                <p>
                  {item.sets} sets · {item.target} reps · {item.load} kg · {item.rest}s rest
                </p>
              </div>
              {gym.state === "active" && item.state === "pending" ? (
                <div class="session-actions">
                  <button
                    class="button small"
                    data-action="gym-exercise-start"
                    data-id={gym.id}
                    data-index={index}
                    disabled={!!data.active || !!exercise(item.exerciseId)?.archived}
                  >
                    Set up exercise
                  </button>
                  <button
                    class="text-button"
                    data-action="gym-exercise-skip"
                    data-id={gym.id}
                    data-index={index}
                    disabled={!!data.active}
                  >
                    Skip exercise
                  </button>
                </div>
              ) : item.state === "active" && data.active ? (
                <button class="button small" data-action="resume-view">
                  Return to workout
                </button>
              ) : (
                <span class="badge">{item.state}</span>
              )}
            </li>
          ))}
        </ol>
        {history
          ? workouts.filter((workout) => workout.completedAt && workout.sets.length).map(sessionRow)
          : ""}
        <div class="session-actions">
          {gym.state === "pending" ? (
            <>
              <button class="button" data-action="gym-start" data-id={gym.id}>
                Start session
              </button>
              <button class="button secondary small" data-action="gym-edit" data-id={gym.id}>
                Edit session
              </button>
              <button
                class="text-button"
                data-action="gym-up"
                data-id={gym.id}
                aria-label={`Move ${gym.name} earlier`}
              >
                Move earlier
              </button>
              <button
                class="text-button"
                data-action="gym-down"
                data-id={gym.id}
                aria-label={`Move ${gym.name} later`}
              >
                Move later
              </button>
              <button class="text-button" data-action="gym-skip" data-id={gym.id}>
                Skip session
              </button>
            </>
          ) : gym.state === "active" ? (
            <>
              <button class="button secondary" data-action="choose">
                Add an exercise
              </button>
              <button
                class="button secondary"
                data-action="gym-edit"
                data-id={gym.id}
                disabled={!!data.active}
              >
                Edit remaining exercises
              </button>
              <button
                class="button"
                data-action="gym-finish"
                data-id={gym.id}
                disabled={!!data.active}
              >
                Finish session
              </button>
            </>
          ) : (
            <button class="button secondary small" data-action="gym-repeat" data-id={gym.id}>
              Queue again
            </button>
          )}
          <button class="text-button" data-action="gym-save-template" data-id={gym.id}>
            Save as template
          </button>
        </div>
        {gym.state === "active" && last ? nextExercisePanel(last) : ""}
      </article>
    );
  }

  function planPanel(): JSX.Element {
    const { data } = context();
    const gym = data.gymSessions.find((gym) => gym.id === data.planSession?.id);
    return gym ? <div class="plan-panel">{sessionCard(gym)}</div> : "";
  }

  function home(): JSX.Element {
    const { data, heading, backupInfo, empty } = context();
    const current = data.gymSessions.find((gym) => gym.state === "active");
    const queued = data.gymSessions.filter((gym) => gym.state === "pending");
    return (
      <>
        {heading(
          "SESSIONS",
          "Your sessions",
          "Plan a gym visit, work through its exercises, and keep one session summary.",
        )}
        <section class="panel session-intro">
          <h2>Ready to train?</h2>
          <div class="session-actions">
            <button class="button" data-action="gym-new">
              Plan a session
            </button>
            <button
              class="button secondary"
              data-action={data.active ? "resume-view" : "gym-new-start"}
            >
              {data.active ? "Return to workout" : "Start a workout"}
            </button>
          </div>
        </section>
        {stats()}
        {backupInfo().newReps >= 100 ? (
          <section class="panel backup-reminder">
            <p>{backupInfo().text}</p>
            <button class="button secondary small" data-action="export">
              Export backup
            </button>
          </section>
        ) : (
          ""
        )}
        {current ? (
          <section>
            <h2>Current session</h2>
            {sessionCard(current)}
          </section>
        ) : (
          ""
        )}
        <section class="session-section">
          <div class="section-heading">
            <h2>Upcoming sessions</h2>
            <span>{queued.length} queued</span>
          </div>
          <div class="session-stack">
            {queued.length
              ? queued.map((gym) => sessionCard(gym))
              : empty("No sessions queued", "Plan a session or choose a template below.")}
          </div>
        </section>
        <section class="session-section">
          <div class="section-heading">
            <h2>Session templates</h2>
            <button class="button secondary small" data-action="template-new">
              New template
            </button>
          </div>
          <div class="session-stack">
            {data.templates.length ? (
              data.templates.map((template) => (
                <article class="panel" data-template={template.id}>
                  <h3>{template.name}</h3>
                  <p>
                    {template.exercises
                      .filter((item) => item.state !== "skipped")
                      .map((item) => context().exercise(item.exerciseId)?.name || "Exercise")
                      .join(" · ") || "No exercises included"}
                  </p>
                  <div class="session-actions">
                    <button class="button small" data-action="template-queue" data-id={template.id}>
                      Queue session
                    </button>
                    <button
                      class="button secondary small"
                      data-action="template-edit"
                      data-id={template.id}
                    >
                      Edit template
                    </button>
                    <button
                      class="text-button"
                      data-action="template-duplicate"
                      data-id={template.id}
                    >
                      Duplicate template
                    </button>
                    <button
                      class="text-button danger-text"
                      data-action="template-delete"
                      data-id={template.id}
                    >
                      Delete template
                    </button>
                  </div>
                </article>
              ))
            ) : (
              <p>Save a session as a template to use its exercise order and settings again.</p>
            )}
          </div>
        </section>
      </>
    );
  }

  function historyPage(): JSX.Element {
    const { data, heading, historyExercise, historyDate, empty } = context();
    const history = data.gymSessions
      .filter(
        (gym) =>
          (["completed", "skipped"].includes(gym.state) ||
            (gym.state === "active" && gymSummary(data, gym).reps > 0)) &&
          (!historyDate || gymTrainingDate(gym) === historyDate) &&
          (!historyExercise || gym.exercises.some((item) => item.exerciseId === historyExercise)),
      )
      .sort(
        (a, b) =>
          gymTrainingDate(b).localeCompare(gymTrainingDate(a)) ||
          Date.parse(b.createdAt) - Date.parse(a.createdAt),
      );
    return (
      <>
        {heading(
          "SESSION HISTORY",
          "History",
          "Gym visits with their exercise blocks, recorded sets, feedback, and saved advice.",
        )}
        <div class="filter-row">
          <label>
            Exercise
            <select id="history-exercise">
              <option value="">All exercises</option>
              {data.exercises.map((exercise) => (
                <option value={exercise.id} selected={exercise.id === historyExercise}>
                  {exercise.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Date
            <input id="history-date" type="date" value={historyDate} />
          </label>
          <button class="text-button" data-action="clear-filters">
            Clear filters
          </button>
        </div>
        <div class="history-list session-stack">
          {history.length
            ? history.map((gym) => sessionCard(gym, true))
            : empty("No workouts found", "Finish a gym session to see its summary here.")}
        </div>
      </>
    );
  }

  return { stats, home, planPanel, historyPage };
}
