import { getLocalCharacterSync } from "./localCharacterStore";
import {
  getRemoteCharacter,
  lookupRemotePath,
  caseVariants,
  remoteFileVerdict,
} from "./remoteCharacterStore";

// Object URLs are cheap to create but should be created once per blob and
// reused, rather than minted fresh (and leaked) on every lookup.
const blobUrlCache = new Map<string, string>();

export function isLocalCharacterName(charactername: string): boolean {
  return !!getLocalCharacterSync(charactername);
}

/**
 * Looks up a single file within a locally-imported character by filename
 * (e.g. "(a)happy.gif", "char_icon.png"), returning a cached blob object
 * URL, or null if that character/file isn't stored locally.
 */
export function resolveLocalFile(
  charactername: string,
  filename: string,
): string | null {
  const record = getLocalCharacterSync(charactername);
  if (!record) return null;

  const key = filename.toLowerCase();
  let blob = record.files[key];

  // --- DOUBLE-PREFIX FIX ---
  // If webAO prepends (a) or (b) to an emote name that ALREADY starts with (a) or (b)
  // (e.g. requesting "(a)(a)lobster.gif" for an INI entry defined as "(a)lobster"),
  // strip the extra wrapper and look up the real file "(a)lobster.gif".
  if (!blob) {
    const doublePrefixMatch = /^(\(a\)|\(b\))(\(a\)|\(b\))(.+)$/.exec(key);
    if (doublePrefixMatch) {
      const actualFile = `${doublePrefixMatch[2]}${doublePrefixMatch[3]}`;
      blob = record.files[actualFile];
    }
  }
  // -------------------------

  if (!blob) {
    // webAO's URL builders always construct "(a)"/"(b)" as a filename
    // PREFIX (e.g. "(a)normal.webp"), but some character packs (Case
    // Cafe/KFO-style) instead organize idle/talking sprites into "(a)/"
    // and "(b)/" SUBFOLDERS (e.g. "(a)/normal.webp"). Retry with a folder
    // separator inserted after the prefix before giving up.
    const prefixMatch = /^(\(a\)|\(b\))(.+)$/.exec(key);
    if (prefixMatch) {
      blob = record.files[`${prefixMatch[1]}/${prefixMatch[2]}`];
    }
  }

  // If the file STILL isn't found, check if it's hiding inside an "anim/" subfolder
  if (!blob) {
    blob = record.files[`anim/${key}`];
  }
  
  // Sometimes webAO fucks shit up
  if (!blob) {
    const prefixMatch = /^(\(a\)|\(b\))(.+)$/.exec(key);
    if (prefixMatch) {
      blob = record.files[`anim/${prefixMatch[2]}`];
    }
  }
  // ------------------------

  // --- FLEXIBLE SUBFOLDER FALLBACK ---
  // Files with no "(a)"/"(b)" prefix -- preanims, above all -- don't
  // match any of the prefix-based subfolder patterns above, so a pack
  // that stores them anywhere other than the zip root or literally
  // "anim/" (e.g. alongside idle/talking inside "(a)/"/"(b)/", or a
  // custom "sprites/"/"emotions/" folder) was silently falling through
  // to the network here, even though the same style of pack resolves
  // idle/talking correctly. Scan every file in the zip for one whose
  // basename matches, the same way the __base__ (sounds/background/
  // evidence) lookup above already does.
  if (!blob) {
    for (const [fileKey, fileBlob] of Object.entries(record.files)) {
      const basename = fileKey.split("/").pop();
      if (basename === key) {
        blob = fileBlob;
        break;
      }
    }
  }
  // ------------------------------------

  if (!blob) return null;

  const cacheKey = `${record.name}::${key}`;
  const cached = blobUrlCache.get(cacheKey);
  if (cached) return cached;

  const url = URL.createObjectURL(blob);
  blobUrlCache.set(cacheKey, url);
  return url;
}

/**
 * Every URL builder in webAO follows the same
 * "<host>characters/<name>/<filename>" shape (see setEmote.ts,
 * preloadMessageAssets.ts, handleCharacterInfo.ts). Parsing it back out
 * lets a single interception point (fileExists.ts) cover every caller
 * without each of them needing to know about local characters directly.
 */
export function parseCharacterAssetUrl(
  url: string,
): { charactername: string; filename: string } | null {
  const match = /characters\/([^/]+)\/(.+)$/.exec(url);
  if (!match) return null;
  try {
    return {
      charactername: decodeURIComponent(match[1]),
      filename: decodeURIComponent(match[2]),
    };
  } catch {
    return null;
  }
}

/**
 * Given a URL webAO would normally fetch over the network, returns a local
 * blob URL to use instead if it resolves to a locally-imported character's
 * file, or null if it should fall through to the normal network path.
 */
export function getLocalOverrideUrl(url: string): string | null {
  // --- BASE FOLDER INTERCEPTOR (Flexible Subfolder Support) ---
  // Catch requests for global sounds, backgrounds, and evidence
  if (url.includes("/background/") || url.includes("/sounds/") || url.includes("/evidence/")) {
    const baseRecord = getLocalCharacterSync("__base__");
    if (baseRecord) {
      const match = url.match(/(sounds|background|evidence)\/.*$/i);
      if (match) {
        const rawPath = match[0].split("?")[0];
        const relativePath = decodeURIComponent(rawPath).toLowerCase();
        
        // 1. Try exact path match first
        let fileBlob = baseRecord.files[relativePath];

        // 2. Flexible Fallback: If it's buried in a custom subfolder (e.g. inside an "sfx/" or custom folder),
        // scan all files in the zip for a matching filename at the end!
        if (!fileBlob) {
          const targetFilename = relativePath.split("/").pop();
          if (targetFilename) {
            for (const [key, blob] of Object.entries(baseRecord.files)) {
              if (key.toLowerCase().endsWith("/" + targetFilename) || key.toLowerCase() === targetFilename) {
                fileBlob = blob;
                break;
              }
            }
          }
        }

        if (fileBlob) {
          const cacheKey = `__base__::${relativePath}`;
          if (blobUrlCache.has(cacheKey)) return blobUrlCache.get(cacheKey)!;
          const blobUrl = URL.createObjectURL(fileBlob);
          blobUrlCache.set(cacheKey, blobUrl);
          return blobUrl;
        }
      }
    }
  }
  // -------------------------------------------------------------

  const parsed = parseCharacterAssetUrl(url);
  if (!parsed) return null;

  const record = getLocalCharacterSync(parsed.charactername);
  if (!record) {
    // eslint-disable-next-line no-console
    console.log(
      `[webAO DEBUG] "${parsed.charactername}" is NOT recognized as a locally-imported character ` +
      `(getLocalCharacterSync returned nothing) -- for URL: ${url}`,
    );
    return null; // not a locally-imported character -- fall through silently
  }

  const resolved = resolveLocalFile(parsed.charactername, parsed.filename);

  // eslint-disable-next-line no-console
  console.log(
    `[webAO DEBUG] lookup for "${parsed.filename}" on local character "${parsed.charactername}": ` +
    `${resolved ? `FOUND -> ${resolved}` : "NOT FOUND"}` +
    (resolved ? "" : `\n  All stored file keys for this character:\n  ${Object.keys(record.files).join("\n  ")}`),
  );

  return resolved;
}

/** Tries each icon extension in order against a local character's files. */
export function getLocalIconUrl(
  charactername: string,
  iconExtensions: string[],
): string | null {
  for (const ext of iconExtensions) {
    const url = resolveLocalFile(charactername, `char_icon${ext}`);
    if (url) return url;
  }
  return null;
}

/**
 * If the URL is a "characters/<name>/<file>" URL for a registered remote
 * (CDN) character, returns the equivalent URL on that CDN; otherwise null.
 * Local zip imports take priority, so callers check getLocalOverrideUrl first.
 * This does NOT imply the file exists -- callers still probe it (fileExists).
 */
export function getRemoteUrl(url: string): string | null {
  const parsed = parseCharacterAssetUrl(url);
  if (!parsed) return null;
  const remote = getRemoteCharacter(parsed.charactername);
  if (!remote) return null;
  if (getLocalCharacterSync(parsed.charactername)) return null;
  const wanted = parsed.filename.split("?")[0];
  const real = lookupRemotePath(parsed.charactername, wanted) ?? wanted;
  const path = real.split("/").map(encodeURIComponent).join("/");
  return `${remote.base}${path}`;
}

/**
 * Other-case spellings of a remote character file URL, for CDNs that are
 * case-sensitive and have no known file list. [] if not a remote character.
 */
export function getRemoteUrlVariants(
  url: string,
): { name: string; path: string; url: string }[] {
  const parsed = parseCharacterAssetUrl(url);
  if (!parsed) return [];
  const remote = getRemoteCharacter(parsed.charactername);
  if (!remote) return [];
  const wanted = parsed.filename.split("?")[0];
  const indexed = lookupRemotePath(parsed.charactername, wanted);
  // getRemoteUrl already tried the indexed (real-case) spelling; the plain
  // lowercase one is the next best guess for CDNs with lowercase files.
  const candidates = Array.from(
    new Set(
      indexed && indexed !== wanted
        ? [wanted, ...caseVariants(indexed), ...caseVariants(wanted)]
        : caseVariants(wanted),
    ),
  ).filter((c) => c !== indexed);
  return candidates.map((path) => ({
    name: parsed.charactername,
    path,
    url: `${remote.base}${path.split("/").map(encodeURIComponent).join("/")}`,
  }));
}

/** Local override, else remote CDN rewrite, else the URL unchanged. */
export function resolveAssetUrl(url: string): string {
  return getLocalOverrideUrl(url) ?? getRemoteUrl(url) ?? url;
}

/**
 * For a CDN character with a real file list, answers whether the file at this
 * "characters/<n>/<file>" URL exists without touching the network; "unknown"
 * for everything else (local characters, no list, partial list).
 */
export function getRemoteIndexVerdict(url: string): "yes" | "no" | "unknown" {
  const parsed = parseCharacterAssetUrl(url);
  if (!parsed) return "unknown";
  if (!getRemoteCharacter(parsed.charactername)) return "unknown";
  if (getLocalCharacterSync(parsed.charactername)) return "unknown";
  return remoteFileVerdict(
    parsed.charactername,
    parsed.filename.split("?")[0],
  );
}
