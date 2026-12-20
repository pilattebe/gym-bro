import type { JSX } from "@solidjs/web";
import type { ViewContext } from "../ui/context";
import { coachProposal } from "./coach-proposal";
export function createCoachViews(context: () => ViewContext) {
  function coachPage(): JSX.Element {
    const current = context();
    const {
      coach,
      coachStatus,
      data,
      escape,
      heading,
      icon,
      nextExercisePanel,
      pendingProposals,
      todaySession,
    } = current;
    const pending = pendingProposals();
    const visible = data.conversation.slice(-30);
    const visibleProposals = new Set(
      visible.flatMap((entry) => (entry.suggestions || []).map((proposal) => proposal.id)),
    );
    const earlier = pending.filter((proposal) => !visibleProposals.has(proposal.id));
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
                {earlier.length > 0 && (
                  <section aria-label="Earlier proposals">
                    {earlier.map((proposal) =>
                      coachProposal(
                        proposal,
                        pending.findIndex((candidate) => candidate.id === proposal.id),
                        current,
                      ),
                    )}
                  </section>
                )}
                {data.conversation.length ? (
                  visible.map((m) => (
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
                      {m.suggestions?.map((proposal) => {
                        const index = pending.findIndex(
                          (candidate) => candidate.id === proposal.id,
                        );
                        if (index >= 0)
                          return proposal.type === "exercise" && todaySession()?.nextExercise
                            ? ""
                            : coachProposal(proposal, index, current);
                        return proposal.type === "plan" ? (
                          <p class="coach-plan-status">{`${proposal.name || "Session"}${proposal.plannedDate ? ` · ${proposal.plannedDate}` : ""} · ${proposal.state === "accepted" ? "Added to sessions" : "Declined"}`}</p>
                        ) : (
                          ""
                        );
                      })}
                    </div>
                  ))
                ) : (
                  <div class={"coach-welcome"}>
                    <h3>{"Ask about your training"}</h3>
                    <p>
                      {
                        "Plan one or several sessions, choose a day, or review your progress. You can add plans separately and edit them before starting."
                      }
                    </p>
                  </div>
                )}
              </div>
              {"\n    "}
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
              <h3>{"Your sessions"}</h3>
              <p>
                {data.exercises.length}
                {" exercises in your library"}
                <br />
                {data.gymSessions.filter((session) => session.state === "pending").length}
                {" queued sessions"}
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
