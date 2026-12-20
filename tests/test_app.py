# /// script
# requires-python = ">=3.11"
# dependencies = ["playwright>=1.57,<2"]
# ///
"""Browser integration tests. Synthetic sensors are not hardware certification."""
import json
import os
import re
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import sys
import threading
import time
import unittest
from urllib.request import urlopen

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent.parent
PORT = int(os.environ.get("GYM_BRO_TEST_PORT", "8765"))
URL = f"http://127.0.0.1:{PORT}"
KEY = "gym-bro-v1"
PHONE_VIEWPORTS = [(402, 681, 0, 0, 0), (402, 874, 62, 34, 0), (756, 352, 0, 0, 0), (874, 402, 0, 21, 62)]
SILENT_AUDIO_INIT = """
window.savedState = async () => {
  const db = await new Promise((resolve,reject) => {
    const request=indexedDB.open('gym-bro',1);
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
  try {
    const transaction=db.transaction(['meta','sessions'],'readonly');
    const read=request=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    const [meta,sessions]=await Promise.all([read(transaction.objectStore('meta').get('gym-bro-v1')),read(transaction.objectStore('sessions').getAll())]);
    return meta ? {...meta.data,sessions:meta.order.map(id=>sessions.find(s=>s.id===id))} : null;
  } finally { db.close(); }
};
if(window.speechSynthesis)Object.defineProperty(speechSynthesis,'speak',{value:()=>{},configurable:true});
for(const name of ['AudioContext','webkitAudioContext']){
  const Native=window[name];
  if(Native)window[name]=class extends Native{
    constructor(...args){
      super(...args);
      const output=this.createGain();output.gain.value=0;output.connect(this.destination);
      Object.defineProperty(this,'destination',{value:output});
    }
  };
}
"""
SENSOR_INIT = SILENT_AUDIO_INIT + """
Object.defineProperty(navigator,'gpu',{value:undefined,configurable:true});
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
window.settle = (base=0) => Array.from({length:11},(_,i)=>emitMotion(base+i*100,0));
window.emitPose = (t, beta, alpha=0, gamma=0) => {
  const e=new Event('deviceorientation');
  for(const [key,value] of Object.entries({timeStamp:t,alpha,beta,gamma}))Object.defineProperty(e,key,{value});
  dispatchEvent(e);
};
window.emitGyro = (t, beta, x=3) => {
  const e=new Event('devicemotion');
  Object.defineProperty(e,'timeStamp',{value:t});
  Object.defineProperty(e,'rotationRate',{value:{alpha:0,beta,gamma:0}});
  Object.defineProperty(e,'acceleration',{value:{x,y:0,z:0}});
  dispatchEvent(e);
};
"""

def wait_for_saved(page, predicate, timeout=30000):
    deadline = time.monotonic() + timeout / 1000
    while time.monotonic() < deadline:
        if page.evaluate(predicate):
            return
        page.wait_for_timeout(100)
    raise AssertionError(f"Saved state did not satisfy {predicate}")

class BrowserTests(unittest.TestCase):
    browser_name = "chromium"

    @classmethod
    def setUpClass(cls):
        cls.playwright = sync_playwright().start()
        cls.browser = getattr(cls.playwright, cls.browser_name).launch(headless=True,
            args=["--mute-audio"] if cls.browser_name == "chromium" else [])

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()

    def setUp(self):
        phone = {k: v for k, v in self.playwright.devices["iPhone 17 Pro"].items() if k != "default_browser_type"}
        self.context = self.browser.new_context(**phone, reduced_motion="reduce")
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
        self.page.wait_for_function("document.querySelector('#save-status')?.textContent !== 'Saving…'")
        return self.page.evaluate("savedState()")

    def navigate(self, name):
        if self.page.locator("dialog[open]").count():
            self.page.get_by_role("button", name="Close dialog", exact=True).click()
            self.page.wait_for_function("!location.hash.includes('session=') && !location.hash.includes('setup=')")
        self.page.locator(".mobile-nav").get_by_role("button", name=name, exact=True).click()

    def phone_viewport(self, width, height, top, bottom, side):
        self.page.set_viewport_size({"width": width, "height": height})
        self.page.evaluate("""insets=>{
          for(const [side,value] of Object.entries(insets))document.documentElement.style.setProperty('--safe-'+side,value+'px');
          scrollTo(0,0);
        }""", {"top": top, "bottom": bottom, "left": side, "right": side})

    def start(self, rest=60, manual=False, target=10, settled=True):
        self.page.get_by_role("button", name="Start a workout", exact=True).click()
        self.page.locator("dialog").get_by_role("button", name="Start Seated Row", exact=True).click()
        self.page.get_by_text("Advanced settings", exact=True).click()
        self.page.get_by_label("Rest (seconds)", exact=True).fill(str(rest))
        self.page.get_by_label("Target reps", exact=True).fill(str(target))
        if manual:
            self.page.get_by_label("Rep input mode").select_option("manual")
        self.page.get_by_role("button", name="Start workout", exact=True).click()
        expect(self.page.locator("#live-status")).to_contain_text("Manual" if manual else "Waiting for motion")
        if not manual and settled:
            self.page.evaluate("settle()")

    def finish(self):
        self.page.get_by_role("button", name="Finish workout", exact=True).click()
        self.page.get_by_label("How difficult was it?").select_option("5")
        self.page.locator("dialog").get_by_role("button", name="Finish workout", exact=True).click()
        expect(self.page.locator(".session-dialog")).to_be_visible()

    def test_overview_and_responsive(self):
        self.assertEqual(len(self.state()["exercises"]), 29)
        self.assertEqual(self.page.evaluate("window.permissionRequests || 0"), 0)
        self.assertFalse(self.page.evaluate("document.documentElement.scrollWidth > innerWidth"))
        for viewport in PHONE_VIEWPORTS:
            self.phone_viewport(*viewport)
            self.assertFalse(self.page.evaluate("document.documentElement.scrollWidth > innerWidth"))
        self.phone_viewport(*PHONE_VIEWPORTS[0])
        self.page.screenshot(path=str(ROOT / f"tests/overview-{self.browser_name}.png"), full_page=True)

    def test_exercise_crud_persistence(self):
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Add exercise", exact=True).click()
        self.page.get_by_label("Exercise name", exact=True).fill("Incline press")
        self.page.get_by_label("Starting load (kg)", exact=True).fill("25")
        self.page.get_by_text("Advanced settings", exact=True).click()
        self.page.get_by_label("Exercise-specific coach instructions").fill("Keep cues brief.")
        self.page.get_by_role("button", name="Save exercise").click()
        self.assertEqual(self.state()["exercises"][-1]["instructions"], "Keep cues brief.")
        self.page.reload()
        self.navigate("Exercises")
        expect(self.page.locator(".library-row").filter(has_text="Incline press")).to_be_visible()
        self.page.get_by_role("button", name="Edit Incline press").click()
        self.page.get_by_label("Exercise name", exact=True).fill("Incline chest press")
        self.page.get_by_role("button", name="Save exercise").click()
        self.page.get_by_role("button", name="Edit Incline chest press").click()
        self.page.get_by_role("button", name="Archive exercise", exact=True).click()
        expect(self.page.locator("dialog")).to_contain_text("All workout history")
        self.page.get_by_role("button", name="Cancel", exact=True).click()
        self.assertEqual(len(self.state()["exercises"]), 30)
        self.page.get_by_role("button", name="Edit Incline chest press").click()
        self.page.get_by_role("button", name="Archive exercise", exact=True).click()
        self.page.get_by_role("button", name="Archive exercise", exact=True).click()
        self.page.get_by_role("button", name="Archived exercises", exact=True).click()
        self.page.get_by_role("button", name="Edit Incline chest press").click()
        self.page.get_by_role("button", name="Permanently delete", exact=True).click()
        self.page.get_by_role("button", name="Permanently delete", exact=True).click()
        self.assertEqual(len(self.state()["exercises"]), 29)

    def test_first_rep_pause_load_and_multiple_sets(self):
        self.start(rest=30)
        self.assertEqual(self.page.evaluate("permissionRequests"), 1)
        self.page.evaluate("cycle(1000)")
        expect(self.page.locator("#rep-count")).to_have_text("1")
        rep = self.state()["sessions"][0]["sets"][0]["reps"][0]
        self.assertEqual(rep["source"], "motion")
        self.assertGreaterEqual(rep["duration"], 450)
        self.assertNotIn("samples", json.dumps(self.state()))
        self.page.evaluate("cycle(3000)")
        expect(self.page.locator("#rep-count")).to_have_text("2")
        self.page.get_by_role("button", name="Increase load", exact=True).click()
        expect(self.page.locator("#live-load")).to_have_text("34")
        self.page.get_by_role("button", name="Edit exact load", exact=True).click()
        self.page.get_by_label("Load (kg)", exact=True).fill("42.5")
        self.page.get_by_role("button", name="Apply load").click()
        self.page.get_by_role("button", name="Correct missed rep", exact=False).click()
        expect(self.page.locator("#rep-count")).to_have_text("1")
        self.page.get_by_role("button", name="Undo last rep", exact=False).click()
        expect(self.page.locator("#rep-count")).to_have_text("0")
        self.page.get_by_role("button", name="Finish set", exact=False).click()
        expect(self.page.locator("#rep-count")).to_have_text(re.compile(r"0:0[0-4]"))
        self.assertGreater(self.state()["active"]["restRemaining"], 25)
        self.page.get_by_role("button", name="Increase load", exact=True).click()
        self.assertEqual(self.state()["sessions"][0]["sets"][0]["load"], 27.2)
        self.assertTrue(all("load" not in r for r in self.state()["sessions"][0]["sets"][0]["reps"]))
        self.page.get_by_role("button", name="Resume", exact=True).click()
        self.page.evaluate("settle(18000);cycle(20000,2)")
        expect(self.page.locator("#rep-count")).to_have_text("1")
        self.finish()
        saved = self.state()
        self.assertIsNone(saved["active"])
        self.assertEqual([s["load"] for s in saved["sessions"][0]["sets"]], [27.2, 49.3])
        self.assertEqual([len(s["reps"]) for s in saved["sessions"][0]["sets"]], [2, 1])
        self.assertIsNotNone(saved["sessions"][0]["completedAt"])
        self.page.reload()
        self.navigate("History")
        expect(self.page.locator(".history-list")).to_contain_text("Seated Row")

    def test_motion_denied_and_stream_unavailable(self):
        self.page.evaluate("window.motionPermission='denied'")
        self.page.get_by_role("button", name="Start a workout", exact=True).click()
        self.page.locator("dialog").get_by_role("button", name="Start Seated Row", exact=True).click()
        self.page.get_by_role("button", name="Start workout", exact=True).click()
        expect(self.page.locator("#live-status")).to_contain_text("Motion permission denied")
        self.assertEqual(self.state()["active"]["mode"], "manual")
        self.page.evaluate("window.motionPermission='granted'")
        self.page.get_by_role("button", name="UP", exact=True).click()
        self.page.get_by_role("button", name="DOWN", exact=True).click()
        expect(self.page.locator("#rep-count")).to_have_text("1")
        self.finish()
        self.page.get_by_role("button", name="Close dialog").click()
        self.navigate("Overview")
        self.start()
        self.page.wait_for_timeout(4800)
        expect(self.page.locator("#live-status")).to_contain_text("Motion stream unavailable")
        self.assertEqual(self.state()["active"]["mode"], "manual")
        self.assertEqual(self.state()["sessions"][-1]["sets"], [])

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
        self.assertEqual(self.state()["sessions"], [])

    def test_reload_recovers_paused_workout(self):
        self.start()
        self.page.evaluate("cycle(1000)")
        self.state()
        self.page.reload()
        expect(self.page.locator("#rep-count")).to_have_text("0:00")
        self.assertEqual(self.state()["active"]["phase"], "rest")
        expect(self.page.get_by_role("button", name="Resume", exact=True)).to_be_visible()
        self.page.get_by_role("button", name="Resume", exact=True).click()
        expect(self.page.locator("#live-status")).to_contain_text("Hold the phone still")
        self.page.evaluate("settle(3000);cycle(5000)")
        expect(self.page.locator("#rep-count")).to_have_text("1")

    def test_corrupt_storage_preserved(self):
        original = '{"version":1,"broken":true}'
        self.page.evaluate("async()=>{await new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase('gym-bro');r.onsuccess=resolve;r.onerror=reject;});}")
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
        expect(self.page.locator("dialog")).to_contain_text("29 exercises")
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
        self.assertEqual(len(merged["exercises"]), 30)
        self.assertEqual(len(merged["sessions"]), 2)
        self.assertNotEqual(merged["sessions"][0]["sets"][0]["reps"][0]["id"], merged["sessions"][1]["sets"][0]["reps"][0]["id"])

    def test_storage_quota_failure_visible(self):
        self.page.evaluate("() => { IDBObjectStore.prototype.put = () => { throw new DOMException('Full','QuotaExceededError'); }; }")
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Add exercise", exact=True).click()
        self.page.get_by_label("Exercise name", exact=True).fill("Unsaved row")
        self.page.get_by_role("button", name="Save exercise").click()
        expect(self.page.locator("#storage-warning")).to_contain_text("could not be saved")
        self.assertEqual(len(self.state()["exercises"]), 29)

    def test_storage_read_failure_does_not_overwrite(self):
        original = self.state()
        self.page.add_init_script("window.originalOpen=indexedDB.open.bind(indexedDB);indexedDB.open = () => { throw new DOMException('Blocked','SecurityError'); };")
        self.page.reload()
        expect(self.page.locator("#storage-warning")).to_contain_text("not been replaced")
        self.navigate("Settings")
        expect(self.page.get_by_role("button", name="Export complete backup")).to_be_disabled()
        self.page.get_by_label("Global instructions", exact=True).fill("Must not overwrite saved data.")
        expect(self.page.locator("#storage-warning")).to_contain_text("preserved")
        self.page.evaluate("indexedDB.open=originalOpen")
        stored = self.page.evaluate("savedState()")
        self.assertEqual(stored, original)

    def test_no_webgpu_voice_fallback_and_allowlist(self):
        self.page.evaluate("Object.defineProperty(navigator,'gpu',{value:undefined,configurable:true})")
        self.navigate("Coach")
        expect(self.page.get_by_role("button", name="Retry local coach")).to_have_count(0)
        expect(self.page.locator(".model-notice")).to_contain_text("Saved-data")
        self.page.get_by_role("textbox", name="Message your coach").fill("Plan a session")
        self.page.get_by_role("button", name="Send message").click()
        expect(self.page.locator(".messages")).to_contain_text("Nothing is uploaded")
        result = self.page.evaluate("""async () => {
          const {checkSuggestions,context}=await import('./coach.js');
          const data=(await savedState());const id=data.exercises[0].id;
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
          const data=(await savedState()),id=data.exercises[0].id;
          LocalCoach.prototype.enable=async function(){this.engine={};};
          LocalCoach.prototype.ask=async function(){
            await new Promise(r=>setTimeout(r,300));
            return {message:'A three-set session, based on your library.',suggestions:[{type:'plan',items:[{exerciseId:id,sets:3,target:8,load:30,rest:45}]}]};
          };
        }""")
        self.navigate("Coach")
        self.assertEqual(self.state()["plan"], [])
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
        self.page.evaluate("settle();cycle(1000)")
        self.page.get_by_role("button", name="Ask coach", exact=False).click()
        self.page.get_by_label("Message", exact=True).fill("Review my recorded progress.")
        self.page.locator("dialog").get_by_role("button", name="Ask coach", exact=True).click()
        self.page.evaluate("cycle(3000)")
        wait_for_saved(self.page, "async()=> (await savedState()).conversation.filter(m=>m.role==='assistant').length === 2")
        expect(self.page.locator("#rep-count")).to_have_text("2")

    def test_coach_stale_response_and_live_context(self):
        result = self.page.evaluate("""async () => {
          const {LocalCoach}=await import('./coach.js'),{defaults}=await import('./store.js');
          const coach=new LocalCoach();let resolve;
          coach.engine={chat:{completions:{create:()=>new Promise(r=>resolve=r)}}};
          const pending=coach.ask('Give advice',defaults());await new Promise(r=>setTimeout(r,0));coach.invalidate();
          resolve({choices:[{message:{content:'{"message":"stale","suggestions":[]}'}}]});
          return {stale:await pending,busy:coach.busy};
        }""")
        self.assertIsNone(result["stale"])
        self.assertFalse(result["busy"])
        self.start()
        self.page.evaluate("cycle(1000)")
        self.state()
        summary = self.page.evaluate("""async () => { const {context}=await import('./coach.js');return context((await savedState())); }""")
        rep = summary["history"][0]["sets"][0]["reps"][0]
        self.assertEqual(rep["number"], 1)
        self.assertGreater(rep["duration"], 0)
        self.page.get_by_role("button", name="Undo last rep", exact=False).click()
        self.state()
        summary = self.page.evaluate("""async () => { const {context}=await import('./coach.js');return context((await savedState())); }""")
        self.assertEqual(summary["history"][0]["sets"], [])

    def test_audio_duck_restore_and_pause_cancellation(self):
        self.navigate("Settings")
        self.page.get_by_role("button", name="Enable & test audio").click()
        result = self.page.evaluate("""async () => {
          const {AudioCues}=await import('./audio.js');
          const p=(await savedState()).settings;p.background=true;p.speech=false;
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

    def test_rest_target_does_not_resume_and_associated_exercise_deletion(self):
        self.start(rest=1)
        self.page.evaluate("cycle(1000)")
        self.page.get_by_role("button", name="Finish set", exact=False).click()
        self.page.wait_for_timeout(1500)
        self.assertEqual(self.state()["active"]["phase"], "rest")
        expect(self.page.locator("#rep-count")).to_have_text("0:01")
        self.page.get_by_role("button", name="Resume", exact=True).click()
        self.assertEqual(self.state()["active"]["phase"], "tracking")
        self.assertGreaterEqual(self.state()["sessions"][0]["sets"][0]["restTaken"], 1)
        self.finish()
        self.page.get_by_role("button", name="Close dialog").click()
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Edit Seated Row", exact=True).click()
        self.page.get_by_role("button", name="Archive exercise", exact=True).click()
        self.page.get_by_role("button", name="Archive exercise", exact=True).click()
        self.assertEqual(len(self.state()["sessions"]), 1)
        self.page.get_by_role("button", name="Archived exercises", exact=True).click()
        self.page.get_by_role("button", name="Edit Seated Row", exact=True).click()
        self.page.get_by_role("button", name="Permanently delete", exact=True).click()
        expect(self.page.locator("dialog")).to_contain_text("1 associated sessions")
        self.page.get_by_role("button", name="Permanently delete", exact=True).click()
        self.assertEqual(self.state()["sessions"], [])
        self.assertEqual(len(self.state()["exercises"]), 28)

    def test_settings_audio_and_delete_all_confirmation(self):
        self.navigate("Settings")
        self.page.get_by_label("Spoken cues", exact=True).check()
        self.page.get_by_label("Global instructions", exact=True).fill("Only meaningful milestones.")
        self.assertTrue(self.state()["settings"]["speech"])
        self.assertEqual(self.state()["settings"]["instructions"], "Only meaningful milestones.")
        self.page.get_by_role("button", name="Enable & test audio").click()
        self.page.get_by_role("button", name="Reset all local data", exact=True).click()
        expect(self.page.locator("dialog")).to_contain_text("Export a backup first")
        self.page.get_by_role("button", name="Cancel", exact=True).click()
        self.assertEqual(len(self.state()["exercises"]), 29)
        self.page.get_by_role("button", name="Reset all local data", exact=True).click()
        self.page.locator("dialog").get_by_role("button", name="Reset all local data", exact=True).click()
        self.assertEqual(len(self.state()["exercises"]), 29)
        self.page.reload()
        self.assertEqual(len(self.state()["exercises"]), 29)

    def test_live_controls_no_scroll_portrait_landscape(self):
        self.start(manual=True)
        for width, height, top, bottom, side in PHONE_VIEWPORTS:
            self.phone_viewport(width, height, top, bottom, side)
            for name in ["Rest", "Finish set", "Finish workout", "Increase load", "Decrease load"]:
                box = self.page.get_by_role("button", name=name, exact=False).bounding_box()
                self.assertIsNotNone(box)
                self.assertGreaterEqual(box["y"], top)
                self.assertGreaterEqual(box["x"], side)
                self.assertLessEqual(box["x"] + box["width"], width - side)
                self.assertLessEqual(box["y"] + box["height"], height - bottom, f"{name} at {width}x{height}")
                self.assertGreaterEqual(box["height"], 44, name)
            self.assertFalse(self.page.evaluate("document.documentElement.scrollWidth > innerWidth"))
        self.phone_viewport(*PHONE_VIEWPORTS[0])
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

    def mock_coach(self):
        self.page.evaluate("""async () => {
          const {LocalCoach}=await import('./coach.js');
          Object.defineProperty(navigator,'gpu',{value:{},configurable:true});
          window.setCalls=[];
          LocalCoach.prototype.enable=async function(){this.engine={};};
          LocalCoach.prototype.clear=async function(){this.engine=null;window.modelRemoved=true;};
          LocalCoach.prototype.afterSet=async function(data,sid,setid){
            setCalls.push(setid);this.busy=true;await new Promise(r=>setTimeout(r,100));this.busy=false;
            const s=data.sessions.find(s=>s.id===sid),set=s.sets.find(s=>s.id===setid),e=data.exercises.find(e=>e.id===s.exerciseId);
            return {message:'Recorded target reached. Consider one machine increment.',suggestions:[
              {type:'load',exerciseId:e.id,value:Math.round((set.load+e.increment)*100)/100,reason:'Recorded target reached.'}]};
          };
        }""")
        self.navigate("Coach")
        self.navigate("Overview")

    def manual_rep(self):
        self.page.get_by_role("button", name="UP", exact=True).click()
        self.page.get_by_role("button", name="DOWN", exact=True).click()

    def test_every_catalog_edit_and_setup_button(self):
        self.navigate("Exercises")
        items = self.state()["exercises"]
        self.assertEqual(len(items), 29)
        for e in items:
            self.page.get_by_role("button", name=f"Edit {e['name']}", exact=True).click()
            self.assertTrue(self.page.locator("#exercise-form").evaluate("(f)=>f.checkValidity()"), e["name"])
            self.page.get_by_role("button", name="Save exercise", exact=True).click()
            self.page.get_by_role("button", name=f"Start {e['name']}", exact=True).click()
            self.assertTrue(self.page.locator("#setup-form").evaluate("(f)=>f.checkValidity()"), e["name"])
            expect(self.page.get_by_label("Target sets", exact=True)).to_have_value("5")
            self.page.get_by_role("button", name="Close dialog").click()
        self.page.get_by_label("Find an exercise").fill("curl")
        self.assertEqual(self.page.locator(".library-row").count(), 3)
        self.page.get_by_label("Muscle group").select_option("Legs & Glutes")
        self.assertEqual(self.page.locator(".library-row").count(), 2)
        self.page.get_by_role("button", name="Clear filters", exact=True).click()
        self.assertEqual(self.page.locator(".library-row").count(), 29)
        self.navigate("Overview")
        self.page.get_by_role("button", name="Start a workout", exact=True).click()
        self.page.get_by_label("Find an exercise").fill("traction")
        self.assertEqual(self.page.locator("dialog .library-row").count(), 1)
        self.page.get_by_role("button", name="Close dialog").click()

    def test_manual_two_strokes_and_inactivity(self):
        self.start(manual=True, rest=30)
        self.assertEqual(self.page.evaluate("window.permissionRequests || 0"), 0)
        self.page.get_by_role("button", name="UP", exact=True).click()
        expect(self.page.locator("#rep-count")).to_have_text("0")
        self.page.wait_for_timeout(3100)
        self.assertEqual(self.state()["active"]["phase"], "tracking")
        self.page.get_by_role("button", name="DOWN", exact=True).click()
        expect(self.page.locator("#rep-count")).to_have_text("1")
        self.assertEqual(self.state()["sessions"][0]["sets"][0]["reps"][0]["source"], "manual")
        wait_for_saved(self.page, "async()=> (await savedState()).active.phase === 'rest'")
        self.assertEqual(self.state()["active"]["plannedSets"], 5)
        self.assertIsNone(self.state()["sessions"][0]["completedAt"])
        self.manual_rep()
        self.assertEqual(self.state()["active"]["setIndex"], 1, self.state()["active"])
        self.assertEqual(len(self.state()["sessions"][0]["sets"][1]["reps"]), 1)

    def test_motion_stillness_and_rest_rep_handsfree(self):
        self.start(rest=30)
        self.page.evaluate("cycle(1000)")
        for i in range(35):
            self.page.evaluate("(t)=>emitMotion(t,0)", 2200 + i * 100)
            self.page.wait_for_timeout(100)
        self.assertEqual(self.state()["active"]["phase"], "rest")
        self.page.evaluate("settle(5800);cycle(7000)")
        expect(self.page.locator("#rep-count")).to_have_text("1")
        self.assertEqual(self.state()["active"]["setIndex"], 1)
        self.assertEqual(self.page.evaluate("permissionRequests"), 1)

    def test_pause_rest_resume_and_beyond_target(self):
        self.start(manual=True, rest=10)
        self.manual_rep()
        self.page.get_by_role("button", name="Rest", exact=True).click()
        self.assertTrue(self.state()["sessions"][0]["sets"][0]["finished"])
        self.assertEqual(self.state()["active"]["phase"], "rest")
        self.page.wait_for_timeout(1100)
        expect(self.page.locator("#rep-count")).to_have_text("0:01")
        expect(self.page.get_by_role("button", name="Finish workout", exact=True)).to_be_visible()
        expect(self.page.get_by_role("button", name="Rest", exact=True)).to_have_count(0)
        for _ in range(5):
            self.page.get_by_role("button", name="Resume", exact=True).click()
            self.manual_rep()
            self.page.get_by_role("button", name="Finish set", exact=False).click()
        expect(self.page.locator(".live-heading")).to_contain_text("SET 6/5")
        self.assertIsNone(self.state()["sessions"][0]["completedAt"])
        self.finish()

    def test_after_set_coach_accept_deny_and_voice(self):
        self.mock_coach()
        self.start(manual=True, target=1)
        self.manual_rep()
        self.assertEqual(self.page.evaluate("setCalls.length"), 0)
        self.page.get_by_role("button", name="Finish set", exact=False).click()
        self.page.get_by_role("button", name="Accept", exact=True).click()
        set_ = self.state()["sessions"][0]["sets"][0]
        self.assertEqual(set_["load"], 27.2)
        self.assertEqual(set_["coach"]["suggestions"][0]["state"], "accepted")
        self.assertEqual(self.state()["active"]["load"], 34)
        self.page.get_by_role("button", name="Resume", exact=True).click()
        self.manual_rep()
        self.assertEqual(self.page.evaluate("setCalls.length"), 1)
        self.page.get_by_role("button", name="Finish set", exact=False).click()
        expect(self.page.get_by_role("button", name="Decline", exact=True)).to_be_visible()
        self.page.evaluate("""() => {window.SpeechRecognition=class{
          constructor(){window.voiceRecognition=this;}start(){window.voiceStarts=(window.voiceStarts||0)+1;}abort(){}
        };}""")
        self.page.get_by_role("button", name="Voice yes / no", exact=False).click()
        expect(self.page.locator("dialog")).to_contain_text("speech provider")
        self.page.get_by_role("button", name="Enable voice", exact=True).click()
        self.page.evaluate("voiceRecognition.onresult({results:[[{transcript:'no thanks'}]]})")
        decision = self.state()["sessions"][0]["sets"][1]["coach"]["suggestions"][0]
        self.assertEqual(decision["state"], "denied")
        self.assertEqual(decision["userResponse"], "no thanks")
        self.page.get_by_role("button", name="Resume", exact=True).click()
        self.manual_rep()
        self.page.get_by_role("button", name="Finish set", exact=False).click()
        expect(self.page.get_by_role("button", name="Accept", exact=True)).to_be_visible()
        self.page.evaluate("voiceRecognition.onresult({results:[[{transcript:'yes please'}]]})")
        self.assertEqual(self.state()["sessions"][0]["sets"][2]["coach"]["suggestions"][0]["state"], "accepted")
        self.page.get_by_role("button", name="Stop voice", exact=False).click()
        self.page.get_by_role("button", name="Resume", exact=True).click()
        self.manual_rep()
        self.page.get_by_role("button", name="Finish set", exact=False).click()
        self.page.get_by_role("button", name="Decline", exact=True).click()
        self.assertEqual(self.state()["sessions"][0]["sets"][3]["coach"]["suggestions"][0]["state"], "denied")
        self.finish()
        self.assertEqual(self.page.evaluate("setCalls.length"), 4)
        self.page.get_by_role("button", name="Close dialog").click()
        self.navigate("Settings")
        with self.page.expect_download() as info:
            self.page.get_by_role("button", name="Export complete backup").click()
        self.assertIn("no thanks", Path(info.value.path()).read_text())

    def test_untouched_fractional_duration_removal(self):
        self.start(manual=True)
        self.manual_rep()
        self.manual_rep()
        self.finish()
        self.page.get_by_role("button", name="Edit set", exact=False).click()
        self.page.get_by_label("Rep 1 duration in seconds", exact=True).fill("1.23456789")
        self.page.get_by_role("button", name="Save corrections").click()
        self.page.get_by_role("button", name="Edit set", exact=False).click()
        self.page.locator(".remove-rep input").last.check()
        self.page.get_by_role("button", name="Save corrections").click()
        self.assertEqual(len(self.state()["sessions"][0]["sets"][0]["reps"]), 1)
        self.assertAlmostEqual(self.state()["sessions"][0]["sets"][0]["reps"][0]["duration"], 1234.56789)

    def test_legacy_migration_preserves_customization_and_deletions(self):
        result = self.page.evaluate("""async ()=>{
          const {defaults,validate,migrate}=await import('./store.js');
          const old=defaults();delete old.catalogVersion;old.exercises=old.exercises.slice(0,4);
          old.exercises[0].name='Seated cable row';old.exercises[0].id='legacy-row';old.exercises[0].load=35;
          for(const e of old.exercises){delete e.group;delete e.sets;delete e.assisted;}
          delete old.settings.mode;delete old.settings.inactivity;delete old.settings.coachAutoLoad;
          const upgraded=migrate(validate(old));validate(upgraded);
          return {length:upgraded.exercises.length,legacy:upgraded.exercises[0],mode:upgraded.settings.mode};
        }""")
        self.assertEqual(result["length"], 29)
        self.assertEqual(result["legacy"]["id"], "legacy-row")
        self.assertEqual(result["legacy"]["load"], 35)
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Edit Chest Press", exact=True).click()
        self.page.get_by_role("button", name="Archive exercise", exact=True).click()
        self.page.get_by_role("button", name="Archive exercise", exact=True).click()
        self.state()
        self.page.reload()
        self.assertEqual(len(self.state()["exercises"]), 29)
        self.assertTrue(next(e for e in self.state()["exercises"] if e["name"] == "Chest Press")["archived"])

    def test_remaining_settings_and_history_controls(self):
        self.start(manual=True)
        self.manual_rep()
        self.finish()
        self.page.get_by_role("button", name="Close dialog").click()
        self.page.locator("#history-exercise").select_option(self.state()["sessions"][0]["exerciseId"])
        self.page.get_by_label("Date", exact=True).fill(self.state()["sessions"][0]["date"][:10])
        self.page.get_by_role("button", name="Clear filters", exact=True).click()
        self.navigate("Settings")
        for label in ["Mute all app audio", "Short tones", "Spoken cues", "App background focus tone",
                      "Workout start", "Set completion", "Rest completion", "Target milestone", "Coach messages"]:
            control = self.page.get_by_label(label, exact=True)
            control.set_checked(not control.is_checked())
        self.page.get_by_label("Rep input mode").select_option("manual")
        self.page.get_by_label("Finish set after inactivity", exact=False).fill("0")
        self.page.get_by_label("Volume", exact=True).press("Home")
        self.page.get_by_label("Training goals").fill("Train consistently.")
        self.assertEqual(self.state()["settings"]["mode"], "manual")
        self.assertEqual(self.state()["settings"]["inactivity"], 0)
        self.page.get_by_role("button", name="Request persistent storage").click()
        self.page.get_by_role("button", name="Install Gym Bro").click()
        self.page.get_by_role("button", name="Clear coach conversation").click()
        self.page.get_by_role("button", name="Clear conversation", exact=True).click()
        before = self.state()["exercises"]
        self.page.get_by_role("button", name="Clear workout history").click()
        self.page.get_by_role("button", name="Clear history", exact=True).click()
        self.assertEqual(self.state()["sessions"], [])
        self.assertEqual(self.state()["exercises"], before)
        self.page.get_by_role("button", name="Unmute audio", exact=True).click()
        self.page.get_by_role("button", name="Mute audio", exact=True).click()

    def test_model_removal_and_dictation_consent(self):
        self.mock_coach()
        self.navigate("Coach")
        self.page.evaluate("""() => {window.SpeechRecognition=class{constructor(){window.dictation=this;}start(){}abort(){}};}""")
        self.page.get_by_role("button", name="Dictate coach message").click()
        self.page.get_by_role("button", name="Enable dictation", exact=True).click()
        self.page.evaluate("dictation.onresult({results:[[{transcript:'Hold this load.'}]]})")
        expect(self.page.get_by_role("textbox", name="Message your coach")).to_have_value("Hold this load.")
        self.navigate("Settings")
        expect(self.page.get_by_role("button", name="Remove downloaded model")).to_have_count(0)

    def test_fast_extension_hold_slow_return_rebound_regression(self):
        result = self.page.evaluate("""async ()=>{
          const {RepDetector}=await import('./detector.js');
          const reps=[],d=new RepDetector(r=>reps.push(r));
          const values=[0,2.5,3,2,0,-2.5,-3,-1.5,0,.35,.5,0,...Array(12).fill(0),
            -.45,-.65,-.65,-.45,0,.4,.65,.65,.4,0,...Array(7).fill(0)];
          let atTop=0;
          values.forEach((x,i)=>{d.push({t:1000+i*80,x,y:0,z:0});if(i===23)atTop=reps.length;});
          return {atTop,reps};
        }""")
        self.assertEqual(result["atTop"], 0)
        self.assertEqual(len(result["reps"]), 1)

    def test_manual_and_advice_controls_fit_mobile(self):
        self.mock_coach()
        self.start(manual=True, target=1)
        self.manual_rep()
        self.page.get_by_role("button", name="Finish set", exact=False).click()
        expect(self.page.get_by_role("button", name="Accept", exact=True)).to_be_visible()
        expect(self.page.locator("#toast")).not_to_be_visible()
        self.page.get_by_role("button", name="Resume", exact=True).click()
        for width, height, top, bottom, side in PHONE_VIEWPORTS:
            self.phone_viewport(width, height, top, bottom, side)
            for name in ["UP", "Rest", "Finish set", "Finish workout", "Accept", "Decline", "Voice yes / no"]:
                box = self.page.get_by_role("button", name=name, exact=False).bounding_box()
                self.assertGreaterEqual(box["y"], top)
                self.assertGreaterEqual(box["x"], side)
                self.assertLessEqual(box["x"] + box["width"], width - side)
                self.assertLessEqual(box["y"] + box["height"], height - bottom, f"{name} at {width}x{height}")
                self.assertGreaterEqual(box["height"], 44)
            self.assertFalse(self.page.evaluate("document.documentElement.scrollWidth > innerWidth"))
            if width == 756:
                self.page.screenshot(path=str(ROOT / f"tests/live-advice-landscape-{self.browser_name}.png"))

    def test_question_queued_during_set_inference_is_answered(self):
        self.mock_coach()
        self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');
          LocalCoach.prototype.ask=async()=>({message:'Queued question answered.',suggestions:[]});
        }""")
        self.start(manual=True, target=1)
        self.manual_rep()
        self.page.evaluate("""()=>{
          document.querySelector('[data-action="finish-set"]').click();
          document.querySelector('[data-action="live-coach"]').click();
          document.querySelector('#live-coach-message').value='Review this set.';
          document.querySelector('#live-coach-form').requestSubmit();
        }""")
        wait_for_saved(self.page, "async()=> (await savedState()).conversation.some(m=>m.content==='Queued question answered.')")
        self.assertEqual(self.page.evaluate("setCalls.length"), 1)

    def test_accepted_next_load_does_not_rewrite_started_set(self):
        self.mock_coach()
        self.start(manual=True, target=1)
        self.manual_rep()
        self.page.get_by_role("button", name="Finish set", exact=False).click()
        expect(self.page.get_by_role("button", name="Accept", exact=True)).to_be_visible()
        self.page.get_by_role("button", name="Resume", exact=True).click()
        self.manual_rep()
        self.page.get_by_role("button", name="Accept", exact=True).click()
        self.assertEqual(self.state()["sessions"][0]["sets"][1]["load"], 27.2)
        self.assertEqual(self.state()["active"]["load"], 27.2)
        self.assertEqual(self.state()["active"]["nextLoad"], 34)
        self.finish()
        profile = next(e for e in self.state()["exercises"] if e["name"] == "Seated Row")
        self.assertEqual(profile["load"], 27.2)

    def test_mounting_motion_ignored_until_continuous_stillness(self):
        self.start(settled=False)
        self.page.evaluate("cycle(1000)")
        expect(self.page.locator("#rep-count")).to_have_text("0")
        expect(self.page.locator("#live-status")).to_contain_text("Hold the phone still")
        self.assertEqual(self.state()["active"]["elapsed"], 0)
        self.page.evaluate("""()=>{
          for(let t=2200;t<=2700;t+=100)emitMotion(t,0);
          emitMotion(2800,.3);
          for(let t=3000;t<=3900;t+=100)emitMotion(t,0);
        }""")
        self.assertTrue(self.state()["active"]["blocked"])
        self.page.evaluate("emitMotion(4000,0);cycle(5000)")
        expect(self.page.locator("#rep-count")).to_have_text("1")
        self.assertFalse(self.state()["active"]["blocked"])

    def test_stillness_gate_gravity_and_sample_gap(self):
        result = self.page.evaluate("""async()=>{
          const {RepDetector}=await import('./detector.js');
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
        }""")
        self.assertTrue(result["gravity"])
        self.assertEqual(result["filtered"], [0, 0, 0])
        self.assertFalse(result["before"])
        self.assertTrue(result["after"])
        self.assertFalse(result["moving"])
        self.assertTrue(result["settled"])

    def test_finish_difficulty_required_saved_and_in_coach_context(self):
        self.start(manual=True)
        self.manual_rep()
        self.page.get_by_role("button", name="Finish workout", exact=True).click()
        self.assertEqual(self.state()["active"]["phase"], "rest")
        self.page.locator("dialog").get_by_role("button", name="Finish workout", exact=True).click()
        self.assertIsNone(self.state()["sessions"][0]["completedAt"])
        self.page.get_by_label("How difficult was it?").select_option("10")
        self.page.locator("dialog").get_by_role("button", name="Finish workout", exact=True).click()
        expect(self.page.locator(".session-dialog")).to_contain_text("Difficulty: 10/10")
        result = self.page.evaluate("""async()=>{
          const data=(await savedState());
          const {validate}=await import('./store.js'),{context,promptContext}=await import('./coach.js');
          validate(data);const full=context(data),prompt=promptContext(data);
          let rejected=0;
          for(const value of [0,11,1.5,'hard']){
            const invalid=structuredClone(data);invalid.sessions[0].difficulty=value;
            try{validate(invalid)}catch{rejected++}
          }
          return {full,prompt,rejected};
        }""")
        self.assertEqual(result["full"]["history"][0]["difficulty"], 10)
        self.assertEqual(result["prompt"]["recentWork"][0]["difficulty"], 10)
        self.assertEqual(result["rejected"], 4)
        self.page.reload()
        self.assertEqual(self.state()["sessions"][0]["difficulty"], 10)
        self.navigate("History")
        self.page.locator(".session-row").click()
        expect(self.page.locator(".session-dialog")).to_contain_text("Difficulty: 10/10")

    def test_finish_dialog_actions_align_and_fit_mobile_safe_areas(self):
        self.start(manual=True)
        self.manual_rep()
        self.page.get_by_role("button", name="Finish workout", exact=True).click()
        form = self.page.locator("#finish-workout-form")
        for viewport in PHONE_VIEWPORTS:
            width, height, top, bottom, side = viewport
            self.phone_viewport(*viewport)
            form.locator(".dialog-actions").scroll_into_view_if_needed()
            cancel = form.get_by_role("button", name="Cancel", exact=True).bounding_box()
            finish = form.get_by_role("button", name="Finish workout", exact=True).bounding_box()
            discard = form.get_by_role("button", name="Discard workout", exact=True).bounding_box()
            actions = form.locator(".dialog-actions").bounding_box()
            self.assertAlmostEqual(cancel["y"], finish["y"], delta=1)
            self.assertAlmostEqual(cancel["width"], finish["width"], delta=1)
            self.assertAlmostEqual(cancel["height"], finish["height"], delta=1)
            self.assertAlmostEqual(discard["width"], actions["width"], delta=1)
            for box in [cancel, finish, discard]:
                self.assertGreaterEqual(box["height"], 44)
                self.assertGreaterEqual(box["x"], side)
                self.assertLessEqual(box["x"] + box["width"], width - side + 1)
                self.assertGreaterEqual(box["y"], top)
                self.assertLessEqual(box["y"] + box["height"], height - bottom + 1)
            self.assertTrue(self.page.locator("dialog").evaluate("d=>d.scrollWidth<=d.clientWidth"))
        self.phone_viewport(*PHONE_VIEWPORTS[0])
        self.page.locator("dialog").screenshot(path=str(ROOT / f"tests/finish-dialog-{self.browser_name}.png"))
        form.get_by_role("button", name="Cancel", exact=True).click()
        self.assertIsNotNone(self.state()["active"])
        self.finish()
        for viewport in PHONE_VIEWPORTS:
            width, height, top, bottom, side = viewport
            self.phone_viewport(*viewport)
            buttons = self.page.locator("dialog .next-exercise > .button")
            self.assertEqual(buttons.count(), 2)
            buttons.last.scroll_into_view_if_needed()
            first, last = [buttons.nth(i).bounding_box() for i in range(2)]
            self.assertAlmostEqual(first["x"], last["x"], delta=1)
            self.assertAlmostEqual(first["width"], last["width"], delta=1)
            for box in [first, last]:
                self.assertGreaterEqual(box["height"], 44)
                self.assertGreaterEqual(box["x"], side)
                self.assertLessEqual(box["x"] + box["width"], width - side + 1)
                self.assertGreaterEqual(box["y"], top)
                self.assertLessEqual(box["y"] + box["height"], height - bottom + 1)
            self.assertTrue(self.page.locator("dialog").evaluate("d=>d.scrollWidth<=d.clientWidth"))

    def test_pwa_update_refreshes_a_warm_stylesheet_cache(self):
        stage = {"version": 1}

        class Handler(SimpleHTTPRequestHandler):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=str(ROOT), **kwargs)

            def log_message(self, *args):
                pass

            def do_GET(self):
                path = self.path.split("?")[0]
                if path == "/":
                    content = b"<!doctype html><link rel='stylesheet' href='/styles.css'><body>Update test</body>"
                    kind, policy = "text/html", "no-cache"
                elif path == "/styles.css":
                    content = (ROOT / "styles.css").read_bytes() + f"\nbody{{--pwa-update-test:{stage['version']}}}".encode()
                    kind, policy = "text/css", "public, max-age=3600"
                elif path == "/sw.js":
                    content = re.sub(r'const CACHE = "[^"]+";', f'const CACHE = "gym-bro-shell-http-test-{stage["version"]}";', (ROOT / "sw.js").read_text()).encode()
                    kind, policy = "text/javascript", "no-cache"
                else:
                    return super().do_GET()
                self.send_response(200)
                self.send_header("Content-Type", kind)
                self.send_header("Cache-Control", policy)
                self.send_header("Content-Length", str(len(content)))
                self.end_headers()
                self.wfile.write(content)

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        page = self.context.new_page()
        try:
            page.goto(f"http://127.0.0.1:{server.server_port}")
            page.wait_for_function("getComputedStyle(document.body).getPropertyValue('--pwa-update-test').trim()==='1'")
            page.evaluate("async()=>{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;}")
            page.wait_for_function("navigator.serviceWorker.controller!==null")
            stage["version"] = 2
            page.evaluate("async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update();}")
            wait_for_saved(page, "async()=>!!(await navigator.serviceWorker.getRegistration()).waiting")
            page.evaluate("async()=>{const r=await navigator.serviceWorker.getRegistration();r.waiting.postMessage({kind:'activate-update'});}")
            wait_for_saved(page, """async()=>{
              const r=await navigator.serviceWorker.getRegistration();
              return r.active?.state==='activated'&&!r.waiting&&!(await caches.keys()).includes('gym-bro-shell-http-test-1');
            }""")
            page.reload()
            page.wait_for_function("getComputedStyle(document.body).getPropertyValue('--pwa-update-test').trim()==='2'", timeout=5000)
        finally:
            page.close()
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

    def test_mobile_editor_actions_and_long_dialog_titles_do_not_overflow(self):
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Edit Seated Row", exact=True).click()
        for viewport in PHONE_VIEWPORTS:
            self.phone_viewport(*viewport)
            self.page.locator("dialog .dialog-actions").scroll_into_view_if_needed()
            archive = self.page.get_by_role("button", name="Archive exercise", exact=True).bounding_box()
            save = self.page.get_by_role("button", name="Save exercise", exact=True).bounding_box()
            self.assertAlmostEqual(archive["x"], save["x"], delta=1)
            self.assertAlmostEqual(archive["width"], save["width"], delta=1)
            self.assertGreaterEqual(archive["height"], 44)
            self.assertGreaterEqual(save["height"], 44)
        name = "X" * 100
        self.page.get_by_label("Exercise name", exact=True).fill(name)
        self.page.get_by_role("button", name="Save exercise", exact=True).click()
        self.state()
        self.navigate("Overview")
        self.page.get_by_role("button", name="Start a workout", exact=True).click()
        self.page.get_by_role("button", name=f"Start {name}", exact=True).click()
        for viewport in PHONE_VIEWPORTS:
            width, height, top, bottom, side = viewport
            self.phone_viewport(*viewport)
            self.page.locator(".dialog-heading").scroll_into_view_if_needed()
            close = self.page.get_by_role("button", name="Close dialog", exact=True).bounding_box()
            self.assertGreaterEqual(close["width"], 44)
            self.assertGreaterEqual(close["x"], side)
            self.assertLessEqual(close["x"] + close["width"], width - side + 1)
            self.assertTrue(self.page.locator("dialog").evaluate("d=>d.scrollWidth<=d.clientWidth"))
        self.assertIsNone(self.state()["active"])

    def test_discard_current_and_saved_workout_preserves_library_and_history(self):
        self.start(manual=True)
        self.manual_rep()
        self.finish()
        earlier = self.state()["sessions"][0]
        library = self.state()["exercises"]
        self.page.get_by_role("button", name="Close dialog").click()
        self.navigate("Overview")
        self.start(manual=True)
        self.manual_rep()
        self.page.get_by_role("button", name="Finish workout", exact=True).click()
        self.page.get_by_role("button", name="Cancel", exact=True).click()
        self.assertEqual(len(self.state()["sessions"]), 2)
        self.page.get_by_role("button", name="Finish workout", exact=True).click()
        self.page.locator("dialog").get_by_role("button", name="Discard workout", exact=True).click()
        self.assertIsNone(self.state()["active"])
        self.assertEqual(self.state()["sessions"], [earlier])
        self.assertEqual(self.state()["exercises"], library)
        self.page.locator(".session-row").click()
        self.page.get_by_role("button", name="Discard workout", exact=True).click()
        self.page.get_by_role("button", name="Cancel", exact=True).click()
        self.assertEqual(self.state()["sessions"], [earlier])
        self.page.locator(".session-row").click()
        self.page.get_by_role("button", name="Discard workout", exact=True).click()
        self.page.get_by_role("button", name="Discard workout", exact=True).click()
        self.state()
        self.page.reload()
        self.assertEqual(self.state()["sessions"], [])
        self.assertEqual(self.state()["exercises"], library)

    def test_settings_autosave_without_blur_or_submit(self):
        expect(self.page.locator(".topbar")).not_to_contain_text("LOCAL-FIRST")
        self.navigate("Settings")
        expect(self.page.get_by_role("button", name="Save preferences")).to_have_count(0)
        volume = self.page.get_by_label("Volume", exact=True)
        volume.press("End")
        self.assertEqual(self.state()["settings"]["volume"], 1)
        self.page.get_by_label("Spoken cues", exact=True).uncheck()
        self.assertFalse(self.state()["settings"]["speech"])
        self.page.get_by_label("Rep input mode").select_option("manual")
        self.assertEqual(self.state()["settings"]["mode"], "manual")
        instructions = self.page.get_by_label("Global instructions", exact=True)
        instructions.fill("Keep advice brief.")
        expect(instructions).to_be_focused()
        self.assertEqual(self.state()["settings"]["instructions"], "Keep advice brief.")
        inactivity = self.page.get_by_label("Finish set after inactivity", exact=False)
        inactivity.fill("40")
        self.assertEqual(self.state()["settings"]["inactivity"], 3)
        inactivity.fill("")
        self.assertEqual(self.state()["settings"]["inactivity"], 3)
        inactivity.fill("2.5")
        self.assertEqual(self.state()["settings"]["inactivity"], 2.5)
        self.page.get_by_label("Mute all app audio", exact=True).check()
        expect(self.page.get_by_role("button", name="Unmute audio", exact=True)).to_be_visible()
        self.page.reload()
        self.navigate("Settings")
        expect(volume).to_have_value("1")
        expect(self.page.get_by_role("textbox", name="Global instructions", exact=True)).to_have_value("Keep advice brief.")
        self.assertEqual(self.state()["settings"]["inactivity"], 2.5)
        expect(self.page.locator("#main")).to_contain_text("Installation is optional, including for coaching.")

    def test_speech_uses_autosaved_volume_without_running_web_audio(self):
        self.page.evaluate("""()=>{
          window.spoken=[];
          Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{
            cancel(){},resume(){window.speechResumed=true;},
            speak(utterance){spoken.push({text:utterance.text,volume:utterance.volume});}
          }});
        }""")
        self.navigate("Settings")
        self.page.get_by_label("Volume", exact=True).press("End")
        self.page.get_by_label("Workout start", exact=True).uncheck()
        self.page.get_by_role("button", name="Enable & test audio").click()
        self.assertEqual(self.page.evaluate("spoken[0].volume"), 1)
        self.assertTrue(self.page.evaluate("speechResumed"))
        result = self.page.evaluate("""async()=>{
          const {AudioCues}=await import('./audio.js');
          const p=(await savedState()).settings;
          const audio=new AudioCues(p);
          audio.context={state:'suspended'};
          p.volume=.25;audio.cue('set','Quiet cue');
          p.volume=1;audio.cue('set','Loud cue');
          p.muted=true;audio.cue('set','Muted cue');
          p.muted=false;p.speech=false;audio.cue('set','Disabled speech');
          return spoken;
        }""")
        self.assertEqual([item["volume"] for item in result], [1, .25, 1])
        self.assertEqual([item["text"] for item in result], ["Ready when you are.", "Quiet cue", "Loud cue"])

    def test_finish_during_zero_target_rest_does_not_add_a_set(self):
        self.start(manual=True, rest=0)
        self.manual_rep()
        self.page.get_by_role("button", name="Rest", exact=True).click()
        self.page.wait_for_timeout(1100)
        self.assertEqual(self.state()["active"]["phase"], "rest")
        expect(self.page.locator("#rep-count")).to_have_text("0:01")
        active_time = self.state()["sessions"][0]["sets"][0]["duration"]
        self.finish()
        saved = self.state()["sessions"][0]
        self.assertEqual(len(saved["sets"]), 1)
        self.assertEqual(saved["sets"][0]["duration"], active_time)
        self.assertGreaterEqual(saved["sets"][0]["restTaken"], 1)

    def test_mobile_text_fields_do_not_trigger_small_font_zoom(self):
        def check_fields():
            fields = self.page.locator("#main input:not([type=checkbox]):not([type=range]):not([type=file]), #main textarea, #main select, dialog[open] input:not([type=checkbox]), dialog[open] textarea, dialog[open] select")
            self.assertGreater(fields.count(), 0)
            for field in fields.all():
                self.assertGreaterEqual(field.evaluate("(el)=>parseFloat(getComputedStyle(el).fontSize)"), 16)
                field.focus()
                self.assertFalse(self.page.evaluate("document.documentElement.scrollWidth > innerWidth"))
        self.navigate("Settings")
        check_fields()
        self.navigate("Coach")
        check_fields()
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Edit Seated Row", exact=True).click()
        check_fields()
        self.page.get_by_role("button", name="Close dialog").click()
        viewport = self.page.locator('meta[name="viewport"]').get_attribute("content")
        self.assertNotIn("user-scalable=no", viewport)
        self.assertNotIn("maximum-scale=1", viewport)

    def test_voice_selection_delayed_list_and_unavailable_fallback(self):
        self.page.add_init_script("""(()=>{
          window.browserVoices=[];window.spoken=[];
          window.testSpeech=new EventTarget();
          Object.assign(testSpeech,{getVoices:()=>browserVoices,cancel(){},resume(){},
            speak(u){spoken.push({voice:u.voice?.voiceURI || null,lang:u.lang || null});}});
          Object.defineProperty(window,'speechSynthesis',{value:testSpeech,configurable:true});
          window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
        })();""")
        self.page.reload()
        self.navigate("Settings")
        self.page.evaluate("""()=>{
          browserVoices=[{voiceURI:'enhanced-en',name:'Enhanced English',lang:'en-GB',localService:true}];
          testSpeech.dispatchEvent(new Event('voiceschanged'));
        }""")
        self.page.get_by_role("combobox", name="Spoken voice", exact=True).select_option("enhanced-en")
        self.assertEqual(self.state()["settings"]["spokenVoice"], "enhanced-en")
        self.assertFalse(self.state()["settings"]["voice"])
        self.page.get_by_role("button", name="Enable & test audio").click()
        self.assertEqual(self.page.evaluate("spoken[0]"), {"voice": "enhanced-en", "lang": "en-GB"})
        self.page.reload()
        self.navigate("Settings")
        expect(self.page.get_by_role("combobox", name="Spoken voice", exact=True)).to_have_value("enhanced-en")
        expect(self.page.get_by_role("combobox", name="Spoken voice", exact=True)).to_contain_text("Saved voice unavailable")
        self.page.get_by_role("button", name="Enable & test audio").click()
        self.assertIsNone(self.page.evaluate("spoken[0].voice"))
        self.page.get_by_role("combobox", name="Spoken voice", exact=True).select_option("")
        self.assertEqual(self.state()["settings"]["spokenVoice"], "")

    def test_smooth_return_finishes_without_a_strong_braking_lobe(self):
        result = self.page.evaluate("""async()=>{
          const {RepDetector}=await import('./detector.js');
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
        }""")
        for run in result:
            self.assertEqual(run["atTop"], 0)
            self.assertEqual(run["finished"], 1)
            self.assertEqual(len(run["reps"]), 1)
        self.start()
        self.page.evaluate("""()=>{
          const values=[0,1.4,2,1.4,0,-1.4,-2,-1.4,0,...Array(8).fill(0),
            -.4,-.55,-.55,-.4,-.25,-.12,0,.08,.12,.08,0,...Array(10).fill(0)];
          window.smoothCycle=base=>values.forEach((x,i)=>emitMotion(base+i*80,x));
          smoothCycle(1200);
        }""")
        expect(self.page.locator("#rep-count")).to_have_text("1")
        self.page.get_by_role("button", name="Finish set", exact=False).click()
        self.page.evaluate("settle(5000);smoothCycle(7000)")
        expect(self.page.locator("#rep-count")).to_have_text("1")
        self.assertEqual(self.state()["active"]["setIndex"], 1)

    def test_idle_bias_calibration_and_smooth_return_with_sensor_offset(self):
        result = self.page.evaluate("""async()=>{
          const {RepDetector}=await import('./detector.js');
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
        }""")
        for run in result:
            self.assertEqual(run["held"], 0)
            self.assertEqual(run["complete"], 1)
            self.assertEqual(run["afterGap"], 1)

    def test_gyro_tilt_ends_set_before_removal_can_count_reps(self):
        self.start()
        self.page.evaluate("cycle(1200)")
        self.page.evaluate("emitGyro(2500,250);emitGyro(2580,250)")
        state = self.state()
        self.assertEqual(state["active"]["phase"], "rest")
        self.assertTrue(state["active"]["orientationStop"])
        self.assertTrue(state["active"]["blocked"])
        self.assertEqual(len(state["sessions"][0]["sets"][0]["reps"]), 1)
        expect(self.page.locator("#live-status")).to_contain_text("Phone tilted")
        self.page.evaluate("emitGyro(2660,250);cycle(3000)")
        self.assertEqual(len(self.state()["sessions"][0]["sets"]), 1)
        self.assertEqual(len(self.state()["sessions"][0]["sets"][0]["reps"]), 1)
        expect(self.page.get_by_role("button", name="Finish workout", exact=True)).to_be_visible()
        self.finish()

    def test_fused_orientation_anchors_only_after_initial_stillness(self):
        self.start(settled=False)
        self.page.evaluate("emitPose(100,30);emitGyro(200,200)")
        self.assertEqual(self.state()["active"]["phase"], "tracking")
        self.assertEqual(self.state()["sessions"][0]["sets"], [])
        self.page.evaluate("""()=>{
          for(let t=1000;t<=2000;t+=100){emitPose(t,90);emitMotion(t,0);}
          cycle(2200);
        }""")
        expect(self.page.locator("#rep-count")).to_have_text("1")
        self.page.evaluate("emitPose(3500,65)")
        self.assertEqual(self.state()["active"]["phase"], "rest")
        self.assertTrue(self.state()["active"]["orientationStop"])
        self.page.evaluate("emitPose(3600,45);emitPose(3700,25)")
        self.assertEqual(len(self.state()["sessions"][0]["sets"]), 1)

    def test_every_new_auto_set_requires_stillness(self):
        self.start()
        self.page.evaluate("cycle(1200)")
        self.page.get_by_role("button", name="Finish set", exact=False).click()
        expect(self.page.locator("#live-status")).to_contain_text("Hold the phone still")
        self.page.evaluate("cycle(3000)")
        self.assertEqual(self.state()["active"]["setIndex"], 0)
        self.page.evaluate("settle(4500);cycle(6000)")
        self.assertEqual(self.state()["active"]["setIndex"], 1)
        expect(self.page.locator("#rep-count")).to_have_text("1")
        self.page.get_by_role("button", name="Rest", exact=True).click()
        self.page.get_by_role("button", name="Resume", exact=True).click()
        self.page.evaluate("cycle(8000)")
        self.assertTrue(self.state()["active"]["blocked"])
        self.assertEqual(self.state()["active"]["elapsed"], 0)
        expect(self.page.locator("#rep-count")).to_have_text("0")
        self.page.evaluate("settle(9500);cycle(11000)")
        expect(self.page.locator("#rep-count")).to_have_text("1")

    def test_sensitivity_slider_changes_weak_reps_but_preserves_guards(self):
        self.navigate("Settings")
        slider = self.page.get_by_role("slider", name="Rep sensitivity")
        slider.press("End")
        self.assertEqual(self.state()["settings"]["sensitivity"], 2)
        expect(self.page.locator("#sensitivity-value")).to_have_text("2.00x")
        slider.press("Home")
        self.state()
        self.page.reload()
        self.navigate("Settings")
        expect(slider).to_have_value("0.75")
        result = self.page.evaluate("""async()=>{
          const {RepDetector}=await import('./detector.js');
          const {validate,migrate}=await import('./store.js');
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
        }""")
        self.assertEqual(result["weak"], [0, 1, 1])
        self.assertEqual(result["rebound"], 1)
        self.assertEqual(result["noise"], 0)
        self.assertEqual(result["rejected"], 3)
        self.assertEqual(result["migrated"], 1.25)

    def test_coach_actions_answers_and_silent_mobile_layout(self):
        self.mock_coach()
        self.navigate("Coach")
        self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');
          LocalCoach.prototype.infer=async function(messages,schema){
            if(schema.properties.exerciseIndex)return {exerciseIndex:schema.properties.exerciseIndex.enum[0]};
            return Object.fromEntries(Object.entries(schema.properties).map(([key,p])=>[key,key==='extras'?[]:p.enum[0]]));
          };
        }""")
        expect(self.page.locator(".coach-welcome")).to_contain_text("Ready to help")
        for name, answer in [("Plan my session", "Proposed session"), ("Review my progress", "No completed sets"),
                             ("Review my last set", "Record a completed set"), ("What should I do next?", "Next:")]:
            self.page.get_by_role("button", name=name, exact=True).click()
            expect(self.page.locator(".messages")).to_contain_text(answer)
        self.assertIsNone(self.state()["active"])
        self.page.get_by_role("textbox", name="Message your coach").fill("What can I ask?")
        self.page.get_by_role("button", name="Send message").click()
        expect(self.page.locator(".messages")).to_contain_text("Recommendations never start")
        self.assertTrue(all(m["content"].strip() for m in self.state()["conversation"]))
        expect(self.page.locator("#toast")).not_to_be_visible()
        for width, height, top, bottom, side in PHONE_VIEWPORTS:
            self.phone_viewport(width, height, top, bottom, side)
            nav = self.page.locator(".mobile-nav").bounding_box()
            for control in [self.page.get_by_role("textbox", name="Message your coach"),
                            self.page.get_by_role("button", name="Send message")]:
                box = control.bounding_box()
                self.assertGreaterEqual(box["y"], top)
                self.assertLessEqual(box["y"] + box["height"], nav["y"])
                self.assertGreaterEqual(box["x"], side)
                self.assertLessEqual(box["x"] + box["width"], width - side)
                self.assertGreaterEqual(box["height"], 44)
        silent = self.page.evaluate("""async()=>{
          const context=new AudioContext();const gain=context.destination.gain.value;
          await context.close();return gain;
        }""")
        self.assertEqual(silent, 0)

    def test_next_exercise_after_finish_plan_accept_and_alternative(self):
        self.mock_coach()
        self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');
          LocalCoach.prototype.ask=async(message,d)=>({message:'Your proposed session.',suggestions:[{type:'plan',
            items:['Seated Row','Lat Pulldown'].map(name=>({exerciseId:d.exercises.find(e=>e.name===name).id,
              sets:4,target:8,load:40.8,rest:90}))}]});
          LocalCoach.prototype.infer=async(messages,schema)=>({exerciseIndex:schema.properties.exerciseIndex.enum[0]});
        }""")
        self.navigate("Coach")
        self.page.get_by_role("button", name="Plan my session", exact=True).click()
        self.page.get_by_role("button", name="Accept suggestion").click()
        self.page.get_by_role("button", name="Accept plan", exact=True).click()
        self.start(manual=True)
        self.page.get_by_role("button", name="UP", exact=True).click()
        self.page.get_by_role("button", name="DOWN", exact=True).click()
        self.finish()
        expect(self.page.locator("dialog .next-exercise")).to_contain_text("Next in your accepted plan")
        self.assertEqual(self.state()["sessions"][0]["nextExercise"]["status"], "ready")
        self.assertIsNone(self.state()["active"])
        self.page.get_by_role("button", name="Set up Lat Pulldown", exact=True).click()
        expect(self.page.get_by_label("Starting load (kg)", exact=True)).to_have_value("40.8")
        expect(self.page.get_by_label("Target reps", exact=True)).to_have_value("8")
        self.assertEqual(self.state()["sessions"][0]["nextExercise"]["response"], "accepted")
        self.assertIsNone(self.state()["active"])
        self.page.get_by_role("button", name="Close dialog").click()
        self.page.reload()
        self.navigate("History")
        self.page.locator('[data-action="session"]').first.click()
        expect(self.page.locator("dialog .next-exercise")).to_contain_text("You accepted")
        self.page.get_by_role("button", name="Choose another exercise").click()
        self.assertEqual(self.state()["sessions"][0]["nextExercise"]["response"], "declined")
        self.assertIsNone(self.state()["active"])

    def test_accepted_plan_keeps_last_item_and_finishes_explicitly(self):
        self.mock_coach()
        self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');
          LocalCoach.prototype.ask=async(message,d)=>({message:'One planned exercise.',suggestions:[{type:'plan',
            items:[{exerciseId:d.exercises.find(e=>e.name==='Seated Row').id,sets:3,target:8,load:30,rest:45}]}]});
        }""")
        self.navigate("Coach")
        self.page.get_by_role("button", name="Plan my session", exact=True).click()
        self.page.get_by_role("button", name="Accept suggestion").click()
        self.page.get_by_role("button", name="Accept plan", exact=True).click()
        accepted = self.state()
        self.start(manual=True)
        active = self.state()
        self.assertEqual(len(active["plan"]), 1)
        self.assertEqual(active["plan"][0]["state"], "active")
        self.assertEqual(active["sessions"][0]["planId"], accepted["planSession"]["id"])
        self.assertEqual(active["sessions"][0]["planItemId"], accepted["plan"][0]["id"])
        self.page.get_by_role("button", name="UP", exact=True).click()
        self.page.get_by_role("button", name="DOWN", exact=True).click()
        self.state()
        self.page.reload()
        self.assertEqual(self.state()["plan"][0]["state"], "active")
        self.finish()
        expect(self.page.locator("dialog .next-exercise")).to_contain_text("No eligible next exercise")
        self.assertEqual(self.state()["plan"][0]["state"], "completed")
        self.navigate("Overview")
        self.page.reload()
        self.assertEqual(self.state()["planSession"]["id"], accepted["planSession"]["id"])
        expect(self.page.locator(".plan-panel")).to_contain_text("1/1 DONE")
        self.page.get_by_role("button", name="Finish session plan", exact=True).click()
        self.page.get_by_role("button", name="Cancel", exact=True).click()
        self.assertIsNone(self.state()["planSession"]["completedAt"])
        self.page.get_by_role("button", name="Finish session plan", exact=True).click()
        self.page.get_by_role("button", name="Finish plan", exact=True).click()
        expect(self.page.locator(".plan-panel")).to_contain_text("Session plan complete")
        self.page.reload()
        self.assertIsNotNone(self.state()["planSession"]["completedAt"])
        result = self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');return new LocalCoach().nextExercise(await savedState());
        }""")
        self.assertEqual(result["suggestions"], [])
        self.assertEqual(len(self.state()["sessions"]), 1)

    def test_plan_discard_restores_pending_and_completion_skips_remaining(self):
        self.mock_coach()
        self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');
          LocalCoach.prototype.ask=async(message,d)=>({message:'Two planned exercises.',suggestions:[{type:'plan',
            items:['Seated Row','Lat Pulldown'].map(name=>({exerciseId:d.exercises.find(e=>e.name===name).id,sets:3,target:8,load:30,rest:45}))}]});
        }""")
        self.navigate("Coach")
        self.page.get_by_role("button", name="Plan my session", exact=True).click()
        self.page.get_by_role("button", name="Accept suggestion").click()
        self.page.get_by_role("button", name="Accept plan", exact=True).click()
        self.start(manual=True)
        self.page.get_by_role("button", name="Finish workout", exact=True).click()
        self.page.get_by_role("button", name="Discard workout", exact=True).click()
        self.assertEqual(self.state()["plan"][0]["state"], "pending")
        self.assertEqual(self.state()["sessions"], [])
        self.navigate("Overview")
        self.page.get_by_role("button", name="Finish session plan", exact=True).click()
        self.page.get_by_role("button", name="Finish plan", exact=True).click()
        self.assertEqual([i["state"] for i in self.state()["plan"]], ["skipped", "skipped"])
        self.assertIsNone(self.state()["active"])
        self.navigate("Settings")
        self.page.get_by_role("button", name="Clear workout history").click()
        self.page.get_by_role("button", name="Clear history", exact=True).click()
        self.assertIsNone(self.state()["planSession"])

    def test_plan_backup_identity_and_reference_remapping(self):
        result = self.page.evaluate("""async()=>{
          const {defaults,migrate,validate,merge}=await import('./store.js');
          const incoming=defaults(),e=incoming.exercises[0];
          e.name='Different machine';
          incoming.plan=[{id:'planned-item',state:'pending',exerciseId:e.id,sets:3,target:8,load:30,rest:45}];
          incoming.planSession={id:'accepted-plan',completedAt:null};
          const first=merge(defaults(),incoming),twice=merge(first,incoming);
          const different=structuredClone(incoming);different.planSession.id='another-plan';
          const preserved=merge(twice,different);
          let rejected=0;
          for(const mutate of [d=>d.plan[0].state='invented',d=>d.planSession.completedAt='not-a-date']){
            const invalid=structuredClone(first);mutate(invalid);try{validate(invalid)}catch{rejected++}
          }
          return {first,twice,preserved,rejected,legacy:migrate(validate({...defaults(),plan:[{exerciseId:e.id,sets:3,target:8,load:30,rest:45}]}))};
        }""")
        self.assertEqual(result["first"]["planSession"]["id"], "accepted-plan")
        self.assertEqual(result["twice"]["plan"], result["first"]["plan"])
        self.assertEqual(result["preserved"]["planSession"]["id"], "accepted-plan")
        planned_id = result["first"]["plan"][0]["exerciseId"]
        self.assertEqual(next(e["name"] for e in result["first"]["exercises"] if e["id"] == planned_id), "Different machine")
        self.assertEqual(result["legacy"]["plan"][0]["state"], "pending")
        self.assertEqual(result["rejected"], 2)

    def test_proposed_plan_and_decisions_survive_reload_and_other_questions(self):
        self.mock_coach()
        self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');
          LocalCoach.prototype.ask=async(message,d)=>({message:'Saved proposed session.',suggestions:[{type:'plan',
            items:[{exerciseId:d.exercises.find(e=>e.name==='Seated Row').id,sets:3,target:8,load:30,rest:45}]}]});
        }""")
        self.navigate("Coach")
        self.page.get_by_role("button", name="Plan my session", exact=True).click()
        proposal = next(p for m in self.state()["conversation"] for p in m.get("suggestions", []))
        self.page.reload()
        self.navigate("Coach")
        expect(self.page.get_by_role("button", name="Accept suggestion", exact=True)).to_be_visible()
        self.page.get_by_role("button", name="Review my progress", exact=True).click()
        expect(self.page.locator(".messages")).to_contain_text("No completed sets")
        expect(self.page.get_by_role("button", name="Accept suggestion", exact=True)).to_be_visible()
        self.page.get_by_role("button", name="Accept suggestion", exact=True).click()
        self.page.get_by_role("button", name="Cancel", exact=True).click()
        self.assertEqual(next(p for m in self.state()["conversation"] for p in m.get("suggestions", []))["state"], "pending")
        self.page.get_by_role("button", name="Accept suggestion", exact=True).click()
        self.page.get_by_role("button", name="Accept plan", exact=True).click()
        accepted = self.state()
        self.assertEqual(accepted["planSession"]["proposalId"], proposal["id"])
        self.assertEqual(next(p for m in accepted["conversation"] for p in m.get("suggestions", []))["state"], "accepted")
        self.page.reload()
        self.mock_coach()
        self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');
          LocalCoach.prototype.ask=async(message,d)=>({message:'Another possible session.',suggestions:[{type:'plan',
            items:[{exerciseId:d.exercises.find(e=>e.name==='Lat Pulldown').id,sets:3,target:8,load:30,rest:45}]}]});
        }""")
        self.navigate("Coach")
        self.page.get_by_role("button", name="Plan my session", exact=True).click()
        self.page.get_by_role("button", name="Decline suggestion", exact=True).click()
        decided = self.state()
        self.assertEqual([p["state"] for m in decided["conversation"] for p in m.get("suggestions", [])], ["accepted", "denied"])
        self.assertEqual(decided["planSession"]["id"], accepted["planSession"]["id"])
        self.assertTrue(all(p["userResponse"] and p["decidedAt"] for m in decided["conversation"] for p in m.get("suggestions", [])))
        self.page.reload()
        self.navigate("Coach")
        expect(self.page.locator(".messages")).to_contain_text("Declined proposed session")
        expect(self.page.get_by_role("button", name="Accept suggestion", exact=True)).not_to_be_visible()
        self.navigate("Settings")
        self.page.get_by_role("button", name="Clear coach conversation").click()
        self.page.get_by_role("button", name="Clear conversation", exact=True).click()
        self.assertEqual(self.state()["conversation"], [])
        self.assertEqual(self.state()["planSession"]["id"], accepted["planSession"]["id"])

    def test_saved_proposal_import_remaps_conflicts_and_keeps_latest_decision(self):
        result = self.page.evaluate("""async()=>{
          const {defaults,makeSet,merge,validate}=await import('./store.js');
          const current=defaults(),e=current.exercises[0],date='2026-12-19T10:00:00.000Z';
          const set=makeSet({target:1,load:e.load,rest:60});
          Object.assign(set,{finished:true,duration:1000,reps:[{id:'rep',at:1000,duration:1000,source:'manual',load:e.load,positions:[]}]});
          current.sessions=[{id:'record',exerciseId:e.id,date,completedAt:date,sets:[set]}];
          current.conversation=[{role:'assistant',date,content:'Proposed plan.',suggestions:[{id:'proposal',type:'plan',state:'pending',
            sourceSessionId:'record',items:[{exerciseId:e.id,sets:3,target:8,load:30,rest:45}]}]}];
          const incoming=structuredClone(current);incoming.exercises[0].name='Different machine';
          Object.assign(incoming.conversation[0].suggestions[0],{state:'accepted',decidedAt:date,userResponse:'Accepted plan.'});
          incoming.conversation.push({role:'user',date,content:'Accepted plan.'});
          incoming.plan=[{id:'planned-item',state:'pending',exerciseId:e.id,sets:3,target:8,load:30,rest:45}];
          incoming.planSession={id:'accepted-plan',proposalId:'proposal',completedAt:null};
          const first=merge(current,incoming),twice=merge(first,incoming);
          const older=structuredClone(incoming);Object.assign(older.conversation[0].suggestions[0],{state:'denied',decidedAt:'2026-12-18T10:00:00.000Z',userResponse:'Declined earlier.'});
          const preserved=merge(twice,older);
          let rejected=0;
          for(const mutate of [d=>d.conversation[0].suggestions[0].items[0].exerciseId='missing',
            d=>d.conversation[0].suggestions[0].state='invented',
            d=>d.conversation.push(structuredClone(d.conversation[0]))]){
            const invalid=structuredClone(current);mutate(invalid);try{validate(invalid)}catch{rejected++}
          }
          return {first,twice,preserved,rejected};
        }""")
        self.assertEqual(result["first"], result["twice"])
        self.assertEqual(len(result["first"]["sessions"]), 2)
        proposals = result["first"]["conversation"][0]["suggestions"]
        self.assertEqual([p["state"] for p in proposals], ["pending", "accepted"])
        self.assertNotEqual(proposals[0]["id"], proposals[1]["id"])
        self.assertEqual(result["first"]["planSession"]["proposalId"], proposals[1]["id"])
        source = next(s for s in result["first"]["sessions"] if s["id"] == proposals[1]["sourceSessionId"])
        self.assertEqual(source["exerciseId"], proposals[1]["items"][0]["exerciseId"])
        self.assertEqual(result["preserved"]["conversation"][0]["suggestions"][1]["state"], "accepted")
        self.assertEqual(result["rejected"], 3)

    def test_chat_declined_load_is_respected_in_set_review(self):
        result = self.page.evaluate("""async()=>{
          const {defaults,makeSet}=await import('./store.js'),{LocalCoach}=await import('./coach.js');
          const data=defaults(),e=data.exercises[0],date=new Date().toISOString();
          data.sessions=Array.from({length:2},(_,i)=>{
            const set=makeSet({target:1,load:e.load,rest:60});Object.assign(set,{finished:true,duration:1000,
              reps:[{id:'rep-'+i,at:1000,duration:1000,source:'manual',load:e.load,positions:[]}]});
            return {id:'workout-'+i,exerciseId:e.id,date,completedAt:date,sets:[set]};
          });
          data.conversation=[{role:'assistant',content:'Consider a load change.',date,suggestions:[{id:'decision',type:'load',
            exerciseId:e.id,value:Math.round((e.load+e.increment)*100)/100,reason:'Targets reached.',state:'denied',userResponse:'No, keep this load.',decidedAt:date}]}];
          const c=new LocalCoach();c.engine={};c.infer=async(m,s)=>({action:s.properties.action.enum.includes('increase')?'increase':'hold',
            reason:s.properties.reason.enum.includes('recent_decline')?'recent_decline':s.properties.reason.enum[0]});
          return {output:await c.afterSet(data,data.sessions[1].id,data.sessions[1].sets[0].id),load:e.load};
        }""")
        self.assertEqual(result["output"]["action"], "hold")
        self.assertEqual(result["output"]["suggestions"][0]["value"], result["load"])
        self.assertIn("declined", result["output"]["message"])

    def test_saved_next_step_is_reused_and_decisions_are_not_duplicated(self):
        self.mock_coach()
        self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');window.nextCalls=0;
          LocalCoach.prototype.infer=async(messages,schema)=>{nextCalls++;return {exerciseIndex:schema.properties.exerciseIndex.enum[0]};};
        }""")
        self.start(manual=True)
        self.manual_rep()
        self.finish()
        source = self.state()["sessions"][0]
        expected = source["nextExercise"]["message"]
        name = next(e["name"] for e in self.state()["exercises"] if e["id"] == source["nextExercise"]["exerciseId"])
        self.navigate("Coach")
        self.page.get_by_role("button", name="What should I do next?", exact=True).click()
        expect(self.page.locator(".messages .assistant").last).to_contain_text(expected)
        self.assertEqual(self.page.evaluate("nextCalls"), 1)
        self.assertEqual(self.page.locator(".coach-content .suggestion").count(), 1)
        self.page.get_by_role("button", name=f"Set up {name}", exact=True).click()
        accepted = self.state()
        self.assertEqual([p["state"] for m in accepted["conversation"] for p in m.get("suggestions", [])], ["accepted"])
        self.assertEqual(accepted["sessions"][0]["nextExercise"]["response"], "accepted")
        self.assertIsNone(accepted["active"])
        self.page.get_by_role("button", name="Close dialog", exact=True).click()
        self.page.get_by_role("button", name="Choose another exercise", exact=True).click()
        denied = self.state()
        self.assertEqual([p["state"] for m in denied["conversation"] for p in m.get("suggestions", [])], ["accepted", "denied"])
        self.page.get_by_role("button", name="Close dialog", exact=True).click()
        self.page.get_by_role("button", name="What should I do next?", exact=True).click()
        wait_for_saved(self.page, "async()=> (await savedState()).sessions[0].nextExercise.response === undefined")
        self.assertNotEqual(self.state()["sessions"][0]["nextExercise"]["exerciseId"], source["nextExercise"]["exerciseId"])
        self.assertEqual(self.page.evaluate("nextCalls"), 2)
        changed = self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js'),data=await savedState(),source=data.sessions[0];
          const e=data.exercises.find(e=>e.id===source.nextExercise.exerciseId);e.load+=1;
          let calls=0;const c=new LocalCoach();c.engine={};c.infer=async(m,s)=>{calls++;return {exerciseIndex:s.properties.exerciseIndex.enum[0]};};
          const output=await c.nextExercise(data);return {output,calls,expected:e.load};
        }""")
        self.assertEqual(changed["calls"], 1)
        self.assertEqual(changed["output"]["setup"]["load"], changed["expected"])

    def test_next_exercise_filters_and_saved_data_fallback(self):
        result = self.page.evaluate("""async()=>{
          const {LocalCoach,nextExerciseOptions}=await import('./coach.js'),{defaults,uid,validate}=await import('./store.js');
          const d=defaults();d.exercises=d.exercises.filter(e=>['Chest Press','Lat Pulldown','Leg Press'].includes(e.name));
          const [chest,lat,leg]=d.exercises;
          const make=(e,when)=>({id:uid(),exerciseId:e.id,date:when,completedAt:when,sets:[],difficulty:9});
          const today=new Date().toISOString(),yesterday=new Date(Date.now()-86400000).toISOString();
          d.sessions=[make(chest,today),make(lat,yesterday)];
          d.plan=[chest,lat,leg].map(e=>({exerciseId:e.id,sets:3,target:8,load:20,rest:90}));
          const c=new LocalCoach();let calls=0;
          c.infer=async(messages,schema)=>{calls++;return {exerciseIndex:schema.properties.exerciseIndex.enum[0]}};
          const next=await c.nextExercise(d,d.sessions[0].id);
          d.sessions[0].nextExercise={status:'ready',message:next.message,exerciseId:lat.id,response:'declined'};
          const afterDecline=nextExerciseOptions(d).candidates.map(i=>d.exercises[i].id);
          d.sessions.push(make(lat,today),make(leg,today));
          const finished=await c.nextExercise(d,d.sessions[0].id);
          let rejected=false;
          d.sessions[0].nextExercise.response='maybe';
          try{validate(d)}catch{rejected=true}
          return {next,afterDecline,finished,calls,rejected,lat:lat.id,leg:leg.id};
        }""")
        self.assertEqual(result["next"]["suggestions"][0]["exerciseId"], result["lat"])
        self.assertIn("3 sets × 8 reps, 20 kg", result["next"]["message"])
        self.assertIn("9/10", result["next"]["message"])
        self.assertEqual(result["afterDecline"], [result["leg"]])
        self.assertEqual(result["finished"]["suggestions"], [])
        self.assertEqual(result["calls"], 0)
        self.assertTrue(result["rejected"])
        self.start(manual=True)
        self.manual_rep()
        self.finish()
        expect(self.page.locator("dialog .next-exercise")).to_contain_text("Saved-data suggestion")
        self.assertEqual(self.state()["sessions"][0]["nextExercise"]["status"], "unavailable")
        self.assertTrue(self.state()["sessions"][0]["nextExercise"]["exerciseId"])

    def test_live_coach_reply_and_empty_response_retry(self):
        retry = self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js'),{defaults}=await import('./store.js');
          const c=new LocalCoach();let calls=0;
          c.engine={chat:{completions:{create:async()=>({choices:[{finish_reason:'stop',
            message:{content:JSON.stringify(++calls===1?{message:''}:{intent:'help'})}}]})}}};
          const answer=await c.ask('What can we work on?',defaults());
          return {answer,calls};
        }""")
        self.assertEqual(retry["calls"], 2)
        self.assertTrue(retry["answer"]["message"].strip())
        self.mock_coach()
        self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');
          LocalCoach.prototype.ask=async()=>({message:'Assistance makes this exercise easier.',suggestions:[]});
        }""")
        self.navigate("Overview")
        self.start()
        self.page.get_by_role("button", name="Ask coach", exact=False).click()
        self.page.get_by_label("Message", exact=True).fill("Explain assistance")
        self.page.locator("dialog").get_by_role("button", name="Ask coach", exact=True).click()
        expect(self.page.locator("#live-coach-reply")).to_have_text("Assistance makes this exercise easier.")
        expect(self.page.locator("dialog")).to_be_visible()
        self.page.evaluate("cycle(1200)")
        expect(self.page.locator("#rep-count")).to_have_text("1")
        self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');LocalCoach.prototype.ask=async()=>null;
        }""")
        self.page.get_by_label("Message", exact=True).fill("Review my last set")
        self.page.locator("dialog").get_by_role("button", name="Ask coach", exact=True).click()
        expect(self.page.locator("#live-coach-reply")).to_contain_text("Workout context changed")
        self.page.get_by_role("button", name="Close dialog").click()
        self.finish()
        self.page.get_by_role("button", name="Close dialog").click()
        self.navigate("Coach")
        self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');
          LocalCoach.prototype.ask=async()=>{throw new Error('')};
        }""")
        self.page.get_by_role("textbox", name="Message your coach").fill("Explain assistance")
        self.page.get_by_role("button", name="Send message").click()
        expect(self.page.locator("#toast")).to_contain_text("Try a suggested question")
        expect(self.page.locator("#toast")).to_be_visible()

    def test_rotation_noise_does_not_erase_armed_reps(self):
        for fused in [True, False]:
            self.start()
            self.page.evaluate("""fused=>{
              if(fused)emitPose(1100,90);
              const values=[0,1.4,2,1.4,0,-1.4,-2,-1.4,0,1.4,2,1.4,0,0];
              for(const base of [1200,3000])values.forEach((x,i)=>{
                const t=base+i*80;
                if(fused)emitPose(t,90+(i%2?.48:0));
                emitGyro(t,i%2?6:-6,x);
              });
            }""", fused)
            expect(self.page.locator("#live-status")).to_contain_text("Motion connected")
            expect(self.page.locator("#rep-count")).to_have_text("2")
            self.assertEqual(self.state()["active"]["phase"], "tracking")
            if fused:
                self.page.evaluate("""()=>{
                  for(let t=4200;t<=6800;t+=100){emitPose(t,90);emitGyro(t,6,0)}
                }""")
                self.assertEqual(self.state()["active"]["phase"], "tracking")
                self.page.evaluate("emitPose(7000,65)")
            else:
                self.page.evaluate("emitGyro(7000,200,12);emitGyro(7080,200,12)")
            self.assertEqual(self.state()["active"]["phase"], "rest")
            self.assertEqual(len(self.state()["sessions"][-1]["sets"][0]["reps"]), 2)
            self.finish()
            self.page.get_by_role("button", name="Close dialog").click()
            self.navigate("Overview")

    def test_settling_tolerates_rotation_noise_but_not_placement(self):
        self.navigate("Settings")
        self.page.get_by_role("slider", name="Rep sensitivity").press("End")
        self.navigate("Overview")
        for fused in [True, False]:
            self.start(settled=False)
            self.page.evaluate("emitGyro(1000,40,0);emitGyro(1080,40,0)")
            self.assertTrue(self.state()["active"]["blocked"])
            self.page.evaluate("""fused=>{
              for(let i=0;i<18;i++){
                const t=2000+i*80;
                if(fused)emitPose(t,90+(i%2?.48:0));
                emitGyro(t,fused?6:i%2?6:-6,0);
              }
            }""", fused)
            self.assertFalse(self.state()["active"]["blocked"])
            expect(self.page.locator("#rep-count")).to_have_text("0")
            self.page.evaluate("cycle(3800)")
            expect(self.page.locator("#rep-count")).to_have_text("1")
            self.finish()
            self.page.get_by_role("button", name="Close dialog").click()
            self.navigate("Overview")

    def test_conflicting_imports_are_idempotent_and_remap_references(self):
        result = self.page.evaluate("""async()=>{
          const {defaults,migrate,merge,uid}=await import('./store.js');
          const original=defaults(),e=original.exercises[0];
          original.sessions=[{id:uid(),exerciseId:e.id,date:'2026-12-18T23:30:00.000Z',completedAt:'2026-12-18T23:35:00.000Z',
            sets:[{id:uid(),target:10,load:e.load,rest:60,duration:1000,finished:true,
              reps:[{id:uid(),at:1000,duration:1000,source:'manual'}],
              coach:{status:'ready',message:'Hold.',suggestions:[{id:uid(),type:'load',exerciseId:e.id,value:e.load,reason:'Recorded.',state:'pending'}]}}],
            nextExercise:{status:'ready',message:'Next.',exerciseId:e.id}}];
          original.plan=[{exerciseId:e.id,sets:3,target:10,load:e.load,rest:60}];
          migrate(original);
          const changed=structuredClone(original);changed.exercises[0].name='Changed press';
          const once=merge(original,changed),twice=merge(once,changed);
          const last=twice.sessions.at(-1);
          return {first:[once.exercises.length,once.sessions.length,once.plan.length],second:[twice.exercises.length,twice.sessions.length,twice.plan.length],
            exerciseId:last.exerciseId,nextId:last.nextExercise.exerciseId,adviceId:last.sets[0].coach.suggestions[0].exerciseId,
            repsUnique:new Set(twice.sessions.flatMap(s=>s.sets.flatMap(set=>set.reps.map(r=>r.id)))).size};
        }""")
        self.assertEqual(result["first"], result["second"])
        self.assertEqual(result["exerciseId"], result["nextId"])
        self.assertEqual(result["exerciseId"], result["adviceId"])
        self.assertEqual(result["repsUnique"], 2)

    def test_machine_positions_and_load_are_snapshotted_between_reps(self):
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Edit Seated Row", exact=True).click()
        self.page.get_by_text("Advanced settings", exact=True).click()
        for _ in range(3):
            self.page.get_by_role("button", name="Add position setting", exact=False).click()
        rows = self.page.locator("[data-position-id]")
        for i, label in enumerate(["Seat", "Backrest", "Pad", "Handle"]):
            rows.nth(i).get_by_label("Setting name", exact=True).fill(label)
            rows.nth(i).get_by_label("Position", exact=True).fill(str(i + 1))
        self.page.get_by_label("Machine notes", exact=True).fill("Private machine reminder")
        self.page.get_by_role("button", name="Save exercise", exact=True).click()
        self.navigate("Overview")
        self.start(manual=True)
        self.page.get_by_role("button", name="UP", exact=True).click()
        expect(self.page.get_by_role("button", name="Increase load", exact=True)).to_be_disabled()
        self.page.get_by_role("button", name="Increase load", exact=True).dispatch_event("click")
        self.assertEqual(self.state()["active"]["load"], 27.2)
        self.page.get_by_role("button", name="DOWN", exact=True).click()
        self.page.get_by_role("button", name="Increase load", exact=True).click()
        self.page.locator("[data-action='live-positions']").click()
        self.page.get_by_label("Seat position", exact=True).fill("6")
        self.page.get_by_role("button", name="Apply positions", exact=True).click()
        self.manual_rep()
        self.finish()
        s = self.state()["sessions"][0]
        reps = [r for set_ in s["sets"] for r in set_["reps"]]
        self.assertEqual([set_["load"] for set_ in s["sets"]], [27.2, 34])
        self.assertEqual([len(set_["reps"]) for set_ in s["sets"]], [1, 1])
        self.assertTrue(all("load" not in r for r in reps))
        self.assertEqual([r["positions"][0]["value"] for r in reps], ["1", "6"])
        self.assertEqual(len(reps[0]["positions"]), 4)
        self.assertNotIn("Private machine reminder", json.dumps(s))
        expect(self.page.locator(".session-dialog")).to_contain_text("Seat: 1")
        expect(self.page.locator(".session-dialog")).to_contain_text("Seat: 6")
        self.page.screenshot(path=str(ROOT / f"tests/positions-history-{self.browser_name}.png"))

    def test_automatic_adjustment_blocked_during_a_cycle(self):
        self.start()
        self.page.evaluate("emitMotion(1100,2)")
        expect(self.page.get_by_role("button", name="Increase load", exact=True)).to_be_disabled()
        expect(self.page.locator("[data-action='live-positions']")).to_be_disabled()
        self.page.get_by_role("button", name="Increase load", exact=True).dispatch_event("click")
        self.assertEqual(self.state()["active"]["load"], 27.2)
        self.page.evaluate("cycle(1300)")
        expect(self.page.locator("#rep-count")).to_have_text("1")
        expect(self.page.get_by_role("button", name="Increase load", exact=True)).to_be_enabled()
        self.page.get_by_role("button", name="Increase load", exact=True).click()
        self.assertEqual(self.state()["sessions"][0]["sets"][0]["load"], 27.2)
        self.assertTrue(self.state()["active"]["blocked"])
        self.assertEqual(self.state()["active"]["setIndex"], 1)

    def test_zero_rep_sets_never_enter_saved_history(self):
        self.start(manual=True)
        self.assertEqual(self.state()["sessions"][0]["sets"], [])
        self.page.get_by_role("button", name="Rest", exact=True).click()
        self.page.get_by_role("button", name="Resume", exact=True).click()
        self.manual_rep()
        self.page.get_by_role("button", name="Rest", exact=True).click()
        self.page.get_by_role("button", name="Resume", exact=True).click()
        self.finish()
        saved = self.state()
        self.assertEqual(len(saved["sessions"][0]["sets"]), 1)
        self.assertEqual(len(saved["sessions"][0]["sets"][0]["reps"]), 1)
        self.assertNotIn("effort", saved["sessions"][0]["sets"][0])
        self.page.get_by_role("button", name="Close dialog", exact=True).click()
        self.navigate("Overview")
        self.start(manual=True)
        self.page.get_by_role("button", name="Finish workout", exact=True).click()
        self.page.get_by_label("How difficult was it?").select_option("3")
        self.page.locator("dialog").get_by_role("button", name="Finish workout", exact=True).click()
        self.assertEqual(len(self.state()["sessions"]), 1)

    def test_optional_effort_and_mandatory_exercise_difficulty(self):
        self.start(manual=True)
        self.manual_rep()
        self.page.get_by_role("button", name="Rest", exact=True).click()
        self.page.get_by_role("button", name="Set effort (optional)", exact=True).click()
        self.page.get_by_label("Set effort (optional)").select_option("7")
        self.page.get_by_role("button", name="Save effort", exact=True).click()
        self.finish()
        self.assertEqual(self.state()["sessions"][0]["sets"][0]["effort"], 7)
        self.assertEqual(self.state()["sessions"][0]["difficulty"], 5)
        expect(self.page.locator(".session-dialog")).to_contain_text("Set effort: 7/10")

    def test_local_training_dates_and_browser_navigation(self):
        result = self.page.evaluate("""async()=>{
          const {defaults,migrate,localDate,makeSet}=await import('./store.js');
          const d=defaults(),set=makeSet(d.exercises[0]);
          Object.assign(set,{duration:1000,finished:true,reps:[{id:'date-rep',at:1000,duration:1000,source:'manual'}]});
          d.sessions=[{id:'date-session',exerciseId:d.exercises[0].id,date:'2026-12-18T23:30:00.000Z',completedAt:'2026-12-18T23:35:00.000Z',sets:[set]}];
          migrate(d);return {date:d.sessions[0].trainingDate,expected:localDate(d.sessions[0].date)};
        }""")
        self.assertEqual(result["date"], result["expected"])
        self.navigate("Exercises")
        self.navigate("Settings")
        self.page.go_back()
        expect(self.page.get_by_role("heading", name="Built around you.")).to_be_visible()
        expect(self.page.locator("#main h1")).to_be_focused()
        self.page.go_forward()
        expect(self.page.get_by_role("heading", name="Less friction. More focus.")).to_be_visible()
        self.page.goto(URL + "/#/history?date=2026-12-19")
        expect(self.page.get_by_label("Date", exact=True)).to_have_value("2026-12-19")
        self.page.reload()
        expect(self.page.get_by_label("Date", exact=True)).to_have_value("2026-12-19")

    def test_saved_data_coaching_works_without_gpu(self):
        self.navigate("Coach")
        for name, text in [("Review my progress", "No completed sets"),
                           ("Review my last set", "Record a completed set"),
                           ("What should I do next?", "Saved-data suggestion")]:
            self.page.get_by_role("button", name=name, exact=True).click()
            expect(self.page.locator(".messages")).to_contain_text(text)
        expect(self.page.get_by_role("button", name="Retry local coach")).to_have_count(0)
        self.navigate("Overview")
        self.start(manual=True)
        self.manual_rep()
        self.page.get_by_role("button", name="Ask coach", exact=False).click()
        self.page.get_by_label("Message", exact=True).fill("Review my progress")
        self.page.locator("dialog").get_by_role("button", name="Ask coach", exact=True).click()
        expect(self.page.locator("#live-coach-reply")).to_contain_text("No completed sets")

    def test_bounded_coach_context_keeps_valid_json(self):
        result = self.page.evaluate("""async()=>{
          const {boundedMessages,RULES}=await import('./coach.js');
          const content={active:{exerciseId:'important'},goals:'é'.repeat(20000),instructions:'x'.repeat(20000),
            exercises:Array.from({length:500},(_,i)=>[i,'Exercise '+i,'Back',20,5,10,5,60,false,'long'.repeat(5000)]),
            lifetime:Array.from({length:500},(_,i)=>[i,100,500,5000])};
          const messages=boundedMessages([{role:'system',content:RULES},{role:'user',content:JSON.stringify(content)},{role:'user',content:'Plan my session'}],768);
          return {bytes:messages.reduce((n,m)=>n+new TextEncoder().encode(m.content).length,0),context:JSON.parse(messages[1].content),last:messages.at(-1).content};
        }""")
        self.assertLessEqual(result["bytes"], 4096 - 1536 - 256)
        self.assertEqual(result["context"]["active"]["exerciseId"], "important")
        self.assertEqual(result["last"], "Plan my session")

    def test_transactional_failure_and_stale_window_preserve_records(self):
        self.start(manual=True)
        self.manual_rep()
        self.finish()
        self.state()
        result = self.page.evaluate("""async()=>{
          const {Persistence}=await import('./persistence.js');
          const a=new Persistence(),b=new Persistence();
          await a.open();await b.open();const original=await a.read();await b.read();
          const changed=structuredClone(original);changed.settings.goals='Atomic replacement';
          changed.sessions[0].sets[0].load=999;
          const put=IDBObjectStore.prototype.put;let failed=false,stale=false;
          IDBObjectStore.prototype.put=function(...args){
            if(this.name==='sessions')throw new Error('Simulated session storage failure');
            return put.apply(this,args);
          };
          try{await a.replace(changed)}catch{failed=true}
          finally{IDBObjectStore.prototype.put=put}
          const afterFailure=await a.read();
          await a.write(changed);
          try{await b.write(original)}catch(error){stale=error.message.includes('another window')}
          const afterStale=await a.read();
          a.channel?.close();b.channel?.close();a.database.close();b.database.close();
          return {failed,stale,original,afterFailure,afterStale};
        }""")
        self.assertTrue(result["failed"])
        self.assertEqual(result["afterFailure"], result["original"])
        self.assertTrue(result["stale"])
        self.assertEqual(result["afterStale"]["settings"]["goals"], "Atomic replacement")
        self.assertEqual(result["afterStale"]["sessions"][0]["sets"][0]["load"], 999)

    def test_failed_import_preserves_displayed_and_saved_data(self):
        self.start(manual=True)
        self.manual_rep()
        self.finish()
        original = self.state()
        incoming = json.loads(json.dumps(original))
        incoming["exercises"][0]["name"] = "Must not appear"
        self.navigate("Settings")
        self.page.locator("#import-file").set_input_files({
            "name": "failure.json", "mimeType": "application/json", "buffer": json.dumps(incoming).encode()
        })
        self.page.get_by_label("Import mode").select_option("replace")
        self.page.get_by_role("checkbox").last.check()
        self.page.evaluate("""()=>{
          window.originalPut=IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put=function(...args){
            if(this.name==='sessions')throw new Error('Simulated failed import');
            return originalPut.apply(this,args);
          };
        }""")
        try:
            self.page.get_by_role("button", name="Confirm import", exact=True).click()
            expect(self.page.locator("#toast")).to_contain_text("Import could not be saved")
            self.assertEqual(self.state(), original)
        finally:
            self.page.evaluate("()=>{IDBObjectStore.prototype.put=originalPut}")
        self.navigate("Exercises")
        expect(self.page.get_by_role("button", name="Edit Chest Press", exact=True)).to_be_visible()
        expect(self.page.get_by_role("button", name="Edit Must not appear", exact=True)).to_have_count(0)

    def test_archive_restore_preserves_notes_history_and_conversation(self):
        self.start(manual=True)
        self.manual_rep()
        self.finish()
        original = self.state()["sessions"]
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Edit Seated Row", exact=True).click()
        self.page.get_by_text("Advanced settings", exact=True).click()
        self.page.get_by_label("Machine notes", exact=True).fill("Handle in position 3")
        self.page.screenshot(path=str(ROOT / f"tests/machine-editor-{self.browser_name}.png"))
        self.page.get_by_role("button", name="Save exercise", exact=True).click()
        self.navigate("Coach")
        self.page.get_by_role("button", name="Review my progress", exact=True).click()
        expect(self.page.locator(".messages")).to_contain_text("1 sets")
        self.assertGreaterEqual(self.page.locator(".coach-content").bounding_box()["height"], 80)
        conversation = self.state()["conversation"]
        self.page.screenshot(path=str(ROOT / f"tests/coach-{self.browser_name}.png"))
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Edit Seated Row", exact=True).click()
        self.page.get_by_role("button", name="Archive exercise", exact=True).click()
        self.page.get_by_role("button", name="Archive exercise", exact=True).click()
        self.page.get_by_role("button", name="Archived exercises", exact=True).click()
        self.page.get_by_role("button", name="Restore", exact=True).click()
        restored = self.state()
        self.assertEqual(restored["sessions"], original)
        self.assertEqual(restored["conversation"], conversation)
        e = next(e for e in restored["exercises"] if e["name"] == "Seated Row")
        self.assertFalse(e["archived"])
        self.assertEqual(e["notes"], "Handle in position 3")

    def test_rest_completion_cue_fires_once_without_starting_set(self):
        self.page.evaluate("""async()=>{
          const {AudioCues}=await import('./audio.js');
          window.cues=[];AudioCues.prototype.cue=function(kind){cues.push(kind)};
        }""")
        self.start(manual=True, rest=1)
        self.manual_rep()
        self.page.get_by_role("button", name="Finish set", exact=False).click()
        self.page.wait_for_function("cues.filter(kind=>kind==='rest').length === 1")
        self.page.wait_for_timeout(1200)
        self.assertEqual(self.page.evaluate("cues.filter(kind=>kind==='rest').length"), 1)
        self.assertEqual(self.state()["active"]["phase"], "rest")
        self.page.screenshot(path=str(ROOT / f"tests/rest-{self.browser_name}.png"))
        self.page.get_by_role("button", name="Resume", exact=True).click()
        self.assertEqual(self.page.evaluate("cues.filter(kind=>kind==='rest').length"), 1)

    def test_legacy_migration_preserves_original_on_failed_commit(self):
        result = self.page.evaluate("""async()=>{
          const {Persistence}=await import('./persistence.js'),{defaults,KEY}=await import('./store.js');
          const original=JSON.stringify(defaults());localStorage.setItem(KEY,original);
          const p=new Persistence();p.read=async()=>null;
          p.write=async()=>{throw new Error('Simulated transaction failure')};
          const loaded=await p.load(),preserved=localStorage.getItem(KEY);
          p.channel?.close();p.database.close();localStorage.removeItem(KEY);
          return {damaged:loaded.damaged,error:loaded.error,original,preserved};
        }""")
        self.assertTrue(result["damaged"])
        self.assertEqual(result["preserved"], result["original"])
        self.assertIn("not been replaced", result["error"])

    def test_legacy_storage_migrates_after_commit_and_survives_reload(self):
        original = self.state()
        original["exercises"][0]["name"] = "My legacy chest press"
        phone = {k: v for k, v in self.playwright.devices["iPhone 17 Pro"].items() if k != "default_browser_type"}
        context = self.browser.new_context(**phone)
        context.add_init_script(SENSOR_INIT)
        context.add_init_script(f"""
          if(!sessionStorage.getItem('legacy-fixture')){{
            localStorage.setItem({json.dumps(KEY)}, {json.dumps(json.dumps(original))});
            sessionStorage.setItem('legacy-fixture','1');
          }}
        """)
        page = context.new_page()
        try:
            page.goto(URL)
            expect(page.get_by_role("heading", name="Make every rep count.")).to_be_visible()
            page.wait_for_function("document.querySelector('#save-status')?.textContent === 'Saved on device'")
            self.assertIsNone(page.evaluate("(key)=>localStorage.getItem(key)", KEY))
            self.assertEqual(page.evaluate("savedState()"), original)
            page.reload()
            expect(page.get_by_role("heading", name="Make every rep count.")).to_be_visible()
            self.assertEqual(page.evaluate("savedState()"), original)
        finally:
            context.close()

    def test_brussels_date_filter_deep_links_and_previous_actual_results(self):
        phone = {k: v for k, v in self.playwright.devices["iPhone 17 Pro"].items() if k != "default_browser_type"}
        context = self.browser.new_context(**phone, timezone_id="Europe/Brussels")
        context.add_init_script(SENSOR_INIT)
        page = context.new_page()
        try:
            page.goto(URL)
            expect(page.get_by_role("heading", name="Make every rep count.")).to_be_visible()
            page.wait_for_function("document.querySelector('#save-status')?.textContent === 'Saved on device'")
            page.evaluate("""async()=>{
              const {Persistence}=await import('./persistence.js'),{defaults,makeSet,migrate,validate}=await import('./store.js');
              const d=defaults(),e=d.exercises.find(e=>e.name==='Seated Row'),set=makeSet(e);
              set.finished=true;set.load=35;set.duration=1000;set.reps=[{id:'date-rep',at:1000,duration:1000,source:'manual',load:35,positions:[]}];
              d.sessions=[{id:'date-session',exerciseId:e.id,targetSets:5,date:'2026-12-18T23:30:00Z',completedAt:'2026-12-18T23:35:00Z',sets:[set],difficulty:5}];
              const p=new Persistence();await p.open();await p.replace(validate(migrate(d)));p.channel?.close();p.database.close();
            }""")
            page.goto(URL + "/#/history?date=2026-12-19&session=date-session")
            expect(page.locator(".session-dialog")).to_contain_text("December 19")
            page.get_by_role("button", name="Close dialog", exact=True).click()
            expect(page.locator(".session-row")).to_have_count(1)
            page.get_by_role("button", name="Clear filters", exact=True).click()
            self.assertEqual(page.evaluate("location.hash"), "#/history")
            page.goto(URL + "/#/home?setup=matrix-seated-row")
            expect(page.locator("#setup-form")).to_contain_text("35 kg")
            self.assertFalse(page.locator("#setup-form details").evaluate("(d)=>d.open"))
            page.screenshot(path=str(ROOT / f"tests/setup-{self.browser_name}.png"), full_page=True)
            self.assertEqual(page.evaluate("async()=> (await savedState()).sessions[0].trainingDate"), "2026-12-19")
            page.get_by_role("button", name="Close dialog", exact=True).click()
            page.wait_for_function("!location.hash.includes('setup=')")
            page.reload()
            expect(page.locator("dialog")).not_to_be_visible()
        finally:
            context.close()

    def test_load_changes_split_sets_and_rest_only_prepares_next_load(self):
        self.start(manual=True)
        self.manual_rep()
        self.page.get_by_role("button", name="Increase load", exact=True).click()
        expect(self.page.locator("#rep-count")).to_have_text("0")
        self.assertEqual(self.state()["active"]["setIndex"], 1)
        self.page.get_by_role("button", name="Increase load", exact=True).click()
        self.assertEqual(self.state()["active"]["setIndex"], 1)
        self.manual_rep()
        self.page.get_by_role("button", name="Rest", exact=True).click()
        self.page.get_by_role("button", name="Increase load", exact=True).click()
        saved = self.state()
        self.assertEqual(saved["active"]["phase"], "rest")
        self.assertEqual([s["load"] for s in saved["sessions"][0]["sets"]], [27.2, 40.8])
        self.page.get_by_role("button", name="Resume", exact=True).click()
        self.manual_rep()
        self.finish()
        saved = self.state()
        self.assertEqual([s["load"] for s in saved["sessions"][0]["sets"]], [27.2, 40.8, 47.6])
        self.assertTrue(all("load" not in r for s in saved["sessions"][0]["sets"] for r in s["reps"]))
        expect(self.page.locator(".set-history").nth(2)).to_contain_text("47.6 kg")
        self.page.screenshot(path=str(ROOT / f"tests/set-load-history-{self.browser_name}.png"))
        self.page.reload()
        self.assertEqual([s["load"] for s in self.state()["sessions"][0]["sets"]], [27.2, 40.8, 47.6])

    def test_legacy_mixed_load_sets_split_without_losing_reps(self):
        result = self.page.evaluate("""async()=>{
          const {defaults,makeSet,migrate,validate,merge,snapshot}=await import('./store.js');
          const d=defaults(),e=d.exercises[0],set=makeSet(e);
          Object.assign(set,{duration:4000,finished:true,effort:7,reps:[30,40,30].map((load,i)=>({
            id:'legacy-rep-'+i,at:(i+1)*1000,duration:1000,source:'manual',load,positions:[{id:'seat',label:'Seat',value:String(i)}]}))});
          d.sessions=[{id:'legacy-session',exerciseId:e.id,date:'2026-12-18T12:00:00Z',completedAt:'2026-12-18T12:05:00Z',sets:[set]}];
          const original=structuredClone(d),first=migrate(validate(d)),before=JSON.stringify(first);
          migrate(first);const once=merge(first,original),twice=merge(once,original);
          const empty=defaults();empty.planSession={id:'empty-plan',completedAt:null};
          empty.plan=[{id:'empty-item',state:'completed',exerciseId:e.id,sets:5,target:10,load:30,rest:60}];
          empty.sessions=[{...original.sessions[0],sets:[],planId:'empty-plan',planItemId:'empty-item'}];
          const emptyPlan=migrate(validate(empty));
          return {data:snapshot(first),stable:JSON.stringify(first)===before,counts:[once.sessions.length,twice.sessions.length],
            emptyPlan:{sessions:emptyPlan.sessions.length,state:emptyPlan.plan[0].state}};
        }""")
        sets = result["data"]["sessions"][0]["sets"]
        self.assertEqual([s["load"] for s in sets], [30, 40, 30])
        self.assertEqual([s["duration"] for s in sets], [1000, 1000, 2000])
        self.assertEqual([r["id"] for s in sets for r in s["reps"]], ["legacy-rep-0", "legacy-rep-1", "legacy-rep-2"])
        self.assertTrue(all("load" not in r and r["at"] == 1000 for s in sets for r in s["reps"]))
        self.assertEqual(sets[-1]["effort"], 7)
        self.assertTrue(result["stable"])
        self.assertEqual(result["counts"], [1, 1])
        self.assertEqual(result["emptyPlan"], {"sessions": 0, "state": "pending"})

    def test_blank_positions_rejected_and_invalid_snapshots_not_committed(self):
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Edit Seated Row", exact=True).click()
        self.page.get_by_text("Advanced settings", exact=True).click()
        self.page.get_by_label("Setting name", exact=True).fill("   ")
        self.page.get_by_role("button", name="Save exercise", exact=True).click()
        expect(self.page.locator("#toast")).to_contain_text("Give every machine position a name")
        self.assertEqual(next(e for e in self.state()["exercises"] if e["name"] == "Seated Row")["positions"][0]["label"], "Seat")
        result = self.page.evaluate("""async()=>{
          const {Persistence}=await import('./persistence.js');
          const p=new Persistence();await p.open();const before=await p.read(),bad=structuredClone(before);
          bad.exercises[0].positions[0].label='';let error;
          try{await p.write(bad)}catch(e){error=e.message}
          const after=await p.read();p.channel?.close();p.database.close();
          return {before,after,error};
        }""")
        self.assertEqual(result["before"], result["after"])
        self.assertEqual(result["error"], "Invalid machine positions.")

    def test_failed_history_save_survives_settings_save_until_full_retry(self):
        self.start(manual=True)
        self.manual_rep()
        self.finish()
        wait_for_saved(self.page, "async()=> {const s=(await savedState()).sessions[0];return s?.nextExercise?.status && s.nextExercise.status !== 'pending'}")
        self.page.get_by_role("button", name="Edit set", exact=False).click()
        self.page.evaluate("""()=>{
          const put=IDBObjectStore.prototype.put;window.restoreAuditStorage=()=>{IDBObjectStore.prototype.put=put};
          IDBObjectStore.prototype.put=function(...args){if(this.name==='sessions')throw new Error('Simulated history failure');return put.apply(this,args)};
        }""")
        self.page.get_by_label("Actual load (kg)", exact=True).fill("50")
        self.page.get_by_role("button", name="Save corrections", exact=True).click()
        expect(self.page.locator("#storage-warning")).to_contain_text("could not be saved")
        self.navigate("Settings")
        self.page.get_by_role("textbox", name="Training goals").fill("Retry the complete workout too")
        self.state()
        expect(self.page.locator("#save-status")).to_have_text("Unsaved changes")
        self.assertEqual(self.state()["sessions"][0]["sets"][0]["load"], 27.2)
        self.page.evaluate("restoreAuditStorage()")
        self.page.get_by_role("button", name="Retry saving", exact=True).click()
        expect(self.page.locator("#save-status")).to_have_text("Saved on device")
        saved = self.state()
        self.assertEqual(saved["sessions"][0]["sets"][0]["load"], 50)
        self.assertEqual(saved["settings"]["goals"], "Retry the complete workout too")
        self.page.reload()
        self.navigate("History")
        expect(self.page.locator(".session-load")).to_contain_text("50")

    def test_older_imports_do_not_replace_previous_workout_or_recent_order(self):
        self.page.evaluate("""async()=>{
          const {defaults,makeSet,migrate,merge,validate}=await import('./store.js'),{Persistence}=await import('./persistence.js');
          const current=defaults(),incoming=defaults(),e=current.exercises.find(e=>e.name==='Seated Row');
          const make=(id,date,load)=>{const set=makeSet(e);Object.assign(set,{load,finished:true,duration:1000,
            reps:[{id:id+'rep',at:1000,duration:1000,source:'manual'}]});
            return {id,exerciseId:e.id,date:date+'T12:00:00Z',completedAt:date+'T12:05:00Z',sets:[set],difficulty:5}};
          current.sessions=[make('later','2026-12-19',50)];incoming.sessions=[make('earlier','2026-12-01',20)];
          const p=new Persistence();await p.open();await p.replace(validate(merge(migrate(current),migrate(incoming))));p.channel?.close();p.database.close();
        }""")
        self.page.goto(URL + "/#/history")
        expect(self.page.locator(".session-row").first).to_contain_text("Dec 19")
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Start Seated Row", exact=True).click()
        expect(self.page.locator(".previous-workout")).to_contain_text("Dec 19")
        expect(self.page.locator(".previous-workout")).to_contain_text("50 kg")
        result = self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');const d=await savedState();d.sessions.reverse();
          return (await new LocalCoach().ask('Review my progress',d)).message;
        }""")
        self.assertIn("50 vs 20 kg", result)

    def test_older_queued_save_does_not_clear_a_newer_failed_save(self):
        self.start(manual=True)
        self.manual_rep()
        self.finish()
        wait_for_saved(self.page, "async()=> {const s=(await savedState()).sessions[0];return s?.nextExercise?.status && s.nextExercise.status !== 'pending'}")
        self.page.evaluate("""async()=>{
          const {Persistence}=await import('./persistence.js'),write=Persistence.prototype.write;
          window.restoreAuditStorage=()=>{Persistence.prototype.write=write};let calls=0;
          Persistence.prototype.write=function(...args){
            if(++calls===1)return new Promise(resolve=>{window.releaseOlderSave=resolve});
            return Promise.reject(new Error('Newer save failed'));
          };
        }""")
        self.page.get_by_role("button", name="Edit set", exact=False).click()
        self.page.get_by_label("Actual load (kg)", exact=True).fill("50")
        self.page.get_by_role("button", name="Save corrections", exact=True).click()
        self.navigate("Settings")
        self.page.get_by_role("textbox", name="Training goals").fill("Preserve the newer failed save")
        expect(self.page.locator("#storage-warning")).to_contain_text("Newer save failed")
        self.page.evaluate("releaseOlderSave()")
        expect(self.page.locator("#save-status")).to_have_text("Unsaved changes")
        self.page.evaluate("restoreAuditStorage()")
        self.page.get_by_role("button", name="Retry saving", exact=True).click()
        expect(self.page.locator("#save-status")).to_have_text("Saved on device")
        saved = self.state()
        self.assertEqual(saved["sessions"][0]["sets"][0]["load"], 50)
        self.assertEqual(saved["settings"]["goals"], "Preserve the newer failed save")

    def test_backup_reminder_threshold_and_export_clear(self):
        self.page.evaluate("""async()=>{
          const {defaults,makeSet}=await import('./store.js'),{Persistence}=await import('./persistence.js');
          const d=defaults(),e=d.exercises[0],set=makeSet(e);
          Object.assign(set,{finished:true,duration:100000,reps:Array.from({length:100},(_,i)=>({
            id:'backup-rep-'+i,at:(i+1)*1000,duration:1000,source:'manual'}))});
          d.sessions=[{id:'backup-session',exerciseId:e.id,date:'2026-12-18T12:00:00Z',completedAt:'2026-12-18T12:05:00Z',sets:[set]}];
          const p=new Persistence();await p.open();await p.replace(d);p.channel?.close();p.database.close();
        }""")
        self.page.reload()
        expect(self.page.locator(".backup-reminder")).to_contain_text("No backup exported yet")
        self.page.locator(".backup-reminder").scroll_into_view_if_needed()
        self.page.screenshot(path=str(ROOT / f"tests/backup-reminder-{self.browser_name}.png"))
        with self.page.expect_download():
            self.page.get_by_role("button", name="Export backup", exact=True).click()
        expect(self.page.locator(".backup-reminder")).to_have_count(0)
        self.assertEqual(self.state()["settings"]["backupReps"], 100)
        self.page.reload()
        expect(self.page.locator(".backup-reminder")).to_have_count(0)

    def test_setup_back_forward_and_machine_reminders(self):
        self.navigate("Exercises")
        self.page.get_by_role("button", name="Edit Seated Row", exact=True).click()
        self.page.get_by_text("Advanced settings", exact=True).click()
        self.page.get_by_label("Machine notes", exact=True).fill("Grip flat.\nCheck the handle.")
        self.page.get_by_label("Position", exact=True).fill("3")
        self.page.get_by_role("button", name="Save exercise", exact=True).click()
        self.page.get_by_role("button", name="Start Seated Row", exact=True).click()
        expect(self.page.locator(".machine-reminders")).to_contain_text("Seat: 3")
        expect(self.page.locator(".machine-reminders")).to_contain_text("Grip flat.")
        self.assertIn("setup=matrix-seated-row", self.page.evaluate("location.hash"))
        self.page.go_back()
        expect(self.page.locator("dialog")).not_to_be_visible()
        expect(self.page.get_by_role("heading", name="Built around you.")).to_be_visible()
        self.page.go_forward()
        expect(self.page.locator("#setup-form")).to_be_visible()
        self.page.screenshot(path=str(ROOT / f"tests/setup-reminders-{self.browser_name}.png"))

    def test_empty_workouts_removed_and_targeted_deletion_can_be_undone(self):
        self.start(manual=True)
        self.manual_rep()
        self.finish()
        original = self.state()["sessions"][0]
        self.page.get_by_role("button", name="Edit set", exact=False).click()
        self.page.get_by_role("button", name="Delete whole set", exact=True).click()
        self.page.get_by_role("button", name="Delete set", exact=True).click()
        self.assertEqual(self.state()["sessions"], [])
        expect(self.page.locator(".session-row")).to_have_count(0)
        self.page.get_by_role("button", name="Undo", exact=True).click()
        self.assertEqual(self.state()["sessions"][0]["sets"], original["sets"])
        expect(self.page.locator(".session-dialog")).to_be_visible()
        self.page.get_by_role("button", name="Discard workout", exact=True).click()
        self.page.get_by_role("button", name="Discard workout", exact=True).click()
        self.assertEqual(self.state()["sessions"], [])
        self.page.get_by_role("button", name="Undo", exact=True).click()
        self.assertEqual(self.state()["sessions"][0]["id"], original["id"])

    def test_import_preview_counts_duplicates_and_conflicts_and_backup_freshness(self):
        self.start(manual=True)
        self.manual_rep()
        self.finish()
        self.navigate("Settings")
        with self.page.expect_download() as info:
            self.page.get_by_role("button", name="Export complete backup", exact=True).click()
        backup = json.loads(Path(info.value.path()).read_text())
        expect(self.page.locator("#backup-freshness")).to_contain_text("0 new recorded reps")
        self.page.locator("#import-file").set_input_files({"name": "repeat.json", "mimeType": "application/json", "buffer": json.dumps(backup).encode()})
        expect(self.page.locator("#import-changes")).to_contain_text("29 skipped duplicates")
        expect(self.page.locator("#import-changes")).to_contain_text("1 skipped duplicates")
        self.page.get_by_role("button", name="Close dialog", exact=True).click()
        backup["sessions"][0]["sets"][0]["load"] = 50
        self.page.locator("#import-file").set_input_files({"name": "conflict.json", "mimeType": "application/json", "buffer": json.dumps(backup).encode()})
        expect(self.page.locator("#import-changes")).to_contain_text("1 copied conflicts")
        self.page.screenshot(path=str(ROOT / f"tests/import-preview-{self.browser_name}.png"))
        self.page.get_by_role("combobox", name="Import mode").select_option("replace")
        expect(self.page.locator("#import-changes")).to_contain_text("Replace 29 current exercises and 1 workouts")

    def test_final_json_coach_context_retains_eligible_exercises(self):
        result = self.page.evaluate("""async()=>{
          const {boundedMessages,promptContext,RULES}=await import('./coach.js'),{defaults}=await import('./store.js');
          const d=defaults();const source={...promptContext(d),eligibleIndices:[25,28]};
          source.exercises=Array.from({length:500},(_,i)=>[i,'Exercise '+i,'Back',20,5,10,5,60,false,'long'.repeat(5000)]);
          const messages=boundedMessages([{role:'system',content:RULES},{role:'user',content:JSON.stringify(source)}],60);
          return {context:JSON.parse(messages[1].content),bytes:messages.reduce((n,m)=>n+new TextEncoder().encode(m.content).length,0)};
        }""")
        self.assertEqual(result["context"]["eligibleIndices"], [25, 28])
        self.assertEqual([e[0] for e in result["context"]["exercises"][:2]], [25, 28])
        self.assertLessEqual(result["bytes"], 4096 - 120 - 256)

    def test_saved_data_advice_is_immediate_while_model_load_is_pending(self):
        self.page.evaluate("""async()=>{
          const {LocalCoach}=await import('./coach.js');
          LocalCoach.prototype.enable=function(){this.loading=true;this.loadingPromise=new Promise(resolve=>{
            window.releaseAuditModel=()=>{this.loading=false;this.loadingPromise=null;resolve()};
          });return this.loadingPromise};
          Object.defineProperty(navigator,'gpu',{value:{},configurable:true});
        }""")
        self.navigate("Coach")
        self.page.wait_for_function("window.releaseAuditModel !== undefined")
        self.navigate("Overview")
        self.start(manual=True)
        self.manual_rep()
        self.page.get_by_role("button", name="Rest", exact=True).click()
        expect(self.page.locator("#set-advice")).to_contain_text("Saved-data review")
        self.finish()
        expect(self.page.locator("dialog .next-exercise")).to_contain_text("Saved-data suggestion")
        self.assertEqual(self.state()["sessions"][0]["sets"][0]["coach"]["status"], "ready")
        self.page.evaluate("releaseAuditModel()")

class WebKitTests(BrowserTests):
    browser_name = "webkit"

if __name__ == "__main__":
    server = subprocess.Popen([sys.executable, str(ROOT / "serve.py"), "--port", str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            if server.poll() is not None:
                raise RuntimeError("Test server exited; refusing to use an unrelated server")
            try:
                with urlopen(URL, timeout=1) as response:
                    if response.status == 200:
                        break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("Test server failed to start")
        for asset in ["app.js", "styles.css", "store.js", "coach.js"]:
            with urlopen(f"{URL}/{asset}", timeout=5) as response:
                if response.read() != (ROOT / asset).read_bytes():
                    raise RuntimeError(f"Test server is not serving this worktree's {asset}")
        unittest.main(verbosity=2)
    finally:
        server.terminate()
        server.wait(timeout=10)
