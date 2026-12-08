import { getRemoteUrl } from "../utils/resolveLocalAsset";

/** A request that gets no answer at all fails instead of hanging forever. */
const REQUEST_TIMEOUT_MS = 20000;

const rawRequestBuffer = (url) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.responseType = "arraybuffer";
    xhr.addEventListener("error", () => {
      const err = new Error(`Request for ${url} failed: ${xhr.statusText}`);
      err.code = xhr.status;
      reject(err);
    });
    xhr.addEventListener("abort", () => {
      const err = new Error(`Request for ${url} was aborted!`);
      err.code = xhr.status;
      reject(err);
    });
    xhr.addEventListener("load", () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        const err = new Error(
          `Request for ${url} failed with status code ${xhr.status}`,
        );
        err.code = xhr.status;
        reject(err);
      } else {
        resolve(xhr.response);
      }
    });
    xhr.open("GET", getRemoteUrl(url) ?? url, true);
    xhr.send();
  });

// The animation helpers (length, frame timing, loop count) each download the
// very same sprite. Share one download between them, and keep a few recent
// ones so the next helper doesn't fetch it again. Bounded so a character with
// hundreds of big animated sprites can't pile up memory.
const bufferCache = new Map();
const BUFFER_CACHE_MAX_ENTRIES = 8;
const BUFFER_CACHE_MAX_BYTES = 8 * 1024 * 1024;

/**
 * Make a GET request for a specific URI.
 * @param {string} url the URI to be requested
 * @returns response data
 * @throws {Error} if status code is not 2xx, or a network error occurs
 */
export async function requestBuffer(url) {
  if (url.startsWith("blob:")) return rawRequestBuffer(url);
  // Key by what is really fetched, so "<cdn char url>" and its resolved CDN
  // URL share an entry.
  const key = getRemoteUrl(url) ?? url;
  const hit = bufferCache.get(key);
  if (hit !== undefined) return hit;
  const promise = rawRequestBuffer(url);
  bufferCache.set(key, promise);
  promise.then(
    (buf) => {
      if (buf && buf.byteLength > BUFFER_CACHE_MAX_BYTES) {
        bufferCache.delete(key);
      }
    },
    () => bufferCache.delete(key),
  );
  while (bufferCache.size > BUFFER_CACHE_MAX_ENTRIES) {
    bufferCache.delete(bufferCache.keys().next().value);
  }
  return promise;
}

const inflight = new Map();

export const request = (url) => {
  // char.ini is asked for by several parts of the client at once (emote list,
  // frame effects, pose tags); share the one in-flight download.
  const pending = inflight.get(url);
  if (pending !== undefined) return pending;
  const promise = new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.responseType = "text";
    xhr.timeout = REQUEST_TIMEOUT_MS;
    xhr.addEventListener("error", () => {
      const err = new Error(`Request for ${url} failed: ${xhr.statusText}`);
      err.code = xhr.status;
      reject(err);
    });
    xhr.addEventListener("timeout", () => {
      const err = new Error(`Request for ${url} timed out`);
      err.code = xhr.status;
      reject(err);
    });
    xhr.addEventListener("abort", () => {
      const err = new Error(`Request for ${url} was aborted!`);
      err.code = xhr.status;
      reject(err);
    });
    xhr.addEventListener("load", () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        const err = new Error(
          `Request for ${url} failed with status code ${xhr.status}`,
        );
        err.code = xhr.status;
        reject(err);
      } else {
        resolve(xhr.response);
      }
    });
    xhr.open("GET", getRemoteUrl(url) ?? url, true);
    xhr.send();
  });
  inflight.set(url, promise);
  const done = () => inflight.delete(url);
  promise.then(done, done);
  return promise;
};
export default request;
