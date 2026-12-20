import type { JSX } from "@solidjs/web";
import type { ViewContext } from "../ui/context";
export function createCoachViews(context: () => ViewContext) {
  function coachPage(): JSX.Element {
    const {
      coach,
      coachStatus,
      data,
      escape,
      exercise,
      heading,
      icon,
      nextExercisePanel,
      pendingProposals,
      suggestedSets,
      todaySession,
    } = context();
    return (
      <>
        {heading("COACH", "Workout coach", "Suggestions based on your saved workouts.")}
        {"\n    "}
        <div class={"coach-layout"}>
          <section class={"panel coach-chat"}>
            <div class={"section-heading"}>
              <h2>
                {icon("spark")}
                {" Your coach"}
              </h2>
              <span class={"badge"}>
                {coach.engine ? "ON-DEVICE" : coach.loading ? "LOADING" : "SAVED DATA"}
              </span>
            </div>
            {"\n    "}
            {!coach.engine && !data.conversation.length ? (
              <div class={"model-notice"}>
                <h3>{coach.loading ? "Loading coach model…" : "Coach model unavailable"}</h3>
                <p>
                  {coach.loading
                    ? "You can keep training while it loads."
                    : "Session plans and reviews use your saved workout data, even without a compatible model."}
                </p>
              </div>
            ) : (
              ""
            )}
            {"\n    "}
            <p id={"coach-status"} class={"coach-status"} role={"status"}>
              {escape(coachStatus)}
            </p>
            {"\n    "}
            <div class={"coach-prompts"} aria-label={"Suggested coach questions"}>
              {[
                "Plan my session",
                "Review my progress",
                "Review my last set",
                "What should I do next?",
              ].map((message) => (
                <button
                  class={"button secondary small"}
                  data-action={"coach-prompt"}
                  data-message={message}
                >
                  {message}
                </button>
              ))}
            </div>
            {"\n    "}
            <div class={"coach-content"}>
              {nextExercisePanel(todaySession())}
              {"\n    "}
              <div class={"messages"}>
                {data.conversation.length ? (
                  data.conversation.slice(-30).map((m) => (
                    <div class={"" + "message " + m.role}>
                      <span>
                        {m.role === "user"
                          ? "YOU"
                          : m.source === "saved-data"
                            ? "SAVED WORKOUT DATA"
                            : m.source === "model"
                              ? "ON-DEVICE MODEL"
                              : "COACH"}
                      </span>
                      <p>{escape(m.content)}</p>
                    </div>
                  ))
                ) : (
                  <div class={"coach-welcome"}>
                    <h3>{"Ask about your training"}</h3>
                    <p>
                      {
                        "Ask about your progress, last set, or next exercise. Session plans can be edited before you start them."
                      }
                    </p>
                  </div>
                )}
              </div>
              {"\n    "}
              {pendingProposals().map((s, i) =>
                s.type === "exercise" && todaySession()?.nextExercise ? (
                  ""
                ) : (
                  <div class={"suggestion"}>
                    <strong>
                      {s.type === "plan"
                        ? s.name || "Proposed session"
                        : s.type === "exercise"
                          ? "Next exercise"
                          : `${s.type} suggestion`}
                    </strong>
                    {s.type === "plan" && s.plannedDate ? (
                      <p>{`Planned for ${s.plannedDate}`}</p>
                    ) : (
                      ""
                    )}
                    <p>
                      {s.type === "plan"
                        ? s.items
                            .map(
                              (item) =>
                                `${escape(exercise(item.exerciseId)?.name)}: ${item.sets} × ${item.target} at ${item.load} kg, ${item.rest}s rest`,
                            )
                            .map((item, index) => (
                              <>
                                {index && <br />}
                                {item}
                              </>
                            ))
                        : s.type === "exercise"
                          ? `${escape(exercise(s.exerciseId)?.name)} · ${suggestedSets(data, s.exerciseId)} sets × ${exercise(s.exerciseId)?.target} reps · ${exercise(s.exerciseId)?.load} kg. ${escape(s.reason)}`
                          : `${escape(exercise(s.exerciseId)?.name)}: ${s.value}${s.type === "load" ? " kg" : s.type === "rest" ? "s" : " reps"}. ${escape(s.reason)}`}
                    </p>
                    <button class={"button small"} data-action={"accept-suggestion"} data-index={i}>
                      {s.type === "exercise" ? "Set up exercise" : "Accept suggestion"}
                    </button>
                    <button
                      class={"button secondary small"}
                      data-action={"decline-suggestion"}
                      data-index={i}
                    >
                      {"Decline suggestion"}
                    </button>
                  </div>
                ),
              )}
              {"\n    "}
            </div>
            <form id={"coach-form"} class={"coach-input"}>
              <label class={"sr-only"} for={"coach-message"}>
                {"Message your coach"}
              </label>
              <input
                id={"coach-message"}
                name={"message"}
                placeholder={"What are we working on?"}
                required
                maxlength={"2000"}
              />
              <button
                class={"icon-button"}
                type={"button"}
                data-action={"dictate"}
                aria-label={"Dictate coach message"}
              >
                {icon("mic")}
              </button>
              <button class={"round-button"} type={"submit"} aria-label={"Send message"}>
                {icon("arrow")}
              </button>
            </form>
          </section>
          {"\n    "}
          <aside>
            <section class={"panel context-panel"}>
              <span class={"eyebrow"}>{"YOUR DATA"}</span>
              <h3>{"Workout history"}</h3>
              <p>
                {data.exercises.length}
                {" exercises in your library"}
                <br />
                {data.sessions.filter((s) => s.completedAt).length}
                {" completed sessions"}
              </p>
              <div class={"context-divider"}></div>
              <p>{"The coach uses recorded sets, loads, targets, and approximate rep cadence."}</p>
              <p>{"Suggestions only change a workout after you accept them."}</p>
              <span class={"privacy-mark"}>
                {icon("lock")}
                {" Stored on this device"}
              </span>
            </section>
            <section class={"coach-grounding"}>
              <h3>{"Training safety"}</h3>
              <p>
                {
                  "Stop if you feel pain or dizziness. Ask a qualified professional for medical advice."
                }
              </p>
            </section>
          </aside>
        </div>
      </>
    );
  }
  return { coachPage };
}
