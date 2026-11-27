// Browser saved games: one IndexedDB record per save, { id, name, mapId, time, savedAt, gzip }.
// The game JSON is stored gzipped. `saves` keeps the records newest first, so the HUD and menu
// lists, which draw synchronously, can read it; every change refreshes it.
// ponytail: listing reads the gzip bytes too; split them into a second store if lists get slow.
const DB = 'outlive',
  STORE = 'saves',
  // The single localStorage slot of earlier builds, moved into the store once.
  OLD = 'outlive-save-v1';

export let saves = [];

// Native saves record unit IDs for each digit slot (0x516620 / 0x5167f0).
// Keep the browser's group iteration order for units shared between slots.
export function serializeBattle({ mapId, sim, groups }, memory) {
  return JSON.stringify({ mapId, state: JSON.parse(sim.save()), memory, groups: [...groups] });
}

export function restoreBattle(sim, { state, groups }) {
  sim.load(state);
  const restored = new Map();
  if (!Array.isArray(groups)) return restored;

  for (const entry of groups) {
    if (!Array.isArray(entry)) continue;
    const [digit, ids] = entry;
    if (typeof digit !== 'string' || !/^[0-9]$/.test(digit) || !Array.isArray(ids)) continue;
    const live = ids.filter(id => sim.entity(id));
    if (live.length) restored.set(digit, live);
  }
  return restored;
}

// The game clock as the HUD shows it (hh:mm:ss).
export const clock = t =>
  [t / 3600, (t / 60) % 60, t % 60].map(n => String(Math.floor(n)).padStart(2, '0')).join(':');

const pipe = (data, stream) => new Response(new Blob([data]).stream().pipeThrough(stream));
export const zip = async json =>
  new Uint8Array(await pipe(json, new CompressionStream('gzip')).arrayBuffer());
export const unzip = bytes => pipe(bytes, new DecompressionStream('gzip')).text();

const done = r =>
  new Promise((ok, fail) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
let db = null;
async function store(mode) {
  if (!db) {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () =>
      r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
    db = await done(r);
  }
  return db.transaction(STORE, mode).objectStore(STORE);
}
async function refresh() {
  saves = (await done((await store('readonly')).getAll())).sort((a, b) => b.savedAt - a.savedAt);
  return saves;
}

// Opens the store and moves the earlier builds' slot in; nameOf(mapId) gives a map's name.
export async function initSaves(nameOf) {
  const old = localStorage.getItem(OLD);
  if (old)
    try {
      // Saves from before compression hold the state as plain JSON.
      const { gzip } = JSON.parse(old),
        json = gzip ? await unzip(Uint8Array.fromBase64(gzip)) : old,
        { mapId, state } = JSON.parse(json);
      await putSave({
        name: `${nameOf(mapId)} ${clock(state.time)}`,
        mapId,
        time: state.time,
        savedAt: 0,
        gzip: await zip(json),
      });
      localStorage.removeItem(OLD);
    } catch (e) {
      // The slot stays where it is; the next start tries again.
      console.warn('Could not move the earlier browser save:', e);
    }
  return refresh();
}
// A record without an id is a new save.
export async function putSave(record) {
  await done((await store('readwrite')).put(record));
  return refresh();
}
export async function deleteSave(id) {
  await done((await store('readwrite')).delete(id));
  return refresh();
}
export async function readSave(id) {
  const r = await done((await store('readonly')).get(id));
  if (!r) throw new Error('Saved game not found');
  return unzip(r.gzip);
}
