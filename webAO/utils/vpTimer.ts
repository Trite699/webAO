/**
 * Viewport timer, modelled on AO2's AOClockLabel / TI packet handling.
 *
 * AO2 behaviour reproduced here:
 *  - TI#<id>#0#<ms>  start / resume / sync the clock at <ms> (<= 0 stops it)
 *  - TI#<id>#1#<ms>  pause the clock showing <ms> (<= 0 stops it)
 *  - TI#<id>#2       show the clock
 *  - TI#<id>#3       hide the clock
 *  - text format "hh:mm:ss.zzz", refreshed ~60 times a second while running
 *  - stopping (or running out) shows "00:00:00.000"
 *
 * Only timer 0 (the main one) is drawn in the viewport. The other timers keep
 * their state but are not drawn there.
 *
 * Besides the text, the clock exposes how much is left as a 0-100 value in the
 * CSS variable --tm on #client_timer_vp, which the theme editor's "bar" style
 * uses to draw a penalty-bar style countdown.
 */

export const MAX_CLOCKS = 5;
export const SHOW_TIMER_KEY = "show_timer";

interface Clock {
  target: number; // performance.now() timestamp the clock hits zero at
  running: boolean;
  total: number; // the value the bar counts down from (bar = left / total)
  left: number; // ms left while paused / stopped (the bar holds this frame)
  ended: boolean; // stopped by the server: the next start is a fresh countdown
  visible: boolean;
  text: string;
}

const clocks: Clock[] = Array.from({ length: MAX_CLOCKS }, () => ({
  target: 0,
  running: false,
  total: 0,
  left: 0,
  ended: false,
  visible: false,
  text: "",
}));

let frame = 0;

/** Is "Show timer" enabled in the settings? Off by default. */
export function getShowTimer(): boolean {
  try {
    return localStorage.getItem(SHOW_TIMER_KEY) === "true";
  } catch (e) {
    return false;
  }
}

export function setShowTimer(val: boolean) {
  try {
    localStorage.setItem(SHOW_TIMER_KEY, String(val));
  } catch (e) {
    /* storage unavailable */
  }
  renderTimer();
}

const pad = (n: number, len = 2) => String(n).padStart(len, "0");

/** AO2's QTime::toString("hh:mm:ss.zzz") on the time left (modulo one day). */
export function formatClock(ms: number): string {
  if (!(ms > 0)) return "00:00:00.000";
  const t = Math.floor(ms) % (24 * 3600 * 1000);
  const h = Math.floor(t / 3600000);
  const m = Math.floor(t / 60000) % 60;
  const s = Math.floor(t / 1000) % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(t % 1000, 3)}`;
}

function msLeft(c: Clock): number {
  return c.running ? Math.max(0, c.target - performance.now()) : c.left;
}

/** Draws timer 0 into the viewport. */
export function renderTimer() {
  const box = document.getElementById("client_timer_vp");
  if (!box) return;
  const c = clocks[0];
  const show = getShowTimer() && c.visible;
  box.classList.toggle("on", show);
  if (!show) return;

  // same base size as the chatbox: 10/192 of the stage height, so it scales with the viewport
  const stage = document.getElementById("client_background");
  if (stage && stage.offsetHeight) {
    const px = `${(stage.offsetHeight * 0.0521).toFixed(1)}px`;
    if (box.style.fontSize !== px) box.style.fontSize = px;
  }

  const text = document.getElementById("client_timer_text");
  if (text && text.textContent !== c.text) text.textContent = c.text;

  const left = msLeft(c);
  const pct = c.total > 0 ? Math.min(100, (left / c.total) * 100) : 0;
  box.style.setProperty("--tm", pct.toFixed(2));
}

function tick() {
  frame = 0;
  const c = clocks[0];
  if (!c.running) return;
  const left = c.target - performance.now();
  if (left <= 0) {
    stopClock(0);
    clocks[0].left = 0; // ran out: the bar is empty
    renderTimer();
    return;
  }
  c.text = formatClock(left);
  renderTimer();
  frame = requestAnimationFrame(tick);
}

function ensureLoop() {
  if (!frame && clocks[0].running) frame = requestAnimationFrame(tick);
}

/**
 * Stops a clock the way AO2 does (text shows 00:00:00.000). The bar is NOT
 * emptied: it holds the frame it was on, until the clock is started again.
 * A clock that simply ran out has nothing left, so its bar is empty anyway.
 */
function stopClock(id: number) {
  const c = clocks[id];
  const frozen = c.running ? Math.max(0, c.target - performance.now()) : c.left;
  c.running = false;
  c.left = frozen;
  c.ended = true;
  c.text = "00:00:00.000";
  if (id === 0) renderTimer();
}

/** Handles the arguments of a TI packet (AO2 semantics). */
export function applyTimerPacket(id: number, type: number, value: number) {
  if (!Number.isInteger(id) || id < 0 || id >= MAX_CLOCKS) return;
  const c = clocks[id];

  if (type === 0 || type === 1) {
    if (value > 0) {
      if (type === 0) {
        // Resuming after a pause (or syncing a running clock) keeps the bar's
        // scale, so it carries on from the frame it stopped at. A new
        // countdown (first start, after a stop, or a longer time) rescales it.
        if (c.ended || c.total <= 0 || value > c.total) c.total = value;
        c.ended = false;
        c.target = performance.now() + value;
        c.left = value;
        c.running = true;
        c.text = formatClock(value);
      } else {
        c.running = false;
        c.left = value;
        if (c.ended || c.total <= 0 || value > c.total) c.total = value;
        c.ended = false;
        c.text = formatClock(value);
      }
    } else {
      stopClock(id);
    }
  } else if (type === 2) {
    c.visible = true;
  } else if (type === 3) {
    c.visible = false;
  }

  if (id === 0) {
    renderTimer();
    ensureLoop();
  }
}

/** Formatted time of a clock right now (used for the hidden per-timer labels). */
export function clockText(id: number): string {
  const c = clocks[id];
  return c ? formatClock(msLeft(c)) : "00:00:00.000";
}
