import type { AppData } from "./model";
import { sessionRequest, type SessionRequest } from "./coach-request";

const dates =
  /\b(?:(?:next|this)\s+)?(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday|today|tomorrow)\b|\b\d{4}-\d{2}-\d{2}\b/gi;
const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
export interface RequestedSession {
  message: string;
  request: SessionRequest;
}
export type CoachToolCall =
  | { tool: "plan_sessions"; sessions: RequestedSession[]; confirm: boolean }
  | { tool: "select_session"; proposalId: string; name: string; date: string | null }
  | { tool: "list_sessions" }
  | { tool: "clarify"; message: string };

function schedule(message: string, data: AppData, force: boolean, now: Date): RequestedSession[] {
  const original = sessionRequest(message, data, force, now);
  if (!original) return [];
  if ((message.match(dates) || []).length < 2) return [{ message, request: original }];
  const pieces = message.split(
    /\s*(?:;|\n|,\s*(?:(?:and|then|also)\s+)?|\band\b|\bthen\b|\balso\b)\s*/i,
  );
  const result: RequestedSession[] = [];
  let accumulated = "";
  for (const piece of pieces) {
    accumulated = `${accumulated} ${piece}`.trim();
    if (!accumulated.match(dates)) continue;
    let text = accumulated;
    if (
      /^(?:on\s+)?(?:(?:next|this)\s+)?(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)[.!? ]*$/i.test(
        text,
      ) &&
      result.length
    )
      text = `${result.at(-1)!.request.name} on ${text}`;
    const request = sessionRequest(text, data, true, now);
    if (request)
      result.push({
        message: request.plannedDate ? text.replace(dates, request.plannedDate) : text,
        request,
      });
    accumulated = "";
  }
  if (accumulated || result.length < 2)
    return [
      {
        message,
        request: {
          ...original,
          problem:
            "Which muscle group goes with each date? For example: arms on Monday and legs on Friday.",
        },
      },
    ];
  return result.sort((a, b) =>
    (a.request.plannedDate || "").localeCompare(b.request.plannedDate || ""),
  );
}

function lastSchedule(data: AppData): RequestedSession[] {
  for (const entry of [...data.conversation].reverse()) {
    if (entry.role !== "user") continue;
    const count = (entry.content.match(dates) || []).length;
    if (!count) continue;
    const candidate = schedule(entry.content, data, false, new Date(entry.date));
    if (candidate.length > 1) return candidate;
    if (count === 1 && candidate.length) return [];
  }
  return [];
}

export function coachToolCall(
  message: string,
  data: AppData,
  force = false,
  now = new Date(),
): CoachToolCall | null {
  if (
    /\b(?:show|list|review|what).*\b(?:upcoming|queued|planned|scheduled)\s+(?:sessions|workouts)\b|\bwhat (?:have|did) (?:we|i) (?:plan|queue|schedule)/i.test(
      message,
    )
  )
    return { tool: "list_sessions" };
  const weekday = message
    .toLowerCase()
    .match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/)?.[0];
  const exact = message.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  const ordinal = message.match(/\b(first|second|third)\b/i)?.[0].toLowerCase();
  const focused = sessionRequest(message, data, true, now);
  const focusName = focused && !focused.fullBody ? focused.name : undefined;
  const selecting =
    /\b(add|queue|accept|schedule)\b/i.test(message) &&
    /\b(one|ones|that|it)\b|\bthe\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|first|second|third|arms|legs|back|chest|shoulders|core)\b/i.test(
      message,
    );
  if (selecting) {
    const plans = [...data.conversation]
      .reverse()
      .flatMap((entry) => (entry.suggestions || []).filter((proposal) => proposal.type === "plan"));
    const matchesDate = (date: string | null | undefined) =>
      !!date &&
      (exact ? date === exact : weekdays[new Date(`${date}T12:00:00`).getDay()] === weekday);
    const previous = lastSchedule(data);
    const requested =
      weekday || exact || focusName
        ? previous.filter(
            (entry) =>
              (!(weekday || exact) || matchesDate(entry.request.plannedDate)) &&
              (!focusName || entry.request.name === focusName),
          )
        : ordinal
          ? previous.slice(
              ["first", "second", "third"].indexOf(ordinal),
              ["first", "second", "third"].indexOf(ordinal) + 1,
            )
          : previous;
    if (requested.length > 1)
      return {
        tool: "clarify",
        message:
          "There is more than one matching session. Which muscle group and exact date should I add?",
      };
    const target = requested[0];
    const matching = plans.filter((proposal) =>
      target
        ? proposal.plannedDate === target.request.plannedDate &&
          proposal.name === target.request.name &&
          proposal.items.every((item) =>
            target.request.indices.some((index) => data.exercises[index]?.id === item.exerciseId),
          )
        : (!(weekday || exact) || matchesDate(proposal.plannedDate)) &&
          (!focusName || proposal.name === focusName),
    );
    const latest =
      [...data.conversation]
        .reverse()
        .find((entry) => entry.suggestions?.some((proposal) => proposal.type === "plan"))
        ?.suggestions?.filter((proposal) => proposal.type === "plan") || [];
    if (!target && !ordinal && new Set(matching.map((proposal) => proposal.plannedDate)).size > 1)
      return {
        tool: "clarify",
        message: "Which date should I add? Choose a proposed session or include its date.",
      };
    const proposal =
      !target && !weekday && !exact && !focusName && ordinal
        ? latest[["first", "second", "third"].indexOf(ordinal)]
        : matching[0];
    if (proposal?.state === "accepted")
      return {
        tool: "clarify",
        message: `${proposal.name || "That session"}${proposal.plannedDate ? ` for ${proposal.plannedDate}` : ""} has already been added. Your other sessions are unchanged.`,
      };
    if (proposal?.state === "pending")
      return {
        tool: "select_session",
        proposalId: proposal.id,
        name: proposal.name || "Session",
        date: proposal.plannedDate ?? null,
      };
    if (target) return { tool: "plan_sessions", sessions: [target], confirm: true };
    if (proposal?.state === "denied") {
      const text = `Plan ${proposal.name || "a session"}${proposal.plannedDate ? ` for ${proposal.plannedDate}` : ""}`;
      return { tool: "plan_sessions", sessions: schedule(text, data, true, now), confirm: true };
    }
    return {
      tool: "clarify",
      message:
        "I couldn't identify that session. Tell me its muscle group and date, or choose a proposed session below.",
    };
  }
  const sessions = schedule(message, data, force, now);
  if (!sessions.length) return null;
  if (
    sessions.length === 1 &&
    !message.match(dates) &&
    /\b(i said|i meant|instead|actually)\b/i.test(message)
  ) {
    const matching = lastSchedule(data).filter(
      (entry) => entry.request.name === sessions[0]?.request.name,
    );
    if (matching.length > 1)
      return { tool: "clarify", message: "Which date should I use for that session?" };
    if (matching.length === 1) return { tool: "plan_sessions", sessions: matching, confirm: false };
  }
  if (sessions.length > 20)
    return {
      tool: "clarify",
      message: "I can propose up to 20 sessions at once. Which dates should I start with?",
    };
  const problem = sessions.find((entry) => entry.request.problem)?.request.problem;
  if (problem) return { tool: "clarify", message: problem };
  return { tool: "plan_sessions", sessions, confirm: false };
}
