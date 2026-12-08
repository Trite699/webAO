import { client } from "../client";
import { safeTags } from "../encoding";
import iniParse from "../iniParse";
import request from "../services/request";
import { AO_HOST } from "./aoHost";
import { getLocalCharacterSync } from "../utils/localCharacterStore";
import {
  getLocalIconUrl,
  getRemoteUrl,
  getRemoteUrlVariants,
} from "../utils/resolveLocalAsset";
import {
  getRemoteCharacter,
  rememberRemotePath,
  seedRemoteCaseFromIni,
} from "../utils/remoteCharacterStore";

/** Why the last char.ini load failed, keyed by lowercased character name. */
const iniLoadErrors = new Map<string, string>();

export function getCharIniError(name: string): string | undefined {
  return iniLoadErrors.get(name.toLowerCase());
}

/**
 * Fetches char.ini text. CDN (remote) characters are often hosted on
 * case-sensitive file servers where the file is "Char.ini", so retry with
 * other spellings before giving up.
 */
async function fetchIniText(name: string, iniUrl: string): Promise<string> {
  try {
    return (await request(iniUrl)) as string;
  } catch (err) {
    if (!getRemoteCharacter(name)) throw err;
    for (const v of getRemoteUrlVariants(iniUrl)) {
      try {
        const text = (await request(v.url)) as string;
        rememberRemotePath(v.name, v.path);
        return text;
      } catch {
        /* try the next spelling */
      }
    }
    throw err;
  }
}

/**
 * Resolves the character icon src, preferring a locally-imported
 * character's own icon over the network guess.
 */
function iconSrcFor(name: string): string {
  const localIcon = getLocalIconUrl(name, client.charicon_extensions);
  if (localIcon) return localIcon;
  const iconExt = client.charicon_extensions[0] || ".png";
  const iconUrl = `${AO_HOST}characters/${encodeURI(name.toLowerCase())}/char_icon${iconExt}`;
  return getRemoteUrl(iconUrl) ?? iconUrl;
}

/**
 * Lightweight character setup that runs on join. Sets the icon src directly
 * (letting the browser handle loading) and stores default character data.
 * Does NOT fetch char.ini — that is deferred until needed via ensureCharIni.
 */
export const setupCharacterBasic = (chargs: string[], charid: number) => {
  const img = <HTMLImageElement>document.getElementById(`demo_${charid}`);
  if (chargs[0]) {
    img.alt = chargs[0];
    img.title = chargs[0];
    img.src = iconSrcFor(chargs[0]);
    const listIcon = <HTMLImageElement>(
      document.getElementById(`charlist_icon_${charid}`)
    );
    const listName = document.getElementById(`charlist_name_${charid}`);
    if (listIcon) {
      listIcon.src = img.src;
      listIcon.alt = chargs[0];
    }
    if (listName) listName.textContent = safeTags(chargs[0]);

    const mute_select = <HTMLSelectElement>(
      document.getElementById("mute_select")
    );
    mute_select.add(new Option(safeTags(chargs[0]), String(charid)));
    const pair_select = <HTMLSelectElement>(
      document.getElementById("pair_select")
    );
    pair_select.add(new Option(safeTags(chargs[0]), String(charid)));

    // Store defaults — these get replaced with actual ini values by ensureCharIni
    client.chars[charid] = {
      name: safeTags(chargs[0]),
      showname: safeTags(chargs[0]),
      desc: safeTags(chargs[1]),
      blips: "male",
      gender: "",
      side: "def",
      chat: "",
      evidence: chargs[3],
      icon: "",
      muted: false,
    };
  } else {
    console.warn(`missing charid ${charid}`);
    img.style.display = "none";
    const missingEntry = document.getElementById(`charlist_${charid}`);
    if (missingEntry) missingEntry.style.display = "none";
  }
};

/**
 * Fetches and parses char.ini for a character if not already loaded.
 * Replaces default values in client.chars[charid] with actual ini values.
 */
export const ensureCharIni = async (charid: number): Promise<any> => {
  const char = client.chars[charid];
  if (!char) return {};
  if (char.inifile) return char.inifile;

  const img = <HTMLImageElement>document.getElementById(`demo_${charid}`);
  let cini: any = {};

  const localChar = getLocalCharacterSync(char.name);
  const isRemote = !localChar && !!getRemoteCharacter(char.name);
  let iniFailed = false;
  try {
    const cinidata = localChar
      ? localChar.iniText
      : await fetchIniText(
          char.name,
          `${AO_HOST}characters/${encodeURI(char.name.toLowerCase())}/char.ini`,
        );
    if (isRemote) {
      seedRemoteCaseFromIni(char.name, cinidata, client.emote_extensions);
    }
    cini = iniParse(cinidata);
    iniLoadErrors.delete(char.name.toLowerCase());
  } catch (err) {
    cini = {};
    iniFailed = true;
    if (img) img.classList.add("noini");
    const reason = err instanceof Error ? err.message : String(err);
    iniLoadErrors.set(char.name.toLowerCase(), reason);
    console.warn(
      `character ${char.name} is missing from webAO (char.ini failed: ${reason})`,
    );
  }

  const default_options = {
    name: char.name,
    showname: char.name,
    side: "def",
    blips: "male",
    chat: "",
    category: "",
  };
  cini.options = Object.assign(default_options, cini.options);

  const default_emotions = {
    number: 0,
  };
  cini.emotions = Object.assign(default_emotions, cini.emotions);

  // Replace defaults with actual ini values
  char.showname = safeTags(cini.options.showname);
  char.blips = safeTags(cini.options.blips).toLowerCase();
  char.gender = safeTags(cini.options.gender).toLowerCase();
  char.side = safeTags(cini.options.side).toLowerCase();
  char.chat =
    cini.options.chat === ""
      ? safeTags(cini.options.category).toLowerCase()
      : safeTags(cini.options.chat).toLowerCase();
  char.icon = img ? img.src : "";
  // A failed load of a CDN character is usually transient (slow CDN, CORS or
  // mixed-content hiccup), so don't cache the empty ini: the next pick retries.
  if (!(iniFailed && isRemote)) char.inifile = cini;

  if (
    char.blips === "male" &&
    char.gender !== "male" &&
    char.gender !== ""
  ) {
    char.blips = char.gender;
  }

  return cini;
};

/**
 * Full character info load (used by iniEdit and handleMS ini-edit path).
 * Fetches icon + ini for a single character, replacing any existing data.
 */
export const handleCharacterInfo = async (chargs: string[], charid: number) => {
  const img = <HTMLImageElement>document.getElementById(`demo_${charid}`);
  if (chargs[0]) {
    img.alt = chargs[0];
    img.title = chargs[0];
    img.src = iconSrcFor(chargs[0]);
    if (client.chars[charid]) {
      client.chars[charid].name = safeTags(chargs[0]);
      client.chars[charid].inifile = null;
    } else {
      setupCharacterBasic(chargs, charid);
    }

    await ensureCharIni(charid);
  } else {
    console.warn(`missing charid ${charid}`);
    img.style.display = "none";
    const missingEntry = document.getElementById(`charlist_${charid}`);
    if (missingEntry) missingEntry.style.display = "none";
  }
};
