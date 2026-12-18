import { setShowTimer } from "../utils/vpTimer";

/** Triggered by the "Show timer" checkbox in the settings. */
export function toggleShowTimer() {
  const box = <HTMLInputElement>document.getElementById("check_timer");
  setShowTimer(box.checked);
}
window.toggleShowTimer = toggleShowTimer;
