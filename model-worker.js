let handler;
self.onmessage = async event => {
  if (event.data?.kind === "gym-bro-capabilities") {
    try {
      const adapter = await self.navigator.gpu?.requestAdapter();
      self.postMessage({ kind: "gym-bro-capabilities", supported: !!adapter, features: adapter ? [...adapter.features] : [] });
    } catch (error) {
      self.postMessage({ kind: "gym-bro-capabilities", supported: false, features: [], error: error.message });
    }
    return;
  }
  try {
    handler ??= import("https://esm.run/@mlc-ai/web-llm@0.2.84").then(m => new m.WebWorkerMLCEngineHandler());
    (await handler).onmessage(event);
  } catch (error) {
    if (event.data?.kind === "reload") self.postMessage({ kind: "throw", uuid: event.data.uuid, content: String(error) });
  }
};
