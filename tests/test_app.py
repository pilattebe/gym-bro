# /// script
# requires-python = ">=3.11"
# dependencies = ["playwright>=1.57,<2"]
# ///
"""Browser integration tests. Synthetic sensors are not hardware certification."""
import json
import re
from pathlib import Path
import subprocess
import sys
import time
import unittest
from urllib.request import urlopen

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent.parent
URL = "http://127.0.0.1:8765"
KEY = "gym-bro-v1"
SENSOR_INIT = """
window.DeviceMotionEvent = class {
  static requestPermission() { window.permissionRequests = (window.permissionRequests || 0) + 1; return Promise.resolve(window.motionPermission || 'granted'); }
};
window.emitMotion = (t, x, y=0, z=0, gravity=false) => {
  const e = new Event('devicemotion');
  Object.defineProperty(e, 'timeStamp', {value:t});
  Object.defineProperty(e, gravity ? 'accelerationIncludingGravity' : 'acceleration', {value:{x,y,z}});
  dispatchEvent(e);
};
window.cycle = (base=1000, axis=0) => {
  const values = [0,1.4,2,1.4,0,-1.4,-2,-1.4,0,1.4,2,1.4,0,0];
  values.forEach((v,i) => {
    const xyz=[0,0,0]; xyz[axis]=v;
    emitMotion(base+i*80,...xyz);
  });
};
"""

class BrowserTests(unittest.TestCase):
    browser_name = "chromium"

    @classmethod
    def setUpClass(cls):
        cls.playwright = sync_playwright().start()
        cls.browser = getattr(cls.playwright, cls.browser_name).launch()

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()

    def setUp(self):
        self.context = self.browser.new_context(viewport={"width": 393, "height": 852}, device_scale_factor=1, is_mobile=True, has_touch=True, reduced_motion="reduce")
        self.context.add_init_script(SENSOR_INIT)
        self.page = self.context.new_page()
        self.errors = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.page.goto(URL)
        expect(self.page.get_by_role("heading", name="Make every rep count.")).to_be_visible()

    def tearDown(self):
        self.assertEqual(self.errors, [], "Uncaught browser errors")
        self.context.close()

    def state(self):
        return self.page.evaluate("(key)=>JSON.parse(localStorage.getItem(key))", KEY)

    def navigate(self, name):
        self.page.locator(".mobile-nav").get_by_role("button", name=name, exact=True).click()

    def start(self, rest=0):
        self.page.get_by_role("button", name="Start a workout", exact=True).click()
        self.page.locator("dialog").get_by_role("button", name="Seated cable row", exact=False).click()
        self.page.get_by_label("Rest (seconds)", exact=True).fill(str(rest))
        self.page.get_by_role("button", name="Start workout", exact=True).click()
        expect(self.page.locator("#live-status")).to_contain_text("Waiting for motion")

    def finish(self):
        self.page.get_by_role("button", name="Finish workout", exact=True).click()
        self.page.locator("dialog").get_by_role("button", name="Finish workout", exact=True).click()
        expect(self.page.locator(".session-dialog")).to_be_visible()

    def test_overview_and_responsive(self):
        self.assertEqual(len(self.state()["exercises"]), 4)
        self.assertEqual(self.page.evaluate("window.permissionRequests || 0"), 0)
        self.assertFalse(self.page.evaluate("document.documentElement.scrollWidth > innerWidth"))
        for width, height in [(1440, 1000), (393, 852), (375, 667)]:
            self.page.set_viewport_size({"width": width, "height": height})
            self.assertFalse(self.page.evaluate("document.documentElement.scrollWidth > innerWidth"))
        self.page.set_viewport_size({"width": 1440, "height": 1000})
        self.page.screenshot(path=str(ROOT / f"tests/overview-{self.browser_name}.png"), full_page=True)

    def test_exercise_crud_persistence(self):
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Add exercise", exact=True).click()
        self.page.get_by_label("Exercise name", exact=True).fill("Incline press")
        self.page.get_by_label("Starting load (kg)", exact=True).fill("25")
        self.page.get_by_label("Exercise-specific coach instructions").fill("Keep cues brief.")
        self.page.get_by_role("button", name="Save exercise").click()
        self.assertEqual(self.state()["exercises"][-1]["instructions"], "Keep cues brief.")
        self.page.reload()
        self.navigate("Exercises")
        expect(self.page.get_by_role("heading", name="Incline press")).to_be_visible()
        self.page.get_by_role("button", name="Edit Incline press").click()
        self.page.get_by_label("Exercise name", exact=True).fill("Incline chest press")
        self.page.get_by_role("button", name="Save exercise").click()
        self.page.get_by_role("button", name="Edit Incline chest press").click()
        self.page.get_by_role("button", name="Delete exercise", exact=True).click()
        expect(self.page.locator("dialog")).to_contain_text("Other exercises")
        self.page.get_by_role("button", name="Cancel", exact=True).click()
        self.assertEqual(len(self.state()["exercises"]), 5)
        self.page.get_by_role("button", name="Edit Incline chest press").click()
        self.page.get_by_role("button", name="Delete exercise", exact=True).click()
        self.page.get_by_role("button", name="Delete exercise", exact=True).click()
        self.assertEqual(len(self.state()["exercises"]), 4)

    def test_first_rep_pause_load_and_multiple_sets(self):
        self.start(rest=30)
        self.assertEqual(self.page.evaluate("permissionRequests"), 1)
        self.page.evaluate("cycle(1000)")
        expect(self.page.locator("#rep-count")).to_have_text("1")
        rep = self.state()["sessions"][0]["sets"][0]["reps"][0]
        self.assertEqual(rep["source"], "motion")
        self.assertGreaterEqual(rep["duration"], 450)
        self.assertNotIn("samples", json.dumps(self.state()))
        self.page.get_by_role("button", name="Pause", exact=True).click()
        elapsed = self.state()["active"]["elapsed"]
        self.page.evaluate("cycle(4000)")
        self.page.wait_for_timeout(400)
        self.assertEqual(self.state()["active"]["elapsed"], elapsed)
        self.assertEqual(len(self.state()["sessions"][0]["sets"][0]["reps"]), 1)
        self.page.get_by_role("button", name="Resume", exact=True).click()
        self.page.evaluate("cycle(10000)")
        expect(self.page.locator("#rep-count")).to_have_text("2")
        self.page.get_by_role("button", name="Increase load", exact=True).click()
        expect(self.page.locator("#live-load")).to_have_text("37.5")
        self.page.get_by_role("button", name="Edit exact load", exact=True).click()
        self.page.get_by_label("Load (kg)", exact=True).fill("42.5")
        self.page.get_by_role("button", name="Apply load").click()
        self.page.get_by_role("button", name="Correct missed rep", exact=False).click()
        expect(self.page.locator("#rep-count")).to_have_text("3")
        self.page.get_by_role("button", name="Undo last rep", exact=False).click()
        expect(self.page.locator("#rep-count")).to_have_text("2")
        self.page.get_by_role("button", name="Finish set", exact=False).click()
        expect(self.page.locator("#rep-count")).to_have_text(re.compile(r"0:(30|2[5-9])"))
        self.assertGreater(self.state()["active"]["restRemaining"], 25)
        self.page.get_by_role("button", name="Increase load", exact=True).click()
        self.assertEqual(self.state()["sessions"][0]["sets"][0]["load"], 42.5)
        self.page.get_by_role("button", name="Skip rest & start next set", exact=False).click()
        self.page.evaluate("cycle(20000,2)")
        expect(self.page.locator("#rep-count")).to_have_text("1")
        self.finish()
        saved = self.state()
        self.assertIsNone(saved["active"])
        self.assertEqual([s["load"] for s in saved["sessions"][0]["sets"]], [42.5, 45])
        self.assertEqual([len(s["reps"]) for s in saved["sessions"][0]["sets"]], [2, 1])
        self.assertIsNotNone(saved["sessions"][0]["completedAt"])
        self.page.reload()
        self.navigate("History")
        expect(self.page.locator(".history-list")).to_contain_text("Seated cable row")

    def test_motion_denied_and_stream_unavailable(self):
        self.page.evaluate("window.motionPermission='denied'")
        self.page.get_by_role("button", name="Start a workout", exact=True).click()
        self.page.locator("dialog").get_by_role("button", name="Seated cable row", exact=False).click()
        self.page.get_by_role("button", name="Start workout", exact=True).click()
        expect(self.page.locator("#live-status")).to_contain_text("Motion permission denied")
        self.assertEqual(self.state()["active"]["phase"], "paused")
        self.assertEqual(self.state()["active"]["elapsed"], 0)
        self.page.evaluate("window.motionPermission='granted'")
        self.page.get_by_role("button", name="Resume", exact=True).click()
        expect(self.page.locator("#live-status")).to_contain_text("Waiting")
        self.page.wait_for_timeout(4800)
        expect(self.page.locator("#live-status")).to_contain_text("Motion stream unavailable")
        self.assertEqual(self.state()["active"]["phase"], "paused")
        self.assertEqual(self.state()["sessions"][0]["sets"][0]["reps"], [])

    def test_detector_edge_cases(self):
        result = self.page.evaluate("""async () => {
          const {RepDetector}=await import('./detector.js');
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
        }""")
        for key in ["first", "slow", "fast", "axis", "axisY", "inverted", "midRepPause", "gravity", "irregular"]:
            self.assertEqual(len(result[key]), 1, key)
        self.assertEqual(len(result["two"]), 2)
        for key in ["noise", "partial", "gap"]:
            self.assertEqual(result[key], [], key)

    def test_history_rep_set_edits(self):
        self.start()
        self.page.evaluate("cycle(1000);cycle(3000)")
        self.finish()
        self.page.get_by_role("button", name="Edit set", exact=False).click()
        self.page.get_by_label("Actual load (kg)", exact=True).fill("32.5")
        self.page.get_by_label("Rep 2 duration in seconds", exact=True).fill("1.25")
        self.page.locator(".remove-rep input").first.check()
        self.page.get_by_label("Add missed reps", exact=False).fill("1")
        self.page.get_by_role("button", name="Save corrections").click()
        set_ = self.state()["sessions"][0]["sets"][0]
        self.assertEqual(set_["load"], 32.5)
        self.assertEqual(len(set_["reps"]), 2)
        self.assertEqual(set_["reps"][0]["duration"], 1250)
        self.assertEqual(set_["reps"][1]["source"], "correction")
        expect(self.page.locator(".rep-chips")).to_contain_text("#1")
        expect(self.page.locator(".rep-chips")).not_to_contain_text("#3")
        self.page.get_by_role("button", name="Edit set", exact=False).click()
        self.page.get_by_role("button", name="Delete whole set").click()
        expect(self.page.locator("dialog")).to_contain_text("Other sets remain")
        self.page.get_by_role("button", name="Delete set", exact=True).click()
        self.assertEqual(self.state()["sessions"][0]["sets"], [])

    def test_reload_recovers_paused_workout(self):
        self.start()
        self.page.evaluate("cycle(1000)")
        self.page.reload()
        expect(self.page.locator("#rep-count")).to_have_text("1")
        self.assertEqual(self.state()["active"]["phase"], "paused")
        expect(self.page.get_by_role("button", name="Resume", exact=True)).to_be_visible()
        self.page.get_by_role("button", name="Resume", exact=True).click()
        expect(self.page.locator("#live-status")).to_contain_text("Waiting")
        self.page.evaluate("cycle(5000)")
        expect(self.page.locator("#rep-count")).to_have_text("2")

    def test_corrupt_storage_preserved(self):
        original = '{"version":1,"broken":true}'
        self.page.add_init_script(f"localStorage.setItem({json.dumps(KEY)}, {json.dumps(original)});")
        self.page.reload()
        expect(self.page.locator("#storage-warning")).to_contain_text("preserved")
        self.assertEqual(self.page.evaluate("(key)=>localStorage.getItem(key)", KEY), original)
        self.navigate("Settings")
        with self.page.expect_download() as info:
            self.page.get_by_role("button", name="Export unreadable original data").click()
        self.assertEqual(Path(info.value.path()).read_text(), original)

    def test_backup_replace_merge_invalid(self):
        self.start()
        self.page.evaluate("cycle(1000)")
        self.finish()
        self.page.get_by_role("button", name="Close dialog").click()
        self.navigate("Settings")
        with self.page.expect_download() as info:
            self.page.get_by_role("button", name="Export complete backup").click()
        backup = Path(info.value.path()).read_bytes()
        original = self.state()
        self.page.locator("#import-file").set_input_files({"name": "bad.json", "mimeType": "application/json", "buffer": b'{"version":1}'})
        expect(self.page.locator("#toast")).to_contain_text("Import rejected")
        self.assertEqual(self.state(), original)
        unsafe = json.loads(backup)
        unsafe["exercises"][0]["id"] = '"><img src=x onerror=alert(1)>'
        self.page.locator("#import-file").set_input_files({"name": "unsafe.json", "mimeType": "application/json", "buffer": json.dumps(unsafe).encode()})
        expect(self.page.locator("#toast")).to_contain_text("Import rejected")
        self.assertEqual(self.state(), original)
        self.page.locator("#import-file").set_input_files({"name": "backup.json", "mimeType": "application/json", "buffer": backup})
        expect(self.page.locator("dialog")).to_be_visible()
        expect(self.page.locator("dialog")).to_contain_text("4 exercises")
        self.page.get_by_role("combobox", name="Import mode").select_option("replace")
        self.page.get_by_label("I understand", exact=False).check()
        self.page.get_by_role("button", name="Confirm import").click()
        expect(self.page.locator("dialog")).not_to_be_visible()
        self.assertEqual(self.state(), original)
        self.navigate("Settings")
        self.page.locator("#import-file").set_input_files({"name": "backup.json", "mimeType": "application/json", "buffer": backup})
        expect(self.page.locator("dialog")).to_be_visible()
        self.page.get_by_label("I understand", exact=False).check()
        self.page.get_by_role("button", name="Confirm import").click()
        expect(self.page.locator("dialog")).not_to_be_visible()
        self.assertEqual(self.state(), original)
        self.navigate("Settings")
        changed = json.loads(backup)
        changed["exercises"][0]["name"] = "Changed row"
        changed["sessions"][0]["sets"][0]["load"] = 45
        self.page.locator("#import-file").set_input_files({"name": "changed.json", "mimeType": "application/json", "buffer": json.dumps(changed).encode()})
        expect(self.page.locator("dialog")).to_be_visible()
        self.page.get_by_label("I understand", exact=False).check()
        self.page.get_by_role("button", name="Confirm import").click()
        merged = self.state()
        self.assertEqual(len(merged["exercises"]), 5)
        self.assertEqual(len(merged["sessions"]), 2)
        self.assertNotEqual(merged["sessions"][0]["sets"][0]["reps"][0]["id"], merged["sessions"][1]["sets"][0]["reps"][0]["id"])

    def test_storage_quota_failure_visible(self):
        self.page.evaluate("() => { Storage.prototype.setItem = () => { throw new DOMException('Full','QuotaExceededError'); }; }")
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Add exercise", exact=True).click()
        self.page.get_by_label("Exercise name", exact=True).fill("Unsaved row")
        self.page.get_by_role("button", name="Save exercise").click()
        expect(self.page.locator("#storage-warning")).to_contain_text("could not be saved")
        self.assertEqual(len(self.state()["exercises"]), 4)

    def test_storage_read_failure_does_not_overwrite(self):
        original = self.page.evaluate("(key)=>localStorage.getItem(key)", KEY)
        self.page.add_init_script("Storage.prototype.getItem = () => { throw new DOMException('Blocked','SecurityError'); };")
        self.page.reload()
        expect(self.page.locator("#storage-warning")).to_contain_text("not been replaced")
        self.navigate("Settings")
        expect(self.page.get_by_role("button", name="Export complete backup")).to_be_disabled()
        self.page.get_by_label("Global instructions", exact=True).fill("Must not overwrite saved data.")
        self.page.get_by_role("button", name="Save preferences").click()
        expect(self.page.locator("#storage-warning")).to_contain_text("preserved")
        stored = self.page.evaluate("(key)=>localStorage[key]", KEY)
        self.assertEqual(stored, original)

    def test_no_webgpu_voice_fallback_and_allowlist(self):
        self.page.evaluate("Object.defineProperty(navigator,'gpu',{value:undefined,configurable:true})")
        self.navigate("Coach")
        expect(self.page.get_by_role("button", name="Enable local coach")).to_be_disabled()
        expect(self.page.locator(".model-notice")).to_contain_text("No remote model")
        self.page.get_by_role("textbox", name="Message your coach").fill("Plan a session")
        self.page.get_by_role("button", name="Send message").click()
        expect(self.page.locator("#toast")).to_contain_text("Nothing is uploaded")
        result = self.page.evaluate("""async () => {
          const {checkSuggestions,context}=await import('./coach.js');
          const data=JSON.parse(localStorage.getItem('gym-bro-v1'));const id=data.exercises[0].id;
          const valid=checkSuggestions({message:'Hold load.',suggestions:[{type:'load',exerciseId:id,value:35,reason:'Recorded target not reached.'}]},data.exercises);
          let rejected=0;
          for(const suggestion of [{type:'delete',exerciseId:id},{type:'load',exerciseId:id,value:-1,reason:'bad'},{type:'plan',items:[{exerciseId:'unknown',sets:3,target:10,load:30,rest:60}]}]){
            try{checkSuggestions({message:'x',suggestions:[suggestion]},data.exercises)}catch{rejected++}
          }
          return {rejected,valid,context:context(data)};
        }""")
        self.assertEqual(result["rejected"], 3)
        self.assertEqual(result["context"]["history"], [])
        self.page.evaluate("window.SpeechRecognition=undefined;window.webkitSpeechRecognition=undefined")
        self.page.get_by_role("button", name="Dictate coach message").click()
        expect(self.page.locator("#toast")).to_contain_text("Type your message")

    def test_coach_plan_requires_explicit_acceptance(self):
        self.page.evaluate("""async () => {
          Object.defineProperty(navigator,'gpu',{value:{requestAdapter:async()=>({})},configurable:true});
          const {LocalCoach}=await import('./coach.js');
          const data=JSON.parse(localStorage.getItem('gym-bro-v1')),id=data.exercises[0].id;
          LocalCoach.prototype.enable=async function(){this.engine={chat:{completions:{create:async()=>{
            await new Promise(r=>setTimeout(r,300));
            return {choices:[{message:{content:JSON.stringify({message:'A three-set row session, based on your library.',suggestions:[{type:'plan',items:[{exerciseId:id,sets:3,target:8,load:30,rest:45}]}]})}}]};
          }}}};};
        }""")
        self.navigate("Coach")
        self.page.get_by_role("button", name="Enable local coach").click()
        self.assertEqual(self.state()["plan"], [])
        expect(self.page.locator("dialog")).to_contain_text("280 MB")
        self.page.get_by_role("button", name="Download model", exact=True).click()
        expect(self.page.locator(".badge")).to_have_text("ON-DEVICE")
        self.page.get_by_role("textbox", name="Message your coach").fill("Plan a session")
        self.page.get_by_role("button", name="Send message").click()
        expect(self.page.locator(".suggestion")).to_contain_text("3 × 8")
        self.assertEqual(self.state()["plan"], [])
        self.assertIsNone(self.state()["active"])
        self.page.get_by_role("button", name="Accept suggestion").click()
        expect(self.page.locator("dialog")).to_contain_text("will not start a workout")
        self.page.get_by_role("button", name="Accept plan", exact=True).click()
        self.assertEqual(self.state()["plan"][0]["sets"], 3)
        self.assertIsNone(self.state()["active"])
        self.page.get_by_role("button", name="Set up", exact=False).click()
        expect(self.page.get_by_label("Target reps", exact=True)).to_have_value("8")
        expect(self.page.get_by_label("Starting load (kg)", exact=True)).to_have_value("30")
        self.page.get_by_role("button", name="Start workout", exact=True).click()
        self.page.evaluate("cycle(1000)")
        self.page.get_by_role("button", name="Ask coach", exact=False).click()
        self.page.get_by_label("Message", exact=True).fill("Review my recorded progress.")
        self.page.locator("dialog").get_by_role("button", name="Ask coach", exact=True).click()
        self.page.evaluate("cycle(3000)")
        self.page.wait_for_function("JSON.parse(localStorage.getItem('gym-bro-v1')).conversation.filter(m=>m.role==='assistant').length === 2")
        expect(self.page.locator("#rep-count")).to_have_text("2")

    def test_coach_stale_response_and_live_context(self):
        result = self.page.evaluate("""async () => {
          const {LocalCoach}=await import('./coach.js'),{defaults}=await import('./store.js');
          const coach=new LocalCoach();let resolve;
          coach.engine={chat:{completions:{create:()=>new Promise(r=>resolve=r)}}};
          const pending=coach.ask('Give advice',defaults());coach.invalidate();
          resolve({choices:[{message:{content:'{"message":"stale","suggestions":[]}'}}]});
          return {stale:await pending,busy:coach.busy};
        }""")
        self.assertIsNone(result["stale"])
        self.assertFalse(result["busy"])
        self.start()
        self.page.evaluate("cycle(1000)")
        summary = self.page.evaluate("""async () => { const {context}=await import('./coach.js');return context(JSON.parse(localStorage.getItem('gym-bro-v1'))); }""")
        rep = summary["history"][0]["sets"][0]["reps"][0]
        self.assertEqual(rep["number"], 1)
        self.assertGreater(rep["duration"], 0)
        self.page.get_by_role("button", name="Undo last rep", exact=False).click()
        summary = self.page.evaluate("""async () => { const {context}=await import('./coach.js');return context(JSON.parse(localStorage.getItem('gym-bro-v1'))); }""")
        self.assertEqual(summary["history"][0]["sets"][0]["reps"], [])

    def test_audio_duck_restore_and_pause_cancellation(self):
        self.navigate("Settings")
        self.page.get_by_role("button", name="Enable & test audio").click()
        result = self.page.evaluate("""async () => {
          const {AudioCues}=await import('./audio.js');
          const p=JSON.parse(localStorage.getItem('gym-bro-v1')).settings;p.background=true;
          const audio=new AudioCues(p),ok=await audio.activate();
          if(!ok)return {ok:false};
          audio.sync();const full=audio.background.gain.value;
          audio.cue('start','Ready');await new Promise(r=>setTimeout(r,140));const ducked=audio.background.gain.value;
          await new Promise(r=>setTimeout(r,600));const restored=audio.background.gain.value;
          audio.cue('start','Ready');audio.stop();await new Promise(r=>setTimeout(r,500));const stopped=audio.background.gain.value;
          await audio.context.close();
          return {ok,full,ducked,restored,stopped};
        }""")
        self.assertTrue(result["ok"])
        self.assertLess(result["ducked"], result["restored"])
        self.assertLess(result["stopped"], 0.0001)

    def test_rest_completion_and_associated_exercise_deletion(self):
        self.start(rest=1)
        self.page.evaluate("cycle(1000)")
        self.page.get_by_role("button", name="Finish set", exact=False).click()
        expect(self.page.get_by_role("button", name="Start next set", exact=True)).to_be_visible(timeout=3000)
        self.assertEqual(self.state()["active"]["phase"], "ready")
        self.assertAlmostEqual(self.state()["sessions"][0]["sets"][0]["restTaken"], 1, delta=0.2)
        self.finish()
        self.page.get_by_role("button", name="Close dialog").click()
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Edit Seated cable row", exact=True).click()
        self.page.get_by_role("button", name="Delete exercise", exact=True).click()
        expect(self.page.locator("dialog")).to_contain_text("1 associated sessions")
        self.page.get_by_role("button", name="Delete exercise", exact=True).click()
        self.assertEqual(self.state()["sessions"], [])
        self.assertEqual(len(self.state()["exercises"]), 3)

    def test_settings_audio_and_delete_all_confirmation(self):
        self.navigate("Settings")
        self.page.get_by_label("Spoken cues", exact=True).check()
        self.page.get_by_label("Global instructions", exact=True).fill("Only meaningful milestones.")
        self.page.get_by_role("button", name="Save preferences").click()
        self.assertTrue(self.state()["settings"]["speech"])
        self.assertEqual(self.state()["settings"]["instructions"], "Only meaningful milestones.")
        self.page.get_by_role("button", name="Enable & test audio").click()
        self.page.get_by_role("button", name="Delete all local data", exact=True).click()
        expect(self.page.locator("dialog")).to_contain_text("Export a backup first")
        self.page.get_by_role("button", name="Cancel", exact=True).click()
        self.assertEqual(len(self.state()["exercises"]), 4)
        self.page.get_by_role("button", name="Delete all local data", exact=True).click()
        self.page.locator("dialog").get_by_role("button", name="Delete all local data", exact=True).click()
        self.assertEqual(self.state()["exercises"], [])
        self.page.reload()
        self.assertEqual(self.state()["exercises"], [])

    def test_live_controls_no_scroll_portrait_landscape(self):
        self.start()
        for width, height in [(393, 852), (375, 667), (852, 393)]:
            self.page.set_viewport_size({"width": width, "height": height})
            for name in ["Pause", "Finish set", "Finish workout", "Increase load", "Decrease load"]:
                box = self.page.get_by_role("button", name=name, exact=False).bounding_box()
                self.assertIsNotNone(box)
                self.assertLessEqual(box["y"] + box["height"], height, f"{name} at {width}x{height}")
                self.assertGreaterEqual(box["height"], 44, name)
            self.assertFalse(self.page.evaluate("document.documentElement.scrollWidth > innerWidth"))
        self.page.set_viewport_size({"width": 393, "height": 852})
        self.page.screenshot(path=str(ROOT / f"tests/live-{self.browser_name}.png"), full_page=True)

    def test_offline_shell_and_no_app_uploads(self):
        outgoing = []
        self.page.on("request", lambda request: outgoing.append((request.method, request.url)))
        self.page.evaluate("navigator.serviceWorker.ready")
        self.page.reload()
        self.page.wait_for_function("navigator.serviceWorker.controller !== null")
        self.context.set_offline(True)
        self.page.reload()
        expect(self.page.get_by_role("heading", name="Make every rep count.")).to_be_visible()
        self.navigate("Exercises")
        expect(self.page.get_by_role("heading", name="Built around you.")).to_be_visible()
        self.assertTrue(all(method == "GET" and url.startswith(URL) for method, url in outgoing))
        self.context.set_offline(False)

class WebKitTests(BrowserTests):
    browser_name = "webkit"

if __name__ == "__main__":
    server = subprocess.Popen([sys.executable, str(ROOT / "serve.py"), "--port", "8765"], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try:
                with urlopen(URL, timeout=1) as response:
                    if response.status == 200:
                        break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("Test server failed to start")
        unittest.main(verbosity=2)
    finally:
        server.terminate()
        server.wait(timeout=10)
