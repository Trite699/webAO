/**
 * Custom theme support. The theme editor (theme-editor.html) writes generated
 * CSS to localStorage; the client injects it into <style id="custom_theme_css">,
 * which sits after every other stylesheet in client.html.
 */
export const CUSTOM_CSS_KEY = "webao_custom_css";
export const CUSTOM_ENABLED_KEY = "webao_custom_enabled";

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch (e) {
    return null;
  }
};

export const isCustomThemeEnabled = (): boolean =>
  read(CUSTOM_ENABLED_KEY) === "1";

/** Inject (or clear) the stored custom CSS and sync the settings checkbox. */
export function applyCustomTheme() {
  const style = document.getElementById("custom_theme_css");
  if (!style) return;
  const enabled = isCustomThemeEnabled();
  style.textContent = enabled ? read(CUSTOM_CSS_KEY) || "" : "";
  const box = <HTMLInputElement | null>(
    document.getElementById("check_customtheme")
  );
  if (box) box.checked = enabled;
}

/** Called from the "Use custom theme" checkbox. */
export function toggleCustomTheme() {
  const box = <HTMLInputElement>document.getElementById("check_customtheme");
  try {
    localStorage.setItem(CUSTOM_ENABLED_KEY, box.checked ? "1" : "0");
  } catch (e) {
    /* storage unavailable */
  }
  applyCustomTheme();
}
window.toggleCustomTheme = toggleCustomTheme;

/** Apply on load, and live-update when the editor tab saves (storage event). */
export function initCustomTheme() {
  applyCustomTheme();
  window.addEventListener("storage", (e) => {
    if (e.key === CUSTOM_CSS_KEY || e.key === CUSTOM_ENABLED_KEY) {
      applyCustomTheme();
    }
  });
}
