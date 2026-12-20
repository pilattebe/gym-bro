import type { Rep } from "../domain/model";
import { bounds, makeSet, uid } from "../domain/store";
import { overrideFutureSetups } from "../domain/sessions";
import { OrientationGuard } from "../services/detector";
import type { AppContext } from "./context";
export function createWorkoutController(
  context: () => AppContext,
): Pick<
  AppContext,
  | "requestMotion"
  | "handlePermission"
  | "recordRep"
  | "useManual"
  | "manualStroke"
  | "startSensor"
  | "waitForSet"
  | "handleRotation"
  | "phoneOrientation"
  | "motion"
  | "stopSensor"
  | "tick"
  | "updateLive"
  | "leaveForRest"
  | "resume"
  | "finishSet"
  | "nextSet"
  | "changeLoad"
  | "correctRep"
  | "requestWakeLock"
> {
  function requestMotion(): Promise<string> {
    if (!window.isSecureContext) return Promise.resolve("insecure");
    if (!window.DeviceMotionEvent) return Promise.resolve("unsupported");
    try {
      type PermissionCapable = {
        requestPermission?: () => Promise<string>;
      };
      const motionEvent = DeviceMotionEvent as typeof DeviceMotionEvent & PermissionCapable;
      const orientationEvent = window.DeviceOrientationEvent as
        (typeof DeviceOrientationEvent & PermissionCapable) | undefined;
      const motion =
        typeof motionEvent.requestPermission === "function"
          ? motionEvent.requestPermission()
          : Promise.resolve("granted");
      if (typeof orientationEvent?.requestPermission === "function")
        orientationEvent.requestPermission().catch(() => {});
      return motion;
    } catch {
      return Promise.resolve("denied");
    }
  }
  async function handlePermission(promise: Promise<string>): Promise<void> {
    const { startSensor, state: runtime, useManual } = context();
    let permission;
    try {
      permission = await promise;
    } catch {
      permission = "denied";
    }
    if (!runtime.data.active) return;
    if (permission !== "granted") {
      useManual(
        permission === "insecure"
          ? "Motion needs HTTPS."
          : permission === "unsupported"
            ? "Motion unavailable."
            : "Motion permission denied.",
      );
      return;
    }
    runtime.motionGranted = true;
    startSensor();
  }
  function recordRep(at: number, duration: number, source: Rep["source"]): void {
    const { audio, currentSet, notify, save, state: runtime, updateLive } = context();
    const set = currentSet()!,
      a = runtime.data.active;
    if (!a || a.phase !== "tracking" || set.finished) return;
    set.reps.push({
      id: uid(),
      at,
      duration,
      source,
      positions: structuredClone(a.positions),
    });
    a.elapsed = Math.max(a.elapsed, at);
    set.duration = a.elapsed;
    a.idleMs = 0;
    runtime.lastMovement = performance.now();
    save();
    updateLive();
    if (set.reps.length === set.target) {
      audio.cue("target", "Target reached.");
      notify("Target reached. Strong work.");
    }
  }
  function useManual(reason = ""): void {
    const { render, save, state: runtime, stopSensor } = context();
    const a = runtime.data.active;
    if (!a) return;
    stopSensor();
    a.mode = "manual";
    a.manualPhase = "up";
    a.blocked = false;
    a.idleMs = 0;
    runtime.streamState = reason
      ? `${reason} Manual UP / DOWN enabled.`
      : "Manual UP / DOWN · two clicks per rep.";
    runtime.lastMovement = runtime.lastTick = performance.now();
    save();
    render();
  }
  function manualStroke(): void {
    const { currentSet, nextSet, recordRep, render, save, state: runtime } = context();
    const a = runtime.data.active;
    if (!a || a.mode !== "manual" || a.restPaused) return;
    if (a.manualPhase === "up") {
      runtime.manualStarted = performance.now();
      a.manualPhase = "down";
      a.idleMs = 0;
      runtime.lastMovement = runtime.manualStarted;
    } else {
      const duration = Math.max(1, performance.now() - runtime.manualStarted);
      if (["rest", "ready"].includes(a.phase)) nextSet(true);
      a.manualPhase = "up";
      recordRep(
        Math.max(a.elapsed, duration, currentSet()!.reps.at(-1)?.at || 0),
        duration,
        "manual",
      );
    }
    save();
    render();
  }
  function startSensor(): void {
    const {
      lifetime,
      motion,
      orientation,
      phoneOrientation,
      render,
      save,
      state: runtime,
      waitForSet,
    } = context();
    if (!runtime.data.active) return;
    orientation.reset();
    waitForSet();
    runtime.sensorSeen = 0;
    runtime.sensorStarted = performance.now();
    runtime.streamState = "waiting";
    runtime.data.active.blocked = true;
    runtime.lastTick = runtime.lastMovement = performance.now();
    runtime.lastSample = null;
    window.removeEventListener("devicemotion", motion);
    window.addEventListener("devicemotion", motion, {
      signal: lifetime.signal,
    });
    window.removeEventListener("deviceorientation", phoneOrientation);
    window.addEventListener("deviceorientation", phoneOrientation, {
      signal: lifetime.signal,
    });
    save();
    render();
  }
  function waitForSet(): void {
    const { detector, orientation, state: runtime } = context();
    if (!runtime.data.active) return;
    detector.reset();
    detector.setSensitivity(runtime.data.settings.sensitivity);
    detector.waitForStillness();
    orientation.disarm();
    runtime.detectorOrigin = null;
    runtime.segmentElapsed = runtime.data.active.elapsed;
    runtime.data.active.blocked = true;
    runtime.data.active.idleMs = 0;
    runtime.streamState = "settling";
    runtime.lastMovement = performance.now();
  }
  function handleRotation(state: ReturnType<OrientationGuard["push"]>): boolean {
    const { detector, finishSet, notify, orientation, updateLive, state: runtime } = context();
    const a = runtime.data.active;
    if (!state || !a || a.mode !== "auto" || !["tracking", "rest", "ready"].includes(a.phase))
      return false;
    if (state !== "changed" && a.phase === "tracking" && !a.blocked) return false;
    if (state === "changed" && a.phase === "tracking" && !a.blocked) {
      finishSet(true);
      notify("Phone tilted. Set finished. Hold still before your next set.");
      return true;
    }
    if (a.blocked || a.phase !== "tracking") {
      detector.waitForStillness();
      orientation.disarm();
      runtime.detectorOrigin = null;
      a.blocked = true;
      runtime.streamState = "settling";
    } else detector.clearCycle();
    runtime.lastMovement = performance.now();
    a.idleMs = 0;
    updateLive();
    return true;
  }
  function phoneOrientation(event: DeviceOrientationEvent): void {
    const { handleRotation, orientation } = context();
    handleRotation(orientation.poseChange(event));
  }
  function motion(event: DeviceMotionEvent): void {
    const {
      currentSet,
      detector,
      finishSet,
      handleRotation,
      orientation,
      save,
      state: runtime,
      updateLive,
    } = context();
    const a = runtime.data.active;
    if (!a || a.mode !== "auto" || !["tracking", "rest", "ready"].includes(a.phase)) return;
    if (!Number.isFinite(event.timeStamp)) return;
    const rotation = orientation.push(event.timeStamp, event.rotationRate);
    if (rotation) {
      runtime.sensorSeen = performance.now();
      if (handleRotation(rotation)) return;
    }
    const direct = event.acceleration,
      fallback = event.accelerationIncludingGravity;
    const source =
      direct && [direct.x, direct.y, direct.z].every(Number.isFinite) ? direct : fallback;
    if (
      !source ||
      ![source.x, source.y, source.z].every(Number.isFinite) ||
      !Number.isFinite(event.timeStamp)
    )
      return;
    runtime.sensorSeen = performance.now();
    if (runtime.lastSample === null || event.timeStamp - runtime.lastSample > 700)
      runtime.lastMovement = runtime.sensorSeen;
    runtime.lastSample = event.timeStamp;
    const wasArmed = detector.armed;
    if (!wasArmed) {
      detector.push({
        t: event.timeStamp,
        x: source.x,
        y: source.y,
        z: source.z,
        gravity: source !== direct,
      });
      if (!detector.armed) {
        runtime.streamState = "settling";
        updateLive();
        return;
      }
      orientation.arm(event.timeStamp);
      runtime.lastMovement = runtime.sensorSeen;
    }
    if (runtime.detectorOrigin === null) {
      runtime.detectorOrigin = event.timeStamp;
      runtime.segmentElapsed = a.elapsed;
      runtime.lastTick = performance.now();
      a.blocked = false;
      runtime.streamState = "live";
      save();
      updateLive();
    }
    if (wasArmed)
      detector.push({
        t: event.timeStamp,
        x: source.x,
        y: source.y,
        z: source.z,
        gravity: source !== direct,
      });
    a.idleMs = Math.max(0, runtime.sensorSeen - runtime.lastMovement);
    if (
      a.phase === "tracking" &&
      currentSet()!.reps.length &&
      runtime.data.settings.inactivity > 0 &&
      a.idleMs >= runtime.data.settings.inactivity * 1000
    )
      finishSet();
    updateLive();
  }
  function stopSensor(): void {
    const { detector, motion, orientation, phoneOrientation, state: runtime } = context();
    window.removeEventListener("devicemotion", motion);
    window.removeEventListener("deviceorientation", phoneOrientation);
    detector.reset();
    orientation.reset();
    runtime.detectorOrigin = null;
    runtime.lastSample = null;
  }
  function tick(): void {
    const {
      audio,
      currentSet,
      finishSet,
      leaveForRest,
      state: runtime,
      updateLive,
      useManual,
    } = context();
    const now = performance.now(),
      delta = now - runtime.lastTick;
    runtime.lastTick = now;
    const a = runtime.data.active;
    if (!a || a.restPaused || document.hidden) return;
    if (
      a.mode === "auto" &&
      ["tracking", "rest", "ready"].includes(a.phase) &&
      ((runtime.sensorSeen && now - runtime.sensorSeen > 1800) ||
        (!runtime.sensorSeen && runtime.sensorStarted && now - runtime.sensorStarted > 4500))
    ) {
      useManual("Motion stream unavailable.");
      return;
    }
    if (delta > 2000 && (a.phase === "tracking" || a.phase === "rest")) {
      leaveForRest();
      return;
    }
    if (a.phase === "tracking" && !a.blocked) {
      a.elapsed += delta;
      currentSet()!.duration = a.elapsed;
    }
    if (
      a.phase === "tracking" &&
      a.mode === "manual" &&
      a.manualPhase === "up" &&
      currentSet()!.reps.length &&
      runtime.data.settings.inactivity > 0 &&
      now - runtime.lastMovement >= runtime.data.settings.inactivity * 1000
    ) {
      finishSet();
      return;
    }
    if (a.phase === "rest") {
      currentSet()!.restTaken = Math.min(86400, (currentSet()!.restTaken || 0) + delta / 1000);
      a.restRemaining = Math.max(0, a.rest - currentSet()!.restTaken);
      if (!a.restCuePlayed && a.restRemaining === 0) {
        a.restCuePlayed = true;
        audio.cue("rest", "Suggested rest complete. Resume when ready.");
      }
    }
    updateLive();
  }
  function updateLive(): void {
    const { betweenReps, currentSet, state: runtime, time } = context();
    if (runtime.page !== "live" || !runtime.data.active) return;
    const a = runtime.data.active,
      set = currentSet()!,
      rest = a.phase === "rest";
    const status = document.querySelector<HTMLElement>("#live-status");
    if (status) {
      status.classList.toggle("warning", a.blocked);
      status.textContent = a.restPaused
        ? "Rest. Tap Resume when ready. Keep the app visible while training."
        : a.mode === "auto" && a.blocked
          ? runtime.streamState === "settling"
            ? `${a.orientationStop ? "Phone tilted. Set finished. " : ""}Hold the phone still for 1 second before counting. Handling movements are ignored.`
            : "Waiting for motion data. Manual fallback is available."
          : rest
            ? "Rest. Tap Resume or finish one rep to start the next set."
            : a.mode === "manual"
              ? runtime.streamState
              : `Motion connected · ${runtime.data.settings.inactivity ? `${runtime.data.settings.inactivity}-second stillness finishes a set` : "Inactivity finish disabled"}`;
    }
    const count = document.querySelector<HTMLElement>("#rep-count");
    if (count)
      count.textContent = rest
        ? time(Math.floor(set.restTaken || 0) * 1000)
        : String(set.reps.length);
    const elapsed = document.querySelector<HTMLElement>("#elapsed");
    if (elapsed) elapsed.textContent = time(a.elapsed);
    const bar = document.querySelector<HTMLElement>("#rep-progress");
    if (bar) bar.style.width = `${Math.min(100, (set.reps.length / set.target) * 100)}%`;
    const load = document.querySelector<HTMLElement>("#live-load");
    if (load) load.textContent = String(a.load);
    document
      .querySelectorAll<HTMLButtonElement>(
        "[data-action='load-minus'], [data-action='load-plus'], [data-action='exact-load'], [data-action='live-positions']",
      )
      .forEach((button) => {
        button.disabled = !betweenReps();
      });
  }
  function leaveForRest(): void {
    const { audio, finishSet, render, save, state: runtime, stopSensor, stopVoice } = context();
    if (!runtime.data.active || runtime.data.active.restPaused) return;
    if (runtime.data.active.phase === "tracking") finishSet();
    runtime.data.active.phase = "rest";
    runtime.data.active.restPaused = true;
    runtime.data.active.blocked = true;
    stopSensor();
    audio.stop();
    stopVoice();
    runtime.wakeLock?.release();
    save();
    render();
  }
  async function resume(): Promise<void> {
    const {
      audio,
      handlePermission,
      nextSet,
      render,
      requestMotion,
      requestWakeLock,
      save,
      state: runtime,
    } = context();
    if (!runtime.data.active) return;
    const a = runtime.data.active,
      permission = a.mode === "manual" ? null : requestMotion();
    a.restPaused = false;
    a.blocked = a.mode !== "manual";
    a.manualPhase = "up";
    a.idleMs = 0;
    runtime.lastTick = runtime.lastMovement = performance.now();
    audio.activate();
    if (permission) await handlePermission(permission);
    else {
      runtime.streamState = "Manual UP / DOWN · two clicks per rep.";
      save();
      render();
    }
    if (runtime.data.active?.phase === "rest") nextSet();
    requestWakeLock();
  }
  function finishSet(orientationStop = false): void {
    const {
      audio,
      currentSet,
      detector,
      exercise,
      notify,
      queueSetCoach,
      render,
      save,
      session,
      state: runtime,
      waitForSet,
    } = context();
    if (!runtime.data.active || currentSet()!.finished) return;
    const a = runtime.data.active,
      set = currentSet()!;
    set.duration = a.elapsed;
    set.finished = true;
    a.phase = "rest";
    a.restRemaining = a.rest;
    a.manualPhase = "up";
    a.restCuePlayed = false;
    a.orientationStop = orientationStop;
    runtime.lastTick = performance.now();
    if (a.mode === "auto") waitForSet();
    else detector.clearCycle();
    const e = exercise(session()?.exerciseId);
    if (e) e.load = a.load;
    if (set.reps.length) audio.cue("set", "Set complete.");
    notify("");
    save();
    render();
    if (set.reps.length) queueSetCoach(session()!.id, set.id);
  }
  function nextSet(preserveCycle = false): void {
    const {
      currentSet,
      detector,
      notify,
      render,
      save,
      session,
      state: runtime,
      useManual,
      waitForSet,
    } = context();
    const a = runtime.data.active;
    if (!a || !["rest", "ready"].includes(a.phase)) return;
    const workout = session()!;
    const index = a.setIndex + (currentSet()!.reps.length ? 1 : 0);
    const block = runtime.data.gymSessions
      .find((gym) => gym.id === workout.gymSessionId)
      ?.exercises.find((item) => item.id === workout.gymExerciseId);
    const prescribed = block?.setups?.[index];
    if (prescribed) Object.assign(a, prescribed);
    if (a.nextLoad !== undefined) {
      a.load = a.nextLoad;
      delete a.nextLoad;
    }
    if (currentSet()!.reps.length) {
      session()!.sets.push(makeSet(a));
      a.setIndex++;
    } else session()!.sets[a.setIndex]! = makeSet(a);
    a.elapsed = 0;
    a.phase = "tracking";
    a.restRemaining = 0;
    a.restPaused = false;
    a.idleMs = 0;
    a.manualPhase = "up";
    runtime.lastTick = runtime.lastMovement = performance.now();
    a.orientationStop = false;
    runtime.detectorOrigin = detector.last;
    runtime.segmentElapsed = 0;
    if (!preserveCycle) {
      if (a.mode === "auto") waitForSet();
      else {
        detector.reset();
        runtime.detectorOrigin = null;
      }
    }
    if (a.mode === "auto" && !runtime.motionGranted)
      useManual("Motion access must be resumed with a tap.");
    notify("");
    save();
    render();
  }
  function changeLoad(value: number): true | void {
    const {
      betweenReps,
      currentSet,
      exercise,
      finishSet,
      nextSet,
      notify,
      save,
      session,
      state: runtime,
      updateLive,
    } = context();
    const a = runtime.data.active;
    if (!a || !bounds(value, 0, 1000)) return notify("Load must be between 0 and 1,000 kg.");
    if (!betweenReps()) return notify("Change load only between reps.");
    value = Math.round(value * 100) / 100;
    if (value === a.load) return true;
    overrideFutureSetups(runtime.data, session()!, "load", value);
    const split = a.phase === "tracking" && currentSet()!.reps.length > 0;
    if (split) finishSet();
    a.load = value;
    delete a.nextLoad;
    const e = exercise(session()?.exerciseId);
    if (e) e.load = value;
    if (split) {
      nextSet();
      notify(
        `Load changed to ${value} kg. Set ${a.setIndex + 1} starts here; earlier reps stay in the previous set.`,
      );
    } else if (!currentSet()!.finished) currentSet()!.load = value;
    save();
    updateLive();
    return true;
  }
  function correctRep(remove: boolean): void {
    const { currentSet, detector, notify, save, state: runtime, tick, updateLive } = context();
    if (!runtime.data.active || currentSet()!.finished) return;
    tick();
    const set = currentSet()!;
    if (remove) {
      if (!set.reps.length) return notify("No rep to undo.");
      set.reps.pop();
    } else {
      const at = Math.max(runtime.data.active.elapsed, set.reps.at(-1)?.at || 0);
      set.reps.push({
        id: uid(),
        at,
        duration: 0,
        source: "correction",
        positions: structuredClone(runtime.data.active.positions),
      });
      set.duration = Math.max(set.duration, at);
    }
    detector.clearCycle();
    runtime.data.active.idleMs = 0;
    runtime.lastMovement = performance.now();
    save();
    updateLive();
    notify(
      remove
        ? "Last rep removed."
        : "Correction added. Not an automatic detection; cadence is unknown.",
    );
  }
  async function requestWakeLock(): Promise<void> {
    const { state: runtime } = context();
    try {
      if (runtime.data.active && !document.hidden && navigator.wakeLock)
        runtime.wakeLock = await navigator.wakeLock.request("screen");
    } catch {
      /* Tracking still works without a wake lock. */
    }
  }
  return {
    requestMotion,
    handlePermission,
    recordRep,
    useManual,
    manualStroke,
    startSensor,
    waitForSet,
    handleRotation,
    phoneOrientation,
    motion,
    stopSensor,
    tick,
    updateLive,
    leaveForRest,
    resume,
    finishSet,
    nextSet,
    changeLoad,
    correctRep,
    requestWakeLock,
  };
}
