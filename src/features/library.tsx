import type { JSX } from "@solidjs/web";
import type { Exercise } from "../domain/model";
import type { ViewContext } from "../ui/context";
export function createLibraryViews(context: () => ViewContext) {
  function exerciseCard(e: Exercise, index: number): JSX.Element {
    const { chronological, data, date, escape, icon } = context();
    const sessions = chronological(data.sessions).filter(
      (s) => s.exerciseId === e.id && s.completedAt && s.sets.length,
    );
    const last = sessions.at(-1),
      lastSet = last?.sets.at(-1);
    const best = Math.max(0, ...sessions.flatMap((s) => s.sets.map((set) => set.load)));
    return (
      <article class={"exercise-card"}>
        <div class={"exercise-top"}>
          <span class={"" + "exercise-icon tone-" + (index % 4)}>{icon("bar")}</span>
          <button
            class={"icon-button"}
            data-action={"edit-exercise"}
            data-id={e.id}
            aria-label={"" + "Edit " + escape(e.name)}
          >
            {icon("edit")}
          </button>
        </div>
        <span class={"card-category"}>{"STRENGTH / MACHINE"}</span>
        <h3>{escape(e.name)}</h3>
        <p class={"exercise-last"}>
          {last
            ? `Last trained ${date(last)} · ${lastSet?.reps.length || 0} reps`
            : "No workouts recorded."}
        </p>
        <div class={"exercise-values"}>
          <span>
            <strong>
              {e.load}
              <small>{" kg"}</small>
            </strong>
            <span>{"STARTING LOAD"}</span>
          </span>
          <span>
            <strong>
              {e.target}
              <small>{" reps"}</small>
            </strong>
            <span>{"YOUR TARGET"}</span>
          </span>
        </div>
        <div class={"exercise-bottom"}>
          <span>{best ? `Best recorded · ${best} kg` : `+${e.increment} kg increments`}</span>
          <button
            class={"round-button"}
            data-action={"setup"}
            data-id={e.id}
            aria-label={"" + "Start " + escape(e.name)}
          >
            {icon("arrow")}
          </button>
        </div>
      </article>
    );
  }
  function exercisesPage(): JSX.Element {
    const {
      GROUPS,
      data,
      escape,
      groupedLibrary,
      heading,
      icon,
      libraryArchived,
      libraryGroup,
      librarySearch,
    } = context();
    return (
      <>
        {heading(
          "EXERCISES",
          "Exercise library",
          "Starting loads are estimates. Set the load and increment to match your machine.",
          <button class={"button"} data-action={"add-exercise"}>
            {icon("plus")}
            {" Add exercise"}
          </button>,
        )}
        {"\n    "}
        <div class={"filter-row"}>
          <label>
            {"Find an exercise"}
            <input id={"library-search"} type={"search"} value={escape(librarySearch)} />
          </label>
          <label>
            {"Muscle group"}
            <select id={"library-group"}>
              <option value={""}>{"All groups"}</option>
              {[...new Set([...GROUPS, ...data.exercises.map((e) => e.group)])].map((g) => (
                <option
                  {...(g === libraryGroup
                    ? {
                        selected: true,
                      }
                    : {})}
                >
                  {escape(g)}
                </option>
              ))}
            </select>
          </label>
          <button class={"text-button"} data-action={"toggle-archive"}>
            {libraryArchived ? "Active exercises" : "Archived exercises"}
          </button>
          <button class={"text-button"} data-action={"clear-library-filters"}>
            {"Clear filters"}
          </button>
        </div>
        {"\n    "}
        <div id={"library-results"}>{groupedLibrary()}</div>
      </>
    );
  }
  function groupedLibrary(chooser = false): JSX.Element {
    const { data, empty, escape, icon, libraryArchived, libraryGroup, librarySearch } = context();
    const items = data.exercises.filter(
      (e) =>
        (chooser ? !e.archived : !!e.archived === libraryArchived) &&
        (!libraryGroup || e.group === libraryGroup) &&
        e.name.toLowerCase().includes(librarySearch.toLowerCase()),
    );
    if (!items.length)
      return empty("No matching exercises", "Change your filters or add an exercise.");
    return [...new Set(items.map((e) => e.group || "Custom"))].map((group) => (
      <section class={"library-group"}>
        <h2>
          {escape(group)}{" "}
          <small>{items.filter((e) => (e.group || "Custom") === group).length}</small>
        </h2>
        {items
          .filter((e) => (e.group || "Custom") === group)
          .map((e) => (
            <article class={"library-row"}>
              <div>
                <strong>{escape(e.name)}</strong>
                <small>
                  {e.load}
                  {" kg"}
                  {e.assisted ? " assistance" : ""}
                  {" \xB7 "}
                  {e.sets}
                  {" \xD7 "}
                  {e.target}
                  {" \xB7 "}
                  {e.rest}
                  {"s rest \xB7 "}
                  {e.increment}
                  {" kg step"}
                </small>
              </div>
              {!chooser ? (
                <button
                  class={"icon-button"}
                  data-action={"edit-exercise"}
                  data-id={e.id}
                  aria-label={"" + "Edit " + escape(e.name)}
                >
                  {icon("edit")}
                </button>
              ) : (
                ""
              )}
              {e.archived ? (
                <button
                  class={"button secondary small"}
                  data-action={"restore-exercise"}
                  data-id={e.id}
                >
                  {"Restore"}
                </button>
              ) : (
                <button
                  class={"round-button"}
                  data-action={"setup"}
                  data-id={e.id}
                  aria-label={"" + "Start " + escape(e.name)}
                >
                  {icon("arrow")}
                </button>
              )}
            </article>
          ))}
      </section>
    ));
  }
  return { exerciseCard, exercisesPage, groupedLibrary };
}
