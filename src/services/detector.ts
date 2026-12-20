import { z } from "zod";
import type { DetectedRep } from "../domain/model";
type Vector = number[];
const motionSample = z.object({
  t: z.number(),
  x: z.number(),
  y: z.number(),
  z: z.number(),
  gravity: z.boolean().optional(),
});
const orientationSample = z.object({
  alpha: z.number().nullable(),
  beta: z.number().nullable(),
  gamma: z.number().nullable(),
  timeStamp: z.number(),
});
const rotationRate = z.object({ alpha: z.number(), beta: z.number(), gamma: z.number() });
// Acceleration lobes, not velocity, distance, or position. A top hold is not a rep.
export class RepDetector {
  onRep: (rep: DetectedRep) => void;
  onActivity: (timestamp: number) => void;
  sensitivity = 1.25;
  last: number | null = null;
  lastRep = -Infinity;
  gravity: Vector | null = null;
  filtered: Vector | null = null;
  bias: Vector = [0, 0, 0];
  idleSince: number | null = null;
  idlePrevious: Vector | null = null;
  armed = true;
  stillSince: number | null = null;
  previous: Vector | null = null;
  axis: number | null = null;
  direction = 0;
  stage = 0;
  start: number | null = null;
  lobeSince: number | null = null;
  quietSince: number | null = null;
  held = false;
  returnStarted = false;
  peak = 0;
  finishSince: number | null = null;
  constructor(
    onRep: (rep: DetectedRep) => void,
    onActivity: (timestamp: number) => void = () => {},
    sensitivity = 1.25,
  ) {
    this.onRep = onRep;
    this.onActivity = onActivity;
    this.setSensitivity(sensitivity);
    this.reset();
  }
  setSensitivity(value: unknown) {
    this.sensitivity =
      typeof value === "number" && Number.isFinite(value)
        ? Math.min(2, Math.max(0.75, value))
        : 1.25;
  }
  reset() {
    this.last = null;
    this.lastRep = -Infinity;
    this.gravity = null;
    this.filtered = null;
    this.bias = [0, 0, 0];
    this.idleSince = null;
    this.idlePrevious = null;
    this.armed = true;
    this.stillSince = null;
    this.previous = null;
    this.clearCycle();
  }
  waitForStillness() {
    this.armed = false;
    this.stillSince = null;
    this.previous = null;
    this.clearCycle();
  }
  clearCycle() {
    this.axis = null;
    this.direction = 0;
    this.stage = 0;
    this.start = null;
    this.lobeSince = null;
    this.quietSince = null;
    this.held = false;
    this.returnStarted = false;
    this.peak = 0;
    this.finishSince = null;
  }
  calibrateIdle(vector: Vector, t: number, gravity: boolean) {
    // Quiet acceleration during a cycle can be constant-speed travel, not rest.
    if (this.axis !== null) {
      this.idleSince = null;
      this.idlePrevious = null;
      return;
    }
    const stable =
      this.idlePrevious !== null &&
      Math.hypot(...vector.map((v, i) => v - this.idlePrevious![i]!)) < 0.06;
    this.idlePrevious = [...vector];
    const nearZero = gravity
      ? Math.abs(Math.hypot(...vector) - 9.81) < 0.3
      : Math.hypot(...vector) < 0.25;
    if (!stable || !nearZero) {
      this.idleSince = null;
      return;
    }
    this.idleSince ??= t;
    if (t - this.idleSince < 500) return;
    if (gravity) this.gravity = [...vector];
    else this.bias = [...vector];
    this.filtered = [0, 0, 0];
  }
  complete(t: number) {
    if (this.start === null) return false;
    const duration = t - this.start;
    if (duration < 450) return false;
    this.lastRep = t;
    this.clearCycle();
    this.onRep({ timestamp: t, duration });
    return true;
  }
  push(input: unknown) {
    const parsed = motionSample.safeParse(input);
    if (!parsed.success) return;
    const { t, x, y, z, gravity = false } = parsed.data;
    if (![t, x, y, z].every(Number.isFinite) || (this.last !== null && t <= this.last)) return;
    let dt = this.last === null ? 20 : t - this.last;
    if (dt > 700) {
      this.clearCycle();
      this.filtered = null;
      this.gravity = null;
      this.stillSince = null;
      this.previous = null;
      this.idleSince = null;
      this.idlePrevious = null;
      this.onActivity(t);
      dt = 20;
    }
    this.last = t;
    let vector = [x, y, z];
    if (!this.armed) {
      const still = gravity
        ? this.previous !== null &&
          Math.abs(Math.hypot(...vector) - 9.81) < 0.3 &&
          Math.hypot(...vector.map((v, i) => v - this.previous![i]!)) < 0.12
        : Math.hypot(...vector) < 0.25 &&
          (this.previous === null ||
            Math.hypot(...vector.map((v, i) => v - this.previous![i]!)) < 0.06);
      this.previous = [...vector];
      if (!still) {
        this.stillSince = !gravity && Math.hypot(...vector) < 0.25 ? t : null;
        this.onActivity(t);
        return;
      }
      this.stillSince ??= t;
      if (t - this.stillSince < 1000) return;
      this.armed = true;
      this.gravity = gravity ? [...vector] : null;
      this.bias = gravity ? [0, 0, 0] : [...vector];
      this.filtered = [0, 0, 0];
      this.clearCycle();
      return;
    }
    this.calibrateIdle(vector, t, gravity);
    if (gravity) {
      this.gravity ??= [...vector];
      const alpha = 1 - Math.exp(-dt / 1800);
      this.gravity = this.gravity.map((v, i) => v + alpha * (vector[i]! - v));
      vector = vector.map((v, i) => v - this.gravity![i]!);
    } else vector = vector.map((v, i) => v - this.bias[i]!);
    const alpha = 1 - Math.exp(-dt / 35);
    this.filtered = this.filtered
      ? this.filtered.map((v, i) => v + alpha * (vector[i]! - v))
      : vector;
    vector = this.filtered;
    const scale = 1 / this.sensitivity;
    if (Math.hypot(...vector) > 0.28 * scale) this.onActivity(t);
    if (this.axis === null) {
      const axis = vector.reduce(
        (best, v, i) => (Math.abs(v) > Math.abs(vector[best]!) ? i : best),
        0,
      );
      if (Math.abs(vector[axis]!) < 0.65 * scale || t - this.lastRep < 300) return;
      this.axis = axis;
      this.direction = Math.sign(vector[axis]!);
      this.start = t;
      this.stage = 1;
    }
    if (this.start === null || this.axis === null) return;
    if (t - this.start > 20000) {
      this.clearCycle();
      return;
    }
    const v = vector[this.axis]! * this.direction;
    if (this.stage === 1) this.peak = Math.max(this.peak, Math.abs(v));
    const quiet = Math.abs(v) < 0.18;
    if (this.stage === 1) {
      if (v < -0.22 * scale) {
        this.lobeSince ??= t;
        if (t - this.lobeSince >= 50) {
          this.stage = 2;
          this.lobeSince = null;
        }
      } else this.lobeSince = null;
    } else if (this.stage === 2) {
      const returning = this.held && !this.returnStarted && v < -0.18 * scale;
      const braking =
        (!this.held || this.returnStarted) &&
        v > (this.held ? 0.18 * scale : Math.max(0.35 * scale, this.peak * 0.3));
      if (quiet && !returning && !braking) {
        this.quietSince ??= t;
        if (this.returnStarted && Math.hypot(...vector) < 0.1) {
          this.finishSince ??= t;
          if (t - this.finishSince >= 200 && this.complete(t)) return;
        } else this.finishSince = null;
        if (t - this.quietSince >= 120) {
          this.held = true;
          this.lobeSince = null;
        }
      } else {
        this.finishSince = null;
        this.quietSince = null;
        if (this.held && !this.returnStarted) {
          if (v < -0.18 * scale) {
            this.lobeSince ??= t;
            if (t - this.lobeSince >= 70) {
              this.returnStarted = true;
              this.lobeSince = null;
            }
          } else this.lobeSince = null;
        } else if (v > (this.held ? 0.18 * scale : Math.max(0.35 * scale, this.peak * 0.3))) {
          this.lobeSince ??= t;
          if (t - this.lobeSince >= 80) {
            this.stage = 3;
            this.lobeSince = null;
          }
        } else this.lobeSince = null;
      }
    } else if (this.stage === 3) {
      if (quiet) {
        this.quietSince ??= t;
        if (t - this.quietSince >= 40) {
          if (!this.complete(t)) {
            this.stage = 2;
            this.held = true;
            this.returnStarted = false;
            this.lobeSince = null;
          }
        }
      } else if (v < -0.22 * scale) {
        this.stage = 2;
        this.lobeSince = null;
        this.quietSince = null;
      } else this.quietSince = null;
    }
  }
}

export class OrientationGuard {
  pose: Vector | null = null;
  poseAt: number | null = null;
  armed = false;
  base: Vector | null = null;
  settlingPose: Vector | null = null;
  rotation: Vector = [0, 0, 0];
  last: number | null = null;
  constructor() {
    this.reset();
  }
  reset() {
    this.pose = null;
    this.poseAt = null;
    this.disarm();
  }
  disarm() {
    this.armed = false;
    this.base = null;
    this.settlingPose = this.pose;
    this.rotation = [0, 0, 0];
    this.last = null;
  }
  arm(t: number) {
    this.disarm();
    this.armed = true;
    if (this.poseAt !== null && Math.abs(t - this.poseAt) <= 700) this.base = this.pose;
  }
  angle(a: Vector, b: Vector) {
    return (
      (2 * Math.acos(Math.min(1, Math.abs(a.reduce((n, v, i) => n + v * b[i]!, 0)))) * 180) /
      Math.PI
    );
  }
  poseChange(input: unknown) {
    const parsed = orientationSample.safeParse(input);
    if (!parsed.success) return null;
    const { alpha, beta, gamma, timeStamp } = parsed.data;
    if (alpha === null || beta === null || gamma === null) return null;
    if (![alpha, beta, gamma, timeStamp].every(Number.isFinite)) return null;
    const a = (alpha * Math.PI) / 360,
      b = (beta * Math.PI) / 360,
      g = (gamma * Math.PI) / 360;
    const sa = Math.sin(a),
      ca = Math.cos(a),
      sb = Math.sin(b),
      cb = Math.cos(b),
      sg = Math.sin(g),
      cg = Math.cos(g);
    const pose = [
      ca * sb * cg - sa * cb * sg,
      ca * cb * sg + sa * sb * cg,
      sa * cb * cg + ca * sb * sg,
      ca * cb * cg - sa * sb * sg,
    ];
    this.pose = pose;
    this.poseAt = timeStamp;
    if (this.armed) {
      this.base ??= pose;
      if (this.angle(this.base, pose) >= 15) return "changed";
    } else {
      this.settlingPose ??= pose;
      if (this.angle(this.settlingPose, pose) >= 3) {
        this.settlingPose = pose;
        return "rotating";
      }
    }
    return null;
  }
  push(t: unknown, input: unknown) {
    if (typeof t !== "number" || !Number.isFinite(t)) return null;
    const parsed = rotationRate.safeParse(input);
    if (!parsed.success) return null;
    const rate = parsed.data;
    const dt = this.last === null ? 0 : t - this.last;
    this.last = t;
    if (dt < 0 || dt > 700) {
      this.rotation = [0, 0, 0];
      return null;
    }
    // Fresh fused orientation avoids accumulating gyro noise into a false tilt.
    if (this.poseAt !== null && Math.abs(t - this.poseAt) <= 700 && (!this.armed || this.base)) {
      this.rotation = [0, 0, 0];
      return !this.armed && Math.hypot(rate.alpha, rate.beta, rate.gamma) >= 15 ? "rotating" : null;
    }
    const rates = [rate.alpha, rate.beta, rate.gamma].map((v) => (Math.abs(v) >= 4 ? v : 0));
    this.rotation = this.rotation.map((v, i) => v + (rates[i]! * dt) / 1000);
    if (Math.hypot(...this.rotation) >= (this.armed ? 15 : 3)) {
      if (this.armed) return "changed";
      this.rotation = [0, 0, 0];
      return "rotating";
    }
    return null;
  }
}
