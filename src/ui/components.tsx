import type { JSX } from "@solidjs/web";
import type { Exercise, MachinePosition } from "../domain/model";
import type { ViewContext, WorkoutNumbers } from "../ui/context";
export function createComponentsViews(context: () => ViewContext) {
  function heading(
    eyebrow: JSX.Element,
    title: JSX.Element,
    subtitle: JSX.Element,
    action: JSX.Element = "",
  ): JSX.Element {
    return (
      <div class={"page-heading"}>
        <div>
          <span class={"eyebrow"}>{eyebrow}</span>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
        {action}
      </div>
    );
  }
  function empty(title: JSX.Element, copy: JSX.Element, button: JSX.Element = ""): JSX.Element {
    const { icon } = context();
    return (
      <div class={"empty-state"}>
        {icon("bar")}
        <h2>{title}</h2>
        <p>{copy}</p>
        {button}
      </div>
    );
  }
  function positionSummary(positions: MachinePosition[] = []) {
    const { escape } = context();
    return escape(
      positions.map((p) => `${p.label}: ${p.value || "—"}`).join(" · ") || "Machine positions",
    );
  }
  function positionFields(
    positions: MachinePosition[] = [],
    editable: boolean = false,
  ): JSX.Element {
    const { escape, icon } = context();
    return (
      <div id={"position-fields"} class={"position-fields"}>
        {positions.map((p) => (
          <div data-position-id={p.id}>
            {editable ? (
              <label class={"field"}>
                {"Setting name"}
                <input
                  name={"" + "position-label-" + p.id}
                  maxlength={"60"}
                  required
                  value={escape(p.label)}
                />
              </label>
            ) : (
              <strong>{escape(p.label)}</strong>
            )}
            <label class={"field"}>
              {editable ? "Position" : escape(p.label) + " position"}
              <input
                name={"" + "position-value-" + p.id}
                maxlength={"100"}
                value={escape(p.value)}
              />
            </label>
            {editable ? (
              <button
                type={"button"}
                class={"icon-button"}
                data-action={"remove-position"}
                aria-label={"Remove position"}
              >
                {icon("close")}
              </button>
            ) : (
              ""
            )}
          </div>
        ))}
      </div>
    );
  }
  function fields(e: WorkoutNumbers & Partial<Exercise>, advanced: JSX.Element = ""): JSX.Element {
    return (
      <>
        <div class={"form-grid setup-primary"}>
          <label class={"field"}>
            {"Starting load (kg)"}
            <input
              name={"load"}
              type={"number"}
              min={"0"}
              max={"1000"}
              step={"any"}
              required
              value={e.load}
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
              value={e.target}
            />
          </label>
          <label class={"field"}>
            {"Target sets"}
            <input
              name={"sets"}
              type={"number"}
              min={"1"}
              max={"20"}
              step={"1"}
              required
              value={e.sets || 5}
            />
          </label>
        </div>
        <details class={"advanced-settings"}>
          <summary>{"Advanced settings"}</summary>
          <div class={"form-grid"}>
            <label class={"field"}>
              {"Load increment (kg)"}
              <input
                name={"increment"}
                type={"number"}
                min={"0.25"}
                max={"100"}
                step={"any"}
                required
                value={e.increment}
              />
            </label>
            <label class={"field"}>
              {"Rest (seconds)"}
              <input
                name={"rest"}
                type={"number"}
                min={"0"}
                max={"1800"}
                step={"any"}
                required
                value={e.rest}
              />
            </label>
          </div>
          {advanced}
        </details>
      </>
    );
  }
  function effortField(value: number | undefined): JSX.Element {
    return (
      <label class={"field"}>
        {"Set effort (optional)"}
        <select name={"effort"}>
          <option value={""}>{"Not recorded"}</option>
          {Array.from(
            {
              length: 10,
            },
            (_, i) => (
              <option
                value={i + 1}
                {...(value === i + 1
                  ? {
                      selected: true,
                    }
                  : {})}
              >
                {i + 1}
                {"/10"}
              </option>
            ),
          )}
        </select>
      </label>
    );
  }
  return { heading, empty, positionSummary, positionFields, fields, effortField };
}
