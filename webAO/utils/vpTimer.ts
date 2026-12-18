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
 * Timer 0 (the global one, set by the server) is drawn at the top left of the
 * viewport. Timers 1-4 (the ones users can set) are listed underneath it, each
 * with its own optional bar and position (see the theme editor).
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
  hidden: boolean; // the server explicitly hid it (TI type 3)
  text: string;
}

const clocks: Clock[] = Array.from({ length: MAX_CLOCKS }, () => ({
  target: 0,
  running: false,
  total: 0,
  left: 0,
  ended: false,
  visible: false,
  hidden: false,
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

/** Timers 1-4 are the ones normal users can set; they are listed under timer 0. */
export const FIRST_USER_CLOCK = 1;

/**
 * Should timer `id` (1-4) be drawn? Shown when the server asked for it
 * (TI type 2), or when it is simply counting / paused, unless the server
 * explicitly hid it (TI type 3).
 */
function userClockShown(c: Clock): boolean {
  if (c.hidden) return false;
  return c.visible || c.running || (!c.ended && c.left > 0);
}

/** Draws timer 0, and timers 1-4 below it, into the viewport. */
export function renderTimer() {
  const enabled = getShowTimer();

  // same base size as the chatbox: 10/192 of the stage height, so it scales with the viewport
  const stage = document.getElementById("client_background");
  const px =
    stage && stage.offsetHeight
      ? `${(stage.offsetHeight * 0.0521).toFixed(1)}px`
      : "";

  // --- timer 0 (the global one) ---
  const box = document.getElementById("client_timer_vp");
  let offset = 0;
  if (box) {
    const c = clocks[0];
    const show = enabled && c.visible;
    box.classList.toggle("on", show);
    if (show) {
      if (px && box.style.fontSize !== px) box.style.fontSize = px;

      const text = document.getElementById("client_timer_text");
      if (text && text.textContent !== c.text) text.textContent = c.text;

      const left = msLeft(c);
      const pct = c.total > 0 ? Math.min(100, (left / c.total) * 100) : 0;
      box.style.setProperty("--tm", pct.toFixed(2));
      offset = box.offsetHeight;
    }
  }

  // --- timers 1-4, stacked under timer 0 ---
  const list = document.getElementById("client_timers_vp");
  if (!list) return;
  let any = false;
  for (let id = FIRST_USER_CLOCK; id < MAX_CLOCKS; id++) {
    const row = document.getElementById(`client_timer_vp${id}`);
    if (!row) continue;
    const c = clocks[id];
    const show = enabled && userClockShown(c);
    row.classList.toggle("on", show);
    if (!show) continue;
    any = true;
    const text = document.getElementById(`client_timer_text${id}`);
    const label = c.running || c.left > 0 ? c.text : "00:00:00.000";
    if (text && text.textContent !== label) text.textContent = label;
    // how much is left (0-100), for a theme's bar style
    const pct = c.total > 0 ? Math.min(100, (msLeft(c) / c.total) * 100) : 0;
    row.style.setProperty("--tm", pct.toFixed(2));
  }
  list.classList.toggle("on", any);
  if (any) {
    if (px && list.style.fontSize !== px) list.style.fontSize = px;
    // rows that are not placed by the theme stack under timer 0
    list.style.paddingTop = `${offset}px`;
  }
}

function tick() {
  frame = 0;
  let anyRunning = false;
  for (let id = 0; id < MAX_CLOCKS; id++) {
    const c = clocks[id];
    if (!c.running) continue;
    const left = c.target - performance.now();
    if (left <= 0) {
      stopClock(id);
      clocks[id].left = 0; // ran out: the bar is empty
      continue;
    }
    c.text = formatClock(left);
    anyRunning = true;
  }
  renderTimer();
  if (anyRunning) frame = requestAnimationFrame(tick);
}

function ensureLoop() {
  if (!frame && clocks.some((c) => c.running)) {
    frame = requestAnimationFrame(tick);
  }
}

/**
 * Animated bar images (GIF / APNG / animated WebP) keep playing by themselves, even when the
 * clock stops. To hold one on the exact frame of the stop, the bar's image is shown through an
 * <img> while the clock runs (so the frame we grab is the frame on screen), and when the clock
 * stops (stop command, pause, or running out) that frame is copied into a canvas that replaces it.
 * When the clock runs again the animated <img> comes back. Only the bar image is handled; the
 * fill image is left alone.
 */
function barElement(id: number): HTMLElement | null {
  return document.getElementById(
    id === 0 ? "client_timer_bar" : `client_timer_bar${id}`,
  );
}

function cssUrl(value: string): string {
  const m = /url\((['"]?)(.*?)\1\)/.exec(value || "");
  return m ? m[2] : "";
}

function childWithClass(el: HTMLElement, cls: string): HTMLElement | null {
  return (
    (Array.from(el.children).find((c) => c.classList.contains(cls)) as
      | HTMLElement
      | undefined) || null
  );
}

function syncBarFrame(id: number) {
  const bar = barElement(id);
  if (!bar) return;

  // read the image the theme set (our override below hides it, so lift it first)
  bar.style.removeProperty("background-image");
  const cs = getComputedStyle(bar);
  const url = cssUrl(cs.backgroundImage);
  let img = childWithClass(bar, "client_timer_barimg") as HTMLImageElement | null;
  let canvas = childWithClass(
    bar,
    "client_timer_barfrozen",
  ) as HTMLCanvasElement | null;

  if (!url || cs.display === "none") {
    // no bar image (or no bar): nothing to hold still, leave the CSS alone
    img?.remove();
    canvas?.remove();
    delete bar.dataset.barUrl;
    return;
  }

  if (!img) {
    img = document.createElement("img");
    img.className = "client_timer_barimg";
    img.alt = "";
    img.draggable = false;
    bar.insertBefore(img, bar.firstChild);
  }
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.className = "client_timer_barfrozen";
    img.after(canvas);
  }
  // the animated <img> now draws the image, so hide the CSS copy of it
  bar.style.setProperty("background-image", "none", "important");

  const show = (animated: boolean) => {
    img!.style.display = animated ? "block" : "none";
    canvas!.style.display = animated ? "none" : "block";
    canvas!.dataset.frozen = animated ? "0" : "1";
  };

  if (bar.dataset.barUrl !== url) {
    // first time, or the theme changed the image
    bar.dataset.barUrl = url;
    img.src = url;
    show(true);
  }

  if (clocks[id].running) {
    if (canvas.dataset.frozen === "1") show(true); // carry on animating
    return;
  }

  // not running: hold the frame that is on screen right now (once)
  if (canvas.dataset.frozen === "1") return;
  if (img.complete && img.naturalWidth > 0) {
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(img, 0, 0);
      show(false);
    }
  } else {
    // still loading: freeze as soon as it has loaded
    img.onload = () => syncBarFrame(id);
  }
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
  renderTimer();
  syncBarFrame(id);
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
    c.hidden = false;
  } else if (type === 3) {
    c.visible = false;
    c.hidden = true;
  }

  renderTimer();
  syncBarFrame(id);
  ensureLoop();
}

/** Formatted time of a clock right now (used for the hidden per-timer labels). */
export function clockText(id: number): string {
  const c = clocks[id];
  return c ? formatClock(msLeft(c)) : "00:00:00.000";
}
