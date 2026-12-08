import {
  getLocalOverrideUrl,
  getRemoteIndexVerdict,
  getRemoteUrl,
  getRemoteUrlVariants,
} from "./resolveLocalAsset";
import { rememberRemotePath } from "./remoteCharacterStore";

type HeadResult = "ok" | "missing" | "unknown";

/** "unknown" = the request itself failed (network error / CORS-blocked). */
function headOk(target: string): Promise<HeadResult> {
  return new Promise<HeadResult>((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("HEAD", target);
    xhr.onload = () =>
      resolve(xhr.readyState === 4 && xhr.status === 200 ? "ok" : "missing");
    xhr.onerror = () => resolve("unknown");
    xhr.send(null);
  });
}

const IMAGE_EXT = /\.(png|webp|gif|apng|jpe?g)$/i;
const AUDIO_EXT = /\.(opus|ogg|mp3|wav)$/i;

function isCrossOrigin(target: string): boolean {
  try {
    return new URL(target, window.location.href).origin !== window.location.origin;
  } catch {
    return false;
  }
}

/**
 * CORS-free fallback for CDNs that don't send Access-Control-Allow-Origin:
 * a HEAD to them fails, but an <img>/<audio> can still load the file.
 */
function loadsAsMedia(target: string, timeoutMs = 6000): Promise<boolean> {
  const path = target.split(/[?#]/)[0];
  const isImage = IMAGE_EXT.test(path);
  const isAudio = AUDIO_EXT.test(path);
  if (!isImage && !isAudio) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const el: HTMLImageElement | HTMLAudioElement = isImage
      ? new Image()
      : new Audio();
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      el.removeAttribute("src");
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    el.addEventListener("error", () => done(false), { once: true });
    if (isImage) {
      el.addEventListener("load", () => done(true), { once: true });
    } else {
      (el as HTMLAudioElement).preload = "metadata";
      el.addEventListener("loadedmetadata", () => done(true), { once: true });
      el.addEventListener("canplay", () => done(true), { once: true });
    }
    el.src = target;
  });
}

/**
 * Origins whose HEAD requests fail outright (no CORS headers). Once seen, image
 * and audio probes on them go straight to the <img>/<audio> check instead of
 * paying for a HEAD that can't succeed first -- halves the latency of every
 * probe against such a CDN.
 */
const headBlockedOrigins = new Set<string>();

function originOf(target: string): string {
  try {
    return new URL(target, window.location.href).origin;
  } catch {
    return "";
  }
}

async function exists(target: string): Promise<boolean> {
  const path = target.split(/[?#]/)[0];
  const isMedia = IMAGE_EXT.test(path) || AUDIO_EXT.test(path);
  const cross = isCrossOrigin(target);
  if (isMedia && cross && headBlockedOrigins.has(originOf(target))) {
    return loadsAsMedia(target);
  }
  const r = await headOk(target);
  if (r === "ok") return true;
  if (r === "unknown" && cross) {
    if (isMedia) headBlockedOrigins.add(originOf(target));
    return loadsAsMedia(target);
  }
  return false;
}

/** How long a "missing" answer is remembered before it may be re-probed. */
const MISS_TTL_MS = 15000;

function remember(
  store: Map<string, Promise<boolean>>,
  key: string,
  promise: Promise<boolean>,
): Promise<boolean> {
  store.set(key, promise);
  // Hits are kept for the session. Misses are only remembered briefly: long
  // enough that a burst of lookups doesn't hammer a missing file, short enough
  // that a transient failure (slow response, DNS hiccup) isn't permanent.
  promise.then((ok) => {
    if (!ok) {
      setTimeout(() => {
        if (store.get(key) === promise) store.delete(key);
      }, MISS_TTL_MS);
    }
  });
  return promise;
}

const exactCache = new Map<string, Promise<boolean>>();
const variantCache = new Map<string, Promise<boolean>>();

/**
 * Does exactly this URL exist? (For a CDN character: at the spelling webAO
 * currently believes in -- see rememberRemotePath.) One request at most, and
 * none when a real file list already knows the answer.
 */
export function fileExistsExact(url: string): Promise<boolean> {
  const verdict = getRemoteIndexVerdict(url);
  if (verdict === "yes") return Promise.resolve(true);
  if (verdict === "no") return Promise.resolve(false);

  // Keyed by the URL actually requested, so learning a character's real
  // spelling (a new target) isn't answered by an old miss.
  const target = getRemoteUrl(url) ?? url;
  const hit = exactCache.get(target);
  if (hit !== undefined) return hit;

  // Every character-asset URL webAO builds follows the same
  // ".../characters/<n>/<filename>" shape. If <n> is a locally imported
  // character and it has that file, skip the network entirely -- this is what
  // makes fully-local custom characters work without ever being uploaded.
  if (getLocalOverrideUrl(url) !== null) {
    return remember(exactCache, target, Promise.resolve(true));
  }
  return remember(exactCache, target, exists(target));
}

/**
 * Case-sensitive CDNs: tries the other spellings of a CDN character's file
 * (see getRemoteUrlVariants) all at once instead of one after another, and
 * remembers the one that works. false for non-CDN characters.
 */
export function fileExistsVariants(url: string): Promise<boolean> {
  if (getRemoteIndexVerdict(url) !== "unknown") {
    // A real file list already told us the exact answer in fileExistsExact.
    return Promise.resolve(false);
  }
  const hit = variantCache.get(url);
  if (hit !== undefined) return hit;
  const variants = getRemoteUrlVariants(url);
  if (variants.length === 0) return Promise.resolve(false);

  const promise = (async () => {
    const results = await Promise.all(variants.map((v) => exists(v.url)));
    const i = results.indexOf(true);
    if (i < 0) return false;
    rememberRemotePath(variants[i].name, variants[i].path);
    return true;
  })();
  return remember(variantCache, url, promise);
}

export default async function fileExists(url: string): Promise<boolean> {
  if (await fileExistsExact(url)) return true;
  return fileExistsVariants(url);
}
