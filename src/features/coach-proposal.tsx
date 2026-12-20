import type { JSX } from "@solidjs/web";
import type { Proposal } from "../domain/model";
import type { ViewContext } from "../ui/context";

export function coachProposal(
  proposal: Proposal,
  index: number,
  context: ViewContext,
): JSX.Element {
  const { data, exercise, suggestedSets } = context;
  const title =
    proposal.type === "plan"
      ? proposal.name || "Proposed session"
      : proposal.type === "exercise"
        ? "Next exercise"
        : `${proposal.type} suggestion`;
  return (
    <section class="suggestion" aria-label={title}>
      <strong>{title}</strong>
      {proposal.type === "plan" ? (
        <>
          {proposal.plannedDate && (
            <p>{`Planned for ${new Date(`${proposal.plannedDate}T12:00:00`).toLocaleDateString("en", { weekday: "long" })} · ${proposal.plannedDate}`}</p>
          )}
          <ol class="coach-plan-items">
            {proposal.items.map((item) => (
              <li>
                <strong>{exercise(item.exerciseId)?.name}</strong>
                <span>{`${item.sets} × ${item.target} reps · ${item.load} kg${exercise(item.exerciseId)?.assisted ? " assistance" : ""} · ${item.rest}s rest`}</span>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p>
          {proposal.type === "exercise"
            ? `${exercise(proposal.exerciseId)?.name} · ${suggestedSets(data, proposal.exerciseId)} sets × ${exercise(proposal.exerciseId)?.target} reps · ${exercise(proposal.exerciseId)?.load} kg. ${proposal.reason}`
            : `${exercise(proposal.exerciseId)?.name}: ${proposal.value}${proposal.type === "load" ? " kg" : proposal.type === "rest" ? "s" : " reps"}. ${proposal.reason}`}
        </p>
      )}
      <div class="coach-plan-actions">
        <button class="button small" data-action="accept-suggestion" data-index={index}>
          {proposal.type === "exercise" ? "Set up exercise" : "Accept suggestion"}
        </button>
        <button class="button secondary small" data-action="decline-suggestion" data-index={index}>
          Decline suggestion
        </button>
      </div>
    </section>
  );
}
