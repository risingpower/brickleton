// Saves on this machine only (IndexedDB): a save file per slot, as core writes it.

const DATABASE = "brickleton";
const STORE = "saves";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("could not open the save database"));
  });
}

async function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = act(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("save database request failed"));
    });
  } finally {
    db.close();
  }
}

export async function loadSave(slot: string): Promise<unknown> {
  const text = await run<unknown>("readonly", (store) => store.get(slot));
  return typeof text === "string" ? JSON.parse(text) : undefined;
}

export async function writeSave(slot: string, save: unknown): Promise<void> {
  await run("readwrite", (store) => store.put(JSON.stringify(save), slot));
}

/** Calls `write` at most once per `ms`, always with the latest value, and once more on page hide. */
export function debounced<T>(ms: number, write: (value: T) => Promise<void>): (value: T) => void {
  let latest: T | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = (): void => {
    timer = undefined;
    if (latest === undefined) return;
    const value = latest;
    latest = undefined;
    write(value).catch((error: unknown) => console.error("save failed", error));
  };
  // Hidden fires before the page goes away, while there is still time to write.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("pagehide", flush);
  return (value) => {
    latest = value;
    if (timer === undefined) timer = setTimeout(flush, ms);
  };
}
