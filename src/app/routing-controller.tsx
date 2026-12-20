import type { AppContext, NavigateOptions } from "./context";
import type { PageName } from "./state";
export function createRoutingController(
  context: () => AppContext,
): Pick<AppContext, "navigate" | "readRoute"> {
  function navigate(
    next: string | undefined,
    { replace = false, sessionId, setupId, focus = true }: NavigateOptions = {},
  ): void {
    const {
      coach,
      dialog,
      enableModel,
      pages,
      render,
      setup,
      showSession,
      state: runtime,
    } = context();
    next ??= "home";
    if (!pages.includes(next)) next = "home";
    if (next === "live" && !runtime.data.active) next = "home";
    const params = new URLSearchParams();
    if (next === "history") {
      if (runtime.historyExercise) params.set("exercise", runtime.historyExercise);
      if (runtime.historyDate) params.set("date", runtime.historyDate);
    }
    if (sessionId) params.set("session", sessionId);
    if (setupId) params.set("setup", setupId);
    history.replaceState(
      {
        ...history.state,
        scroll: scrollY,
      },
      "",
    );
    history[replace ? "replaceState" : "pushState"](
      {
        page: next,
        sessionId,
        setupId,
      },
      "",
      `#/${next}${params.size ? `?${params}` : ""}`,
    );
    if (dialog.open) dialog.close();
    runtime.page = next as PageName;
    render();
    window.scrollTo(0, 0);
    if (focus) {
      const heading = document.querySelector<HTMLElement>("#main h1");
      heading?.setAttribute("tabindex", "-1");
      heading?.focus({
        preventScroll: true,
      });
    }
    if (sessionId) showSession(sessionId);
    if (setupId) setup(setupId);
    if (next === "coach" && navigator.gpu && !coach.engine && !coach.loading && !runtime.damaged)
      enableModel();
  }
  function readRoute(): void {
    const { dialog, pages, render, setup, showSession, state: runtime } = context();
    const [screen = "home", query = ""] = location.hash.replace(/^#\/?/, "").split("?");
    const params = new URLSearchParams(query);
    runtime.page = pages.includes(screen)
      ? (screen as PageName)
      : runtime.data.active
        ? "live"
        : "home";
    if (runtime.page === "live" && !runtime.data.active) runtime.page = "home";
    runtime.historyExercise = params.get("exercise") || "";
    runtime.historyDate = params.get("date") || "";
    if (dialog.open) dialog.close();
    render();
    const heading = document.querySelector<HTMLElement>("#main h1");
    heading?.setAttribute("tabindex", "-1");
    heading?.focus({
      preventScroll: true,
    });
    window.scrollTo(0, history.state?.scroll || 0);
    if (params.has("session")) showSession(params.get("session") ?? undefined);
    if (params.has("setup")) setup(params.get("setup") ?? undefined);
  }
  return {
    navigate,
    readRoute,
  };
}
