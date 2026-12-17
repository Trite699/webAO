import JSZip from "jszip";
import { saveLocalCharacter, getLocalCharacterSync, initLocalCharacterStore } from "../utils/localCharacterStore";
import { renderLocalCharacterList } from "./localCharacterPanel";

// One IndexedDB entry per file, keyed by path. A key ending in "/" is an empty folder.
const open = () => new Promise<IDBDatabase>((res, rej) => {
  const r = indexedDB.open("webao_files", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("files");
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});

async function run(fn: (s: IDBObjectStore) => void, mode: IDBTransactionMode = "readwrite") {
  const db = await open();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction("files", mode);
    tx.oncomplete = () => res();
    tx.onabort = () => rej(tx.error);
    fn(tx.objectStore("files"));
  });
  db.close();
}

async function allPaths(): Promise<string[]> {
  let req: IDBRequest<IDBValidKey[]>;
  await run((s) => { req = s.getAllKeys(); }, "readonly");
  return req!.result as string[];
}

async function read(path: string): Promise<Blob> {
  let req: IDBRequest<Blob>;
  await run((s) => { req = s.get(path); }, "readonly");
  return req!.result;
}

const TYPES: Record<string, string> = {
  png: "image/png", gif: "image/gif", webp: "image/webp", apng: "image/apng", jpg: "image/jpeg",
  opus: "audio/ogg", ogg: "audio/ogg", mp3: "audio/mpeg", wav: "audio/wav", ini: "text/plain",
};
const typeOf = (p: string) => TYPES[p.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
const put = (s: IDBObjectStore, path: string, data: Blob) => s.put(new Blob([data], { type: typeOf(path) }), path);

let cwd = ""; // "" is the root, otherwise ends in "/"

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", onclick?: () => unknown) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (onclick) node.onclick = () => Promise.resolve(onclick()).catch((e) => alert(e?.message ?? e));
  return node;
}

/** Move or rename a file or folder, refusing to overwrite anything. */
async function move(from: string, to: string) {
  const paths = await allPaths();
  const hits = paths.filter((p) => (from.endsWith("/") ? p.startsWith(from) : p === from));
  const moved = await Promise.all(hits.map(async (p) => [p, to + p.slice(from.length), await read(p)] as const));
  if (moved.some(([, dest]) => paths.includes(dest))) throw new Error("Something with that name already exists.");
  await run((s) => moved.forEach(([old, dest, data]) => { put(s, dest, data); s.delete(old); }));
}

async function extract(zipBlob: Blob) {
  const zip = await JSZip.loadAsync(zipBlob);
  const out: [string, Blob][] = [];
  for (const entry of Object.values(zip.files)) {
    const name = entry.name.replace(/\\/g, "/");
    if (entry.dir || name.startsWith("__MACOSX/") || name.split("/").includes("..")) continue;
    out.push([cwd + name.replace(/^\/+/, ""), await entry.async("blob")]);
  }
  const existing = new Set(await allPaths());
  const clashes = out.filter(([p]) => existing.has(p)).length;
  if (clashes && !confirm(`Replace ${clashes} existing file(s)?`)) return;
  await run((s) => out.forEach(([p, b]) => put(s, p, b)));
}

async function exportZip() {
  const zip = new JSZip();
  for (const p of await allPaths()) {
    if (p.startsWith(cwd) && !p.endsWith("/")) zip.file(p.slice(cwd.length), await read(p));
  }
  const a = el("a");
  a.href = URL.createObjectURL(await zip.generateAsync({ type: "blob" }));
  a.download = `${cwd.split("/").slice(-2)[0] || "base"}.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/** Copy the files into the store the client already reads assets from. */
async function applyToGame() {
  await initLocalCharacterStore();
  const chars: Record<string, Record<string, Blob>> = {};
  const base: Record<string, Blob> = {};
  for (const path of await allPaths()) {
    if (path.endsWith("/")) continue;
    const lower = path.toLowerCase();
    const char = /(?:^|\/)characters\/([^/]+)\/(.+)$/.exec(lower);
    const asset = /(?:^|\/)((?:background|sounds|evidence)\/.+)$/.exec(lower);
    if (char) (chars[char[1]] ??= {})[char[2]] = await read(path);
    else if (asset) base[asset[1]] = await read(path);
  }
  for (const [name, files] of Object.entries(chars)) {
    const iniText = files["char.ini"] ? await files["char.ini"].text() : "";
    await saveLocalCharacter({ name, displayName: name, iniText, files });
  }
  if (Object.keys(base).length) {
    const old = getLocalCharacterSync("__base__")?.files;
    await saveLocalCharacter({ name: "__base__", displayName: "Local Base Files", iniText: "", files: { ...old, ...base } });
  }
  renderLocalCharacterList();
  alert("Applied. Reload the page to be sure replaced files are picked up.");
}

async function render(box: HTMLElement) {
  const refresh = () => render(box);
  const paths = await allPaths();
  const names = new Set<string>();
  for (const p of paths) {
    if (!p.startsWith(cwd) || p === cwd) continue;
    const [head, ...rest] = p.slice(cwd.length).split("/");
    names.add(rest.length ? `${head}/` : head);
  }

  const picker = el("input");
  picker.type = "file";
  picker.multiple = true;
  picker.onchange = async () => {
    const files = Array.from(picker.files ?? []);
    const clashes = files.filter((f) => paths.includes(cwd + f.name)).length;
    if (clashes && !confirm(`Replace ${clashes} existing file(s)?`)) return;
    await run((s) => files.forEach((f) => put(s, cwd + f.name, f))).catch((e) => alert(e?.message));
    await refresh();
  };

  const bar = el("div");
  bar.append(
    el("button", "Close", () => box.remove()),
    el("button", "Up", () => { cwd = cwd.replace(/[^/]+\/$/, ""); return refresh(); }),
    el("button", "New folder", async () => {
      const name = prompt("Folder name")?.trim();
      if (name && !name.includes("/")) await run((s) => s.put(new Blob(), `${cwd}${name}/`));
      await refresh();
    }),
    el("button", "Export as zip", exportZip),
    el("button", "Apply to game", applyToGame),
    picker,
  );

  const list = el("ul");
  for (const name of [...names].sort((a, b) => Number(b.endsWith("/")) - Number(a.endsWith("/")) || a.localeCompare(b))) {
    const path = cwd + name;
    const isDir = name.endsWith("/");
    const row = el("li");
    row.append(el("button", name, async () => {
      if (isDir) { cwd = path; return refresh(); }
      const blob = await read(path);
      const type = typeOf(path);
      const view = el(type.startsWith("image/") ? "img" : type.startsWith("audio/") ? "audio" : "pre");
      if (view instanceof HTMLPreElement) view.textContent = type === "text/plain" ? await blob.text() : "No preview.";
      else view.src = URL.createObjectURL(blob);
      if (view instanceof HTMLAudioElement) view.controls = true;
      view.style.maxWidth = "100%";
      row.querySelector("img,audio,pre")?.remove();
      row.append(view);
    }));
    if (name.toLowerCase().endsWith(".zip")) {
      row.append(el("button", "Extract here", async () => { await extract(await read(path)); await refresh(); }));
    }
    row.append(
      el("button", "Rename / move", async () => {
        const to = prompt("New path", path.replace(/\/$/, ""))?.trim().replace(/^\/+|\/+$/g, "");
        if (to) await move(path, isDir ? `${to}/` : to);
        await refresh();
      }),
      el("button", "Delete", async () => {
        if (!confirm(`Delete ${path}?`)) return;
        await run((s) => paths.filter((p) => (isDir ? p.startsWith(path) : p === path)).forEach((p) => s.delete(p)));
        await refresh();
      }),
    );
    list.append(row);
  }
  box.replaceChildren(bar, el("p", `/${cwd}`), list);
}

export async function openFileExplorer(): Promise<void> {
  navigator.storage?.persist?.();
  document.getElementById("file_explorer")?.remove();
  const box = el("div");
  box.id = "file_explorer";
  box.style.cssText = "position:fixed;inset:5%;z-index:9999;overflow:auto;padding:12px;background:#222;color:#eee;border:1px solid #888";
  document.body.append(box);
  await render(box);
}
(window as any).openFileExplorer = openFileExplorer;
