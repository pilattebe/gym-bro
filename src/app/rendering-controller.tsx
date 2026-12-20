import type { JSX } from "@solidjs/web";
import type { AppContext } from "./context";
export function createRenderingController(
  context: () => AppContext,
): Pick<AppContext, "nav" | "render"> {
  function nav(): JSX.Element[] {
    const { icon, state: runtime } = context();
    return [
      ["home", "grid", "Sessions"],
      ["exercises", "bar", "Exercises"],
      ["history", "history", "History"],
      ["progress", "bar", "Progress"],
      ["coach", "spark", "Coach"],
      ["settings", "settings", "Settings"],
    ].map(([id, glyph, label]) => (
      <button
        class={"" + "nav-item " + (runtime.page === id ? "selected" : "")}
        data-page={id}
        {...(runtime.page === id
          ? {
              "aria-current": "page",
            }
          : {})}
      >
        {icon(glyph)}
        <span>{label}</span>
      </button>
    ));
  }
  function render(): void {
    const {
      app,
      coachPage,
      escape,
      exercisesPage,
      historyPage,
      progressPage,
      home,
      icon,
      livePage,
      nav,
      settingsPage,
      state: runtime,
      updateLive,
      updateStorage,
      views,
    } = context();
    const focused = document.activeElement?.id,
      selection =
        document.activeElement instanceof HTMLInputElement
          ? document.activeElement.selectionStart
          : null;
    const active = runtime.data.active;
    views.mount(app, () => (
      <>
        <aside class={"sidebar"}>
          <a class={"brand"} href={"#/home"} data-page={"home"} aria-label={"Gym Bro sessions"}>
            {icon("bar")}
            <span>
              {"gym"}
              <span class={"brand-light"}>{"bro"}</span>
              <b>{"."}</b>
            </span>
          </a>
          {"\n    "}
          <div class={"nav-caption"}>{"TRAINING"}</div>
          <nav aria-label={"Main navigation"}>{nav()}</nav>
          {"\n    "}
          <div class={"sidebar-bottom"}>
            <div class={"privacy-mark"}>
              {icon("lock")}
              <span>{"Data stays on this device."}</span>
            </div>
            <span class={"version"}>{"GYM BRO / V2.0"}</span>
          </div>
        </aside>
        {"\n    "}
        <div class={"workspace"}>
          <header class={"topbar"}>
            <a class={"mobile-brand"} href={"#/home"} data-page={"home"} aria-label="Your sessions">
              {"gymbro"}
              <b>{"."}</b>
            </a>
            <span class={"breadcrumb"}>
              {"YOUR TRAINING / "}
              <strong>
                {runtime.page === "live" ? "LIVE WORKOUT" : runtime.page.toUpperCase()}
              </strong>
            </span>
            {"\n      "}
            <div class={"top-actions"}>
              <span id={"save-status"} class={"save-status"}></span>
              {active && runtime.page !== "live" ? (
                <button class={"pill live-pill"} data-page={"live"}>
                  <i></i>
                  {" Back to workout"}
                </button>
              ) : (
                ""
              )}
              {"\n      "}
              <button
                class={"icon-button"}
                data-action={"mute"}
                aria-label={runtime.data.settings.muted ? "Unmute audio" : "Mute audio"}
              >
                {icon(runtime.data.settings.muted ? "mute" : "sound")}
              </button>
            </div>
          </header>
          {"\n      "}
          <div
            id={"storage-warning"}
            class={"storage-warning"}
            role={"alert"}
            {...(runtime.storageError
              ? {}
              : {
                  hidden: true,
                })}
          >
            {escape(runtime.storageError)}
          </div>
          {"\n      "}
          <main id={"main"} class={runtime.page === "coach" ? "coach-page" : ""}>
            {runtime.page === "home"
              ? home()
              : runtime.page === "exercises"
                ? exercisesPage()
                : runtime.page === "history"
                  ? historyPage()
                  : runtime.page === "progress"
                    ? progressPage()
                    : runtime.page === "coach"
                      ? coachPage()
                      : runtime.page === "settings"
                        ? settingsPage()
                        : livePage()}
          </main>
          {"\n      "}
          <footer class={"footer"}>
            <span>{"Workout tracker"}</span>
            <span>
              {icon("lock")}
              {" Stored on this device"}
            </span>
          </footer>
        </div>
        {"\n      "}
        <nav class={"mobile-nav"} aria-label={"Mobile navigation"}>
          {nav()}
        </nav>
      </>
    ));
    document.body.classList.toggle("in-workout", runtime.page === "live");
    updateLive();
    updateStorage();
    if (!active && !runtime.pendingSaves && !runtime.unsaved)
      runtime.serviceWorkerRegistration?.waiting?.postMessage({
        kind: "activate-update",
      });
    if (focused) {
      const replacement = document.getElementById(focused);
      replacement?.focus({
        preventScroll: true,
      });
      if (
        selection !== null &&
        replacement instanceof HTMLInputElement &&
        ["text", "search"].includes(replacement.type)
      )
        replacement.setSelectionRange(selection, selection);
    }
    if (location.hash.split("?")[0] !== `#/${runtime.page}`)
      history.replaceState(
        {
          page: runtime.page,
        },
        "",
        `#/${runtime.page}`,
      );
  }
  return {
    nav,
    render,
  };
}
