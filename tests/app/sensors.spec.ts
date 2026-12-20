import assert from "node:assert/strict";
import { expect, range, required, test, truthy } from "../fixtures/app.js";
import { evaluateBrowser } from "../fixtures/browser.js";

test("motion_denied_and_stream_unavailable", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await evaluateBrowser<unknown>(self.page, "window.motionPermission='denied'");
  await self.page.getByRole("button", { name: "Start a workout", exact: true }).click();
  await self.page.getByRole("button", { name: "Choose a single exercise", exact: true }).click();
  await self.page
    .locator("dialog")
    .getByRole("button", { name: "Start Seated Row", exact: true })
    .click();
  await self.page.getByRole("button", { name: "Start workout", exact: true }).click();
  await expect(self.page.locator("#live-status")).toContainText("Motion permission denied");
  assert.deepStrictEqual(required((await self.state()).active).mode, "manual");
  await evaluateBrowser<unknown>(self.page, "window.motionPermission='granted'");
  await self.page.getByRole("button", { name: "UP", exact: true }).click();
  await self.page.getByRole("button", { name: "DOWN", exact: true }).click();
  await expect(self.page.locator("#rep-count")).toHaveText("1");
  await self.finish();
  await self.page.getByRole("button", { name: "Close dialog" }).click();
  await self.navigate("Overview");
  await self.start();
  await self.page.waitForTimeout(4800);
  await expect(self.page.locator("#live-status")).toContainText("Motion stream unavailable");
  assert.deepStrictEqual(required((await self.state()).active).mode, "manual");
  assert.deepStrictEqual(required((await self.state()).sessions.at(-1)).sets, []);
});

test("detector_edge_cases", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<
    Record<string, unknown[]> & {
      two: unknown[];
    }
  >(
    self.page,
    `async () => {
          const {RepDetector}=await import('/src/services/detector.ts');
          const run=(values,step=80,axis=0,gapAt=-1)=>{
            const reps=[],d=new RepDetector(r=>reps.push(r)); let t=1000;
            values.forEach((v,i)=>{t+=i===gapAt?1000:step; const xyz=[0,0,0];xyz[axis]=v;d.push({t,x:xyz[0],y:xyz[1],z:xyz[2]});});
            return reps;
          };
          const cycle=[0,1.5,2,1.5,0,-1.5,-2,-1.5,0,1.5,2,1.5,0,0,0,0,0,0];
          const noise=Array.from({length:100},(_,i)=>Math.sin(i)*0.15);
          const partial=[0,1.5,2,0,-1.5,-2,0,0,0,0,0];
          const irregular=[]; const detector=new RepDetector(r=>irregular.push(r));let t=1000;
          cycle.forEach((v,i)=>{t+=[45,95,65,110][i%4];detector.push({t,x:v,y:0,z:0});});
          const gravity=[];const gd=new RepDetector(r=>gravity.push(r));
          [...Array(20).fill(0),...cycle].forEach((v,i)=>gd.push({t:1000+i*80,x:v,y:0,z:9.81,gravity:true}));
          const paused=[...cycle.slice(0,4),...Array(9).fill(0),...cycle.slice(4)];
          return {first:run(cycle),two:run([...cycle,...cycle]),slow:run(cycle,200),fast:run(cycle,45),axis:run(cycle,80,2),axisY:run(cycle,80,1),inverted:run(cycle.map(v=>-v)),midRepPause:run(paused),gravity,noise:run(noise),partial:run(partial),gap:run(cycle,80,0,7),irregular};
        }`,
  );
  for (const key of [
    "first",
    "slow",
    "fast",
    "axis",
    "axisY",
    "inverted",
    "midRepPause",
    "gravity",
    "irregular",
  ]) {
    assert.deepStrictEqual(required(result[key]).length, 1, String(key));
  }
  assert.deepStrictEqual(result.two.length, 2);
  for (const key of ["noise", "partial", "gap"]) {
    assert.deepStrictEqual(result[key], [], String(key));
  }
});

test("motion_stillness_and_rest_rep_handsfree", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(30, false, 10, true);
  await evaluateBrowser<unknown>(self.page, "cycle(1000)");
  for (const i of range(35)) {
    await evaluateBrowser<unknown>(self.page, "(t)=>emitMotion(t,0)", 2200 + i * 100);
    await self.page.waitForTimeout(100);
  }
  assert.deepStrictEqual(required((await self.state()).active).phase, "rest");
  await evaluateBrowser<unknown>(self.page, "settle(5800);cycle(7000)");
  await expect(self.page.locator("#rep-count")).toHaveText("1");
  assert.deepStrictEqual(required((await self.state()).active).setIndex, 1);
  assert.deepStrictEqual(await evaluateBrowser<unknown>(self.page, "permissionRequests"), 1);
});

test("mounting_motion_ignored_until_continuous_stillness", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(60, false, 10, false);
  await evaluateBrowser<unknown>(self.page, "cycle(1000)");
  await expect(self.page.locator("#rep-count")).toHaveText("0");
  await expect(self.page.locator("#live-status")).toContainText("Hold the phone still");
  assert.deepStrictEqual(required((await self.state()).active).elapsed, 0);
  await evaluateBrowser<unknown>(
    self.page,
    `()=>{
          for(let t=2200;t<=2700;t+=100)emitMotion(t,0);
          emitMotion(2800,.3);
          for(let t=3000;t<=3900;t+=100)emitMotion(t,0);
        }`,
  );
  assert.ok(truthy(required((await self.state()).active).blocked));
  await evaluateBrowser<unknown>(self.page, "emitMotion(4000,0);cycle(5000)");
  await expect(self.page.locator("#rep-count")).toHaveText("1");
  assert.ok(!truthy(required((await self.state()).active).blocked));
});

test("stillness_gate_gravity_and_sample_gap", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    filtered: unknown[];
    gravity: unknown;
    before: unknown;
    after: unknown;
    moving: unknown;
    settled: unknown;
  }>(
    self.page,
    `async()=>{
          const {RepDetector}=await import('/src/services/detector.ts');
          const gravity=new RepDetector(()=>{});gravity.waitForStillness();
          for(let t=0;t<=1100;t+=100)gravity.push({t,x:0,y:9.81,z:0,gravity:true});
          const gap=new RepDetector(()=>{});gap.waitForStillness();
          for(const t of [0,100,200,1200,1300,1400,1500,1600,1700,1800,1900,2000,2100])gap.push({t,x:0,y:0,z:0});
          const before=gap.armed;gap.push({t:2200,x:0,y:0,z:0});
          const jitter=new RepDetector(()=>{});jitter.waitForStillness();
          for(let t=0;t<=1500;t+=100)jitter.push({t,x:t%200?.2:-.2,y:0,z:0});
          const moving=jitter.armed;
          for(let t=1600;t<=2600;t+=100)jitter.push({t,x:0,y:0,z:0});
          return {gravity:gravity.armed,filtered:gravity.filtered,before,after:gap.armed,moving,settled:jitter.armed};
        }`,
  );
  assert.ok(truthy(result.gravity));
  assert.deepStrictEqual(result.filtered, [0, 0, 0]);
  assert.ok(!truthy(result.before));
  assert.ok(truthy(result.after));
  assert.ok(!truthy(result.moving));
  assert.ok(truthy(result.settled));
});

test("smooth_return_finishes_without_a_strong_braking_lobe", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<
    {
      atTop: number;
      finished: number;
      reps: unknown[];
    }[]
  >(
    self.page,
    `async()=>{
          const {RepDetector}=await import('/src/services/detector.ts');
          const top=[0,1.4,2,1.4,0,-1.4,-2,-1.4,0,...Array(8).fill(0)];
          const down=[-.4,-.55,-.55,-.4,-.25,-.12,0,.08,.12,.08,0,...Array(10).fill(0)];
          const run=(axis,sign,gravity)=>{
            const reps=[],d=new RepDetector(r=>reps.push(r));d.waitForStillness();
            let t=0;
            const push=value=>{const v=[0,0,gravity?9.81:0];v[axis]+=sign*value;d.push({t,x:v[0],y:v[1],z:v[2],gravity});t+=80;};
            Array(16).fill(0).forEach(push);
            top.forEach(push);const atTop=reps.length;
            down.forEach(push);const finished=reps.length;
            Array(20).fill(0).forEach(push);
            return {atTop,finished,reps};
          };
          return [run(0,1,false),run(1,-1,false),run(0,1,true)];
        }`,
  );
  for (const run of result) {
    assert.deepStrictEqual(run.atTop, 0);
    assert.deepStrictEqual(run.finished, 1);
    assert.deepStrictEqual(run.reps.length, 1);
  }
  await self.start();
  await evaluateBrowser<unknown>(
    self.page,
    `()=>{
          const values=[0,1.4,2,1.4,0,-1.4,-2,-1.4,0,...Array(8).fill(0),
            -.4,-.55,-.55,-.4,-.25,-.12,0,.08,.12,.08,0,...Array(10).fill(0)];
          window.smoothCycle=base=>values.forEach((x,i)=>emitMotion(base+i*80,x));
          smoothCycle(1200);
        }`,
  );
  await expect(self.page.locator("#rep-count")).toHaveText("1");
  await self.page.getByRole("button", { name: "Finish set", exact: false }).click();
  await evaluateBrowser<unknown>(self.page, "settle(5000);smoothCycle(7000)");
  await expect(self.page.locator("#rep-count")).toHaveText("1");
  assert.deepStrictEqual(required((await self.state()).active).setIndex, 1);
});

test("idle_bias_calibration_and_smooth_return_with_sensor_offset", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<
    {
      held: number;
      complete: number;
      afterGap: number;
    }[]
  >(
    self.page,
    `async()=>{
          const {RepDetector}=await import('/src/services/detector.ts');
          const run=(initial,later)=>{
            const reps=[],d=new RepDetector(r=>reps.push(r));let t=0,offset=initial;
            d.waitForStillness();
            const push=x=>{d.push({t,x:x+offset,y:0,z:0});t+=80;};
            Array(16).fill(0).forEach(push);
            offset=later;Array(16).fill(0).forEach(push);
            const top=[0,1.4,2,1.4,0,-1.4,-2,-1.4,0,...Array(8).fill(0)];
            top.forEach(push);const held=reps.length;
            const down=[-.4,-.55,-.55,-.4,-.25,-.12,0,.08,.12,.08,0,...Array(10).fill(0)];
            down.forEach(push);
            Array(20).fill(0).forEach(push);
            const complete=reps.length;
            [0,1.4,2,1.4,0,-1.4,-2].forEach(push);
            t+=1000;Array(20).fill(0).forEach(push);
            return {held,complete,afterGap:reps.length};
          };
          return [run(.22,.22),run(.1,.24)];
        }`,
  );
  for (const run of result) {
    assert.deepStrictEqual(run.held, 0);
    assert.deepStrictEqual(run.complete, 1);
    assert.deepStrictEqual(run.afterGap, 1);
  }
});

test("fused_orientation_anchors_only_after_initial_stillness", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(60, false, 10, false);
  await evaluateBrowser<unknown>(self.page, "emitPose(100,30);emitGyro(200,200)");
  assert.deepStrictEqual(required((await self.state()).active).phase, "tracking");
  assert.deepStrictEqual(required((await self.state()).sessions[0]).sets, []);
  await evaluateBrowser<unknown>(
    self.page,
    `()=>{
          for(let t=1000;t<=2000;t+=100){emitPose(t,90);emitMotion(t,0);}
          cycle(2200);
        }`,
  );
  await expect(self.page.locator("#rep-count")).toHaveText("1");
  await evaluateBrowser<unknown>(self.page, "emitPose(3500,65)");
  assert.deepStrictEqual(required((await self.state()).active).phase, "rest");
  assert.ok(truthy(required((await self.state()).active).orientationStop));
  await evaluateBrowser<unknown>(self.page, "emitPose(3600,45);emitPose(3700,25)");
  assert.deepStrictEqual(required((await self.state()).sessions[0]).sets.length, 1);
});

test("every_new_auto_set_requires_stillness", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start();
  await evaluateBrowser<unknown>(self.page, "cycle(1200)");
  await self.page.getByRole("button", { name: "Finish set", exact: false }).click();
  await expect(self.page.locator("#live-status")).toContainText("Hold the phone still");
  await evaluateBrowser<unknown>(self.page, "cycle(3000)");
  assert.deepStrictEqual(required((await self.state()).active).setIndex, 0);
  await evaluateBrowser<unknown>(self.page, "settle(4500);cycle(6000)");
  assert.deepStrictEqual(required((await self.state()).active).setIndex, 1);
  await expect(self.page.locator("#rep-count")).toHaveText("1");
  await self.page.getByRole("button", { name: "Rest", exact: true }).click();
  await self.page.getByRole("button", { name: "Resume", exact: true }).click();
  await evaluateBrowser<unknown>(self.page, "cycle(8000)");
  assert.ok(truthy(required((await self.state()).active).blocked));
  assert.deepStrictEqual(required((await self.state()).active).elapsed, 0);
  await expect(self.page.locator("#rep-count")).toHaveText("0");
  await evaluateBrowser<unknown>(self.page, "settle(9500);cycle(11000)");
  await expect(self.page.locator("#rep-count")).toHaveText("1");
});

test("sensitivity_slider_changes_weak_reps_but_preserves_guards", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  await self.navigate("Settings");
  const slider = self.page.getByRole("slider", { name: "Rep sensitivity" });
  await slider.press("End");
  assert.deepStrictEqual((await self.state()).settings.sensitivity, 2);
  await expect(self.page.locator("#sensitivity-value")).toHaveText("2.00x");
  await slider.press("Home");
  await self.state();
  await self.page.reload();
  await self.navigate("Settings");
  await expect(slider).toHaveValue("0.75");
  const result = await evaluateBrowser<{
    weak: unknown[];
    rebound: number;
    noise: number;
    rejected: number;
    migrated: number;
  }>(
    self.page,
    `async()=>{
          const {RepDetector}=await import('/src/services/detector.ts');
          const {validate,migrate}=await import('/src/domain/store.ts');
          const weak=[0,.55,.6,.55,0,-.55,-.6,-.55,0,.55,.6,.55,0,...Array(8).fill(0)];
          const rebound=[0,2.5,3,2,0,-2.5,-3,-1.5,0,.35,.5,0,...Array(12).fill(0),
            -.45,-.65,-.65,-.45,0,.4,.65,.65,.4,0,...Array(7).fill(0)];
          const run=(sensitivity,values)=>{
            const reps=[],d=new RepDetector(r=>reps.push(r),()=>{},sensitivity);
            values.forEach((x,i)=>d.push({t:1000+i*80,x,y:0,z:0}));
            return reps.length;
          };
          const data=(await savedState());
          let rejected=0;
          for(const value of [.5,2.5,'high']){
            const invalid=structuredClone(data);invalid.settings.sensitivity=value;
            try{validate(invalid)}catch{rejected++}
          }
          delete data.settings.sensitivity;
          return {weak:[.75,1.25,2].map(s=>run(s,weak)),rebound:run(2,rebound),
            noise:run(2,Array.from({length:100},(_,i)=>Math.sin(i)*.15)),
            rejected,migrated:migrate(validate(data)).settings.sensitivity};
        }`,
  );
  assert.deepStrictEqual(result.weak, [0, 1, 1]);
  assert.deepStrictEqual(result.rebound, 1);
  assert.deepStrictEqual(result.noise, 0);
  assert.deepStrictEqual(result.rejected, 3);
  assert.deepStrictEqual(result.migrated, 1.25);
});

test("rotation_noise_does_not_erase_armed_reps", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  for (const fused of [true, false]) {
    await self.start();
    await evaluateBrowser<unknown>(
      self.page,
      `fused=>{
              if(fused)emitPose(1100,90);
              const values=[0,1.4,2,1.4,0,-1.4,-2,-1.4,0,1.4,2,1.4,0,0];
              for(const base of [1200,3000])values.forEach((x,i)=>{
                const t=base+i*80;
                if(fused)emitPose(t,90+(i%2?.48:0));
                emitGyro(t,i%2?6:-6,x);
              });
            }`,
      fused,
    );
    await expect(self.page.locator("#live-status")).toContainText("Motion connected");
    await expect(self.page.locator("#rep-count")).toHaveText("2");
    assert.deepStrictEqual(required((await self.state()).active).phase, "tracking");
    if (fused) {
      await evaluateBrowser<unknown>(
        self.page,
        `()=>{
                  for(let t=4200;t<=6800;t+=100){emitPose(t,90);emitGyro(t,6,0)}
                }`,
      );
      assert.deepStrictEqual(required((await self.state()).active).phase, "tracking");
      await evaluateBrowser<unknown>(self.page, "emitPose(7000,65)");
    } else {
      await evaluateBrowser<unknown>(self.page, "emitGyro(7000,200,12);emitGyro(7080,200,12)");
    }
    assert.deepStrictEqual(required((await self.state()).active).phase, "rest");
    assert.deepStrictEqual(
      required(required((await self.state()).sessions.at(-1)).sets[0]).reps.length,
      2,
    );
    await self.finish();
    await self.page.getByRole("button", { name: "Close dialog" }).click();
    await self.navigate("Overview");
  }
});

test("settling_tolerates_rotation_noise_but_not_placement", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.navigate("Settings");
  await self.page.getByRole("slider", { name: "Rep sensitivity" }).press("End");
  await self.navigate("Overview");
  for (const fused of [true, false]) {
    await self.start(60, false, 10, false);
    await evaluateBrowser<unknown>(self.page, "emitGyro(1000,40,0);emitGyro(1080,40,0)");
    assert.ok(truthy(required((await self.state()).active).blocked));
    await evaluateBrowser<unknown>(
      self.page,
      `fused=>{
              for(let i=0;i<18;i++){
                const t=2000+i*80;
                if(fused)emitPose(t,90+(i%2?.48:0));
                emitGyro(t,fused?6:i%2?6:-6,0);
              }
            }`,
      fused,
    );
    assert.ok(!truthy(required((await self.state()).active).blocked));
    await expect(self.page.locator("#rep-count")).toHaveText("0");
    await evaluateBrowser<unknown>(self.page, "cycle(3800)");
    await expect(self.page.locator("#rep-count")).toHaveText("1");
    await self.finish();
    await self.page.getByRole("button", { name: "Close dialog" }).click();
    await self.navigate("Overview");
  }
});

test("automatic_adjustment_blocked_during_a_cycle", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start();
  await evaluateBrowser<unknown>(self.page, "emitMotion(1100,2)");
  await expect(
    self.page.getByRole("button", { name: "Increase load", exact: true }),
  ).toBeDisabled();
  await expect(self.page.locator("[data-action='live-positions']")).toBeDisabled();
  await self.page
    .getByRole("button", { name: "Increase load", exact: true })
    .dispatchEvent("click");
  assert.deepStrictEqual(required((await self.state()).active).load, 27.2);
  await evaluateBrowser<unknown>(self.page, "cycle(1300)");
  await expect(self.page.locator("#rep-count")).toHaveText("1");
  await expect(self.page.getByRole("button", { name: "Increase load", exact: true })).toBeEnabled();
  await self.page.getByRole("button", { name: "Increase load", exact: true }).click();
  assert.deepStrictEqual(required(required((await self.state()).sessions[0]).sets[0]).load, 27.2);
  assert.ok(truthy(required((await self.state()).active).blocked));
  assert.deepStrictEqual(required((await self.state()).active).setIndex, 1);
});
