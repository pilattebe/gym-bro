import { WebWorkerMLCEngineHandler } from "@mlc-ai/web-llm";
import { z } from "zod";

let handler: WebWorkerMLCEngineHandler | undefined;
const scope = globalThis as unknown as {
  navigator: Navigator;
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage: (value: unknown) => void;
};
scope.onmessage = async (event: MessageEvent<unknown>) => {
  const message = z.looseObject({ kind: z.string() }).safeParse(event.data);
  if (!message.success) return;
  if (message.data.kind === "gym-bro-capabilities") {
    try {
      const adapter = await scope.navigator.gpu?.requestAdapter();
      scope.postMessage({
        kind: "gym-bro-capabilities",
        supported: !!adapter,
        features: adapter ? [...adapter.features] : [],
      });
    } catch (error) {
      scope.postMessage({
        kind: "gym-bro-capabilities",
        supported: false,
        features: [],
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }
  try {
    handler ??= new WebWorkerMLCEngineHandler();
    handler.onmessage(event);
  } catch (error) {
    if (message.data.kind === "reload" && typeof message.data.uuid === "string") {
      scope.postMessage({ kind: "throw", uuid: message.data.uuid, content: String(error) });
    }
  }
};
