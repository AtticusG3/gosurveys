import type { Database } from "sql.js";

import { exportDatabase, metaGet, metaSet, migrateIfNeeded, openDatabase } from "./sqlDb";

/** Append target for live WITS (survives until disconnect). */
const META_WITS_STREAM_SESSION = "wits_stream_session_id";
const DEBOUNCE_MS = 800;

let singletonDb: Database | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let persistPending = false;

export async function getIngestDb(): Promise<Database> {
  if (singletonDb) {
    migrateIfNeeded(singletonDb);
    return singletonDb;
  }
  let initial: Uint8Array | null = null;
  if (typeof localStorage !== "undefined") {
    try {
      const b64 = localStorage.getItem("ingest_sqlite_b64");
      if (b64) {
        const bin = atob(b64);
        initial = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) initial[i] = bin.charCodeAt(i);
      }
    } catch {
      initial = null;
    }
  }
  const db = await openDatabase(initial);
  migrateIfNeeded(db);
  singletonDb = db;
  return db;
}

export function schedulePersistIngestDb(): void {
  persistPending = true;
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (!persistPending || !singletonDb) return;
    persistPending = false;
    void flushPersistIngestDb();
  }, DEBOUNCE_MS);
}

export async function flushPersistIngestDb(): Promise<void> {
  if (!singletonDb) return;
  const data = exportDatabase(singletonDb);
  if (typeof localStorage === "undefined") {
    return;
  }
  let bin = "";
  for (let i = 0; i < data.length; i += 1) bin += String.fromCharCode(data[i]);
  localStorage.setItem("ingest_sqlite_b64", btoa(bin));
}

export function getWitsStreamSessionId(db: Database): string | null {
  return metaGet(db, META_WITS_STREAM_SESSION);
}

export function setWitsStreamSessionId(db: Database, id: string | null): void {
  if (id === null) {
    db.run("DELETE FROM app_meta WHERE key = ?", [META_WITS_STREAM_SESSION]);
  } else {
    metaSet(db, META_WITS_STREAM_SESSION, id);
  }
  schedulePersistIngestDb();
}

/** For tests: reset singleton */
export function resetIngestDbForTests(): void {
  singletonDb = null;
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  persistPending = false;
}
