import type { JSX } from "@solidjs/web";
import type { AppContext, DialogSubmit } from "./context";
export function createDialogsController(
  context: () => AppContext,
): Pick<AppContext, "openDialog" | "confirmAction"> {
  function openDialog(
    title: string,
    body: () => JSX.Element,
    onSubmit?: DialogSubmit | undefined,
  ): void {
    const { dialog, icon, views } = context();
    if (dialog.open) dialog.close();
    views.mount(dialog, () => (
      <>
        <div class={"dialog-heading"}>
          <h2>{title}</h2>
          <button class={"icon-button"} data-action={"close-dialog"} aria-label={"Close dialog"}>
            {icon("close")}
          </button>
        </div>
        {body()}
      </>
    ));
    dialog.onsubmit = onSubmit
      ? (event) => {
          if (!(event.target instanceof HTMLFormElement)) return;
          event.preventDefault();
          onSubmit(new FormData(event.target), event.target);
        }
      : null;
    dialog.showModal();
  }
  function confirmAction(
    title: string,
    message: string,
    button: string,
    action: () => void | Promise<void>,
  ): void {
    const { dialog, openDialog } = context();
    openDialog(
      title,
      () => (
        <>
          <p>{message}</p>
          <form class={"dialog-actions"}>
            <button type={"button"} class={"button secondary"} data-action={"close-dialog"}>
              {"Cancel"}
            </button>
            <button
              class={"" + "button " + (/delete|remove|replace/i.test(button) ? "danger" : "")}
              type={"submit"}
            >
              {button}
            </button>
          </form>
        </>
      ),
      () => {
        dialog.close();
        action();
      },
    );
  }
  return {
    openDialog,
    confirmAction,
  };
}
