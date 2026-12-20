import type { AppContext } from "./context";
import { errorMessage } from "./errors";
export function createStorageController(
  context: () => AppContext,
): Pick<AppContext, "notify" | "offerUndo" | "save" | "updateStorage"> {
  function notify(message: string): void {
    const { escape, state: runtime, views } = context();
    const toast = document.querySelector<HTMLElement>("#toast")!;
    message = typeof message === "string" ? message.trim() : "";
    clearTimeout(runtime.notifyTimer);
    views.mount(toast, () => (
      <>
        {escape(message)}
        {runtime.undoAction ? (
          <>
            {" "}
            <button class={"text-button"} data-action={"undo-delete"}>
              {"Undo"}
            </button>
          </>
        ) : (
          ""
        )}
      </>
    ));
    toast.hidden = !message && !runtime.undoAction;
    toast.classList.toggle("show", !!message || !!runtime.undoAction);
    if (message && !runtime.undoAction)
      runtime.notifyTimer = setTimeout(() => {
        toast.classList.remove("show");
        toast.hidden = true;
      }, 6000);
  }
  function offerUndo(message: string, restore: () => boolean | void): void {
    const { notify, state: runtime } = context();
    clearTimeout(runtime.undoTimer);
    runtime.undoAction = restore;
    notify(message);
    runtime.undoTimer = setTimeout(() => {
      runtime.undoAction = null;
      notify("");
    }, 15000);
  }
  function save(invalidate: boolean = false, scope?: string | null | undefined): Promise<boolean> {
    const { coach, persistence, state: runtime, updateStorage } = context();
    if (scope === undefined && !invalidate) scope = runtime.data.active?.sessionId;
    if (invalidate) coach.invalidate();
    coach.liveContext = runtime.data;
    runtime.unsaved = true;
    if (runtime.damaged) {
      runtime.storageError =
        "Original saved data is preserved. Export it in Settings, then explicitly replace or reset it before changes can be saved.";
      updateStorage();
      return Promise.resolve(false);
    }
    runtime.pendingSaves++;
    const attempt = ++runtime.saveAttempt;
    updateStorage();
    if (runtime.needsFullSave) scope = undefined;
    const full = scope === undefined;
    return persistence
      .write(runtime.data, scope)
      .then(() => {
        if (
          runtime.pendingSaves === 1 &&
          attempt > runtime.lastFailedSave &&
          (!runtime.needsFullSave || full)
        ) {
          runtime.unsaved = false;
          runtime.storageError = null;
          runtime.needsFullSave = false;
        }
        return true;
      })
      .catch((error) => {
        runtime.lastFailedSave = Math.max(runtime.lastFailedSave, attempt);
        runtime.unsaved = true;
        runtime.needsFullSave = true;
        runtime.storageError = `Changes could not be saved. Keep this page open and export a backup. ${errorMessage(error)}`;
        return false;
      })
      .finally(() => {
        runtime.pendingSaves--;
        updateStorage();
        if (!runtime.data.active && !runtime.pendingSaves && !runtime.unsaved)
          runtime.serviceWorkerRegistration?.waiting?.postMessage({
            kind: "activate-update",
          });
      });
  }
  function updateStorage(): void {
    const { escape, state: runtime, views } = context();
    const el = document.querySelector<HTMLElement>("#storage-warning");
    if (el) {
      el.hidden = !runtime.storageError;
      views.mount(el, () => (
        <>
          {escape(runtime.storageError || "")}
          {runtime.storageError && !runtime.damaged ? (
            <>
              {" "}
              <button class={"button secondary small"} data-action={"retry-save"}>
                {"Retry saving"}
              </button>
            </>
          ) : (
            ""
          )}
        </>
      ));
    }
    const status = document.querySelector<HTMLElement>("#save-status");
    if (status)
      status.textContent = runtime.pendingSaves
        ? "Saving…"
        : runtime.unsaved
          ? "Unsaved changes"
          : "Saved on device";
  }
  return {
    notify,
    offerUndo,
    save,
    updateStorage,
  };
}
