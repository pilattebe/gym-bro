import type { JSX } from "@solidjs/web";
import type { Exercise, SessionExercise } from "../domain/model";

export interface SessionDraft {
  name: string;
  plannedDate: string | null;
  exercises: SessionExercise[];
}

export function sessionEditor(
  draft: SessionDraft,
  exercises: Exercise[],
  template: boolean,
  submitLabel: string,
): JSX.Element {
  return (
    <form id="session-editor">
      <label class="field">
        {template ? "Template name" : "Session name"}
        <input name="name" required maxlength="100" value={draft.name} />
      </label>
      {!template ? (
        <label class="field">
          Planned date
          <input name="plannedDate" type="date" value={draft.plannedDate || ""} />
        </label>
      ) : (
        ""
      )}
      <ol class="session-editor-list">
        {draft.exercises.map((item, index) => {
          const locked = item.state === "active" || item.state === "completed";
          return (
            <li data-editor-exercise={item.id}>
              <label class="field">
                Exercise {index + 1}
                <select
                  aria-label={`Exercise ${index + 1}`}
                  name={`exercise-${item.id}`}
                  disabled={locked}
                  required
                >
                  {exercises
                    .filter((exercise) => !exercise.archived || exercise.id === item.exerciseId)
                    .map((exercise) => (
                      <option value={exercise.id} selected={exercise.id === item.exerciseId}>
                        {exercise.name}
                        {exercise.archived ? " (archived)" : ""}
                      </option>
                    ))}
                </select>
              </label>
              <div class="form-grid">
                <label class="field">
                  Sets {index + 1}
                  <input
                    name={`sets-${item.id}`}
                    type="number"
                    min="1"
                    max="20"
                    step="1"
                    required
                    disabled={locked}
                    value={item.sets}
                  />
                </label>
                <label class="field">
                  Target reps {index + 1}
                  <input
                    name={`target-${item.id}`}
                    type="number"
                    min="1"
                    max="100"
                    step="1"
                    required
                    disabled={locked}
                    value={item.target}
                  />
                </label>
                <label class="field">
                  Load (kg) {index + 1}
                  <input
                    name={`load-${item.id}`}
                    type="number"
                    min="0"
                    max="1000"
                    step="any"
                    required
                    disabled={locked}
                    value={item.load}
                  />
                </label>
                <label class="field">
                  Rest (seconds) {index + 1}
                  <input
                    name={`rest-${item.id}`}
                    type="number"
                    min="0"
                    max="1800"
                    step="any"
                    required
                    disabled={locked}
                    value={item.rest}
                  />
                </label>
              </div>
              {locked ? (
                <p>{item.state}: recorded settings remain unchanged.</p>
              ) : (
                <div class="session-actions">
                  <button
                    type="button"
                    class="text-button"
                    data-action="gym-editor-up"
                    data-index={index}
                    disabled={index === 0 || draft.exercises[index - 1]?.state === "completed"}
                  >
                    Move exercise earlier
                  </button>
                  <button
                    type="button"
                    class="text-button"
                    data-action="gym-editor-down"
                    data-index={index}
                    disabled={
                      index === draft.exercises.length - 1 ||
                      draft.exercises[index + 1]?.state === "completed"
                    }
                  >
                    Move exercise later
                  </button>
                  <button
                    type="button"
                    class="text-button"
                    data-action="gym-editor-skip"
                    data-index={index}
                  >
                    {item.state === "skipped" ? "Include exercise" : "Skip exercise"}
                  </button>
                  <button
                    type="button"
                    class="text-button danger-text"
                    data-action="gym-editor-remove"
                    data-index={index}
                  >
                    Remove exercise
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <div class="session-actions">
        <button
          type="button"
          class="button secondary small"
          data-action="gym-editor-add"
          disabled={draft.exercises.length >= 20}
        >
          Add exercise
        </button>
        <button class="button" type="submit">
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
