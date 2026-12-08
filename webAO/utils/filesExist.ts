import { fileExistsExact, fileExistsVariants } from "./fileExists";
import { resolveAssetUrl } from "./resolveLocalAsset";

/**
 * Index of the first URL (in priority order) that exists, or -1.
 *
 * Two parallel passes instead of a probe chain per URL: first every exact URL
 * at once, and only if none exists, every case-variant spelling at once. A
 * character whose files are spelled the way webAO expects therefore costs one
 * round trip no matter how many extensions are tried, and a miss costs two
 * instead of one-per-variant-per-extension.
 */
export async function firstExistingIndex(urls: string[]): Promise<number> {
  const exact = await Promise.all(urls.map((u) => fileExistsExact(u)));
  const hit = exact.indexOf(true);
  if (hit >= 0) return hit;
  const variants = await Promise.all(urls.map((u) => fileExistsVariants(u)));
  return variants.indexOf(true);
}

/**
 * This function takes a list of urls and returns the first one that exists.
 * It checks all the URLs in parallel.
 * @param urls the list of URLs to check
 * @returns either the first URL that exists or null if none were found
 */
export default async function filesExist(
  urls: string[],
): Promise<string | null> {
  const i = await firstExistingIndex(urls);
  return i < 0 ? null : resolveAssetUrl(urls[i]);
}
