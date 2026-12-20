import type { JSX } from "@solidjs/web";
import type { Exercise, SessionExercise } from "../domain/model";

export interface SessionDraft {
  name: string;
  plannedDate: string | null;
  exercises: SessionExercise[];
}
export interface SessionEditorAI {
  request: string;
  busy: boolean;
  status: string;
}

export function sessionEditor(
  draft: SessionDraft,
  exercises: Exercise[],
  template: boolean,
  submitLabel: string,
  ai?: SessionEditorAI,
  singleExercise = false,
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
      {ai ? (
        <section
          class="session-ai"
          aria-label="Exercise list editor"
          aria-busy={ai.busy ? "true" : "false"}
        >
          <label class="field">
            Edit exercises with AI
            <textarea
              name="ai-request"
              maxlength="2000"
              rows="3"
              placeholder="Add the same exercises as last Friday, or remove triceps exercises."
              value={ai.request}
            />
          </label>
          <button
            type="button"
            class="button secondary small"
            data-action="gym-editor-ai"
            disabled={ai.busy}
          >
            {ai.busy ? "Updating exercise list..." : "Update exercise list"}
          </button>
          <p class="fine-print" role="status">
            {ai.status || "Only edits this list. Review the changes before saving."}
          </p>
        </section>
      ) : (
        ""
      )}
      {singleExercise ? (
        <button type="button" class="text-button" data-action="choose">
          Choose a single exercise
        </button>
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
              {item.setups ? (
                <details>
                  <summary>Set-by-set settings</summary>
                  <p class="fine-print">
                    Changing the main settings replaces this set-by-set plan.
                  </p>
                  {item.setups.map((setup, setIndex) => (
                    <div class="form-grid">
                      {(["target", "load", "rest"] as const).map((key) => (
                        <label class="field">
                          {`Set ${setIndex + 1} ${key === "target" ? "target reps" : key === "load" ? "load (kg)" : "rest (seconds)"}`}
                          <input
                            name={`planned-${key}-${item.id}-${setIndex}`}
                            type="number"
                            min={key === "target" ? 1 : 0}
                            max={key === "target" ? 100 : key === "load" ? 1000 : 1800}
                            step={key === "target" ? "1" : "any"}
                            required
                            disabled={locked}
                            value={setup[key]}
                          />
                        </label>
                      ))}
                    </div>
                  ))}
                </details>
              ) : (
                ""
              )}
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
