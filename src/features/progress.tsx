import type { JSX } from "@solidjs/web";
import { exerciseProgress } from "../domain/progress";
import type { ViewContext } from "../ui/context";

export function createProgressView(context: () => ViewContext) {
  return function progressPage(): JSX.Element {
    const { data, heading, positionSummary } = context();
    const recorded = data.exercises.filter((exercise) => exerciseProgress(data, exercise.id).sets);
    return (
      <>
        {heading(
          "PROGRESS",
          "Exercise progress",
          "Compare the same exercise, load, rep target, and machine settings. Different machines are not a strength trend.",
        )}
        <div class="session-stack">
          {recorded.length ? (
            recorded.map((exercise) => {
              const progress = exerciseProgress(data, exercise.id);
              const latest = progress.latest!;
              const previous = progress.previous;
              return (
                <article class="panel" data-progress-exercise={exercise.id}>
                  <h2>{exercise.name}</h2>
                  <p>
                    {progress.workouts} exercise workouts · {progress.sets} sets · {progress.reps}{" "}
                    reps · {progress.targetsMet}/{progress.sets} targets reached
                  </p>
                  <h3>Latest recorded set</h3>
                  <p>
                    {latest.set.reps.length}/{latest.set.target} reps{" "}
                    {exercise.assisted ? "with" : "at"} {latest.set.load} kg
                    {exercise.assisted ? " assistance" : ""}
                  </p>
                  <p>{positionSummary(latest.set.reps[0]?.positions)}</p>
                  {previous ? (
                    <>
                      <p class="progress-comparison">
                        Same load, target, and machine settings: {latest.set.reps.length} vs{" "}
                        {previous.set.reps.length} reps ({progress.repChange! > 0 ? "+" : ""}
                        {progress.repChange}).
                      </p>
                      <p>
                        Set effort: {latest.set.effort ?? "not recorded"} vs{" "}
                        {previous.set.effort ?? "not recorded"} · Exercise difficulty:{" "}
                        {latest.workout.difficulty ?? "not recorded"} vs{" "}
                        {previous.workout.difficulty ?? "not recorded"}.
                      </p>
                    </>
                  ) : (
                    <p>
                      No comparable earlier workout yet. Different loads or machine settings are not
                      compared.
                    </p>
                  )}
                  <p class="fine-print">
                    Recorded results do not measure movement quality or prove a strength gain. Less
                    assistance makes an assisted exercise harder.
                  </p>
                  <button class="text-button" data-action="session" data-id={latest.workout.id}>
                    Review exercise
                  </button>
                </article>
              );
            })
          ) : (
            <p>Complete an exercise to start recording progress.</p>
          )}
        </div>
      </>
    );
  };
}
