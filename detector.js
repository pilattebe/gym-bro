// Acceleration lobes, not velocity, distance, or position. A top hold is not a rep.
export class RepDetector {
  constructor(onRep, onActivity = () => {}) {
    this.onRep = onRep; this.onActivity = onActivity; this.reset();
  }
  reset() {
    this.last = null; this.lastRep = -Infinity; this.gravity = null; this.filtered = null;
    this.armed = true; this.stillSince = null; this.previous = null;
    this.clearCycle();
  }
  waitForStillness() {
    this.armed = false; this.stillSince = null; this.previous = null; this.clearCycle();
  }
  clearCycle() {
    this.axis = null; this.direction = 0; this.stage = 0; this.start = null;
    this.lobeSince = null; this.quietSince = null; this.held = false; this.returnStarted = false;
    this.peak = 0;
  }
  push({ t, x, y, z, gravity = false }) {
    if (![t, x, y, z].every(Number.isFinite) || (this.last !== null && t <= this.last)) return;
    let dt = this.last === null ? 20 : t - this.last;
    if (dt > 700) {
      this.clearCycle(); this.filtered = null; this.gravity = null;
      this.stillSince = null; this.previous = null;
      this.onActivity(t); dt = 20;
    }
    this.last = t;
    let vector = [x, y, z];
    if (!this.armed) {
      const still = gravity ? this.previous !== null && Math.abs(Math.hypot(...vector) - 9.81) < 0.3
        && Math.hypot(...vector.map((v, i) => v - this.previous[i])) < 0.12 : Math.hypot(...vector) < 0.18;
      this.previous = [...vector];
      if (!still) { this.stillSince = null; this.onActivity(t); return; }
      this.stillSince ??= t;
      if (t - this.stillSince < 1000) return;
      this.armed = true;
      this.gravity = gravity ? [...vector] : null;
      this.filtered = gravity ? [0, 0, 0] : [...vector];
      this.clearCycle();
      return;
    }
    if (gravity) {
      this.gravity ??= [...vector];
      const alpha = 1 - Math.exp(-dt / 1800);
      this.gravity = this.gravity.map((v, i) => v + alpha * (vector[i] - v));
      vector = vector.map((v, i) => v - this.gravity[i]);
    }
    const alpha = 1 - Math.exp(-dt / 35);
    this.filtered = this.filtered ? this.filtered.map((v, i) => v + alpha * (vector[i] - v)) : vector;
    vector = this.filtered;
    if (Math.hypot(...vector) > 0.28) this.onActivity(t);
    if (this.axis === null) {
      const axis = vector.reduce((best, v, i) => Math.abs(v) > Math.abs(vector[best]) ? i : best, 0);
      if (Math.abs(vector[axis]) < 0.65 || t - this.lastRep < 300) return;
      this.axis = axis; this.direction = Math.sign(vector[axis]); this.start = t; this.stage = 1;
    }
    if (t - this.start > 20000) { this.clearCycle(); return; }
    const v = vector[this.axis] * this.direction;
    if (this.stage === 1) this.peak = Math.max(this.peak, Math.abs(v));
    const quiet = Math.abs(v) < 0.18;
    if (this.stage === 1) {
      if (v < -0.22) {
        this.lobeSince ??= t;
        if (t - this.lobeSince >= 50) { this.stage = 2; this.lobeSince = null; }
      } else this.lobeSince = null;
    } else if (this.stage === 2) {
      if (quiet) {
        this.quietSince ??= t;
        if (t - this.quietSince >= 120) { this.held = true; this.lobeSince = null; }
      } else {
        this.quietSince = null;
        if (this.held && !this.returnStarted) {
          if (v < -0.18) {
            this.lobeSince ??= t;
            if (t - this.lobeSince >= 70) { this.returnStarted = true; this.lobeSince = null; }
          } else this.lobeSince = null;
        } else if (v > (this.held ? 0.18 : Math.max(0.35, this.peak * 0.3))) {
          this.lobeSince ??= t;
          if (t - this.lobeSince >= 80) { this.stage = 3; this.lobeSince = null; }
        } else this.lobeSince = null;
      }
    } else if (this.stage === 3) {
      if (quiet) {
        this.quietSince ??= t;
        if (t - this.quietSince >= 40) {
          const duration = t - this.start;
          if (duration >= 450) {
            this.lastRep = t; this.clearCycle();
            this.onRep({ timestamp: t, duration });
          } else {
            this.stage = 2; this.held = true; this.returnStarted = false; this.lobeSince = null;
          }
        }
      } else if (v < -0.22) {
        this.stage = 2; this.lobeSince = null; this.quietSince = null;
      } else this.quietSince = null;
    }
  }
}
