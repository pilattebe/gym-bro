// Recognize a three-lobe acceleration cycle; never integrate acceleration.
export class RepDetector {
  constructor(onRep) { this.onRep = onRep; this.reset(); }
  reset() {
    this.axis = null; this.direction = 0; this.stage = 0;
    this.start = null; this.last = null; this.quiet = null;
    this.peak = 0; this.gravity = null; this.lastRep = -Infinity;
  }
  clearCycle() { this.axis = null; this.direction = 0; this.stage = 0; this.start = null; this.quiet = null; this.peak = 0; }
  push(sample) {
    const { t } = sample;
    if (!Number.isFinite(t) || ![sample.x, sample.y, sample.z].every(Number.isFinite)) return;
    if (this.last !== null && t <= this.last) return;
    const gap = this.last === null ? 0 : t - this.last;
    if (gap > 700) { this.clearCycle(); this.gravity = null; }
    this.last = t;
    let vector = [sample.x, sample.y, sample.z];
    if (sample.gravity) {
      if (!this.gravity) { this.gravity = [...vector]; return; }
      const alpha = 1 - Math.exp(-Math.min(gap, 100) / 650);
      this.gravity = this.gravity.map((g, i) => g + alpha * (vector[i] - g));
      vector = vector.map((v, i) => v - this.gravity[i]);
    }
    if (this.axis === null) {
      const strongest = vector.reduce((best, v, i) => Math.abs(v) > Math.abs(vector[best]) ? i : best, 0);
      if (Math.abs(vector[strongest]) < 0.8 || t - this.lastRep < 300) return;
      this.axis = strongest; this.direction = Math.sign(vector[strongest]); this.start = t; this.stage = 1;
    }
    const v = vector[this.axis] * this.direction;
    this.peak = Math.max(this.peak, Math.abs(v));
    if (t - this.start > 12000) { this.clearCycle(); return; }
    if (this.stage === 1 && v < -0.6) { this.stage = 2; this.quiet = null; }
    else if (this.stage === 2 && v > 0.6) { this.stage = 3; this.quiet = null; }
    if (Math.abs(v) < 0.22) {
      this.quiet ??= t;
      if (this.stage === 3) {
        const duration = t - this.start;
        if (duration >= 450 && this.peak >= 0.8) {
          this.lastRep = t; this.onRep({ timestamp: t, duration });
        }
        this.clearCycle();
      } else if (this.stage < 3 && t - this.quiet > 1200) this.clearCycle();
    } else if (this.stage === 3 && v < -0.22) {
      const duration = t - this.start;
      if (duration >= 450 && this.peak >= 0.8) { this.lastRep = t; this.onRep({ timestamp: t, duration }); }
      this.clearCycle();
    } else this.quiet = null;
  }
}
