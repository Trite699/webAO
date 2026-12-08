/**
 * "Remote" characters: characters that live on someone else's CDN / asset
 * server and are streamed.
 * from there on demand nothing is downloaded or stored beyond the link.
 *
 * Unlike the zip-based local characters, a remote character CAN be shared:
 * when you speak as one, your client tags the character name with the CDN
 * location (see encodeRemoteName), and every other client that has this
 * feature registers it automatically and loads the sprites straight from
 * the CDN. Clients WITHOUT this feature only see the plain character name
 * and resolve it against their own asset host as usual -- there is no way
 * for a browser client to change that from the outside.
 *
 * Requirements on the CDN side: it must serve the usual AO layout
 * (<base>/char.ini, <base>/(a)emote.gif, ...) and ideally send
 * "Access-Control-Allow-Origin: *" so char.ini / animation timing can be
 * read. Plain <img> sprite loading works without CORS.
 */

const STORAGE_KEY = "webao_remote_characters";
const ACCEPT_KEY = "webao_accept_remote_characters";
const SHARE_KEY = "webao_share_remote_links";
/** Separator between the real character name and the encoded CDN location. */
export const REMOTE_SEP = "~cdn~";

export interface RemoteCharacter {
  /** Lowercased lookup key (matches how webAO builds character URLs). */
  name: string;
  displayName: string;
  /** Always ends with "/". */
  base: string;
}

const remotes = new Map<string, RemoteCharacter>();

function persist(): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(Array.from(remotes.values())),
    );
  } catch {
    /* storage unavailable -- still works for this session */
  }
}

function load(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    for (const r of JSON.parse(raw) as RemoteCharacter[]) {
      if (r?.name && r?.base) remotes.set(r.name, r);
    }
  } catch {
    /* ignore corrupt storage */
  }
}
load();

/** Whether incoming CDN tags from other players are honoured (default on). */
export function isAcceptingRemoteCharacters(): boolean {
  try {
    return localStorage.getItem(ACCEPT_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setAcceptRemoteCharacters(accept: boolean): void {
  try {
    localStorage.setItem(ACCEPT_KEY, accept ? "1" : "0");
  } catch {
    /* ignore */
  }
}

/**
 * Whether outgoing messages carry the CDN link (default OFF). Off means
 * everyone receives the plain character name, so anyone who already has that
 * character (AO2, any webAO) simply sees it. On is only useful when other
 * players run this patched webAO and DON'T have the character, because
 * clients without the patch can't understand the extra tag and will look for
 * a folder with that tagged name and find nothing.
 */
export function isSharingRemoteLinks(): boolean {
  try {
    return localStorage.getItem(SHARE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setShareRemoteLinks(share: boolean): void {
  try {
    localStorage.setItem(SHARE_KEY, share ? "1" : "0");
  } catch {
    /* ignore */
  }
}

/** Blocks loopback / LAN targets so a hostile tag can't probe your network. */
function isSafeHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) {
    return false;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
  }
  if (h.includes(":")) return false; // raw IPv6 literals
  return h.includes(".");
}

/**
 * Turns a user-supplied link into a normalized character base URL, or
 * throws a human-readable error. Accepts the folder link, or a direct link
 * to its char.ini.
 */
export function normalizeRemoteBase(link: string): string {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    throw new Error("That doesn't look like a valid link.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("Only http(s) links are supported.");
  }
  if (url.username || url.password) {
    throw new Error("Links with a username/password aren't supported.");
  }
  if (!isSafeHost(url.hostname)) {
    throw new Error("That host isn't allowed (local/private address).");
  }
  if (url.protocol === "http:" && window.location.protocol === "https:") {
    url.protocol = "https:"; // mixed content would be blocked anyway
  }
  let path = url.pathname.replace(/\/char\.ini$/i, "");
  if (!path.endsWith("/")) path += "/";
  if (!/\/characters\/[^/]+\/$/i.test(path) && path === "/") {
    throw new Error(
      "Paste the link to the character's folder, e.g. https://host/base/characters/Name/",
    );
  }
  return `${url.protocol}//${url.host}${path}`;
}

function nameFromBase(base: string): string {
  const seg = new URL(base).pathname.split("/").filter(Boolean).pop() ?? "";
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

export function registerRemoteCharacter(
  link: string,
  nameOverride?: string,
): RemoteCharacter {
  const base = normalizeRemoteBase(link);
  const displayName = (nameOverride || nameFromBase(base)).trim();
  if (!displayName) throw new Error("Couldn't work out a character name.");
  const record: RemoteCharacter = {
    name: displayName.toLowerCase(),
    displayName,
    base,
  };
  remotes.set(record.name, record);
  persist();
  void loadRemoteIndex(record);
  return record;
}

export function removeRemoteCharacter(name: string): void {
  remotes.delete(name.toLowerCase());
  persist();
}

export function listRemoteCharacters(): RemoteCharacter[] {
  return Array.from(remotes.values());
}

export function getRemoteCharacter(name: string): RemoteCharacter | undefined {
  return remotes.get(name.toLowerCase());
}

/**
 * CDN root (the folder that holds characters/, sounds/, misc/ ...) of a
 * registered remote character, always ending in "/". null when the name isn't
 * a remote character or its link isn't in the usual ".../characters/<Name>/"
 * layout.
 */
export function getRemoteCdnRoot(name: string | undefined): string | null {
  const rec = name ? remotes.get(name.toLowerCase()) : undefined;
  if (!rec) return null;
  const m = /^(.*\/)characters\/[^/]+\/$/i.exec(rec.base);
  return m ? m[1] : null;
}

/**
 * The misc folder of the CDN a remote character comes from
 * (".../base/misc/"), or null for characters that aren't remote. Misc assets
 * (shout bubbles / sounds, speedlines) are looked up there first.
 */
export function getRemoteMiscBase(name: string | undefined): string | null {
  const root = getRemoteCdnRoot(name);
  return root ? `${root}misc/` : null;
}

/**
 * Name to put in outgoing IC packets: always the plain name, unless the user
 * opted in to sharing links, in which case remote characters are sent as
 * "<name>~cdn~<host/path>" (scheme omitted, "!" prefix means http).
 */
export function encodeRemoteName(name: string): string {
  const rec = remotes.get(name.toLowerCase());
  if (!rec || !isSharingRemoteLinks()) return name;
  const u = new URL(rec.base);
  const loc = `${u.protocol === "http:" ? "!" : ""}${u.host}${u.pathname}`;
  return `${rec.displayName}${REMOTE_SEP}${loc}`;
}

/**
 * Splits an incoming character name. Returns the clean name, and registers
 * the CDN location when one is attached and incoming tags are accepted.
 */
export function ingestRemoteName(raw: string): string {
  const idx = raw.indexOf(REMOTE_SEP);
  if (idx === -1) return raw;
  const name = raw.slice(0, idx);
  let loc = raw.slice(idx + REMOTE_SEP.length);
  if (!name || !isAcceptingRemoteCharacters()) return name || raw;
  const scheme = loc.startsWith("!") ? "http" : "https";
  if (loc.startsWith("!")) loc = loc.slice(1);
  try {
    const existing = remotes.get(name.toLowerCase());
    const next = normalizeRemoteBase(`${scheme}://${loc}`);
    // Don't churn storage / override a link the user set up themselves.
    if (!existing) registerRemoteCharacter(next, name);
  } catch {
    /* malformed or disallowed tag: just use the plain name */
  }
  return name;
}

const pathIndex = new Map<string, Map<string, string>>();
const INDEX_PREFIX = "webao_remote_index:";

function indexFor(name: string): Map<string, string> {
  const key = name.toLowerCase();
  let m = pathIndex.get(key);
  if (!m) {
    m = new Map();
    pathIndex.set(key, m);
  }
  return m;
}

interface AuthIndex {
  paths: Set<string>;
  /** The listing covers the whole folder (nothing truncated / skipped). */
  complete: boolean;
  /** Loaded from the network this session (not from the localStorage cache). */
  fresh: boolean;
}
const authIndex = new Map<string, AuthIndex>();

/** Records a real file list (GitHub tree / directory listing) for a character. */
export function setAuthoritativeIndex(
  name: string,
  paths: string[],
  complete: boolean,
  fresh: boolean,
): void {
  authIndex.set(name.toLowerCase(), {
    paths: new Set(paths.map((p) => p.toLowerCase())),
    complete,
    fresh,
  });
}

/**
 * Whether a file (lower-cased path inside the character folder) exists,
 * according to a real file list, with no network probing:
 *  - "yes": the list has it.
 *  - "no": the list is complete and was fetched this session, so absence is
 *    trustworthy (lets a webp-only character skip the .gif/.png/.apng probes).
 *  - "unknown": no list, or only a cached / partial one.
 */
export function remoteFileVerdict(
  name: string,
  lowerPath: string,
): "yes" | "no" | "unknown" {
  const a = authIndex.get(name.toLowerCase());
  if (!a) return "unknown";
  if (a.paths.has(lowerPath.toLowerCase())) return "yes";
  return a.complete && a.fresh ? "no" : "unknown";
}

/** Real-cased path (relative to the character folder) for a lower-cased one. */
export function lookupRemotePath(name: string, lowerPath: string): string | undefined {
  return pathIndex.get(name.toLowerCase())?.get(lowerPath.toLowerCase());
}

export function rememberRemotePath(name: string, realPath: string): void {
  indexFor(name).set(realPath.toLowerCase(), realPath);
}

/** Case variants worth probing on a CDN with no index: "normala.webp" ->
 *  "Normala.webp", and Title-Case per hyphen/space word of each segment. */
export function caseVariants(path: string): string[] {
  const cap = (w: string) => (w ? w[0].toUpperCase() + w.slice(1) : w);
  const segs = path.split("/");
  const variants = new Set<string>();
  variants.add(segs.map(cap).join("/"));
  variants.add(
    segs.map((sg) => sg.split("-").map(cap).join("-")).join("/"),
  );
  variants.add(
    segs.map((sg, i) => (i === segs.length - 1 ? cap(sg) : sg)).join("/"),
  );
  variants.delete(path);
  return Array.from(variants);
}

/** owner/repo/branch/path of a raw.githubusercontent.com character folder. */
function parseGithubRaw(base: string) {
  const u = new URL(base);
  if (u.hostname !== "raw.githubusercontent.com") return null;
  const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts.length < 4) return null;
  const [owner, repo, ...rest] = parts;
  if (rest[0] === "refs" && rest[1] === "heads") rest.splice(0, 2);
  const [branch, ...dir] = rest;
  if (!branch || dir.length === 0) return null;
  return { owner, repo, branch, dir: dir.join("/") };
}

/** Fetches the character folder's file list from GitHub (one API call). */
export async function loadRemoteIndex(rec: RemoteCharacter): Promise<void> {
  const gh = parseGithubRaw(rec.base);
  if (!gh) {
    await loadListingIndex(rec);
    return;
  }
  const cacheKey = INDEX_PREFIX + rec.name;
  const idx = indexFor(rec.name);
  try {
    const cached = localStorage.getItem(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached) as {
        base: string;
        paths: string[];
        complete?: boolean;
      };
      if (parsed.base === rec.base) {
        parsed.paths.forEach((p) => idx.set(p.toLowerCase(), p));
        setAuthoritativeIndex(rec.name, parsed.paths, !!parsed.complete, false);
        return;
      }
    }
  } catch {
    /* fall through to network */
  }
  try {
    const ref = encodeURIComponent(`${gh.branch}:${gh.dir}`);
    const res = await fetch(
      `https://api.github.com/repos/${gh.owner}/${gh.repo}/git/trees/${ref}?recursive=1`,
    );
    if (!res.ok) return;
    const data = (await res.json()) as {
      tree?: { path: string; type: string }[];
      truncated?: boolean;
    };
    const paths = (data.tree ?? [])
      .filter((t) => t.type === "blob")
      .map((t) => t.path);
    paths.forEach((p) => idx.set(p.toLowerCase(), p));
    const complete = !data.truncated;
    setAuthoritativeIndex(rec.name, paths, complete, true);
    try {
      localStorage.setItem(
        cacheKey,
        JSON.stringify({ base: rec.base, paths, complete }),
      );
    } catch {
      /* cache is optional */
    }
  } catch {
    /* offline / rate limited: probing fallback still works */
  }
}

// Rebuild indexes for characters saved in an earlier session.
remotes.forEach((rec) => {
  void loadRemoteIndex(rec);
});

const SEED_EXTS = [".webp", ".apng", ".gif", ".png", ".avif"];

/**
 * CDNs without a file list (anything but raw.githubusercontent.com) are
 * usually case-sensitive, while webAO lowercases every name it reads from
 * char.ini ("Normal" -> "normal"), so sprites like "(a)/Normal.webp" or
 * "anim/NormalTA.webp" 404. The raw char.ini still has the author's real
 * spelling, so register each emote's preanim/sprite under its lowercase key
 * (for the (a)/(b)/no-prefix variants webAO requests) -- the same index the
 * GitHub file list fills, which is why GitHub-hosted characters already work.
 */
export function seedRemoteCaseFromIni(
  name: string,
  iniText: string,
  extensions: string[] = [],
): void {
  if (!getRemoteCharacter(name)) return;
  const idx = indexFor(name);
  const exts = new Set(SEED_EXTS);
  extensions.forEach((e) => exts.add(e.replace(/\.static$/i, "")));
  let inEmotions = false;
  for (const raw of iniText.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    const sec = /^\[\s*([^\]]*)\s*\]$/.exec(line);
    if (sec) {
      inEmotions = sec[1].trim().toLowerCase() === "emotions";
      continue;
    }
    if (!inEmotions) continue;
    const m = /^\d+\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const parts = m[1].split("#").map((x) => x.trim());
    for (const base of [parts[1], parts[2]]) {
      if (!base || base === "-") continue;
      for (const prefix of ["", "(a)", "(b)"]) {
        for (const ext of exts) {
          const real = `${prefix}${base}${ext}`;
          const key = real.toLowerCase();
          if (!idx.has(key)) idx.set(key, real);
        }
      }
    }
  }
}

/**
 * Entries of an Apache / nginx / Caddy style auto-index page: relative links
 * only (no "?sort" links, parent "../", absolute paths or other hosts).
 * Folders end in "/". Names are URL-decoded.
 */
export function parseDirectoryListing(
  html: string,
): { name: string; dir: boolean }[] {
  const out: { name: string; dir: boolean }[] = [];
  const re = /href\s*=\s*["']([^"'#]+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const href = m[1];
    if (href.startsWith("?") || href.startsWith("/") || href.startsWith("."))
      continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
    let name = href;
    try {
      name = decodeURIComponent(href);
    } catch {
      /* keep the raw link */
    }
    out.push({ name, dir: name.endsWith("/") });
  }
  return out;
}

const LISTING_MAX_DIRS = 40;
const LISTING_MAX_DEPTH = 3;
const LISTING_MAX_FILES = 3000;

/**
 * For CDNs that aren't GitHub: if the character folder has a browsable
 * directory listing (and CORS lets us read it), index every file in it so
 * sprites resolve to their exact on-disk spelling -- including names no
 * guess can get right, like "DryHeave". Fails silently when there's no
 * listing; the char.ini spellings and case variants still apply.
 */
async function loadListingIndex(rec: RemoteCharacter): Promise<void> {
  const cacheKey = INDEX_PREFIX + rec.name;
  const idx = indexFor(rec.name);
  try {
    const cached = localStorage.getItem(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached) as {
        base: string;
        paths: string[];
        complete?: boolean;
      };
      if (parsed.base === rec.base && parsed.paths.length > 0) {
        // Use the cached list right away (positives only), then refresh it
        // below: a CDN of your own has no rate limit, so staying current is
        // cheap and lets "file is missing" answers be trusted this session.
        parsed.paths.forEach((p) => idx.set(p.toLowerCase(), p));
        setAuthoritativeIndex(rec.name, parsed.paths, !!parsed.complete, false);
      }
    }
  } catch {
    /* fall through to network */
  }
  const paths: string[] = [];
  let dirsSeen = 0;
  let complete = true;
  const walk = async (rel: string, depth: number): Promise<void> => {
    if (dirsSeen >= LISTING_MAX_DIRS || paths.length >= LISTING_MAX_FILES) {
      complete = false;
      return;
    }
    dirsSeen += 1;
    let html: string;
    try {
      const res = await fetch(
        rec.base + rel.split("/").map(encodeURIComponent).join("/"),
      );
      if (!res.ok) {
        complete = false;
        return;
      }
      html = await res.text();
    } catch {
      complete = false;
      return; // no CORS / offline / no listing
    }
    const subdirs: string[] = [];
    for (const e of parseDirectoryListing(html)) {
      if (e.dir) {
        if (depth < LISTING_MAX_DEPTH) subdirs.push(rel + e.name);
        else complete = false;
      } else {
        paths.push(rel + e.name);
      }
    }
    await Promise.all(subdirs.map((d) => walk(d, depth + 1)));
  };
  await walk("", 0);
  if (paths.length === 0) return;
  paths.forEach((p) => idx.set(p.toLowerCase(), p));
  setAuthoritativeIndex(rec.name, paths, complete, true);
  try {
    localStorage.setItem(
      cacheKey,
      JSON.stringify({ base: rec.base, paths, complete }),
    );
  } catch {
    /* cache is optional */
  }
}
