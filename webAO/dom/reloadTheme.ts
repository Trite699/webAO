import { client } from "../client";
import { applyCustomCss, menuBaseFor } from "../client/customTheme";

/**
 * Triggered by the theme selector. Built-in themes load styles/<name>.css;
 * a custom theme loads the base theme it was made on, plus its own CSS.
 */
export const reloadTheme = () => {
  const value = (<HTMLSelectElement>(
    document.getElementById("client_themeselect")
  )).value;
  const base = menuBaseFor(value);
  client.viewport.setTheme(base);

  localStorage.setItem("theme", value);
  (<HTMLAnchorElement>document.getElementById("client_theme")).href =
    `styles/${base}.css`;
  applyCustomCss();
};
window.reloadTheme = reloadTheme;
