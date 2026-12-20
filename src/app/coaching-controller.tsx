import type { Proposal, WorkoutSession } from "../domain/model";
import { recap, uid } from "../domain/store";
import { overrideFutureSetups } from "../domain/sessions";
import { nextExerciseAdvice, nextExerciseOptions } from "../services/coach";
import type { AppContext } from "./context";
import { errorMessage } from "./errors";
export function createCoachingController(
  context: () => AppContext,
): Pick<
  AppContext,
  | "queueSetCoach"
  | "updateAdvice"
  | "queueNextExercise"
  | "decideSet"
  | "stopVoice"
  | "listenForDecisions"
  | "toggleVoice"
  | "sendCoach"
  | "enableModel"
  | "recordProposalDecision"
  | "recordNextResponse"
  | "acceptSuggestion"
  | "dictate"
> {
  async function queueSetCoach(sessionId: string, setId: string): Promise<void> {
    const { audio, coach, coachJobs, save, sendCoach, state: runtime, updateAdvice } = context();
    const key = `${sessionId}/${setId}`;
    const find = () =>
      runtime.data.sessions.find((s) => s.id === sessionId)?.sets.find((s) => s.id === setId);
    const set = find();
    if (
      !set ||
      !set.reps.length ||
      coachJobs.has(key) ||
      (set.coach?.status === "ready" && (!set.coach.savedData || !coach.engine))
    )
      return;
    coachJobs.add(key);
    set.coach = {
      status: "pending",
      message: coach.loading
        ? "Coach is loading. This set will be reviewed next."
        : "Reviewing this set…",
      suggestions: [],
    };
    save();
    updateAdvice();
    try {
      let result = await coach.afterSet(structuredClone(runtime.data), sessionId, setId);
      if (!result && find())
        result = await coach.afterSet(structuredClone(runtime.data), sessionId, setId);
      const source = find();
      if (!source) return;
      if (!result) throw new Error("History changed; this advice was discarded.");
      source.coach = {
        status: "ready",
        savedData: !!result.savedData,
        message: result.message,
        suggestions: result.suggestions.map((s) => ({
          ...s,
          id: uid(),
          state: "pending" as const,
        })),
      };
      save();
      updateAdvice();
      if (!runtime.data.active?.restPaused)
        audio.cue("coach", `${result.message} Say yes or no if voice is enabled.`);
    } catch (error) {
      const source = find();
      if (source) {
        source.coach = {
          status: "unavailable",
          message: `Coach unavailable: ${errorMessage(error).slice(0, 600)} ${recap(source)} Keep the current load unless you choose otherwise.`,
          suggestions: [],
        };
        save();
        updateAdvice();
      }
      runtime.coachStatus = errorMessage(error);
    } finally {
      coachJobs.delete(key);
      if (runtime.pendingCoachMessage && !coach.busy) {
        const message = runtime.pendingCoachMessage;
        runtime.pendingCoachMessage = null;
        sendCoach(message);
      }
    }
  }
  function updateAdvice(): void {
    const { historyCoach, setAdvice, state: runtime, views } = context();
    const el = document.querySelector<HTMLElement>("#set-advice");
    if (el) views.mount(el, () => setAdvice());
    for (const set of runtime.data.sessions.flatMap((s) => s.sets)) {
      const saved = document.querySelector<HTMLElement>(`[data-saved-advice="${set.id}"]`);
      if (saved) views.mount(saved, () => historyCoach(set));
    }
  }
  async function queueNextExercise(sessionId: string): Promise<void> {
    const {
      audio,
      coach,
      coachJobs,
      nextExercisePanel,
      save,
      sendCoach,
      state: runtime,
      views,
    } = context();
    const key = `${sessionId}/next`;
    const find = () => runtime.data.sessions.find((s) => s.id === sessionId && s.completedAt);
    const initial = find();
    if (!initial || coachJobs.has(key)) return;
    coachJobs.add(key);
    initial.nextExercise = {
      status: "pending",
      message: "Choosing your next exercise on this device…",
    };
    save();
    try {
      const result = await coach.nextExercise(structuredClone(runtime.data), sessionId);
      const source = find();
      if (!source) return;
      if (!result) throw new Error("Workout history changed. Request a new recommendation.");
      const next = result.suggestions.find((suggestion) => suggestion.type === "exercise");
      source.nextExercise = {
        status: result.savedData ? "unavailable" : "ready",
        message: result.message,
        exerciseId: next?.exerciseId,
        setup: result.setup,
        response: source.nextExercise?.response,
        planId: runtime.data.planSession?.id || null,
        planCompletedAt: runtime.data.planSession?.completedAt || null,
      };
      if (!runtime.data.active) audio.cue("coach", result.message);
    } catch (error) {
      const source = find();
      if (!source) return;
      const options = nextExerciseOptions(runtime.data),
        fallback = nextExerciseAdvice(
          runtime.data,
          options.candidates[0],
          options.planned,
          sessionId,
        );
      const next = fallback.suggestions.find((suggestion) => suggestion.type === "exercise");
      source.nextExercise = {
        status: "unavailable",
        exerciseId: next?.exerciseId,
        response: source.nextExercise?.response,
        message: `Based on your saved workouts, ${fallback.message.charAt(0).toLowerCase()}${fallback.message.slice(1)}`,
        setup: fallback.setup,
        planId: runtime.data.planSession?.id || null,
        planCompletedAt: runtime.data.planSession?.completedAt || null,
      };
      runtime.coachStatus = errorMessage(error) || "The local coach could not choose an exercise.";
    } finally {
      coachJobs.delete(key);
      if (find()) {
        save();
        document
          .querySelectorAll<HTMLElement>(`[data-next-exercise="${sessionId}"]`)
          .forEach((el) => {
            views.replace(el, () => nextExercisePanel(find()));
          });
      }
      if (runtime.pendingCoachMessage && !coach.busy) {
        const message = runtime.pendingCoachMessage;
        runtime.pendingCoachMessage = null;
        sendCoach(message);
      }
    }
  }
  function decideSet(
    id: string | undefined,
    state: Proposal["state"],
    response: string = state === "accepted" ? "Accepted with button." : "Declined with button.",
  ): void {
    const {
      betweenReps,
      currentSet,
      exercise,
      notify,
      save,
      session,
      updateAdvice,
      updateLive,
      state: runtime,
    } = context();
    const source = runtime.data.sessions
      .flatMap((s) => s.sets)
      .find((set) => set.coach?.suggestions.some((s) => s.id === id));
    const suggestion = source?.coach?.suggestions.find((s) => s.id === id);
    if (
      !suggestion ||
      suggestion.state !== "pending" ||
      suggestion.type === "plan" ||
      suggestion.type === "exercise"
    )
      return;
    Object.assign(suggestion, {
      state: state,
      userResponse: response.slice(0, 1000),
      decidedAt: new Date().toISOString(),
    });
    if (state === "accepted") {
      const e = exercise(suggestion.exerciseId);
      if (!e) return;
      e[suggestion.type] = suggestion.value;
      const a = runtime.data.active;
      if (a && session()!.exerciseId === e.id && suggestion.type !== "sets") {
        overrideFutureSetups(runtime.data, session()!, suggestion.type, suggestion.value);
        if (
          suggestion.type !== "load" ||
          (betweenReps() && (currentSet()!.finished || !currentSet()!.reps.length))
        )
          a[suggestion.type] = suggestion.value;
        else a.nextLoad = suggestion.value;
        if (
          suggestion.type === "load" &&
          !currentSet()!.finished &&
          currentSet()!.reps.length === 0
        )
          currentSet()!.load = suggestion.value;
      }
    }
    save(true);
    updateLive();
    updateAdvice();
    notify(
      state === "accepted"
        ? "Accepted. Saved for the next set or session; recorded reps are unchanged."
        : "Declined. Your response is saved with this set.",
    );
  }
  function stopVoice(): void {
    const { state: runtime } = context();
    runtime.voiceWanted = false;
    clearTimeout(runtime.voiceRestart ?? undefined);
    const current = runtime.recognition;
    runtime.recognition = null;
    if (current) {
      current.onend = current.onerror = null;
      current.abort();
    }
  }
  function listenForDecisions(): void {
    const { decideSet, notify, render, session, state: runtime, stopVoice } = context();
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition)
      return notify("Voice recognition unavailable. Use Accept / Decline buttons.");
    runtime.voiceWanted = true;
    try {
      runtime.recognition = new SpeechRecognition();
      runtime.recognition.lang = navigator.language;
      runtime.recognition.interimResults = false;
      runtime.recognition.onresult = (event) => {
        const text = (event.results[0]?.[0]?.transcript || "").trim();
        const pending = [...(session()?.sets || [])]
          .reverse()
          .flatMap((s) => s.coach?.suggestions || [])
          .find((s) => s.state === "pending");
        if (!pending) return notify("No pending suggestion. Your next set is still tracking.");
        if (/^(yes|yeah|yep|accept|okay|ok|sure)\b/i.test(text))
          decideSet(pending.id, "accepted", text);
        else if (/^(no|nope|deny|decline|reject)\b/i.test(text))
          decideSet(pending.id, "denied", text);
        else notify("Say yes or no, or use the buttons.");
      };
      runtime.recognition.onerror = () => {
        stopVoice();
        render();
        notify("Microphone unavailable. Use Accept / Decline buttons.");
      };
      runtime.recognition.onend = () => {
        if (runtime.voiceWanted && !document.hidden && !runtime.data.active?.restPaused)
          runtime.voiceRestart = setTimeout(listenForDecisions, 400);
      };
      runtime.recognition.start();
    } catch {
      stopVoice();
      notify("Voice recognition unavailable. Use the buttons.");
    }
  }
  function toggleVoice(): void {
    const {
      confirmAction,
      listenForDecisions,
      notify,
      render,
      state: runtime,
      stopVoice,
    } = context();
    if (runtime.voiceWanted) {
      stopVoice();
      render();
      return;
    }
    if (runtime.data.active?.restPaused) return notify("Resume before enabling voice.");
    confirmAction(
      "Enable hands-free yes / no?",
      "Your browser may send microphone audio to its speech provider for transcription. This is optional and is not guaranteed to be on-device. Say yes to accept or no to decline the latest set suggestion. Buttons remain available.",
      "Enable voice",
      () => {
        listenForDecisions();
        render();
      },
    );
  }
  async function sendCoach(message: string | undefined): Promise<void> {
    const {
      audio,
      coach,
      notify,
      pendingProposals,
      render,
      save,
      state: runtime,
      todaySession,
    } = context();
    if (!message?.trim()) return;
    if (coach.busy) {
      runtime.pendingCoachMessage = message;
      notify("Latest question queued. Workout tracking continues.");
      return;
    }
    const snapshot = structuredClone(runtime.data);
    runtime.data.conversation.push({
      role: "user",
      content: message.trim(),
      date: new Date().toISOString(),
    });
    save();
    runtime.coachStatus = "Thinking on your device… Workout tracking continues.";
    let confirmationId: string | undefined;
    const reply = document.querySelector<HTMLElement>("#live-coach-reply");
    if (reply) reply.textContent = runtime.coachStatus;
    if (runtime.page === "coach") render();
    try {
      const result = await coach.ask(message.trim(), snapshot);
      if (!result) {
        runtime.coachStatus =
          "Workout context changed. Stale response discarded; ask again for up-to-date advice.";
        if (reply?.isConnected) reply.textContent = runtime.coachStatus;
        else if (runtime.page !== "coach") notify(runtime.coachStatus);
      } else {
        const source = todaySession();
        const proposals = result.suggestions
          .filter(
            (s) =>
              s.type !== "exercise" ||
              (!(
                source?.nextExercise?.exerciseId === s.exerciseId &&
                source.nextExercise.response === "accepted"
              ) &&
                !pendingProposals().some(
                  (p) =>
                    p.type === "exercise" &&
                    p.exerciseId === s.exerciseId &&
                    p.sourceSessionId === source?.id,
                )),
          )
          .map((s) => ({
            ...s,
            id: uid(),
            state: "pending" as const,
            ...(s.type === "exercise" && source
              ? {
                  sourceSessionId: source.id,
                }
              : {}),
          }));
        if (result.selection)
          confirmationId =
            result.selection.type === "existing"
              ? result.selection.proposalId
              : proposals[result.selection.suggestionIndex]?.id;
        const next = result.suggestions.find((s) => s.type === "exercise");
        if (source && next)
          source.nextExercise = {
            status: result.savedData ? "unavailable" : "ready",
            message: result.message,
            exerciseId: next.exerciseId,
            setup: result.setup,
            ...(source.nextExercise?.exerciseId === next.exerciseId && source.nextExercise.response
              ? {
                  response: source.nextExercise.response,
                }
              : {}),
            planId: runtime.data.planSession?.id || null,
            planCompletedAt: runtime.data.planSession?.completedAt || null,
          };
        runtime.data.conversation.push({
          role: "assistant",
          content: result.message,
          source: result.savedData ? "saved-data" : "model",
          date: new Date().toISOString(),
          suggestions: proposals,
        });
        save();
        runtime.coachStatus = "Ready for your next question.";
        if (!runtime.data.active?.restPaused) audio.cue("coach", result.message);
        if (reply?.isConnected) reply.textContent = result.message;
        else if (runtime.page !== "coach") notify(result.message);
      }
    } catch (error) {
      runtime.coachStatus =
        errorMessage(error) || "The local coach could not answer. Try a suggested question.";
      if (reply?.isConnected) reply.textContent = runtime.coachStatus;
      else notify(runtime.coachStatus);
    }
    if (runtime.page === "coach") {
      render();
      const messages = document.querySelector<HTMLElement>(".coach-content");
      if (messages) messages.scrollTop = messages.scrollHeight;
    }
    if (confirmationId && !runtime.pendingCoachMessage) {
      const index = pendingProposals().findIndex(
        (proposal) => proposal.id === confirmationId && proposal.type === "plan",
      );
      if (index >= 0) context().acceptSuggestion(index);
      else notify("That plan has changed. Choose a current proposal before adding it.");
    }
    if (runtime.pendingCoachMessage) {
      const queued = runtime.pendingCoachMessage;
      runtime.pendingCoachMessage = null;
      sendCoach(queued);
    }
  }
  async function enableModel(): Promise<void> {
    const { coach, queueNextExercise, queueSetCoach, render, save, state: runtime } = context();
    runtime.data.settings.coachAutoLoad = true;
    save();
    runtime.coachStatus = "Checking WebGPU and loading the cached local model…";
    try {
      const loading = coach.enable((progress) => {
        runtime.coachStatus = progress.text;
        const el = document.querySelector<HTMLElement>("#coach-status");
        if (el) el.textContent = runtime.coachStatus;
      });
      if (runtime.page === "coach") render();
      await loading;
      runtime.coachStatus = "Ready. Choose an action or ask a question below.";
      for (const s of runtime.data.sessions) {
        for (const set of s.sets) if (set.coach?.savedData) queueSetCoach(s.id, set.id);
        if (s.completedAt && s.nextExercise?.status === "unavailable" && !s.nextExercise.response)
          queueNextExercise(s.id);
      }
    } catch (error) {
      runtime.coachStatus = errorMessage(error);
    }
    if (runtime.page === "coach") render();
  }
  function recordProposalDecision(s: Proposal, state: Proposal["state"], response: string): void {
    const { recordNextResponse, todaySession, state: runtime } = context();
    response = response.slice(0, 1000);
    const decidedAt = new Date().toISOString();
    Object.assign(s, {
      state: state,
      userResponse: response,
      decidedAt,
    });
    if (s.type === "exercise") {
      const source = s.sourceSessionId
        ? runtime.data.sessions.find((x) => x.id === s.sourceSessionId)
        : todaySession();
      if (source?.nextExercise?.exerciseId === s.exerciseId)
        recordNextResponse(source, state, response, s);
    }
    runtime.data.conversation.push({
      role: "user",
      content: response,
      date: decidedAt,
    });
  }
  function recordNextResponse(
    source: WorkoutSession,
    state: Proposal["state"],
    response: string,
    proposal: Proposal | null = null,
  ): void {
    const { exercise, pendingProposals, state: runtime } = context();
    const next = source.nextExercise;
    if (!next?.exerciseId) return;
    next.response = state === "accepted" ? "accepted" : "declined";
    const exerciseId = next.exerciseId;
    if (!exercise(exerciseId)) return;
    const pending = pendingProposals().filter(
      (s) =>
        s.type === "exercise" && s.exerciseId === exerciseId && s.sourceSessionId === source.id,
    );
    const decidedAt = new Date().toISOString();
    for (const s of pending)
      Object.assign(s, {
        state: state,
        userResponse: response,
        decidedAt,
      });
    if (!pending.length && !proposal)
      runtime.data.conversation.push({
        role: "assistant",
        content: next.message,
        date: decidedAt,
        suggestions: [
          {
            id: uid(),
            type: "exercise",
            exerciseId,
            reason: "Saved next-exercise recommendation.",
            sourceSessionId: source.id,
            state: state,
            userResponse: response,
            decidedAt,
          },
        ],
      });
  }
  function acceptSuggestion(index: number): void {
    const {
      confirmAction,
      escape,
      exercise,
      notify,
      pendingProposals,
      recordProposalDecision,
      render,
      save,
      setup,
      queueSessionPlan,
      state: runtime,
    } = context();
    const s = pendingProposals()[index];
    if (!s) return;
    const proposedExercises =
      s.type === "plan"
        ? s.items.map((item) => exercise(item.exerciseId))
        : [exercise(s.exerciseId)];
    if (proposedExercises.some((e) => !e || e.archived))
      return notify("Restore the proposed exercises or ask for a new recommendation.");
    if (s.type === "exercise") {
      if (runtime.data.active)
        return notify("Finish your current exercise before setting up the next one.");
      recordProposalDecision(
        s,
        "accepted",
        `Accepted next exercise: ${exercise(s.exerciseId)?.name || "Exercise"}.`,
      );
      save(true);
      setup(
        s.exerciseId,
        runtime.data.plan.findIndex((i) => i.exerciseId === s.exerciseId && i.state === "pending"),
      );
    } else if (s.type === "plan") {
      confirmAction(
        `Add ${s.name || "this session"}${s.plannedDate ? ` on ${s.plannedDate}` : ""}?`,
        "This adds the proposed exercises to your upcoming sessions. It will not start a workout or change recorded sets. You can edit the session before starting.",
        "Accept plan",
        () => {
          if (
            !pendingProposals().some((proposal) => proposal.id === s.id && proposal.type === "plan")
          )
            return notify("That plan has already been handled. Choose a current proposal.");
          const gym = queueSessionPlan(s.items, s.name, s.plannedDate);
          gym.proposalId = s.id;
          if (runtime.data.planSession?.id === gym.id) runtime.data.planSession.proposalId = s.id;
          recordProposalDecision(
            s,
            "accepted",
            `Accepted session plan: ${s.items.map((i) => exercise(i.exerciseId)?.name || "Exercise").join(", ")}.`,
          );
          save(true);
          runtime.page = pendingProposals().some((proposal) => proposal.type === "plan")
            ? "coach"
            : "home";
          render();
        },
      );
    } else {
      const e = exercise(s.exerciseId);
      if (!e) return;
      confirmAction(
        `Accept ${s.type} suggestion?`,
        `${escape(e.name)} will use ${s.value}${s.type === "load" ? " kg" : s.type === "rest" ? " seconds" : " reps"} as its saved preference. The active set and its load will not change.`,
        "Accept suggestion",
        () => {
          e[s.type] = s.value;
          recordProposalDecision(s, "accepted", `Accepted ${e.name} ${s.type}: ${s.value}.`);
          save(true);
          render();
        },
      );
    }
  }
  function dictate(): void {
    const { confirmAction, notify, state: runtime, stopVoice } = context();
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return notify("Voice input unavailable. Type your message instead.");
    confirmAction(
      "Enable browser dictation?",
      "Your browser's speech recognition may send microphone audio to its provider for transcription. Gym Bro cannot guarantee on-device dictation. No workout data is sent by this app. Choose Cancel to keep using text.",
      "Enable dictation",
      () => {
        try {
          stopVoice();
          runtime.recognition = new SpeechRecognition();
          runtime.recognition.lang = navigator.language;
          runtime.recognition.interimResults = false;
          runtime.recognition.onresult = (event) => {
            const input =
              document.querySelector<HTMLInputElement>("#coach-message") ||
              document.querySelector<HTMLInputElement>("#live-coach-message");
            if (input) input.value = event.results[0]?.[0]?.transcript || "";
          };
          runtime.recognition.onerror = () =>
            notify("Microphone access or dictation unavailable. Use text instead.");
          runtime.recognition.start();
          notify("Listening. Rep tracking continues.");
        } catch {
          notify("Voice input unavailable. Use text instead.");
        }
      },
    );
  }
  return {
    queueSetCoach,
    updateAdvice,
    queueNextExercise,
    decideSet,
    stopVoice,
    listenForDecisions,
    toggleVoice,
    sendCoach,
    enableModel,
    recordProposalDecision,
    recordNextResponse,
    acceptSuggestion,
    dictate,
  };
}
