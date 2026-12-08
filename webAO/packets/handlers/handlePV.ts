import { client } from "../../client";
import { firstExistingIndex } from "../../utils/filesExist";
import { updateActionCommands } from "../../dom/updateActionCommands";
import { pickEmotion } from "../../dom/pickEmotion";
import { AO_HOST } from "../../client/aoHost";
import {
  ensureCharIni,
  getCharIniError,
} from "../../client/handleCharacterInfo";
import { resolveAssetUrl } from "../../utils/resolveLocalAsset";
import { refreshCustomShouts } from "../../client/customShoutPicker";
import { loadSoundList } from "../../client/loadSoundList";

function addEmoteButton(i: number, imgurl: string, desc: string) {
  const emotesList = document.getElementById("client_emo");
  const emote_item = new Image();
  emote_item.id = "emo_" + i;
  emote_item.className = "emote_button";
  emote_item.src = resolveAssetUrl(imgurl);
  emote_item.alt = desc;
  emote_item.title = desc;
  // Big characters have dozens or hundreds of buttons; let the browser fetch
  // only the ones that are actually on screen instead of all of them at once
  // (which also starves the requests that load the character's sprites).
  emote_item.loading = "lazy";
  emote_item.decoding = "async";
  emote_item.onclick = () => {
    window.pickEmotion(i);
  };
  emotesList.appendChild(emote_item);
}

/**
 * Handles the server's assignment of a character for the player to use.
 * PV # playerID (unused) # CID # character ID
 * @param {Array} args packet arguments
 */
export const handlePV = async (args: string[]) => {
  client.charID = Number(args[3]);
  document.getElementById("client_waiting")!.style.display = "none";
  document.getElementById("client_charselect")!.style.display = "none";

  const me = client.chars[client.charID];
  client.selectedEmote = -1;
  const { emotes } = client;
  const emotesList = document.getElementById("client_emo");
  emotesList.style.display = "";
  emotesList.innerHTML = ""; // Clear emote box
  const ini = await ensureCharIni(client.charID);
  loadSoundList(me.name);
  me.side = ini.options.side;
  updateActionCommands(me.side);
  // iniParse yields strings ("45"); big characters may also omit/misstate
  // "number", so fall back to the highest numeric key in [Emotions].
  let emoteCount = Number(ini.emotions.number) || 0;
  if (emoteCount === 0) {
    emoteCount = Object.keys(ini.emotions)
      .filter((k) => /^\d+$/.test(k))
      .reduce((max, k) => Math.max(max, Number(k)), 0);
  }
  ini.emotions.number = emoteCount;
  if (emoteCount === 0) {
    const iniError = getCharIniError(me.name);
    emotesList.innerHTML = `<span
					id="emo_0"
					alt="unavailable"
					class="emote_button">No emotes available</span>`;
    if (iniError) {
      console.error(`Couldn't load char.ini for ${me.name}: ${iniError}`);
      const note = document.createElement("div");
      note.style.cssText = "font-size:0.8em;opacity:0.8;";
      note.textContent = `Couldn't load char.ini (${iniError}). If this is a CDN character, check the CDN allows CORS and is reachable over HTTPS.`;
      emotesList.appendChild(note);
    }
  } else {
    // Probe extensions once using button1_off, then reuse for all emotes
    const charPath = `${AO_HOST}characters/${encodeURI(me.name.toLowerCase())}/emotions/`;
    // All extensions are checked at once (not one round trip each).
    const extIdx = await firstExistingIndex(
      client.emotions_extensions.map(
        (extension) => `${charPath}button1_off${extension}`,
      ),
    );
    const emoteExtension =
      client.emotions_extensions[extIdx >= 0 ? extIdx : 0];

    for (let i = 1; i <= emoteCount; i++) {
      try {
        // FIX: Trim every element to remove invisible \r carriage returns
        const emoteinfo = ini.emotions[i].split("#").map((str: string) => str.trim());
        if (emoteinfo[4] === undefined || emoteinfo[4] === "") {
          emoteinfo[4] = "1";
        }
        let esfx;
        let esfxd;
        try {
          esfx = ini.soundn?.[i]?.trim() || "0";
          esfxd = ini.soundt?.[i] ? Number(ini.soundt[i].trim()) : 0;
        } catch (e) {
          esfx = "0";
          esfxd = 0;
        }

        const url = `${charPath}button${i}_off${emoteExtension}`;
        
        // Preserve case and keep explicit INI formatting like (a)lobster
        const preanimName = emoteinfo[1];
        const animName = emoteinfo[2];

        // Per-frame effects live in char.ini as one section per animation,
        // e.g. "[guitarpound_FrameSFX]" with "53 = sfx-deskslam". iniParse
        // lowercases both section and key names, so section lookups here
        // must be lowercase too. There's one section per phase: preanim
        // uses the preanim sprite's section, talking/idle both use the
        // "emote" sprite's section (AO2 char.ini has no separate idle name).
        const packPhases = (suffix: string): string => {
          const sections = [preanimName.toLowerCase(), animName.toLowerCase(), animName.toLowerCase()].map(
            (name) => ini[`${name}_${suffix}`],
          );
          const parts = sections.map((sec) => {
            if (!sec) return "";
            return Object.entries(sec)
              .map(([frame, val]) => `${frame}=${val}`)
              .join("|");
          });
          // Leading "|" before each phase's data: frameEffects.ts's
          // splitPhases() skips index 0 after splitting on "|", so an
          // empty first segment is intentional, not a placeholder to fill.
          return parts.every((p) => p === "")
            ? ""
            : `${parts.map((p) => `|${p}`).join("^")}^`;
        };

        emotes[i] = {
          desc: emoteinfo[0].toLowerCase(),
          preanim: preanimName,
          emote: animName,
          zoom: Number(emoteinfo[3]) || 0,
          deskmod: Number(emoteinfo[4]),
          sfx: esfx.toLowerCase(),
          sfxdelay: esfxd,
          frame_screenshake: packPhases("framescreenshake"),
          frame_realization: packPhases("framerealization"),
          frame_sfx: packPhases("framesfx"),
          button: url,
        };

        addEmoteButton(i, url, emotes[i].desc);

        if (i === 1) pickEmotion(1);
      } catch (e) {
        console.error(`missing emote ${i}`);
      }
    }
  }

  // Custom shouts come from char.ini [Shouts] (Custom_Name, Cross_Name, ...)
  // and may be webp / apng / png (not just custom.gif).
  await refreshCustomShouts(me.name, ini.shouts);
};
