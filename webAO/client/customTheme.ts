/**
 * Custom themes.
 *
 * The theme editor (theme-editor.html) keeps a library of named themes in
 * localStorage under THEMES_KEY: { [name]: { menu, chat, menuBase, chatBase } }.
 * `menu` and `chat` are generated CSS; the base fields name the built-in menu
 * theme / chatbox style that the custom CSS is layered on.
 *
 * Saved themes show up as "custom:<name>" options in the Menu theme and Chatbox
 * theme dropdowns. The Menu theme dropdown applies a theme's `menu` CSS, the
 * Chatbox dropdown applies its `chat` CSS. Both are injected into
 * <style id="custom_theme_css">, which sits after every other stylesheet.
 */
import chatbox_arr from "../styles/chatbox/chatboxes.js";

export const THEMES_KEY = "webao_custom_themes";
export const CUSTOM_PREFIX = "custom:";
const MENU_BASES = ["default", "classic", "soj", "cyber", "trilogy", "speen"];

export interface SavedTheme {
  menu: string;
  chat: string;
  menuBase: string;
  chatBase: string;
}

export const builtinKey = (kind: "menu" | "chat", key: string) =>
  `builtin:${kind}:${key}`;

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export const isCustomValue = (value: string) =>
  typeof value === "string" && value.startsWith(CUSTOM_PREFIX);

export function loadThemes(): Record<string, SavedTheme> {
  try {
    const v = JSON.parse(localStorage.getItem(THEMES_KEY) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch (e) {
    return {};
  }
}

/** The saved theme behind a dropdown value, or null for built-ins / deleted themes. */
export function savedFor(
  value: string,
  lib: Record<string, SavedTheme> = loadThemes(),
): SavedTheme | null {
  if (!isCustomValue(value)) return null;
  const name = value.slice(CUSTOM_PREFIX.length);
  const t = own(lib, name) && !name.startsWith("builtin:") ? lib[name] : null;
  return t && typeof t === "object" ? t : null;
}

/** Edits the user saved onto a built-in menu theme / chatbox style (applied whenever it is selected). */
export function builtinFor(
  kind: "menu" | "chat",
  key: string,
  lib: Record<string, SavedTheme> = loadThemes(),
): SavedTheme | null {
  const k = builtinKey(kind, key);
  const t = key && own(lib, k) ? lib[k] : null;
  return t && typeof t === "object" ? t : null;
}

/** styles/<x>.css to load for a Menu theme dropdown value. */
export function menuBaseFor(value: string): string {
  if (!isCustomValue(value)) return value;
  const base = savedFor(value)?.menuBase || "";
  return MENU_BASES.includes(base) ? base : "default";
}

/** styles/chatbox/<x>.css to load for a custom Chatbox dropdown value. */
export function chatBaseFor(value: string): string {
  const base = savedFor(value)?.chatBase || "";
  return chatbox_arr.includes(base) ? base : "aa";
}

/** Select `value` in a dropdown, falling back to its first option if it doesn't exist. */
export function selectValue(id: string, value: string) {
  const sel = <HTMLSelectElement | null>document.getElementById(id);
  if (!sel || !sel.options.length) return;
  const ok = Array.from(sel.options).some((o) => o.value === value);
  sel.value = ok ? value : sel.options[0].value;
}

/** (Re)build the "Custom themes" group in both dropdowns, keeping the selection if it still exists. */
export function populateCustomOptions() {
  const names = Object.keys(loadThemes())
    .filter((n) => !n.startsWith("builtin:"))
    .sort((a, b) => a.localeCompare(b));
  ["client_themeselect", "client_chatboxselect"].forEach((id) => {
    const sel = <HTMLSelectElement | null>document.getElementById(id);
    if (!sel) return;
    const prev = sel.value;
    sel.querySelectorAll("optgroup.custom_themes").forEach((g) => g.remove());
    if (names.length) {
      const group = document.createElement("optgroup");
      group.className = "custom_themes";
      group.label = "Custom themes";
      names.forEach((n) => {
        const o = document.createElement("option");
        o.value = CUSTOM_PREFIX + n;
        o.textContent = `★ ${n}`;
        group.appendChild(o);
      });
      sel.appendChild(group);
    }
    selectValue(id, prev);
  });
}

/** Name of the chatbox style whose stylesheet is currently loaded ("Use characters" mode swaps it per message). */
function loadedChatStyle(): string {
  const link = document.getElementById("chatbox_theme");
  const m = /chatbox\/([^/?#]+)\.css/.exec(
    (link && link.getAttribute("href")) || "",
  );
  return m ? m[1] : "";
}

/**
 * Inject the CSS for what the two dropdowns point at: a custom theme's own CSS,
 * or edits saved onto a built-in menu theme / chatbox style.
 */
export function applyCustomCss() {
  const style = document.getElementById("custom_theme_css");
  if (!style) return;
  const lib = loadThemes();
  const part = (id: string, kind: "menu" | "chat") => {
    const sel = <HTMLSelectElement | null>document.getElementById(id);
    if (!sel) return "";
    let t = savedFor(sel.value, lib);
    if (!t && !isCustomValue(sel.value)) {
      const key =
        kind === "chat" && sel.value === "dynamic"
          ? loadedChatStyle()
          : sel.value;
      t = builtinFor(kind, key, lib);
    }
    return t && typeof t[kind] === "string" ? t[kind] : "";
  };
  const css = [
    part("client_themeselect", "menu"),
    part("client_chatboxselect", "chat"),
  ]
    .filter(Boolean)
    .join("\n");
  if (style.textContent !== css) style.textContent = css;
}

/** Follow changes made in the theme editor tab (library edits, "use as" ticks). */
function syncFromStorage() {
  selectValue("client_themeselect", localStorage.getItem("theme") || "default");
  window.reloadTheme();
  selectValue(
    "client_chatboxselect",
    localStorage.getItem("chatbox") || "dynamic",
  );
  const box = <HTMLSelectElement | null>(
    document.getElementById("client_chatboxselect")
  );
  // "Use characters" picks a style per message; don't reset it, just refresh the CSS
  if (box && box.value === "dynamic") applyCustomCss();
  else window.setChatbox(box ? box.value : "dynamic");
}

export function initCustomTheme() {
  populateCustomOptions();
  window.addEventListener("storage", (e) => {
    if (e.key === THEMES_KEY) {
      populateCustomOptions();
      syncFromStorage();
    } else if (e.key === "theme" || e.key === "chatbox") {
      syncFromStorage();
    }
  });
}
