//! Database operations for DVR
//!
//! Uses rusqlite with connection pooling (r2d2) for efficient concurrent access.
//! WAL mode is enabled for concurrent reads/writes with the frontend.

use anyhow::{Context, Result};
use r2d2::{Pool, PooledConnection, CustomizeConnection};
use r2d2_sqlite::SqliteConnectionManager;
use rusqlite::{params, OptionalExtension};
use tauri::Manager;
use tracing::{debug, info, warn};

use crate::dvr::models::*;

/// Basic channel info for lookups
pub struct Channel {
    pub stream_id: String,
    pub name: String,
}

/// Sets busy_timeout on every new connection to prevent "database is locked" errors
/// when multiple sync operations write concurrently.
#[derive(Debug)]
struct BusyTimeoutCustomizer;

impl CustomizeConnection<rusqlite::Connection, rusqlite::Error> for BusyTimeoutCustomizer {
    fn on_acquire(&self, conn: &mut rusqlite::Connection) -> Result<(), rusqlite::Error> {
        // Wait up to 30 seconds for locks instead of immediately failing
        conn.busy_timeout(std::time::Duration::from_secs(30))?;
        Ok(())
    }
}

/// Days to keep recordings. "Keep indefinitely" is stored as the text `null`;
/// that and anything else that is not a positive number means no limit.
fn parse_keep_days(value: &str) -> Option<i32> {
    value.trim().parse().ok().filter(|days| *days > 0)
}

/// Database connection pool for DVR operations
#[derive(Clone)]
pub struct DvrDatabase {
    pool: Pool<SqliteConnectionManager>,
    lock_path: std::sync::Arc<std::path::PathBuf>,
    owner_lock: std::sync::Arc<std::sync::Mutex<Option<std::fs::File>>>,
}

impl DvrDatabase {
    /// Initialize the database with connection pool
    pub fn new(app_handle: &tauri::AppHandle) -> Result<Self> {
        // Get database path from Tauri
        let app_data_dir = app_handle
            .path()
            .app_data_dir()
            .context("Failed to get app data directory")?;

        let db_path = app_data_dir.join("ynotv.db");

        info!("Initializing DVR database at: {:?}", db_path);

        // Ensure parent directory exists
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).context("Failed to create database directory")?;
        }

        // Create connection manager
        let manager = SqliteConnectionManager::file(&db_path);

        // Build connection pool with custom configuration
        let pool = Pool::builder()
            // Headroom for 10+ concurrent syncs, each of which holds a
            // connection during every insert batch plus transient delete/
            // meta-write connections — 15 starved under full sync (a
            // connection request would block for the 30s pool timeout and
            // fail the whole EPG parse).
            .max_size(32)
            .connection_timeout(std::time::Duration::from_secs(30))
            .connection_customizer(Box::new(BusyTimeoutCustomizer))
            .build(manager)
            .context("Failed to create database pool")?;

        // Initialize database schema and settings
        let db = Self { pool, lock_path: std::sync::Arc::new(db_path.with_extension("dvr-lock")), owner_lock: Default::default() };
        db.initialize_schema()?;
        db.configure_wal_mode()?;

        info!("DVR database initialized successfully");
        Ok(db)
    }

    /// Database at `path` without a Tauri app, for tests.
    #[cfg(test)]
    pub(crate) fn open_for_test(path: &std::path::Path) -> Self {
        let pool = Pool::new(SqliteConnectionManager::file(path)).expect("pool");
        let db = Self { pool, lock_path: std::sync::Arc::new(path.with_extension("dvr-lock")), owner_lock: Default::default() };
        db.initialize_schema().expect("schema");
        db
    }

    /// Get a connection from the pool
    pub fn get_conn(&self) -> Result<PooledConnection<SqliteConnectionManager>> {
        self.pool.get().context("Failed to get database connection")
    }

    /// Initialize database schema
    fn initialize_schema(&self) -> Result<()> {
        println!("[DVR DB] initialize_schema starting...");
        let conn = self.get_conn()?;
        println!("[DVR DB] Got connection, creating tables...");

        // DVR Schedules table
        println!("[DVR DB] Creating dvr_schedules table...");
        conn.execute(
            "CREATE TABLE IF NOT EXISTS dvr_schedules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_id TEXT NOT NULL,
                channel_id TEXT NOT NULL,
                channel_name TEXT NOT NULL,
                program_title TEXT NOT NULL,
                scheduled_start INTEGER NOT NULL,
                scheduled_end INTEGER NOT NULL,
                start_padding_sec INTEGER DEFAULT 60,
                end_padding_sec INTEGER DEFAULT 300,
                status TEXT NOT NULL DEFAULT 'scheduled',
                series_match_title TEXT,
                recurrence TEXT,
                created_at INTEGER NOT NULL,
                started_at INTEGER,
                stream_url TEXT,
                FOREIGN KEY (source_id) REFERENCES sourcesMeta(source_id),
                FOREIGN KEY (channel_id) REFERENCES channels(stream_id)
            )",
            [],
        )?;

        // DVR Recordings table
        conn.execute(
            "CREATE TABLE IF NOT EXISTS dvr_recordings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                schedule_id INTEGER,
                file_path TEXT NOT NULL UNIQUE,
                filename TEXT NOT NULL,
                channel_name TEXT NOT NULL,
                program_title TEXT NOT NULL,
                size_bytes INTEGER DEFAULT 0,
                scheduled_start INTEGER NOT NULL,
                scheduled_end INTEGER NOT NULL,
                actual_start INTEGER,
                actual_end INTEGER,
                status TEXT NOT NULL,
                error_message TEXT,
                auto_delete_policy TEXT DEFAULT 'space_needed',
                created_at INTEGER NOT NULL,
                progress_seconds INTEGER DEFAULT 0,
                last_watched_at INTEGER,
                stream_type TEXT,
                reconnect_strategy TEXT,
                stop_reason TEXT,
                FOREIGN KEY (schedule_id) REFERENCES dvr_schedules(id)
            )",
            [],
        )?;

        // DVR Settings table
        conn.execute(
            "CREATE TABLE IF NOT EXISTS dvr_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )",
            [],
        )?;

        // Indexes for performance
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_dvr_schedules_status ON dvr_schedules(status)",
            [],
        )?;
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_dvr_schedules_time ON dvr_schedules(scheduled_start, scheduled_end)",
            [],
        )?;
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_dvr_schedules_source ON dvr_schedules(source_id)",
            [],
        )?;
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_dvr_recordings_schedule ON dvr_recordings(schedule_id)",
            [],
        )?;
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_dvr_recordings_status ON dvr_recordings(status)",
            [],
        )?;

        // Migration: Add stream_url column to existing databases
        // This handles databases created before the stream_url column was added
        println!("[DVR DB] Checking for stream_url column migration...");
        let _ = conn.execute("ALTER TABLE dvr_schedules ADD COLUMN stream_url TEXT", []); // Ignore error if column already exists
        println!("[DVR DB] Migration check complete");

        // Migration: Add thumbnail_path column to existing databases
        println!("[DVR DB] Checking for thumbnail_path column migration...");
        let _ = conn.execute(
            "ALTER TABLE dvr_recordings ADD COLUMN thumbnail_path TEXT",
            [],
        ); // Ignore error if column already exists
        println!("[DVR DB] thumbnail_path migration check complete");

        // Migration: Add progress_seconds column to existing databases
        println!("[DVR DB] Checking for progress_seconds column migration...");
        let _ = conn.execute(
            "ALTER TABLE dvr_recordings ADD COLUMN progress_seconds INTEGER DEFAULT 0",
            [],
        ); // Ignore error if column already exists
        println!("[DVR DB] progress_seconds migration check complete");

        // Migration: Add last_watched_at column to existing databases
        println!("[DVR DB] Checking for last_watched_at column migration...");
        let _ = conn.execute(
            "ALTER TABLE dvr_recordings ADD COLUMN last_watched_at INTEGER",
            [],
        ); // Ignore error if column already exists
        println!("[DVR DB] last_watched_at migration check complete");

        // Migration: record what each recording captured from and why it stopped,
        // so the recordings list can show it (both columns are display-only).
        println!("[DVR DB] Checking for stream_type/reconnect_strategy/stop_reason migrations...");
        let _ = conn.execute("ALTER TABLE dvr_recordings ADD COLUMN stream_type TEXT", []);
        let _ = conn.execute("ALTER TABLE dvr_recordings ADD COLUMN reconnect_strategy TEXT", []);
        let _ = conn.execute("ALTER TABLE dvr_recordings ADD COLUMN stop_reason TEXT", []);
        println!("[DVR DB] stream info migration check complete");

        // Migration: Add airstamp column to tv_episodes for timezone-aware display
        println!("[DVR DB] Checking for airstamp column migration...");
        let _ = conn.execute(
            "ALTER TABLE tv_episodes ADD COLUMN airstamp TEXT",
            [],
        ); // Ignore error if column already exists
        println!("[DVR DB] airstamp migration check complete");

        // Migration: Add tvmaze_episode_id column to tv_episodes for episode detail lookups
        println!("[DVR DB] Checking for tvmaze_episode_id column migration...");
        let _ = conn.execute(
            "ALTER TABLE tv_episodes ADD COLUMN tvmaze_episode_id INTEGER",
            [],
        ); // Ignore error if column already exists
        let _ = conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_tv_episodes_tvmaze_ep_id ON tv_episodes(tvmaze_episode_id)",
            [],
        );
        println!("[DVR DB] tvmaze_episode_id migration check complete");

        // Migration: Add auto-add to watchlist columns to tv_favorites
        println!("[DVR DB] Checking for auto-add watchlist columns migration...");
        let _ = conn.execute(
            "ALTER TABLE tv_favorites ADD COLUMN auto_add_to_watchlist INTEGER DEFAULT 0",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE tv_favorites ADD COLUMN watchlist_reminder_enabled INTEGER DEFAULT 1",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE tv_favorites ADD COLUMN watchlist_reminder_minutes INTEGER DEFAULT 5",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE tv_favorites ADD COLUMN watchlist_autoswitch_enabled INTEGER DEFAULT 0",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE tv_favorites ADD COLUMN watchlist_autoswitch_seconds INTEGER DEFAULT 30",
            [],
        );
        println!("[DVR DB] auto-add watchlist columns migration check complete");

        // Migration: Create table to track episodes auto-added to watchlist (prevents duplicates on sync)
        println!("[DVR DB] Creating tv_watchlist_added_episodes table...");
        conn.execute(
            "CREATE TABLE IF NOT EXISTS tv_watchlist_added_episodes (
                id                  INTEGER PRIMARY KEY AUTOINCREMENT,
                tvmaze_id           INTEGER NOT NULL,
                tvmaze_episode_id   INTEGER NOT NULL,
                added_at            TEXT DEFAULT (datetime('now')),
                UNIQUE(tvmaze_id, tvmaze_episode_id)
            )",
            [],
        )?;
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_tv_watchlist_added ON tv_watchlist_added_episodes(tvmaze_id, tvmaze_episode_id)",
            [],
        )?;
        println!("[DVR DB] tv_watchlist_added_episodes table ready");

        // TVMaze tables for TV Show Calendar feature
        println!("[DVR DB] Creating TVMaze tables...");
        conn.execute(
            "CREATE TABLE IF NOT EXISTS tv_favorites (
                id                              INTEGER PRIMARY KEY AUTOINCREMENT,
                tvmaze_id                       INTEGER UNIQUE NOT NULL,
                show_name                       TEXT NOT NULL,
                show_image                      TEXT,
                channel_name                    TEXT,
                channel_id                      TEXT,
                status                          TEXT,
                last_synced                     TEXT,
                added_at                        TEXT DEFAULT (datetime('now')),
                auto_add_to_watchlist           INTEGER DEFAULT 0,
                watchlist_reminder_enabled      INTEGER DEFAULT 1,
                watchlist_reminder_minutes      INTEGER DEFAULT 5,
                watchlist_autoswitch_enabled    INTEGER DEFAULT 0,
                watchlist_autoswitch_seconds    INTEGER DEFAULT 30
            )",
            [],
        )?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS tv_episodes (
                id                  INTEGER PRIMARY KEY AUTOINCREMENT,
                tvmaze_id           INTEGER NOT NULL,
                tvmaze_episode_id   INTEGER UNIQUE,
                season              INTEGER,
                episode             INTEGER,
                episode_name        TEXT,
                airdate             TEXT,
                airtime             TEXT,
                airstamp            TEXT,
                runtime             INTEGER,
                FOREIGN KEY (tvmaze_id) REFERENCES tv_favorites(tvmaze_id)
            )",
            [],
        )?;

        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_tv_episodes_tvmaze ON tv_episodes(tvmaze_id)",
            [],
        )?;

        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_tv_episodes_airdate ON tv_episodes(airdate)",
            [],
        )?;

        println!("[DVR DB] Schema initialized successfully");
        debug!("Database schema initialized");
        Ok(())
    }

    /// Configure WAL mode for concurrent access and optimize for bulk operations
    fn configure_wal_mode(&self) -> Result<()> {
        println!("[DVR DB] configure_wal_mode starting...");
        let conn = self.get_conn()?;
        println!("[DVR DB] Got connection for WAL mode...");

        // Enable WAL mode for concurrent reads/writes
        // PRAGMA journal_mode returns the new mode, so we use query_row
        println!("[DVR DB] Setting journal_mode to WAL...");
        let journal_mode: String =
            conn.query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))?;
        println!("[DVR DB] journal_mode = {}", journal_mode);

        // Optimize for bulk insert performance on modern hardware
        // These are best-effort - if they fail, we still proceed
        println!("[DVR DB] Setting performance pragmas (best effort)...");

        // Reduce fsync frequency for better write performance (safe with WAL)
        if let Err(e) = conn.execute("PRAGMA synchronous = NORMAL", []) {
            println!("[DVR DB] Warning: Could not set synchronous = NORMAL: {}", e);
        }

        // Use memory for temp storage (faster than disk)
        if let Err(e) = conn.execute("PRAGMA temp_store = MEMORY", []) {
            println!("[DVR DB] Warning: Could not set temp_store = MEMORY: {}", e);
        }

        // Larger cache size for better performance (64MB)
        if let Err(e) = conn.execute("PRAGMA cache_size = -64000", []) {
            println!("[DVR DB] Warning: Could not set cache_size: {}", e);
        }

        // Allow WAL file to grow large before checkpointing
        if let Err(e) = conn.execute("PRAGMA wal_autocheckpoint = 10000", []) {
            println!("[DVR DB] Warning: Could not set wal_autocheckpoint: {}", e);
        }

        info!("Database journal mode: {}, optimized for bulk operations", journal_mode);

        if journal_mode != "wal" {
            warn!("WAL mode not enabled, got: {}", journal_mode);
        }

        println!(
            "[DVR DB] WAL mode configured successfully: {} (optimized for bulk inserts)",
            journal_mode
        );
        Ok(())
    }

    /// Checkpoint the WAL back into the main database file.
    ///
    /// Run on a clean close/exit so a large database doesn't leave behind a
    /// multi-GB WAL that must be recovered on the next launch (which can block
    /// startup and leave the window blank). TRUNCATE rewrites and empties the
    /// WAL; if another connection is mid-write it falls back to a PASSIVE
    /// checkpoint instead of failing.
    pub fn checkpoint(&self) -> Result<()> {
        let conn = self.get_conn()?;

        match conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| {
            Ok((
                row.get::<_, i64>(0)?, // busy: connections blocking the checkpoint
                row.get::<_, i64>(1)?, // log:  total WAL frames
                row.get::<_, i64>(2)?, // checkpointed: frames written back
            ))
        }) {
            Ok((busy, log, checkpointed)) => {
                if busy > 0 {
                    warn!(
                        "[DVR DB] WAL checkpoint blocked by {} busy connection(s); WAL left intact (log={})",
                        busy, log
                    );
                } else if log > checkpointed {
                    warn!(
                        "[DVR DB] WAL checkpoint partial (log={}, checkpointed={})",
                        log, checkpointed
                    );
                } else {
                    info!("[DVR DB] WAL checkpoint complete (log={})", log);
                }
                Ok(())
            }
            Err(e) => {
                warn!("[DVR DB] wal_checkpoint(TRUNCATE) failed ({}), retrying PASSIVE", e);
                conn.execute("PRAGMA wal_checkpoint(PASSIVE)", [])?;
                Ok(())
            }
        }
    }

    /// Get all scheduled recordings that need to start
    pub fn get_scheduled_recordings(
        &self,
        now: i64,
        window_seconds: i64,
        grace_period_seconds: i64,
    ) -> Result<Vec<Schedule>> {
        println!(
            "[DVR DB] get_scheduled_recordings called: now={}, window={}, grace={}",
            now, window_seconds, grace_period_seconds
        );

        let conn = self.get_conn()?;

        // Debug: Show all scheduled records
        let all_scheduled: Vec<(i64, String, i64, i64, String)> = conn.prepare(
            "SELECT id, program_title, scheduled_start, scheduled_end, status FROM dvr_schedules WHERE status = 'scheduled'"
        )?.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, String>(4)?,
            ))
        })?.collect::<Result<Vec<_>, _>>()?;

        println!(
            "[DVR DB] All scheduled records ({} total):",
            all_scheduled.len()
        );
        for (id, title, start, end, status) in all_scheduled {
            let start_padding: i32 = conn
                .query_row(
                    "SELECT start_padding_sec FROM dvr_schedules WHERE id = ?1",
                    params![id],
                    |row| row.get(0),
                )
                .unwrap_or(60);
            let actual_start = start - start_padding as i64;
            println!(
                "[DVR DB]   ID {}: '{}' start={} (actual={}) end={} status={}",
                id, title, start, actual_start, end, status
            );
        }

        let mut stmt = conn.prepare(
            "SELECT * FROM dvr_schedules
             WHERE status = 'scheduled'
             AND (
                 -- Upcoming recordings within window
                 ((scheduled_start - start_padding_sec) <= ?1 AND (scheduled_start - start_padding_sec) >= ?2)
                 OR
                 -- Missed recordings within grace period
                 (scheduled_start <= ?1 AND scheduled_start >= ?3 AND started_at IS NULL)
                 OR
                 -- Missed by longer, but the programme is still on
                 (scheduled_end != 0 AND (scheduled_start - start_padding_sec) <= ?4
                  AND (scheduled_end + end_padding_sec) > ?4 AND started_at IS NULL)
             )
             ORDER BY scheduled_start ASC"
        )?;

        let upcoming = now + window_seconds;
        let window_start = now - window_seconds;
        let grace_start = now - grace_period_seconds;

        let schedules = stmt.query_map(params![upcoming, window_start, grace_start, now], |row| {
            let status_str: String = row.get("status")?;
            Ok(Schedule {
                id: row.get("id")?,
                source_id: row.get("source_id")?,
                channel_id: row.get("channel_id")?,
                channel_name: row.get("channel_name")?,
                program_title: row.get("program_title")?,
                scheduled_start: row.get("scheduled_start")?,
                scheduled_end: row.get("scheduled_end")?,
                start_padding_sec: row.get("start_padding_sec")?,
                end_padding_sec: row.get("end_padding_sec")?,
                status: status_str.parse().unwrap_or(ScheduleStatus::Scheduled),
                series_match_title: row.get("series_match_title")?,
                recurrence: row.get("recurrence")?,
                created_at: row.get("created_at")?,
                started_at: row.get("started_at")?,
                stream_url: row.get("stream_url")?,
            })
        })?;

        let mut result = Vec::new();
        for schedule in schedules {
            result.push(schedule?);
        }

        println!(
            "[DVR DB] Query found {} recordings ready to start",
            result.len()
        );
        for schedule in &result {
            println!(
                "[DVR DB]   -> ID {}: '{}' (actual_start={})",
                schedule.id,
                schedule.program_title,
                schedule.actual_start()
            );
        }

        Ok(result)
    }

    /// Marks schedules whose programme ended without ever starting as failed and returns them.
    /// Catch-up requests are created after their programme ended, so they do not count.
    pub fn expire_missed_schedules(&self, now: i64, grace_seconds: i64) -> Result<Vec<Schedule>> {
        let ids: Vec<i64> = {
            let conn = self.get_conn()?;
            let mut stmt = conn.prepare(
                "SELECT id FROM dvr_schedules
                 WHERE status = 'scheduled' AND started_at IS NULL AND scheduled_end != 0
                 AND scheduled_end + end_padding_sec <= ?1
                 AND created_at < scheduled_end + end_padding_sec",
            )?;
            let rows = stmt.query_map(params![now - grace_seconds], |row| row.get(0))?;
            rows.collect::<rusqlite::Result<Vec<i64>>>()?
        };

        let mut missed = Vec::new();
        for id in ids {
            if let Some(schedule) = self.get_schedule(id)? {
                self.update_schedule_status(id, ScheduleStatus::Failed)?;
                missed.push(schedule);
            }
        }
        Ok(missed)
    }

    /// Schedules the next repeat of a recurring recording; does nothing for a one-off.
    pub fn add_next_occurrence(&self, schedule: &Schedule, now: i64, may_be_running: bool) -> Result<()> {
        let Some(recurrence) = schedule.recurrence.as_deref() else {
            return Ok(());
        };
        let Some((start, end)) = crate::dvr::policy::next_occurrence(
            schedule.scheduled_start,
            schedule.scheduled_end,
            schedule.end_padding_sec as i64,
            recurrence,
            now,
            may_be_running,
        ) else {
            return Ok(());
        };
        info!("Rescheduling recurring recording '{}' to start at {}", schedule.program_title, start);
        self.add_schedule(&ScheduleRequest {
            source_id: schedule.source_id.clone(),
            channel_id: schedule.channel_id.clone(),
            channel_name: schedule.channel_name.clone(),
            program_title: schedule.program_title.clone(),
            scheduled_start: start,
            scheduled_end: end,
            start_padding_sec: schedule.start_padding_sec,
            end_padding_sec: schedule.end_padding_sec,
            series_match_title: schedule.series_match_title.clone(),
            recurrence: Some(recurrence.to_string()),
            stream_url: None, // Resolved at recording time
        })?;
        Ok(())
    }

    /// Whether this database handle is the one that records. Only one process at a
    /// time holds the lock beside the database, for as long as it lives. Taking it
    /// over first repairs what the previous holder left behind.
    pub fn claim_recording_ownership(&self, now: i64) -> Result<bool> {
        let mut held = self.owner_lock.lock().unwrap();
        if held.is_some() {
            return Ok(true);
        }
        let file = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .open(&*self.lock_path)
            .context("Failed to open the DVR lock file")?;
        match file.try_lock() {
            Ok(()) => {}
            Err(std::fs::TryLockError::WouldBlock) => return Ok(false),
            Err(std::fs::TryLockError::Error(e)) => return Err(e).context("Failed to lock the DVR lock file"),
        }
        self.recover_interrupted(now)?;
        *held = Some(file);
        Ok(true)
    }

    /// Whether any recording is running or being started.
    pub fn recording_in_progress(&self) -> Result<bool> {
        Ok(self.get_conn()?.query_row(
            "SELECT EXISTS(SELECT 1 FROM dvr_schedules WHERE status = 'recording')
                 OR EXISTS(SELECT 1 FROM dvr_recordings WHERE status = 'recording')",
            [],
            |row| row.get(0),
        )?)
    }

    /// Closes rows left as `recording` by a crash or forced quit, and continues their
    /// series. Only for startup, before anything records. Files are never touched.
    pub fn recover_interrupted(&self, now: i64) -> Result<()> {
        let (recordings, schedules): (Vec<(i64, String)>, Vec<i64>) = {
            let conn = self.get_conn()?;
            let mut stmt = conn.prepare("SELECT id, file_path FROM dvr_recordings WHERE status = 'recording'")?;
            let recordings = stmt
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            let mut stmt = conn.prepare("SELECT id FROM dvr_schedules WHERE status = 'recording'")?;
            let schedules = stmt
                .query_map([], |row| row.get(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            (recordings, schedules)
        };

        for (id, file_path) in recordings {
            let size = std::fs::metadata(&file_path).map(|m| m.len() as i64).unwrap_or(0);
            let status = if size > 0 { RecordingStatus::Partial } else { RecordingStatus::Failed };
            self.update_recording_status(
                id,
                status,
                (size > 0).then_some(size),
                Some("Interrupted: the app closed while recording"),
                None,
            )?;
        }

        for id in schedules {
            if let Some(schedule) = self.get_schedule(id)? {
                self.update_schedule_status(id, ScheduleStatus::Failed)?;
                self.add_next_occurrence(&schedule, now, true)?;
            }
        }
        Ok(())
    }

    /// Count scheduled recordings (lightweight check)
    pub fn count_scheduled(&self) -> Result<i64> {
        let conn = self.get_conn()?;
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM dvr_schedules WHERE status = 'scheduled'",
            [],
            |row| row.get(0),
        )?;
        Ok(count)
    }

    /// Add a new recording schedule
    pub fn add_schedule(&self, request: &ScheduleRequest) -> Result<i64> {
        println!(
            "[DVR DB] add_schedule called for: {}",
            request.program_title
        );

        let conn = self.get_conn()?;
        println!("[DVR DB] Got database connection");

        // First check if table exists and its schema
        let table_info: Vec<(i32, String, String, i32, Option<String>, i32)> = conn
            .prepare("PRAGMA table_info(dvr_schedules)")?
            .query_map([], |row| {
                Ok((
                    row.get(0)?,                      // cid
                    row.get(1)?,                      // name
                    row.get(2)?,                      // type
                    row.get(3)?,                      // notnull
                    row.get::<_, Option<String>>(4)?, // dflt_value
                    row.get(5)?,                      // pk
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;

        println!("[DVR DB] dvr_schedules schema:");
        for (cid, name, typ, notnull, dflt, pk) in table_info {
            println!(
                "[DVR DB]   {}: {} (type={}, notnull={}, pk={}, default={:?})",
                cid, name, typ, notnull, pk, dflt
            );
        }

        // Count existing records before insert
        let count_before: i64 =
            conn.query_row("SELECT COUNT(*) FROM dvr_schedules", [], |row| row.get(0))?;
        println!("[DVR DB] Record count before insert: {}", count_before);

        // Get max ID before insert
        let max_id: Option<i64> = conn
            .query_row("SELECT MAX(id) FROM dvr_schedules", [], |row| {
                row.get::<_, Option<i64>>(0)
            })
            .optional()?
            .flatten();
        println!("[DVR DB] Max ID before insert: {:?}", max_id);

        println!("[DVR DB] Executing INSERT...");
        let result = conn.execute(
            "INSERT INTO dvr_schedules (
                source_id, channel_id, channel_name, program_title,
                scheduled_start, scheduled_end, start_padding_sec, end_padding_sec,
                series_match_title, recurrence, status, created_at, stream_url
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'scheduled', ?11, ?12)",
            params![
                request.source_id,
                request.channel_id,
                request.channel_name,
                request.program_title,
                request.scheduled_start,
                request.scheduled_end,
                request.start_padding_sec,
                request.end_padding_sec,
                request.series_match_title,
                request.recurrence,
                chrono::Utc::now().timestamp(),
                request.stream_url
            ],
        )?;
        println!("[DVR DB] INSERT affected {} rows", result);

        let id = conn.last_insert_rowid();
        println!("[DVR DB] last_insert_rowid() returned: {}", id);

        // Verify the insert
        let count_after: i64 =
            conn.query_row("SELECT COUNT(*) FROM dvr_schedules", [], |row| row.get(0))?;
        println!("[DVR DB] Record count after insert: {}", count_after);

        // Verify the record exists
        let verify: Option<i64> = conn
            .query_row(
                "SELECT id FROM dvr_schedules WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?;
        println!(
            "[DVR DB] Verification - record with ID {} exists: {}",
            id,
            verify.is_some()
        );

        info!("Added schedule {}: {}", id, request.program_title);
        Ok(id)
    }

    /// Update schedule status
    pub fn update_schedule_status(&self, id: i64, status: ScheduleStatus) -> Result<()> {
        let conn = self.get_conn()?;

        let mut stmt = if status == ScheduleStatus::Recording {
            conn.prepare("UPDATE dvr_schedules SET status = ?1, started_at = ?2 WHERE id = ?3")?
        } else {
            conn.prepare("UPDATE dvr_schedules SET status = ?1 WHERE id = ?2")?
        };

        if status == ScheduleStatus::Recording {
            stmt.execute(params![status.as_str(), chrono::Utc::now().timestamp(), id])?;
        } else {
            stmt.execute(params![status.as_str(), id])?;
        }

        debug!("Updated schedule {} to {:?}", id, status);
        Ok(())
    }

    /// Moves a schedule from `scheduled` to `recording` in one step. `false` if it
    /// was no longer waiting, so whoever asked must not start it.
    pub fn claim_schedule(&self, id: i64) -> Result<bool> {
        let changed = self.get_conn()?.execute(
            "UPDATE dvr_schedules SET status = 'recording', started_at = ?1 WHERE id = ?2 AND status = 'scheduled'",
            params![chrono::Utc::now().timestamp(), id],
        )?;
        Ok(changed == 1)
    }

    /// Cancel a scheduled recording
    pub fn cancel_schedule(&self, id: i64) -> Result<()> {
        let conn = self.get_conn()?;

        conn.execute(
            "UPDATE dvr_schedules SET status = 'canceled' WHERE id = ?1 AND status = 'scheduled'",
            params![id],
        )?;

        info!("Canceled schedule {}", id);
        Ok(())
    }

    /// Update the stream_url for a schedule
    pub fn update_schedule_stream_url(&self, id: i64, stream_url: &str) -> Result<()> {
        let conn = self.get_conn()?;

        conn.execute(
            "UPDATE dvr_schedules SET stream_url = ?1 WHERE id = ?2",
            params![stream_url, id],
        )?;

        info!("Updated stream_url for schedule {}", id);
        Ok(())
    }


    /// Update schedule settings including paddings and recurrence
    pub fn update_schedule_settings(
        &self,
        id: i64,
        start_padding_sec: i64,
        end_padding_sec: i64,
        recurrence: Option<String>,
    ) -> Result<()> {
        let conn = self.get_conn()?;

        conn.execute(
            "UPDATE dvr_schedules SET start_padding_sec = ?1, end_padding_sec = ?2, recurrence = ?3 WHERE id = ?4",
            params![start_padding_sec, end_padding_sec, recurrence, id],
        )?;

        info!(
            "Updated settings for schedule {}: start={}, end={}, recurrence={:?}",
            id, start_padding_sec, end_padding_sec, recurrence
        );
        Ok(())
    }

    /// Get schedule by ID
    pub fn get_schedule(&self, id: i64) -> Result<Option<Schedule>> {
        let conn = self.get_conn()?;

        let schedule = conn
            .query_row(
                "SELECT * FROM dvr_schedules WHERE id = ?1",
                params![id],
                |row| {
                    let status_str: String = row.get("status")?;
                    Ok(Schedule {
                        id: row.get("id")?,
                        source_id: row.get("source_id")?,
                        channel_id: row.get("channel_id")?,
                        channel_name: row.get("channel_name")?,
                        program_title: row.get("program_title")?,
                        scheduled_start: row.get("scheduled_start")?,
                        scheduled_end: row.get("scheduled_end")?,
                        start_padding_sec: row.get("start_padding_sec")?,
                        end_padding_sec: row.get("end_padding_sec")?,
                        status: status_str.parse().unwrap_or(ScheduleStatus::Scheduled),
                        series_match_title: row.get("series_match_title")?,
                        recurrence: row.get("recurrence")?,
                        created_at: row.get("created_at")?,
                        started_at: row.get("started_at")?,
                        stream_url: row.get("stream_url")?,
                    })
                },
            )
            .optional()?;

        Ok(schedule)
    }

    /// Add a new recording entry
    pub fn add_recording(
        &self,
        schedule_id: i64,
        file_path: &str,
        filename: &str,
        channel_name: &str,
        program_title: &str,
        scheduled_start: i64,
        scheduled_end: i64,
    ) -> Result<i64> {
        let conn = self.get_conn()?;

        conn.execute(
            "INSERT INTO dvr_recordings (
                schedule_id, file_path, filename, channel_name, program_title,
                scheduled_start, scheduled_end, actual_start, status, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'recording', ?9)",
            params![
                schedule_id,
                file_path,
                filename,
                channel_name,
                program_title,
                scheduled_start,
                scheduled_end,
                chrono::Utc::now().timestamp(),
                chrono::Utc::now().timestamp()
            ],
        )?;

        let id = conn.last_insert_rowid();
        info!("Added recording {} for schedule {}", id, schedule_id);

        Ok(id)
    }

    /// Check if a file_path already exists in dvr_recordings
    pub fn file_path_exists(&self, file_path: &str) -> Result<bool> {
        let conn = self.get_conn()?;
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM dvr_recordings WHERE file_path = ?1",
            params![file_path],
            |row| row.get(0),
        )?;
        Ok(count > 0)
    }

    /// Update recording status
    pub fn update_recording_status(
        &self,
        id: i64,
        status: RecordingStatus,
        size_bytes: Option<i64>,
        error_message: Option<&str>,
        stop_reason: Option<&str>,
    ) -> Result<()> {
        let conn = self.get_conn()?;

        conn.execute(
            "UPDATE dvr_recordings SET
                status = ?1,
                size_bytes = COALESCE(?2, size_bytes),
                error_message = ?3,
                stop_reason = COALESCE(?4, stop_reason),
                actual_end = CASE WHEN ?1 IN ('completed', 'failed', 'partial') THEN ?5 ELSE actual_end END
             WHERE id = ?6",
            params![
                status.as_str(),
                size_bytes,
                error_message,
                stop_reason,
                chrono::Utc::now().timestamp(),
                id
            ]
        )?;

        debug!("Updated recording {} to {:?}", id, status);
        Ok(())
    }

    /// Store what the recorder captured from and how, for the recordings list.
    pub fn update_recording_stream_info(
        &self,
        id: i64,
        stream_type: &str,
        reconnect_strategy: &str,
    ) -> Result<()> {
        let conn = self.get_conn()?;

        conn.execute(
            "UPDATE dvr_recordings SET stream_type = ?1, reconnect_strategy = ?2 WHERE id = ?3",
            params![stream_type, reconnect_strategy, id],
        )?;

        debug!(
            "Recording {} captured from {} with reconnect strategy {}",
            id, stream_type, reconnect_strategy
        );
        Ok(())
    }

    /// Update recording file size
    pub fn update_recording_size(&self, id: i64, size_bytes: i64) -> Result<()> {
        let conn = self.get_conn()?;

        conn.execute(
            "UPDATE dvr_recordings SET size_bytes = ?1 WHERE id = ?2",
            params![size_bytes, id],
        )?;

        Ok(())
    }

    /// Update recording file path, name, and size
    pub fn update_recording_file_info(
        &self,
        id: i64,
        file_path: &str,
        filename: &str,
        size_bytes: i64,
    ) -> Result<()> {
        let conn = self.get_conn()?;

        conn.execute(
            "UPDATE dvr_recordings SET file_path = ?1, filename = ?2, size_bytes = ?3 WHERE id = ?4",
            params![file_path, filename, size_bytes, id],
        )?;

        Ok(())
    }

    /// Update recording thumbnail path
    pub fn update_recording_thumbnail(&self, id: i64, thumbnail_path: &str) -> Result<()> {
        let conn = self.get_conn()?;

        conn.execute(
            "UPDATE dvr_recordings SET thumbnail_path = ?1 WHERE id = ?2",
            params![thumbnail_path, id],
        )?;

        info!("Updated thumbnail for recording {}: {}", id, thumbnail_path);
        Ok(())
    }

    /// Update recording program title
    pub fn update_recording_title(&self, id: i64, program_title: &str) -> Result<()> {
        let conn = self.get_conn()?;

        conn.execute(
            "UPDATE dvr_recordings SET program_title = ?1 WHERE id = ?2",
            params![program_title, id],
        )?;

        info!("Updated title for recording {}: {}", id, program_title);
        Ok(())
    }

    /// Get recording by ID
    pub fn get_recording(&self, id: i64) -> Result<Option<Recording>> {
        let conn = self.get_conn()?;
        Self::read_recording(&conn, id)
    }

    pub(super) fn read_recording(conn: &rusqlite::Connection, id: i64) -> Result<Option<Recording>> {
        let recording = conn
            .query_row(
                "SELECT * FROM dvr_recordings WHERE id = ?1",
                params![id],
                |row| {
                    let status_str: String = row.get("status")?;
                    Ok(Recording {
                        id: row.get("id")?,
                        schedule_id: row.get("schedule_id")?,
                        file_path: row.get("file_path")?,
                        filename: row.get("filename")?,
                        channel_name: row.get("channel_name")?,
                        program_title: row.get("program_title")?,
                        size_bytes: row.get("size_bytes")?,
                        scheduled_start: row.get("scheduled_start")?,
                        scheduled_end: row.get("scheduled_end")?,
                        actual_start: row.get("actual_start")?,
                        actual_end: row.get("actual_end")?,
                        status: status_str.parse().unwrap_or(RecordingStatus::Failed),
                        error_message: row.get("error_message")?,
                        auto_delete_policy: row.get("auto_delete_policy")?,
                        keep_until: match row.get("keep_until") {
                            Err(rusqlite::Error::InvalidColumnName(_)) => None,
                            value => value?,
                        },
                        created_at: row.get("created_at")?,
                        thumbnail_path: row.get("thumbnail_path")?,
                        stream_type: row.get("stream_type")?,
                        reconnect_strategy: row.get("reconnect_strategy")?,
                        stop_reason: row.get("stop_reason")?,
                    })
                },
            )
            .optional()?;

        Ok(recording)
    }

    /// Get completed recordings for cleanup
    pub fn get_completed_recordings(&self) -> Result<Vec<Recording>> {
        let conn = self.get_conn()?;

        let mut stmt = conn.prepare(
            "SELECT * FROM dvr_recordings
             WHERE status IN ('completed', 'partial')
             ORDER BY actual_end DESC",
        )?;

        let recordings = stmt.query_map([], |row| {
            let status_str: String = row.get("status")?;
            Ok(Recording {
                id: row.get("id")?,
                schedule_id: row.get("schedule_id")?,
                file_path: row.get("file_path")?,
                filename: row.get("filename")?,
                channel_name: row.get("channel_name")?,
                program_title: row.get("program_title")?,
                size_bytes: row.get("size_bytes")?,
                scheduled_start: row.get("scheduled_start")?,
                scheduled_end: row.get("scheduled_end")?,
                actual_start: row.get("actual_start")?,
                actual_end: row.get("actual_end")?,
                status: status_str.parse().unwrap_or(RecordingStatus::Failed),
                error_message: row.get("error_message")?,
                auto_delete_policy: row.get("auto_delete_policy")?,
                keep_until: match row.get("keep_until") {
                    Err(rusqlite::Error::InvalidColumnName(_)) => None,
                    value => value?,
                },
                created_at: row.get("created_at")?,
                thumbnail_path: row.get("thumbnail_path")?,
                stream_type: row.get("stream_type")?,
                reconnect_strategy: row.get("reconnect_strategy")?,
                stop_reason: row.get("stop_reason")?,
            })
        })?;

        let mut result = Vec::new();
        for recording in recordings {
            result.push(recording?);
        }

        Ok(result)
    }

    /// Delete a recording entry and return file path and thumbnail path for deletion
    pub fn delete_recording(&self, id: i64) -> Result<Option<(String, Option<String>)>> {
        let conn = self.get_conn()?;

        // Get file path and thumbnail path first
        let (file_path, thumbnail_path): (Option<String>, Option<String>) = conn
            .query_row(
                "SELECT file_path, thumbnail_path FROM dvr_recordings WHERE id = ?1",
                params![id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?
            .unwrap_or((None, None));

        // Delete from database
        conn.execute("DELETE FROM dvr_recordings WHERE id = ?1", params![id])?;

        info!("Deleted recording {} from database", id);
        Ok(file_path.map(|fp| (fp, thumbnail_path)))
    }

    /// Get DVR settings
    pub fn get_settings(&self) -> Result<DvrSettings> {
        let conn = self.get_conn()?;

        Self::read_settings(&conn)
    }

    pub(super) fn read_settings(conn: &rusqlite::Connection) -> Result<DvrSettings> {
        let mut settings = DvrSettings::default();

        let mut stmt = conn.prepare("SELECT key, value FROM dvr_settings")?;
        let rows = stmt.query_map([], |row| {
            let key: String = row.get(0)?;
            let value: String = row.get(1)?;
            Ok((key, value))
        })?;

        for row in rows {
            let (key, value) = row?;
            match key.as_str() {
                "storage_path" => settings.storage_path = value,
                "max_disk_usage_percent" => {
                    // Unreadable means no limit, so cleanup deletes nothing.
                    settings.max_disk_usage_percent = value.parse().ok()
                        .filter(|v| (50..=95).contains(v)).unwrap_or(100);
                }
                "auto_cleanup_enabled" => {
                    settings.auto_cleanup_enabled = value == "true" || value == "1";
                }
                "default_start_padding_sec" => {
                    if let Ok(v) = value.parse() {
                        settings.default_start_padding_sec = v;
                    }
                }
                "default_end_padding_sec" => {
                    if let Ok(v) = value.parse() {
                        settings.default_end_padding_sec = v;
                    }
                }
                "keep_recordings_days" => {
                    settings.keep_recordings_days = parse_keep_days(&value);
                }
                "auto_convert_format" => {
                    settings.auto_convert_format = value;
                }
                "allow_permissive_hls_extensions" => {
                    settings.allow_permissive_hls_extensions = value == "true" || value == "1" || value == "\"true\"";
                }
                "reconnect_strategy" => {
                    settings.reconnect_strategy = value;
                }
                "extra_input_args" => {
                    settings.extra_input_args = value;
                }
                "extra_output_args" => {
                    settings.extra_output_args = value;
                }
                _ => {}
            }
        }

        Ok(settings)
    }

    /// Check for scheduling conflicts with connection limit awareness
    ///
    /// Returns conflicting schedules and indicates if max_connections would be exceeded.
    /// For single-connection sources, any overlap is a conflict.
    pub fn check_conflicts(
        &self,
        source_id: &str,
        start: i64,
        end: i64,
    ) -> Result<(Vec<Schedule>, Option<i32>)> {
        let conn = self.get_conn()?;

        // Get max_connections for this source
        let raw: Option<String> = conn
            .query_row(
                "SELECT max_connections FROM sourcesMeta WHERE source_id = ?1",
                [source_id],
                |row| row.get(0),
            )
            .optional()?;

        let max_connections = match raw {
            Some(s) if !s.is_empty() => s.parse::<i32>().ok(),
            _ => None,
        };

        // Find overlapping schedules (accounting for padding)
        let mut stmt = conn.prepare(
            "SELECT * FROM dvr_schedules
             WHERE source_id = ?1
             AND status IN ('scheduled', 'recording')
             AND NOT ((scheduled_end + COALESCE(end_padding_sec, 0)) <= ?2 OR (scheduled_start - COALESCE(start_padding_sec, 0)) >= ?3)",
        )?;

        let conflicts = stmt.query_map(params![source_id, start, end], |row| {
            let status_str: String = row.get("status")?;
            Ok(Schedule {
                id: row.get("id")?,
                source_id: row.get("source_id")?,
                channel_id: row.get("channel_id")?,
                channel_name: row.get("channel_name")?,
                program_title: row.get("program_title")?,
                scheduled_start: row.get("scheduled_start")?,
                scheduled_end: row.get("scheduled_end")?,
                start_padding_sec: row.get("start_padding_sec")?,
                end_padding_sec: row.get("end_padding_sec")?,
                status: status_str.parse().unwrap_or(ScheduleStatus::Scheduled),
                series_match_title: row.get("series_match_title")?,
                recurrence: row.get("recurrence")?,
                created_at: row.get("created_at")?,
                started_at: row.get("started_at")?,
                stream_url: row.get("stream_url")?,
            })
        })?;

        let mut result = Vec::new();
        for conflict in conflicts {
            result.push(conflict?);
        }

        Ok((result, max_connections))
    }

    /// Get max connections for a source
    pub fn get_max_connections(&self, source_id: &str) -> Result<Option<i32>> {
        let conn = self.get_conn()?;

        // max_connections is stored as TEXT in SQLite, so read as String first
        let raw: Option<String> = conn
            .query_row(
                "SELECT max_connections FROM sourcesMeta WHERE source_id = ?1",
                [source_id],
                |row| row.get(0),
            )
            .optional()?;

        match raw {
            Some(s) if !s.is_empty() => {
                s.parse::<i32>()
                    .map(Some)
                    .map_err(|e| anyhow::anyhow!("Failed to parse max_connections '{}': {}", s, e))
            }
            _ => Ok(None),
        }
    }

    // TVMaze / TV Calendar methods

    pub fn tvmaze_add_favorite(
        &self,
        tvmaze_id: i64,
        show_name: &str,
        show_image: Option<&str>,
        channel_name: Option<&str>,
        channel_id: Option<&str>,
        status: Option<&str>,
    ) -> Result<()> {
        println!("[TVMaze DB] Adding favorite: id={}, name={}", tvmaze_id, show_name);
        let conn = self.get_conn()?;
        let rows = conn.execute(
            "INSERT OR IGNORE INTO tv_favorites
             (tvmaze_id, show_name, show_image, channel_name, channel_id, status, last_synced)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, datetime('now'))",
            params![tvmaze_id, show_name, show_image, channel_name, channel_id, status],
        )?;
        println!("[TVMaze DB] Insert affected {} rows", rows);
        Ok(())
    }

    pub fn tvmaze_remove_favorite(&self, tvmaze_id: i64) -> Result<()> {
        let conn = self.get_conn()?;
        conn.execute("DELETE FROM tv_episodes WHERE tvmaze_id = ?1", params![tvmaze_id])?;
        conn.execute("DELETE FROM tv_favorites WHERE tvmaze_id = ?1", params![tvmaze_id])?;
        Ok(())
    }

    pub fn tvmaze_get_favorites(&self) -> Result<Vec<crate::tvmaze::TrackedShow>> {
        let conn = self.get_conn()?;
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM tv_favorites", [], |r| r.get(0))?;
        println!("[TVMaze DB] get_favorites: found {} favorites in DB", count);

        let mut stmt = conn.prepare(
            "SELECT tvmaze_id, show_name, show_image, channel_name, channel_id, status, last_synced,
                    auto_add_to_watchlist, watchlist_reminder_enabled, watchlist_reminder_minutes,
                    watchlist_autoswitch_enabled, watchlist_autoswitch_seconds
             FROM tv_favorites ORDER BY show_name ASC"
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(crate::tvmaze::TrackedShow {
                tvmaze_id:                      row.get(0)?,
                show_name:                      row.get(1)?,
                show_image:                     row.get(2)?,
                channel_name:                   row.get(3)?,
                channel_id:                     row.get(4)?,
                status:                         row.get(5)?,
                last_synced:                    row.get(6)?,
                auto_add_to_watchlist:          row.get::<_, Option<i64>>(7)?.unwrap_or(0) != 0,
                watchlist_reminder_enabled:     row.get::<_, Option<i64>>(8)?.unwrap_or(1) != 0,
                watchlist_reminder_minutes:     row.get::<_, Option<i64>>(9)?.unwrap_or(5) as i32,
                watchlist_autoswitch_enabled:   row.get::<_, Option<i64>>(10)?.unwrap_or(0) != 0,
                watchlist_autoswitch_seconds:   row.get::<_, Option<i64>>(11)?.unwrap_or(30) as i32,
            })
        })?;
        let result = rows.collect::<rusqlite::Result<Vec<_>>>().map_err(anyhow::Error::from)?;
        println!("[TVMaze DB] get_favorites: returning {} shows", result.len());
        Ok(result)
    }

    pub fn tvmaze_upsert_episodes(
        &self,
        tvmaze_id: i64,
        episodes: &[crate::tvmaze::EpisodeRow],
    ) -> Result<()> {
        println!("[TVMaze DB] upsert_episodes: tvmaze_id={}, {} episodes", tvmaze_id, episodes.len());
        let conn = self.get_conn()?;
        let deleted = conn.execute("DELETE FROM tv_episodes WHERE tvmaze_id = ?1", params![tvmaze_id])?;
        println!("[TVMaze DB] upsert_episodes: deleted {} old episodes", deleted);
        for (i, ep) in episodes.iter().enumerate() {
            conn.execute(
                "INSERT INTO tv_episodes
                 (tvmaze_id, tvmaze_episode_id, season, episode, episode_name, airdate, airtime, airstamp, runtime)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![tvmaze_id, ep.tvmaze_episode_id, ep.season, ep.episode, ep.episode_name, ep.airdate, ep.airtime, ep.airstamp, ep.runtime],
            )?;
            if i < 3 {
                // Log first 3 episodes for debugging
                println!("[TVMaze DB] upsert_episodes: inserted ep {}: tvmaze_episode_id={} S{}E{} airdate={}",
                    i, ep.tvmaze_episode_id, ep.season.unwrap_or(-1), ep.episode.unwrap_or(-1), ep.airdate.as_deref().unwrap_or("NULL"));
            }
        }
        println!("[TVMaze DB] upsert_episodes: done");
        Ok(())
    }

    pub fn tvmaze_update_last_synced(&self, tvmaze_id: i64) -> Result<()> {
        let conn = self.get_conn()?;
        conn.execute(
            "UPDATE tv_favorites SET last_synced = datetime('now') WHERE tvmaze_id = ?1",
            params![tvmaze_id],
        )?;
        Ok(())
    }

    pub fn tvmaze_get_calendar_episodes(
        &self,
        month_prefix: &str,
    ) -> Result<Vec<crate::tvmaze::CalendarEpisode>> {
        let conn = self.get_conn()?;
        let like_pattern = format!("{}%", month_prefix);
        println!("[TVMaze DB] get_calendar_episodes: month_prefix={}, pattern={}", month_prefix, like_pattern);

        // Check all unique airdates in the database for debugging
        let mut date_stmt = conn.prepare("SELECT DISTINCT airdate FROM tv_episodes WHERE airdate IS NOT NULL ORDER BY airdate DESC LIMIT 20")?;
        let dates: Vec<String> = date_stmt.query_map([], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
        println!("[TVMaze DB] Recent airdates in DB: {:?}", dates);

        // Check specifically for 2026 dates
        let mut future_stmt = conn.prepare("SELECT DISTINCT airdate FROM tv_episodes WHERE airdate LIKE '2026-%' ORDER BY airdate")?;
        let future_dates: Vec<String> = future_stmt.query_map([], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
        println!("[TVMaze DB] 2026 airdates in DB: {:?}", future_dates);

        // Check specifically for Storage Wars (tvmaze_id=860) 2026 dates
        let mut sw_stmt = conn.prepare("SELECT season, episode, airdate FROM tv_episodes WHERE tvmaze_id=860 AND airdate LIKE '2026-%' ORDER BY airdate")?;
        let sw_rows = sw_stmt.query_map([], |r| {
            let season: i64 = r.get(0)?;
            let episode: i64 = r.get(1)?;
            let date: String = r.get(2)?;
            Ok((season, episode, date))
        })?.collect::<Result<Vec<_>, _>>()?;
        println!("[TVMaze DB] Storage Wars 2026 episodes: {:?}", sw_rows);

        // Check for data without the JOIN (raw episodes)
        let raw_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM tv_episodes WHERE airdate LIKE ?1",
            params![like_pattern],
            |r| r.get(0)
        )?;
        println!("[TVMaze DB] Raw episode count (no join): {}", raw_count);

        // Check episode count
        let ep_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM tv_episodes WHERE airdate LIKE ?1",
            params![like_pattern],
            |r| r.get(0)
        )?;
        println!("[TVMaze DB] get_calendar_episodes: found {} episodes matching pattern", ep_count);

        let mut stmt = conn.prepare(
            "SELECT e.tvmaze_episode_id, e.airdate, e.airtime, e.airstamp, e.episode_name, e.season, e.episode,
                    f.show_name, f.channel_name, f.show_image
             FROM tv_episodes e
             JOIN tv_favorites f ON f.tvmaze_id = e.tvmaze_id
             WHERE e.airdate LIKE ?1
             ORDER BY e.airdate ASC, e.airtime ASC"
        )?;
        let rows = stmt.query_map(params![like_pattern], |row| {
            Ok(crate::tvmaze::CalendarEpisode {
                tvmaze_episode_id: row.get(0)?,
                airdate:           row.get(1)?,
                airtime:           row.get(2)?,
                airstamp:          row.get(3)?,
                episode_name:      row.get(4)?,
                season:            row.get(5)?,
                episode:           row.get(6)?,
                show_name:         row.get(7)?,
                channel_name:      row.get(8)?,
                show_image:        row.get(9)?,
            })
        })?;
        let result = rows.collect::<rusqlite::Result<Vec<_>>>().map_err(anyhow::Error::from)?;
        println!("[TVMaze DB] get_calendar_episodes: returning {} episodes", result.len());
        Ok(result)
    }

    pub fn tvmaze_get_running_shows(&self) -> Result<Vec<(i64, String)>> {
        let conn = self.get_conn()?;
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM tv_favorites WHERE status = 'Running'", [], |r| r.get(0))?;
        println!("[TVMaze DB] get_running_shows: found {} running shows", count);

        let mut stmt = conn.prepare(
            "SELECT tvmaze_id, show_name FROM tv_favorites WHERE status = 'Running'"
        )?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        let result = rows.collect::<rusqlite::Result<Vec<_>>>().map_err(anyhow::Error::from)?;
        println!("[TVMaze DB] get_running_shows: returning {} shows", result.len());
        Ok(result)
    }

    pub fn tvmaze_update_channel(
        &self,
        tvmaze_id: i64,
        channel_id: Option<&str>,
        channel_name: Option<&str>,
    ) -> Result<()> {
        println!("[TVMaze DB] update_channel: tvmaze_id={}, channel_id={:?}, channel_name={:?}",
            tvmaze_id, channel_id, channel_name);
        let conn = self.get_conn()?;

        // First check if the show exists
        let exists: bool = conn.query_row(
            "SELECT 1 FROM tv_favorites WHERE tvmaze_id = ?1",
            params![tvmaze_id],
            |_row| Ok(true)
        ).optional()?.unwrap_or(false);
        println!("[TVMaze DB] update_channel: show exists={}", exists);

        if !exists {
            println!("[TVMaze DB] update_channel: ERROR - Show with tvmaze_id={} not found!", tvmaze_id);
            return Err(anyhow::anyhow!("Show not found in favorites"));
        }

        let rows_affected = conn.execute(
            "UPDATE tv_favorites SET channel_id = ?1, channel_name = ?2 WHERE tvmaze_id = ?3",
            params![channel_id, channel_name, tvmaze_id],
        )?;
        println!("[TVMaze DB] update_channel: done, rows_affected={}", rows_affected);

        if rows_affected == 0 {
            println!("[TVMaze DB] update_channel: WARNING - No rows were updated!");
        }

        Ok(())
    }

    pub fn tvmaze_update_watchlist_settings(
        &self,
        tvmaze_id: i64,
        auto_add: bool,
        reminder_enabled: bool,
        reminder_minutes: i32,
        autoswitch_enabled: bool,
        autoswitch_seconds: i32,
    ) -> Result<()> {
        println!("[TVMaze DB] update_watchlist_settings: tvmaze_id={}, auto_add={}",
            tvmaze_id, auto_add);
        let conn = self.get_conn()?;
        conn.execute(
            "UPDATE tv_favorites SET
                auto_add_to_watchlist = ?1,
                watchlist_reminder_enabled = ?2,
                watchlist_reminder_minutes = ?3,
                watchlist_autoswitch_enabled = ?4,
                watchlist_autoswitch_seconds = ?5
             WHERE tvmaze_id = ?6",
            params![
                auto_add as i64,
                reminder_enabled as i64,
                reminder_minutes,
                autoswitch_enabled as i64,
                autoswitch_seconds,
                tvmaze_id
            ],
        )?;
        println!("[TVMaze DB] update_watchlist_settings: done");
        Ok(())
    }

    /// Check if an episode has already been auto-added to watchlist
    pub fn tvmaze_is_episode_added_to_watchlist(&self, tvmaze_id: i64, tvmaze_episode_id: i64) -> Result<bool> {
        let conn = self.get_conn()?;
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM tv_watchlist_added_episodes WHERE tvmaze_id = ?1 AND tvmaze_episode_id = ?2",
            params![tvmaze_id, tvmaze_episode_id],
            |r| r.get(0),
        )?;
        Ok(count > 0)
    }

    /// Mark an episode as auto-added to watchlist
    pub fn tvmaze_mark_episode_added_to_watchlist(&self, tvmaze_id: i64, tvmaze_episode_id: i64) -> Result<()> {
        let conn = self.get_conn()?;
        conn.execute(
            "INSERT OR IGNORE INTO tv_watchlist_added_episodes (tvmaze_id, tvmaze_episode_id) VALUES (?1, ?2)",
            params![tvmaze_id, tvmaze_episode_id],
        )?;
        Ok(())
    }

    /// Clear all tracked episodes for a show (when user clears watchlist)
    pub fn tvmaze_clear_show_added_episodes(&self, tvmaze_id: i64) -> Result<usize> {
        let conn = self.get_conn()?;
        let count = conn.execute(
            "DELETE FROM tv_watchlist_added_episodes WHERE tvmaze_id = ?1",
            params![tvmaze_id],
        )?;
        println!("[TVMaze DB] Cleared {} tracked episodes for show {}", count, tvmaze_id);
        Ok(count)
    }

    /// Get show's watchlist auto-add settings
    pub fn tvmaze_get_watchlist_settings(&self, tvmaze_id: i64) -> Result<Option<(bool, bool, i32, bool, i32)>> {
        let conn = self.get_conn()?;
        let result = conn.query_row(
            "SELECT auto_add_to_watchlist, watchlist_reminder_enabled, watchlist_reminder_minutes,
                    watchlist_autoswitch_enabled, watchlist_autoswitch_seconds
             FROM tv_favorites WHERE tvmaze_id = ?1",
            params![tvmaze_id],
            |row| {
                Ok((
                    row.get::<_, Option<i64>>(0)?.unwrap_or(0) != 0,
                    row.get::<_, Option<i64>>(1)?.unwrap_or(1) != 0,
                    row.get::<_, Option<i64>>(2)?.unwrap_or(5) as i32,
                    row.get::<_, Option<i64>>(3)?.unwrap_or(0) != 0,
                    row.get::<_, Option<i64>>(4)?.unwrap_or(30) as i32,
                ))
            },
        ).optional()?;
        Ok(result)
    }

    /// Get channel by stream_id
    pub fn get_channel_by_id(&self, stream_id: &str) -> Result<Option<Channel>> {
        let conn = self.get_conn()?;
        let channel = conn
            .query_row(
                "SELECT stream_id, name, alias FROM channels WHERE stream_id = ?1",
                params![stream_id],
                |row| {
                    let stream_id: String = row.get(0)?;
                    let name: String = row.get(1)?;
                    let alias: Option<String> = row.get(2)?;
                    Ok(Channel {
                        stream_id,
                        name: alias.filter(|s| !s.is_empty()).unwrap_or(name),
                    })
                },
            )
            .optional()?;
        Ok(channel)
    }

    /// Get show's assigned channel_id
    pub fn tvmaze_get_show_channel(&self, tvmaze_id: i64) -> Result<Option<String>> {
        let conn = self.get_conn()?;
        let channel_id: Option<String> = conn
            .query_row(
                "SELECT channel_id FROM tv_favorites WHERE tvmaze_id = ?1",
                params![tvmaze_id],
                |row| row.get(0),
            )
            .optional()?;
        Ok(channel_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keep_days_without_a_positive_number_means_no_limit() {
        for stored in ["null", "", "none", "\"null\"", "abc", "30.5", "0", "-1", "99999999999"] {
            assert_eq!(parse_keep_days(stored), None, "stored value {stored:?}");
        }
        assert_eq!(parse_keep_days("30"), Some(30));
        assert_eq!(parse_keep_days(" 7 "), Some(7));
    }

    #[test]
    fn stored_keep_indefinitely_is_read_back_as_no_limit() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = DvrDatabase::open_for_test(&dir.path().join("test.db"));
        assert_eq!(db.get_settings().unwrap().keep_recordings_days, Some(30));

        db.get_conn()
            .unwrap()
            .execute(
                "INSERT INTO dvr_settings (key, value)
                 VALUES ('keep_recordings_days', 'null'), ('max_disk_usage_percent', 'NaN')",
                [],
            )
            .unwrap();

        let settings = db.get_settings().unwrap();
        assert_eq!(settings.keep_recordings_days, None);
        assert_eq!(settings.max_disk_usage_percent, 100);
    }

    // Regression test for the EPG insert busy_timeout leak. r2d2's
    // on_acquire customizer only runs when a connection is first CREATED, so
    // a connection returned to the pool with busy_timeout=0 stays at 0 for
    // every later checkout. The EPG insert path (epg_streaming.rs) relies on
    // this when it deliberately sets busy_timeout=0 for honest lock timing,
    // and must restore 30s itself before returning the connection — if a
    // future change assumes the pool re-applies it, every other writer
    // (update_source_meta, deletes, channel upserts) starts failing
    // instantly with "database is locked" under contention.
    #[test]
    fn pooled_connection_keeps_busy_timeout_across_checkouts() {
        use tempfile::tempdir;

        let dir = tempdir().expect("tempdir");
        let manager = SqliteConnectionManager::file(dir.path().join("test.db"));
        let pool = Pool::builder()
            .max_size(2)
            .connection_customizer(Box::new(BusyTimeoutCustomizer))
            .build(manager)
            .expect("pool");

        // Fresh connection: customizer applies 30s.
        {
            let conn = pool.get().expect("first conn");
            let ms: i64 = conn
                .query_row("PRAGMA busy_timeout", [], |r| r.get(0))
                .expect("pragma");
            assert_eq!(ms, 30_000, "on_acquire must apply 30s to new connections");
        }

        // Simulate the EPG insert path poisoning the connection.
        {
            let conn = pool.get().expect("second conn");
            conn.busy_timeout(std::time::Duration::ZERO)
                .expect("set 0");
        }

        // On reuse the pool does NOT re-apply the customizer — the 0 persists.
        {
            let conn = pool.get().expect("reused conn");
            let ms: i64 = conn
                .query_row("PRAGMA busy_timeout", [], |r| r.get(0))
                .expect("pragma");
            assert_eq!(
                ms, 0,
                "r2d2 does not re-run on_acquire on reuse — a busy_timeout=0 set \
                 on a checked-out connection persists for all later users. The \
                 EPG insert path must restore 30s itself before returning."
            );
        }
    }
}

#[cfg(test)]
mod missed_tests {
    use super::*;

    fn add(db: &DvrDatabase, start: i64, end: i64, recurrence: Option<&str>) -> i64 {
        db.get_conn().unwrap().execute_batch("CREATE TABLE IF NOT EXISTS sourcesMeta (source_id TEXT PRIMARY KEY); INSERT OR IGNORE INTO sourcesMeta VALUES ('s'); CREATE TABLE IF NOT EXISTS channels (stream_id TEXT PRIMARY KEY); INSERT OR IGNORE INTO channels VALUES ('c');").unwrap();
        let id = db.add_schedule(&ScheduleRequest {
            source_id: "s".into(),
            channel_id: "c".into(),
            channel_name: "n".into(),
            program_title: "p".into(),
            scheduled_start: start,
            scheduled_end: end,
            start_padding_sec: 0,
            end_padding_sec: 0,
            series_match_title: None,
            recurrence: recurrence.map(String::from),
            stream_url: None,
        })
        .unwrap();
        // As if it had been scheduled well before the programme
        db.get_conn().unwrap().execute("UPDATE dvr_schedules SET created_at = ?1 WHERE id = ?2", params![start - 86400, id]).unwrap();
        id
    }

    fn ready(db: &DvrDatabase, now: i64) -> Vec<i64> {
        db.get_scheduled_recordings(now, 60, 300).unwrap().iter().map(|s| s.id).collect()
    }

    #[test]
    fn rows_left_recording_are_closed_and_files_kept() {
        let dir = tempfile::tempdir().unwrap();
        let db = DvrDatabase::open_for_test(&dir.path().join("t.db"));
        let now = chrono::Utc::now().timestamp();
        let file = dir.path().join("a.ts");
        std::fs::write(&file, b"data").unwrap();
        let empty = dir.path().join("b.ts");
        std::fs::write(&empty, b"").unwrap();
        let id = add(&db, now - 600, now + 600, Some("daily"));
        db.update_schedule_status(id, ScheduleStatus::Recording).unwrap();
        let ids: Vec<i64> = [&file, &empty]
            .iter()
            .map(|path| db.add_recording(id, path.to_str().unwrap(), "f", "n", "p", now - 600, now + 600).unwrap())
            .collect();

        db.recover_interrupted(now).unwrap();

        let status = |id| db.get_recording(id).unwrap().unwrap().status;
        assert_eq!(status(ids[0]), RecordingStatus::Partial);
        assert_eq!(status(ids[1]), RecordingStatus::Failed);
        assert!(file.exists() && empty.exists());
        assert_eq!(db.get_schedule(id).unwrap().unwrap().status, ScheduleStatus::Failed);
        assert_eq!(db.count_scheduled().unwrap(), 1);
    }

    #[test]
    fn only_one_instance_at_a_time_repairs_and_records() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("t.db");
        let now = chrono::Utc::now().timestamp();
        let first = DvrDatabase::open_for_test(&path);
        assert!(first.claim_recording_ownership(now).unwrap());
        let id = add(&first, now - 60, now + 600, None);
        first.update_schedule_status(id, ScheduleStatus::Recording).unwrap();
        let status = |db: &DvrDatabase| db.get_schedule(id).unwrap().unwrap().status;

        let second = DvrDatabase::open_for_test(&path);
        assert!(!second.claim_recording_ownership(now).unwrap());
        assert_eq!(status(&second), ScheduleStatus::Recording);
        // Asking again must not repair the live recording either
        assert!(first.claim_recording_ownership(now).unwrap());
        assert_eq!(status(&first), ScheduleStatus::Recording);

        drop(first);
        assert!(second.claim_recording_ownership(now).unwrap());
        assert_eq!(status(&second), ScheduleStatus::Failed);
    }

    #[test]
    fn a_schedule_is_claimed_once_and_only_while_it_waits() {
        let dir = tempfile::tempdir().unwrap();
        let db = DvrDatabase::open_for_test(&dir.path().join("t.db"));
        let now = chrono::Utc::now().timestamp();
        let id = add(&db, now, now + 600, None);
        assert!(db.claim_schedule(id).unwrap());
        assert!(!db.claim_schedule(id).unwrap());
        db.update_schedule_status(id, ScheduleStatus::Canceled).unwrap();
        assert!(!db.claim_schedule(id).unwrap());
        assert_eq!(db.get_schedule(id).unwrap().unwrap().status, ScheduleStatus::Canceled);
    }

    #[test]
    fn a_starting_recording_counts_as_in_progress() {
        let dir = tempfile::tempdir().unwrap();
        let db = DvrDatabase::open_for_test(&dir.path().join("t.db"));
        let now = chrono::Utc::now().timestamp();
        let id = add(&db, now, now + 600, None);
        assert!(!db.recording_in_progress().unwrap());
        // No recording row yet: the stream address is still being resolved
        db.update_schedule_status(id, ScheduleStatus::Recording).unwrap();
        assert!(db.recording_in_progress().unwrap());
        db.update_schedule_status(id, ScheduleStatus::Completed).unwrap();
        assert!(!db.recording_in_progress().unwrap());
    }

    #[test]
    fn a_missed_start_is_made_up_while_the_programme_is_on() {
        let dir = tempfile::tempdir().unwrap();
        let db = DvrDatabase::open_for_test(&dir.path().join("t.db"));
        let now = chrono::Utc::now().timestamp();
        let running = add(&db, now - 1800, now + 1800, None);
        add(&db, now - 7200, now - 3600, None);
        assert_eq!(ready(&db, now), [running]);
    }

    #[test]
    fn a_missed_programme_fails_and_its_series_continues() {
        let dir = tempfile::tempdir().unwrap();
        let db = DvrDatabase::open_for_test(&dir.path().join("t.db"));
        let now = chrono::Utc::now().timestamp();
        // Three days behind, and today's repeat is on now
        let old = add(&db, now - 3 * 86400 - 600, now - 3 * 86400 + 600, Some("daily"));
        let catchup = add(&db, now - 7200, now - 3600, None);
        db.get_conn().unwrap().execute("UPDATE dvr_schedules SET created_at = ?1 WHERE id = ?2", params![now, catchup]).unwrap();

        let missed = db.expire_missed_schedules(now, 300).unwrap();
        assert_eq!(missed.iter().map(|s| s.id).collect::<Vec<_>>(), [old]);
        assert_eq!(db.get_schedule(old).unwrap().unwrap().status, ScheduleStatus::Failed);
        assert_eq!(db.get_schedule(catchup).unwrap().unwrap().status, ScheduleStatus::Scheduled);

        db.add_next_occurrence(&missed[0], now, true).unwrap();
        let next = db.get_scheduled_recordings(now, 60, 300).unwrap();
        assert_eq!(next.iter().map(|s| (s.scheduled_start, s.recurrence.clone())).collect::<Vec<_>>(), [(now - 600, Some("daily".to_string()))]);
    }
}
