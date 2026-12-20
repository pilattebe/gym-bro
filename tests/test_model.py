# /// script
# requires-python = ">=3.11"
# dependencies = ["playwright>=1.57,<2"]
# ///
"""Real WebGPU inference against fake history; no mocked LLM responses."""
from pathlib import Path
import subprocess
import sys
import time
import unittest
from urllib.request import urlopen

from playwright.sync_api import sync_playwright, expect
from test_app import SILENT_AUDIO_INIT, wait_for_saved

ROOT = Path(__file__).resolve().parent.parent
URL = "http://127.0.0.1:8767"
FIXTURES = """
window.fakeHistory = async (kind) => {
  const {defaults,uid}=await import('./store.js');
  const data=defaults(),e=data.exercises.find(e=>e.name==='Chest Press');
  const makeSet=(reps=12)=>({id:uid(),target:10,load:e.load,rest:60,restTaken:60,duration:reps*1000+300,
    finished:true,reps:Array.from({length:reps},(_,i)=>({id:uid(),at:(i+1)*1000,duration:1000,source:'manual'}))});
  for(let n=0;n<3;n++){
    const count=kind==='plan'?[6,7,6][n]:3;
    data.sessions.push({id:uid(),exerciseId:e.id,targetSets:5,date:new Date(Date.now()-(30-n)*86400000).toISOString(),
      completedAt:new Date(Date.now()-(30-n)*86400000+60000).toISOString(),sets:Array.from({length:count},()=>makeSet())});
  }
  if(kind==='declined'){
    data.sessions[2].sets.at(-1).coach={status:'ready',message:'Consider increasing.',suggestions:[{
      id:uid(),type:'load',exerciseId:e.id,value:Math.round((e.load+e.increment)*100)/100,reason:'Targets met.',
      state:'denied',userResponse:'No, keep this weight.',decidedAt:new Date().toISOString()}]};
  }
  const set=makeSet(kind==='missed'?5:12),session={id:uid(),exerciseId:e.id,targetSets:5,date:new Date().toISOString(),completedAt:null,sets:[set]};
  if(kind!=='plan')data.sessions.push(session);
  return {data,e,session,set};
};
"""


class RealModelTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.playwright = sync_playwright().start()
        phone = {k: v for k, v in cls.playwright.devices["iPhone 17 Pro"].items() if k != "default_browser_type"}
        cls.context = cls.playwright.chromium.launch_persistent_context(
            str(ROOT / ".tools/model-browser-profile"),
            headless=True, args=["--enable-unsafe-webgpu", "--use-angle=metal", "--mute-audio"], **phone,
        )
        for page in cls.context.pages:
            page.close()
        cls.context.add_init_script(SILENT_AUDIO_INIT)
        cls.page = cls.context.new_page()
        cls.requests = []
        cls.page.on("request", lambda request: cls.requests.append((request.method, request.url)))
        cls.page.on("console", lambda message: print(f"MODEL: {message.text}", flush=True)
                    if message.type == "error" else None)
        cls.page.add_init_script("""
          window.realGPU=navigator.gpu;
          if(!location.hash.includes('auto-coach'))Object.defineProperty(navigator,'gpu',{value:undefined,configurable:true});
        """)
        cls.page.goto(URL)
        expect(cls.page.locator("#main")).to_be_visible()
        cls.page.wait_for_function("document.querySelector('#save-status')?.textContent === 'Saved on device'")
        cls.page.evaluate("navigator.serviceWorker.ready")
        cls.page.evaluate("""async()=>{
          for(const registration of await navigator.serviceWorker.getRegistrations())await registration.unregister();
          for(const key of await caches.keys())if(key.startsWith('gym-bro-shell-'))await caches.delete(key);
        }""")
        cls.page.reload()
        expect(cls.page.locator("#main")).to_be_visible()
        cls.page.wait_for_function("document.querySelector('#save-status')?.textContent === 'Saved on device'")
        cls.page.evaluate("""async()=>{
          const {Persistence}=await import('./persistence.js'),{defaults}=await import('./store.js');
          const storage=new Persistence();await storage.open();await storage.replace(defaults());storage.channel?.close();storage.database.close();
        }""")
        cls.page.evaluate("navigator.serviceWorker.ready")
        cls.page.reload()
        cls.page.wait_for_function("navigator.serviceWorker.controller !== null")
        cls.page.evaluate("Object.defineProperty(navigator,'gpu',{value:realGPU,configurable:true})")
        gpu = cls.page.evaluate("""async()=>{
          const a=await navigator.gpu.requestAdapter();
          return {vendor:a.info.vendor,description:a.info.description,features:[...a.features]};
        }""")
        print("Physical GPU:", gpu, flush=True)
        if "swiftshader" in gpu["description"].lower() or gpu["vendor"].lower() == "google":
            raise RuntimeError("Real-model tests require a hardware GPU, not software rendering")
        cls.page.evaluate(FIXTURES)
        cls.page.evaluate("""async () => {
          const {LocalCoach}=await import('./coach.js');
          window.realCoach=new LocalCoach();
          await realCoach.enable(p=>console.log(p.text));
          return realCoach.model;
        }""")
        print("Loaded real model:", cls.page.evaluate("realCoach.model"), flush=True)

    @classmethod
    def tearDownClass(cls):
        if not cls.page.is_closed():
            cls.page.evaluate("async()=>{if(realCoach.engine)await realCoach.engine.unload();realCoach.worker?.terminate();}")
        cls.context.close()
        cls.playwright.stop()

    def advice(self, kind):
        result = self.page.evaluate("""async kind=>{
          const f=await fakeHistory(kind);
          const output=await realCoach.afterSet(f.data,f.session.id,f.set.id);
          return {output,load:f.e.load,increment:f.e.increment,exerciseId:f.e.id};
        }""", kind)
        print(kind, result["output"], flush=True)
        return result

    def test_consistent_completed_targets(self):
        result = self.advice("success")
        advice = result["output"]
        self.assertIn(advice["action"], ["hold", "increase"])
        self.assertIn(advice["suggestions"][0]["value"],
                      [result["load"], round(result["load"] + result["increment"], 2)])
        self.assertEqual(advice["suggestions"][0]["exerciseId"], result["exerciseId"])
        self.assertIn("12/10", advice["message"])

    def test_missed_target_never_increases(self):
        result = self.advice("missed")
        self.assertIn(result["output"]["action"], ["hold", "decrease"])
        self.assertLessEqual(result["output"]["suggestions"][0]["value"], result["load"])
        self.assertIn("5/10", result["output"]["message"])

    def test_declined_increase_is_remembered(self):
        result = self.advice("declined")
        self.assertEqual(result["output"]["action"], "hold")
        self.assertEqual(result["output"]["suggestions"][0]["value"], result["load"])

    def test_complete_plan_uses_library_and_adapts_sets(self):
        result = self.page.evaluate("""async ()=>{
          const f=await fakeHistory('plan'),{promptContext,suggestedSets}=await import('./coach.js');
          const output=await realCoach.ask('Prepare my next full-body session. Include Chest Press with 6 sets because I regularly finish 6 or 7 instead of 5. Include back and legs. Use my saved loads, targets and rest.',f.data,'plan');
          return {output,library:f.data.exercises,summary:promptContext(f.data),recommended:suggestedSets(f.data,f.e.id),id:f.e.id};
        }""")
        print("Real plan:", result["output"], flush=True)
        self.assertEqual(len(result["summary"]["exercises"]), len(result["library"]))
        self.assertEqual(result["recommended"], 6)
        plan = result["output"]["suggestions"][0]["items"]
        self.assertTrue(plan)
        known = {e["id"] for e in result["library"]}
        self.assertTrue(all(i["exerciseId"] in known for i in plan))
        profiles = {e["id"]: e for e in result["library"]}
        groups = {profiles[i["exerciseId"]]["group"] for i in plan}
        self.assertTrue({"Chest & Shoulders", "Back", "Legs & Glutes"}.issubset(groups))
        self.assertTrue(all(i["load"] == profiles[i["exerciseId"]]["load"] and
                            i["target"] == profiles[i["exerciseId"]]["target"] for i in plan))
        chest = next(i for i in plan if i["exerciseId"] == result["id"])
        self.assertIn(chest["sets"], [6, 7])
        self.assertTrue(all(method in ("GET", "HEAD") for method, url in self.requests if not url.startswith(URL)))

    def test_assistance_progression_means_less_assistance(self):
        result = self.page.evaluate("""async()=>{
          const f=await fakeHistory('success'),assist=f.data.exercises.find(e=>e.name==='Assisted Dip');
          for(const s of f.data.sessions){s.exerciseId=assist.id;for(const set of s.sets)set.load=assist.load;}
          const output=await realCoach.afterSet(f.data,f.session.id,f.set.id);
          return {output,load:assist.load,increment:assist.increment};
        }""")
        print("Assistance:", result, flush=True)
        self.assertIn(result["output"]["action"], ["hold", "increase"])
        self.assertIn(result["output"]["suggestions"][0]["value"],
                      [result["load"], round(result["load"] - result["increment"], 2)])
        self.assertIn("assistance", result["output"]["message"])

    def test_z_float32_fallback_real_inference(self):
        result = self.page.evaluate("""async()=>{
          await realCoach.engine.unload();realCoach.worker.terminate();
          const {LocalCoach}=await import('./coach.js');
          Object.defineProperty(navigator,'gpu',{value:{requestAdapter:async()=>({features:new Set()})},configurable:true});
          realCoach=new LocalCoach();await realCoach.enable();
          Object.defineProperty(navigator,'gpu',{value:realGPU,configurable:true});
          const f=await fakeHistory('missed');
          return {model:realCoach.model,output:await realCoach.afterSet(f.data,f.session.id,f.set.id)};
        }""")
        print("Float32 hardware inference:", result, flush=True)
        self.assertIn("q4f32", result["model"])
        self.assertIn(result["output"]["action"], ["hold", "decrease"])

    def test_window_gpu_when_worker_gpu_is_unavailable(self):
        result = self.page.evaluate("""async()=>{
          await realCoach.engine.unload();realCoach.worker?.terminate();
          const {LocalCoach}=await import('./coach.js'),NativeWorker=window.Worker;
          const results=[];
          try {
            for(const mode of ['unsupported','reload-error','fatal-error']){
              const script=`self.onmessage=e=>{
                if(e.data.kind==='gym-bro-capabilities')self.postMessage({kind:'gym-bro-capabilities',supported:${mode!=='unsupported'},features:['shader-f16']});
                else if(e.data.kind==='reload'){${mode==='fatal-error'?"throw new Error('Worker initialization crashed')":"self.postMessage({kind:'throw',uuid:e.data.uuid,content:'Worker initialization failed'})"}}
              }`;
              const url=URL.createObjectURL(new Blob([script],{type:'text/javascript'}));
              window.Worker=function(path,options){return new NativeWorker(String(path).includes('model-worker.js')?url:path,options);};
              realCoach=new LocalCoach();
              try{
                await realCoach.enable();
                const f=await fakeHistory('missed');let ticks=0;const timer=setInterval(()=>ticks++,10);
                try {results.push({mode,backend:realCoach.backend,diagnostics:realCoach.diagnostics,output:await realCoach.afterSet(f.data,f.session.id,f.set.id),ticks});}
                finally{clearInterval(timer);}
              }finally{URL.revokeObjectURL(url);if(realCoach.engine)await realCoach.engine.unload();}
            }
            return results;
          } finally {
            window.Worker=NativeWorker;
            realCoach=new LocalCoach();await realCoach.enable();
          }
        }""")
        print("Foreground compatibility:", result, flush=True)
        for scenario in result:
            self.assertEqual(scenario["backend"], "main")
            self.assertIn("Worker:", scenario["diagnostics"])
            self.assertIn(scenario["output"]["action"], ["hold", "decrease"])
            self.assertGreater(scenario["ticks"], 0)

    def test_next_exercise_respects_completed_work_and_accepted_plan(self):
        result = self.page.evaluate("""async()=>{
          const f=await fakeHistory('success');
          f.session.completedAt=new Date().toISOString();
          const lat=f.data.exercises.find(e=>e.name==='Lat Pulldown');
          f.data.plan=[f.e,lat].map(e=>({exerciseId:e.id,sets:4,target:8,load:e.load,rest:90}));
          const next=await realCoach.nextExercise(f.data,f.session.id);
          return {next,expected:lat.id};
        }""")
        print("Real next exercise:", result, flush=True)
        self.assertEqual(result["next"]["suggestions"][0]["exerciseId"], result["expected"])
        self.assertIn("4 sets × 8 reps", result["next"]["message"])
        self.assertIn("accepted plan", result["next"]["message"])

    def test_practical_questions_return_nonempty_grounded_answers(self):
        result = self.page.evaluate("""async()=>{
          const f=await fakeHistory('success');
          const progress=await realCoach.ask('Review my progress',f.data);
          const load=await realCoach.ask('Review my last set',f.data);
          const explanation=await realCoach.ask('Explain assisted exercises in one sentence.',f.data);
          const classified=await realCoach.ask('Summarize my recorded results.',f.data);
          const nextSet=await realCoach.ask('What weight should I use for my next set?',f.data);
          return {progress,load,explanation,classified,nextSet};
        }""")
        print("Real practical answers:", result, flush=True)
        self.assertIn("9 sets", result["progress"]["message"])
        self.assertIn("108 reps", result["progress"]["message"])
        self.assertTrue(result["load"]["suggestions"])
        self.assertIn("assist", result["explanation"]["message"].lower())
        self.assertIn("More assistance makes the exercise easier", result["explanation"]["message"])
        self.assertIn("108 reps", result["classified"]["message"])
        self.assertEqual(result["nextSet"]["suggestions"][0]["type"], "load")
        self.assertTrue(all(answer["message"].strip() for answer in result.values()))

    def test_zz_application_automatically_loads_and_reuses_offline(self):
        self.page.evaluate("async()=>{await realCoach.engine.unload();realCoach.worker.terminate();realCoach.engine=null;}")
        self.page.close()
        page = self.context.new_page()
        try:
            page.goto(URL + "#auto-coach")
            page.locator(".mobile-nav").get_by_role("button", name="Coach", exact=True).click()
            expect(page.locator(".coach-chat .badge")).to_have_text("ON-DEVICE", timeout=180000)
            page.locator(".mobile-nav").get_by_role("button", name="Overview", exact=True).click()
            page.get_by_role("button", name="Start a workout", exact=True).click()
            page.locator("dialog").get_by_role("button", name="Start Chest Press", exact=True).click()
            page.get_by_text("Advanced settings", exact=True).click()
            page.get_by_label("Rep input mode").select_option("manual")
            page.get_by_label("Target reps", exact=True).fill("1")
            page.get_by_role("button", name="Start workout", exact=True).click()
            page.get_by_role("button", name="UP", exact=True).click()
            page.get_by_role("button", name="DOWN", exact=True).click()
            page.get_by_role("button", name="Finish set", exact=False).click()
            wait_for_saved(page, "async()=> (await savedState()).sessions[0]?.sets[0]?.coach?.status === 'ready'",
                                   timeout=120000)
            expect(page.locator("#set-advice")).to_contain_text("Hold load")
            page.get_by_role("button", name="Finish workout", exact=True).click()
            page.get_by_label("How difficult was it?").select_option("5")
            page.locator("dialog").get_by_role("button", name="Finish workout", exact=True).click()
            wait_for_saved(page, "async()=> (await savedState()).sessions[0]?.nextExercise?.status === 'ready'",
                                   timeout=120000)
            expect(page.locator("dialog .next-exercise")).to_contain_text("Next:")
            page.get_by_role("button", name="Close dialog").click()
            page.wait_for_function("document.querySelector('#save-status')?.textContent === 'Saved on device'")
            self.assertTrue(page.evaluate("async()=>!!navigator.serviceWorker.controller && !!(await caches.match('./'))"))
            self.context.set_offline(True)
            page.reload()
            page.locator(".mobile-nav").get_by_role("button", name="Coach", exact=True).click()
            expect(page.locator(".coach-chat .badge")).to_have_text("ON-DEVICE", timeout=180000)
        finally:
            self.context.set_offline(False)
            page.close()


if __name__ == "__main__":
    server = subprocess.Popen([sys.executable, str(ROOT / "serve.py"), "--port", "8767"],
                              cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try:
                with urlopen(URL, timeout=1):
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("Model test server failed to start")
        unittest.main(verbosity=2)
    finally:
        server.terminate()
        server.wait(timeout=10)
