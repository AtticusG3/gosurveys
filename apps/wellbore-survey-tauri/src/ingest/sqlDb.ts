import type { Database, SqlJsStatic } from "sql.js";

export const INGEST_SCHEMA_VERSION = 2;

let sqlModulePromise: Promise<SqlJsStatic> | null = null;

/** Lazy-init sql.js (asm build avoids wasm file path issues in Vite). */
export function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlModulePromise) {
    sqlModulePromise = import("sql.js/dist/sql-asm.js").then((m) => {
      const init = (m as { default?: typeof import("sql.js").default }).default ?? (m as unknown as typeof import("sql.js").default);
      return init();
    });
  }
  return sqlModulePromise;
}

export async function openDatabase(bytes: Uint8Array | null): Promise<Database> {
  const SQL = await getSqlJs();
  return new SQL.Database(bytes ?? undefined);
}

export function exportDatabase(db: Database): Uint8Array {
  return db.export();
}

export function migrateIfNeeded(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY
    );
  `);
  const hasVersion = (v: number): boolean => {
    const chk = db.prepare("SELECT 1 AS ok FROM schema_migrations WHERE version = ?");
    chk.bind([v]);
    const ok = chk.step();
    chk.free();
    return ok;
  };
  if (!hasVersion(1)) {
    applyV1(db);
    db.run("INSERT INTO schema_migrations (version) VALUES (?)", [1]);
  }
  if (!hasVersion(2)) {
    applyV2(db);
    db.run("INSERT INTO schema_migrations (version) VALUES (?)", [2]);
  }
}

function applyV2(db: Database): void {
  // channel_meta lives in provenance_json; v2 marks migration for freshness-aware loaders.
  db.run(`
    CREATE TABLE IF NOT EXISTS _ingest_schema_notes (
      note TEXT PRIMARY KEY
    );
  `);
  db.run(`INSERT OR IGNORE INTO _ingest_schema_notes (note) VALUES ('channel_meta_in_provenance_json_v2')`);
}

function applyV1(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS wells (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT 'default',
      created_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ingest_sessions (
      id TEXT PRIMARY KEY,
      well_id TEXT NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
      source_type TEXT NOT NULL CHECK (source_type IN ('csv','wits_tcp')),
      source_label TEXT NOT NULL,
      started_at_ms INTEGER NOT NULL,
      ended_at_ms INTEGER,
      ingest_rules_version INTEGER NOT NULL,
      content_fingerprint TEXT,
      created_at_ms INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_well ON ingest_sessions(well_id, started_at_ms);

    CREATE TABLE IF NOT EXISTS source_records (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES ingest_sessions(id) ON DELETE CASCADE,
      source_ordinal INTEGER NOT NULL,
      source_type TEXT NOT NULL,
      raw_payload TEXT NOT NULL,
      parsed_at_ms INTEGER NOT NULL,
      UNIQUE(session_id, source_ordinal)
    );

    CREATE INDEX IF NOT EXISTS idx_source_session ON source_records(session_id, source_ordinal);

    CREATE TABLE IF NOT EXISTS canonical_telemetry (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES ingest_sessions(id) ON DELETE CASCADE,
      sequence_index INTEGER NOT NULL,
      source_type TEXT NOT NULL,
      source_record_id TEXT REFERENCES source_records(id) ON DELETE SET NULL,
      event_time_ms INTEGER NOT NULL,
      receive_time_ms INTEGER NOT NULL,
      ingest_time_ms INTEGER NOT NULL,
      timestamp_display TEXT NOT NULL,
      original_timestamp_raw TEXT,
      bit_depth_m REAL,
      hole_depth_m REAL,
      block_position_m REAL,
      hookload_kn REAL,
      rop_m_per_hr REAL,
      rpm REAL,
      torque REAL,
      pump_rate_1_lpm REAL,
      pump_rate_2_lpm REAL,
      pump_rate_3_lpm REAL,
      pump_rate_total_lpm REAL,
      spp_kpa REAL,
      wob_kn REAL,
      gx REAL, gy REAL, gz REAL,
      bx REAL, by REAL, bz REAL,
      inc_deg REAL, azi_deg REAL, toolface_deg REAL,
      near_bit_inc_deg REAL,
      quality_flags INTEGER NOT NULL DEFAULT 0,
      dedup_key TEXT NOT NULL,
      provenance_json TEXT NOT NULL DEFAULT '{}',
      UNIQUE(session_id, dedup_key)
    );

    CREATE INDEX IF NOT EXISTS idx_canonical_session_seq ON canonical_telemetry(session_id, sequence_index);
    CREATE INDEX IF NOT EXISTS idx_canonical_session_time ON canonical_telemetry(session_id, event_time_ms);

    CREATE TABLE IF NOT EXISTS survey_stations (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES ingest_sessions(id) ON DELETE CASCADE,
      station_index INTEGER NOT NULL,
      anchor_canonical_row_id TEXT NOT NULL REFERENCES canonical_telemetry(id) ON DELETE CASCADE,
      event_time_ms INTEGER NOT NULL,
      nominal_survey_depth_m REAL,
      pre_pumps_on_depth_m REAL,
      first_component_depth_m REAL,
      inc_deg REAL, azi_deg REAL, toolface_deg REAL,
      gx REAL, gy REAL, gz REAL,
      bx REAL, by REAL, bz REAL,
      quality_flags INTEGER NOT NULL DEFAULT 0,
      provenance_json TEXT NOT NULL DEFAULT '{}',
      UNIQUE(session_id, station_index)
    );

    CREATE TABLE IF NOT EXISTS survey_components (
      id TEXT PRIMARY KEY,
      survey_station_id TEXT NOT NULL REFERENCES survey_stations(id) ON DELETE CASCADE,
      component_index INTEGER NOT NULL,
      canonical_row_id TEXT NOT NULL REFERENCES canonical_telemetry(id) ON DELETE CASCADE,
      role TEXT,
      UNIQUE(survey_station_id, component_index)
    );

    CREATE TABLE IF NOT EXISTS depth_events (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES ingest_sessions(id) ON DELETE CASCADE,
      canonical_row_id TEXT REFERENCES canonical_telemetry(id) ON DELETE SET NULL,
      kind TEXT NOT NULL,
      depth_m REAL NOT NULL,
      event_time_ms INTEGER NOT NULL,
      note TEXT
    );

    CREATE TABLE IF NOT EXISTS rejected_records (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES ingest_sessions(id) ON DELETE CASCADE,
      source_record_id TEXT REFERENCES source_records(id) ON DELETE SET NULL,
      stage TEXT NOT NULL,
      reason_code TEXT NOT NULL,
      detail TEXT,
      raw_snippet TEXT,
      created_at_ms INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_rejected_session ON rejected_records(session_id, created_at_ms);

    CREATE TABLE IF NOT EXISTS validation_issues (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES ingest_sessions(id) ON DELETE CASCADE,
      canonical_row_id TEXT REFERENCES canonical_telemetry(id) ON DELETE SET NULL,
      severity TEXT NOT NULL,
      code TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    INSERT OR IGNORE INTO wells (id, name, created_at_ms)
    VALUES ('well-default', 'default', CAST(strftime('%s','now') AS INTEGER) * 1000);
  `);
}

export function metaGet(db: Database, key: string): string | null {
  const st = db.prepare("SELECT value FROM app_meta WHERE key = ?");
  st.bind([key]);
  try {
    if (!st.step()) return null;
    return String(st.getAsObject().value as string);
  } finally {
    st.free();
  }
}

export function metaSet(db: Database, key: string, value: string): void {
  db.run("INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)", [key, value]);
}
