import "../styles.css";
import { startApplication } from "./app/controller";

startApplication().catch((error: unknown) => {
  const root = document.querySelector("#app");
  if (root) {
    root.textContent =
      "Gym Bro could not open. Your saved data has not been changed. Reload to try again.";
  }
  console.error(error);
});
