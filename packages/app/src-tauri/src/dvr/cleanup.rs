//! Cleanup manager for storage management
//!
//! Handles automatic deletion of old recordings and enforces disk quotas.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use anyhow::Result;
use sysinfo::Disks;
use tokio::time::interval;
use tracing::{debug, error, info, warn};

use crate::dvr::database::DvrDatabase;
use crate::dvr::models::{DiskInfo, Recording, RecordingStatus};

/// Cleanup interval (1 hour)
const CLEANUP_INTERVAL_HOURS: u64 = 1;

/// Minimum free space percentage before aggressive cleanup
const MIN_FREE_SPACE_PERCENT: f64 = 10.0;

/// Normal quota cleanup leaves recordings from the last 24 hours alone
const QUOTA_MIN_AGE_SECS: i64 = 24 * 3600;

/// Windows paths are the same whatever their case
const PATHS_IGNORE_CASE: bool = cfg!(windows);

/// Set once the cleanup loop runs: `init_dvr` is called again on every webview reload
static CLEANUP_LOOP_STARTED: AtomicBool = AtomicBool::new(false);

/// Manages storage cleanup
pub struct CleanupManager {
    db: Arc<DvrDatabase>,
}

impl CleanupManager {
    /// Create a new cleanup manager
    pub fn new(db: Arc<DvrDatabase>) -> Self {
        Self { db }
    }

    /// Start periodic cleanup task
    pub async fn start_periodic_cleanup(&self
    ) -> Result<()> {
        if !claim_once(&CLEANUP_LOOP_STARTED) {
            debug!("Periodic cleanup task is already running");
            return Ok(());
        }
        let db = self.db.clone();

        tokio::spawn(async move {
            let mut cleanup_interval = interval(
                Duration::from_secs(CLEANUP_INTERVAL_HOURS * 3600)
            );

            loop {
                cleanup_interval.tick().await;

                if let Err(e) = run_cleanup(&db, get_disk_info).await {
                    error!("Cleanup failed: {}", e);
                }
            }
        });

        info!("Periodic cleanup task started (every {} hours)", CLEANUP_INTERVAL_HOURS);
        Ok(())
    }

}

/// True for the first caller only
fn claim_once(flag: &AtomicBool) -> bool {
    !flag.swap(true, Ordering::SeqCst)
}

/// Run cleanup operations. `disk_info` is asked again before each deletion for space.
async fn run_cleanup<F>(db: &Arc<DvrDatabase>, disk_info: F) -> Result<()>
where
    F: Fn(&Path) -> Result<DiskInfo>,
{
    info!("Running storage cleanup...");

    let settings = db.get_settings()?;

    let storage_path = recording_root(&settings.storage_path)?;

    // Nothing below may delete a recording unless the user turned auto-cleanup on
    if settings.auto_cleanup_enabled {
        // An unmounted drive leaves no folder, and the disk found instead is the wrong one
        anyhow::ensure!(storage_path.is_dir(), "Recording folder not found: {:?}", storage_path);

        anyhow::ensure!(storage_path.is_absolute(), "Relative recording folder");
        let root = storage_path.canonicalize()?;
        anyhow::ensure!(root.parent().is_some(), "Unsafe recording root");
        let start = disk_info(&storage_path)?;
        let freed = if settings.keep_recordings_days.is_some() {
            delete_expired(db, &root)?
        } else { 0 };

        let deleted = free_space(db, &storage_path, disk_info, &root, start, freed)?;
        if deleted > 0 {
            info!("Deleted {} recordings to free disk space", deleted);
        }
    }

    // Update recording file sizes in database
    update_recording_sizes(db, &storage_path).await?;

    info!("Storage cleanup completed");
    Ok(())
}

fn recording_root(value: &str) -> Result<std::path::PathBuf> {
    if !value.is_empty() { return Ok(value.into()); }
    Ok(dirs::home_dir().ok_or_else(|| anyhow::anyhow!("Missing home directory"))?
        .join("Videos").join("IPTV-Recordings"))
}

/// Whether `path` is `mount` or inside it, by whole components: `Rec` does not contain `Recordings`
fn is_inside(path: &Path, mount: &Path, ignore_case: bool) -> bool {
    if !ignore_case {
        return path.starts_with(mount);
    }
    let lower = |c: std::path::Component| c.as_os_str().to_string_lossy().to_lowercase();
    let mut parts = path.components().map(lower);
    mount.components().map(lower).all(|part| parts.next() == Some(part))
}

/// The mount a path lives on: the longest match, since `/` matches everything
fn longest_mount<'a>(path: &Path, mounts: &[&'a Path], ignore_case: bool) -> Option<&'a Path> {
    mounts
        .iter()
        .copied()
        .filter(|mount| is_inside(path, mount, ignore_case))
        .max_by_key(|mount| mount.components().count())
}

/// Whether both paths are on one known mount; false when no mount matches
fn on_same_mount(a: &Path, b: &Path, mounts: &[&Path], ignore_case: bool) -> bool {
    let mount = longest_mount(a, mounts, ignore_case);
    mount.is_some() && mount == longest_mount(b, mounts, ignore_case)
}

/// Get disk information for a path
fn get_disk_info(path: &Path) -> Result<DiskInfo> {
    let disks = Disks::new_with_refreshed_list();
    let mounts: Vec<&Path> = disks.list().iter().map(|d| d.mount_point()).collect();
    let mount = longest_mount(path, &mounts, PATHS_IGNORE_CASE);

    // The last entry wins when something is mounted over an earlier mount
    let disk = disks
        .list()
        .iter()
        .rfind(|d| Some(d.mount_point()) == mount)
        .ok_or_else(|| anyhow::anyhow!("Could not determine disk info for path"))?;

    let total = disk.total_space();
    let available = disk.available_space();
    let used = total.saturating_sub(available);

    Ok(DiskInfo {
        total_bytes: total,
        available_bytes: available,
        used_bytes: used,
        usage_percent: (used as f64 / total as f64) * 100.0,
    })
}

/// Recordings no cleanup may delete: unfinished ones and those the user keeps
fn is_protected(recording: &Recording) -> bool {
    !matches!(recording.status, RecordingStatus::Completed | RecordingStatus::Partial)
        || match (recording.auto_delete_policy.as_str(), recording.keep_until) {
            ("space_needed", None) => false,
            ("keep_days", Some(end)) if end > 0 => end > chrono::Utc::now().timestamp(),
            _ => true,
        }
}

fn ended_at(recording: &Recording) -> i64 {
    recording.actual_end.unwrap_or(recording.created_at)
}

/// Delete recordings older than the keep period, which is read again before each deletion
fn delete_expired(db: &Arc<DvrDatabase>, root: &Path) -> Result<u64> {
    let now = chrono::Utc::now().timestamp();
    let mut freed = 0u64;
    for recording in db.get_completed_recordings()? {
        let settings = db.get_settings()?;
        let keep_days = match settings.keep_recordings_days {
            Some(days) if settings.auto_cleanup_enabled => days,
            _ => {
                info!("Age cleanup was switched off, stopping");
                break;
            }
        };
        let expired = ended_at(&recording) <= now - i64::from(keep_days) * 24 * 3600;
        if expired && !is_protected(&recording) {
            if let Some(size) = delete_recording(db, &recording, root, &settings)? {
                freed = freed.saturating_add(size);
            }
        }
    }
    Ok(freed)
}

/// Delete the oldest recordings one by one until the disk is under the limit: the quota, or for
/// recordings from the last 24 hours the critical level
fn free_space<F>(db: &Arc<DvrDatabase>, storage_path: &Path, disk_info: F,
    root: &Path, start: DiskInfo, mut freed: u64) -> Result<usize>
where
    F: Fn(&Path) -> Result<DiskInfo>,
{
    info!(
        "Disk usage: {:.1}% ({} GB free of {} GB)",
        start.usage_percent,
        start.available_bytes / 1_000_000_000,
        start.total_bytes / 1_000_000_000
    );

    // Only files on this disk free any space on it
    let mut candidates = db.get_completed_recordings()?;
    {
        let disks = Disks::new_with_refreshed_list();
        let mounts: Vec<&Path> = disks.list().iter().map(|d| d.mount_point()).collect();
        candidates.retain(|r| {
            !is_protected(r)
                && on_same_mount(Path::new(&r.file_path), storage_path, &mounts, PATHS_IGNORE_CASE)
        });
    }
    candidates.sort_by_key(ended_at);

    let now = chrono::Utc::now().timestamp();
    let mut deleted_count = 0;
    for recording in candidates {
        let disk = disk_info(storage_path)?;
        let settings = db.get_settings()?;
        if !settings.auto_cleanup_enabled {
            info!("Auto-cleanup was switched off, stopping");
            break;
        }
        let quota = settings.max_disk_usage_percent as f64;
        let limit = if now - ended_at(&recording) >= QUOTA_MIN_AGE_SECS {
            quota
        } else {
            quota.max(100.0 - MIN_FREE_SPACE_PERCENT)
        };
        // Some disks report freed space late, so what was deleted here counts as well
        let used = disk.used_bytes.min(start.used_bytes.saturating_sub(freed));
        if used <= (disk.total_bytes as f64 * limit / 100.0) as u64 {
            break;
        }

        if let Some(size) = delete_recording(db, &recording, root, &settings)? {
            deleted_count += 1;
            freed = freed.saturating_add(size);
        }
    }

    Ok(deleted_count)
}

/// Hold the SQLite writer lock from the final retention check through unlink.
fn delete_recording(db: &DvrDatabase, recording: &Recording, root: &Path,
    expected: &crate::dvr::models::DvrSettings) -> Result<Option<u64>> {
    let mut conn = db.get_conn()?;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let settings = DvrDatabase::read_settings(&tx)?;
    if !settings.auto_cleanup_enabled || settings.storage_path != expected.storage_path
        || settings.keep_recordings_days != expected.keep_recordings_days
        || settings.max_disk_usage_percent != expected.max_disk_usage_percent
        || recording_root(&settings.storage_path)?.canonicalize()? != root {
        return Ok(None);
    }
    let Some(current) = DvrDatabase::read_recording(&tx, recording.id)? else { return Ok(None) };
    if is_protected(&current) || current.file_path != recording.file_path
        || current.created_at != recording.created_at || current.actual_end != recording.actual_end
        || current.schedule_id != recording.schedule_id || current.filename != recording.filename {
        return Ok(None);
    }
    let path = Path::new(&current.file_path);
    if !path.is_absolute() || path.is_symlink() || path.file_name() != Some(current.filename.as_ref())
        || path.components().any(|p| p == std::path::Component::ParentDir) {
        return Ok(None);
    }
    let Ok(resolved) = path.canonicalize() else { return Ok(None) };
    if !resolved.starts_with(root) || !resolved.is_file() { return Ok(None); }
    let size = resolved.metadata()?.len();
    if !matches!(tx.execute("DELETE FROM dvr_recordings WHERE id=?1", [current.id]), Ok(1)) {
        return Ok(None);
    }
    if let Err(e) = std::fs::remove_file(&resolved) {
        warn!("Failed to delete recording file {:?}: {}", resolved, e);
        return Ok(None);
    }
    tx.commit()?;
    Ok(Some(size))
}

/// Update file sizes in database
async fn update_recording_sizes(
    db: &Arc<DvrDatabase>,
    _storage_path: &Path
) -> Result<()> {
    let recordings = db.get_completed_recordings()?;

    for recording in recordings {
        let file_path = std::path::PathBuf::from(&recording.file_path);
        if let Ok(metadata) = tokio::fs::metadata(&file_path).await {
            let size = metadata.len() as i64;
            if Some(size) != recording.size_bytes {
                if let Err(e) = db.update_recording_size(recording.id, size) {
                    warn!("Failed to update size for recording {}: {}", recording.id, e);
                }
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    const DAY: i64 = 24 * 3600;

    struct Fixture {
        dir: tempfile::TempDir,
        db: Arc<DvrDatabase>,
    }

    impl Fixture {
        /// One 1000-byte recording per `(name, age in days, status, policy)`
        fn new(settings: &[(&str, &str)], recordings: &[(&str, i64, &str, &str)]) -> Self {
            let dir = tempfile::tempdir().expect("tempdir");
            let db = Arc::new(DvrDatabase::open_for_test(&dir.path().join("test.db")));
            let conn = db.get_conn().unwrap();
            let storage = dir.path().to_string_lossy().to_string();
            for (key, value) in settings.iter().copied().chain([("storage_path", storage.as_str())]) {
                conn.execute("INSERT INTO dvr_settings (key, value) VALUES (?1, ?2)", [key, value])
                    .unwrap();
            }
            let now = chrono::Utc::now().timestamp();
            for (name, age_days, status, policy) in recordings.iter().copied() {
                let file = dir.path().join(name);
                std::fs::write(&file, vec![0u8; 1000]).unwrap();
                let end = now - age_days * DAY;
                conn.execute(
                    "INSERT INTO dvr_recordings (file_path, filename, channel_name, program_title,
                        size_bytes, scheduled_start, scheduled_end, actual_end, status,
                        auto_delete_policy, created_at)
                     VALUES (?1, ?2, 'ch', ?2, 1000, ?3, ?3, ?3, ?4, ?5, ?3)",
                    rusqlite::params![file.to_string_lossy(), name, end, status, policy],
                )
                .unwrap();
            }
            drop(conn);
            Self { dir, db }
        }

        /// Run cleanup on a 10,000-byte disk that also holds `other_bytes` of other files
        fn run(&self, other_bytes: u64) -> Vec<String> {
            let disk = |_: &Path| {
                let used = other_bytes + 1000 * self.files().len() as u64;
                Ok(DiskInfo {
                    total_bytes: 10_000,
                    available_bytes: 10_000 - used,
                    used_bytes: used,
                    usage_percent: used as f64 / 100.0,
                })
            };
            tokio::runtime::Runtime::new()
                .unwrap()
                .block_on(run_cleanup(&self.db, disk))
                .unwrap();
            self.files()
        }

        fn files(&self) -> Vec<String> {
            let mut names: Vec<String> = std::fs::read_dir(self.dir.path())
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
                .filter(|n| !n.starts_with("test.db"))
                .collect();
            names.sort();
            names
        }
    }

    const FOUR: [(&str, i64, &str, &str); 4] = [
        ("a", 40, "completed", "space_needed"),
        ("b", 30, "completed", "space_needed"),
        ("c", 20, "partial", "space_needed"),
        ("d", 10, "completed", "space_needed"),
    ];

    #[test]
    fn cleanup_rejects_outside_paths() {
        for settings in [&AGE_ONLY, &QUOTA_ONLY] {
            let f = Fixture::new(settings, &FOUR);
            let outside = tempfile::tempdir().unwrap();
            for name in ["a", "b"] {
                let path = outside.path().join(name);
                std::fs::rename(f.dir.path().join(name), &path).unwrap();
                #[cfg(unix)]
                let path = if name == "b" {
                    let link = f.dir.path().join("link");
                    std::os::unix::fs::symlink(outside.path(), &link).unwrap();
                    link.join(name)
                } else { path };
                f.db.get_conn().unwrap().execute("UPDATE dvr_recordings SET file_path=? WHERE filename=?",
                    [path.to_str().unwrap(), name]).unwrap();
            }
            run_with_usage(&f, |_| 9900);
            assert!(outside.path().join("a").exists() && outside.path().join("b").exists());
            assert!(!f.dir.path().join("c").exists());
        }
    }

    #[test]
    fn individual_deadline_and_unknown_policy_protect_files() {
        for settings in [&AGE_ONLY, &QUOTA_ONLY] {
            let f = Fixture::new(settings, &[("a", 40, "completed", "keep_days"), ("b", 40, "completed", "unknown")]);
            let conn = f.db.get_conn().unwrap();
            conn.execute_batch("ALTER TABLE dvr_recordings ADD COLUMN keep_until INTEGER;
                UPDATE dvr_recordings SET keep_until=4102444800 WHERE filename='a'").unwrap();
            assert_eq!(f.run(7800), ["a", "b"]);
            conn.execute_batch("UPDATE dvr_recordings SET keep_until=1 WHERE filename='a'").unwrap();
            assert_eq!(f.run(7800), ["b"]);
        }
    }

    #[test]
    fn failed_database_claim_keeps_file() {
        let f = Fixture::new(&AGE_ONLY, &FOUR);
        f.db.get_conn().unwrap().execute_batch("CREATE TRIGGER veto BEFORE DELETE ON dvr_recordings
            BEGIN SELECT RAISE(ABORT,'busy'); END").unwrap();
        assert_eq!(f.run(0).len(), 4);
    }

    #[test]
    fn delayed_age_accounting_stops_quota() {
        let f = Fixture::new(&[("auto_cleanup_enabled","true"),("keep_recordings_days","25")], &FOUR);
        assert_eq!(run_with_usage(&f, |_| 9500), ["c","d"]);
    }

    #[test]
    fn invalid_quota_disables_disk_deletions() {
        for quota in ["0", "49", "96", "101"] {
            let f = Fixture::new(&[("auto_cleanup_enabled","true"),("keep_recordings_days","null"),
                ("max_disk_usage_percent",quota)], &FOUR);
            assert_eq!(f.run(5900).len(), 4);
        }
    }

    #[test]
    fn full_disk_deletes_nothing_when_auto_cleanup_is_off() {
        // Off by default, off explicitly
        for settings in [vec![], vec![("auto_cleanup_enabled", "false")]] {
            let fixture = Fixture::new(&settings, &FOUR);
            assert_eq!(fixture.run(5_800), ["a", "b", "c", "d"]);
        }
    }

    #[test]
    fn age_cleanup_keeps_everything_when_kept_indefinitely() {
        for days in ["null", "garbage", "0"] {
            let fixture = Fixture::new(
                &[("auto_cleanup_enabled", "true"), ("keep_recordings_days", days)],
                &FOUR,
            );
            assert_eq!(fixture.run(0), ["a", "b", "c", "d"], "keep_recordings_days = {days}");
        }
    }

    #[test]
    fn age_cleanup_deletes_only_unprotected_expired_recordings() {
        let fixture = Fixture::new(
            &[("auto_cleanup_enabled", "true"), ("keep_recordings_days", "15")],
            &[
                ("expired", 20, "completed", "space_needed"),
                ("forever", 20, "completed", "keep_forever"),
                ("never", 20, "completed", "never"),
                ("recent", 10, "completed", "space_needed"),
                ("recording", 20, "recording", "space_needed"),
            ],
        );
        assert_eq!(fixture.run(0), ["forever", "never", "recent", "recording"]);
    }

    #[test]
    fn age_cleanup_stops_when_the_settings_change_during_the_run() {
        for (key, value) in [
            ("auto_cleanup_enabled", "false"),
            ("keep_recordings_days", "null"),
            ("keep_recordings_days", "365"),
        ] {
            let fixture = Fixture::new(
                &[("auto_cleanup_enabled", "true"), ("keep_recordings_days", "5")],
                &FOUR,
            );
            // The first deletion changes the setting, as the user could at that moment
            fixture.db.get_conn().unwrap().execute_batch(&format!(
                "CREATE TRIGGER change AFTER DELETE ON dvr_recordings BEGIN
                     UPDATE dvr_settings SET value = '{value}' WHERE key = '{key}';
                 END;"
            )).unwrap();
            assert_eq!(fixture.run(0).len(), 3, "{key} = {value}");
            assert_eq!(fixture.db.get_completed_recordings().unwrap().len(), 3, "{key} = {value}");
        }
    }

    #[test]
    fn a_recording_changed_during_the_run_is_kept() {
        for change in [
            "UPDATE dvr_recordings SET auto_delete_policy = 'keep_forever'",
            "UPDATE dvr_recordings SET auto_delete_policy = 'never'",
            "UPDATE dvr_recordings SET status = 'recording'",
            "UPDATE dvr_recordings SET file_path = '/elsewhere/' || filename",
        ] {
            // By age all four would go, for space (95% used, 80% allowed) two of them
            for (settings, other_bytes) in [(&AGE_ONLY, 0), (&QUOTA_ONLY, 5_500)] {
                let fixture = Fixture::new(settings, &FOUR);
                // The first deletion makes the change, as the user could at that moment
                fixture.db.get_conn().unwrap().execute_batch(&format!(
                    "CREATE TRIGGER change AFTER DELETE ON dvr_recordings BEGIN {change}; END;"
                )).unwrap();
                assert_eq!(fixture.run(other_bytes).len(), 3, "{change}, {settings:?}");
                let rows: i64 = fixture.db.get_conn().unwrap()
                    .query_row("SELECT count(*) FROM dvr_recordings", [], |r| r.get(0)).unwrap();
                assert_eq!(rows, 3, "{change}, {settings:?}");
            }
        }
    }

    const AGE_ONLY: [(&str, &str); 2] =
        [("auto_cleanup_enabled", "true"), ("keep_recordings_days", "5")];

    #[test]
    fn age_cleanup_keeps_the_row_of_a_file_it_cannot_find() {
        let fixture = Fixture::new(&AGE_ONLY, &FOUR);
        std::fs::remove_file(fixture.dir.path().join("a")).unwrap();
        fixture.db.get_conn().unwrap().execute(
            "UPDATE dvr_recordings SET file_path = '/not-mounted/b' WHERE filename = 'b'",
            [],
        ).unwrap();
        fixture.run(0);
        let mut left: Vec<String> =
            fixture.db.get_completed_recordings().unwrap().into_iter().map(|r| r.filename).collect();
        left.sort();
        assert_eq!(left, ["a", "b"]);
    }

    #[test]
    fn age_cleanup_deletes_nothing_without_the_storage_disk() {
        let run = |fixture: &Fixture, disk: fn(&Path) -> Result<DiskInfo>| {
            let runtime = tokio::runtime::Runtime::new().unwrap();
            assert!(runtime.block_on(run_cleanup(&fixture.db, disk)).is_err());
            assert_eq!(fixture.files().len(), 4);
            assert_eq!(fixture.db.get_completed_recordings().unwrap().len(), 4);
        };
        let fixture = Fixture::new(&AGE_ONLY, &FOUR);
        run(&fixture, |_| Err(anyhow::anyhow!("no disk")));

        // Unmounted on Linux: the folder is gone and the lookup finds the system disk
        fixture.db.get_conn().unwrap().execute(
            "UPDATE dvr_settings SET value = '/not-mounted/rec' WHERE key = 'storage_path'",
            [],
        ).unwrap();
        run(&fixture, |_| {
            Ok(DiskInfo { total_bytes: 10_000, available_bytes: 9_000, used_bytes: 1_000, usage_percent: 10.0 })
        });
    }

    #[test]
    fn quota_deletes_oldest_first_and_stops_at_the_target() {
        // 95% used, 80% allowed: two of the four 10% recordings have to go
        let fixture = Fixture::new(
            &[("auto_cleanup_enabled", "true"), ("keep_recordings_days", "null")],
            &FOUR,
        );
        assert_eq!(fixture.run(5_500), ["c", "d"]);
    }

    #[test]
    fn disk_usage_is_read_again_after_the_age_cleanup() {
        // 91% used, but the expired recording alone brings it to 81%, under the limit
        let fixture = Fixture::new(
            &[
                ("auto_cleanup_enabled", "true"),
                ("keep_recordings_days", "35"),
                ("max_disk_usage_percent", "85"),
            ],
            &FOUR,
        );
        assert_eq!(fixture.run(5_100), ["b", "c", "d"]);
    }

    #[test]
    fn emergency_deletes_recent_recordings_only_until_the_target() {
        // All from today, so the quota leaves them alone; 99% used, one gets it under 90%
        let today = FOUR.map(|(name, _, status, policy)| (name, 0, status, policy));
        let fixture = Fixture::new(&[("auto_cleanup_enabled", "true")], &today);
        assert_eq!(fixture.run(5_900).len(), 3);
    }

    #[test]
    fn emergency_never_deletes_protected_or_unfinished_recordings() {
        let fixture = Fixture::new(
            &[("auto_cleanup_enabled", "true")],
            &[
                ("forever", 40, "completed", "keep_forever"),
                ("never", 40, "completed", "never"),
                ("recording", 40, "recording", "space_needed"),
            ],
        );
        assert_eq!(fixture.run(6_900), ["forever", "never", "recording"]);
    }

    #[test]
    fn missing_files_keep_their_row_when_space_is_needed() {
        let fixture = Fixture::new(
            &[("auto_cleanup_enabled", "true"), ("keep_recordings_days", "null")],
            &FOUR,
        );
        std::fs::remove_file(fixture.dir.path().join("a")).unwrap();
        // 85% used: "b" covers the 5% that has to go
        assert_eq!(fixture.run(5_500), ["c", "d"]);
        assert_eq!(fixture.db.get_completed_recordings().unwrap().len(), 3);
    }

    #[test]
    fn failing_disk_lookup_deletes_nothing_for_space() {
        let fixture = Fixture::new(
            &[("auto_cleanup_enabled", "true"), ("keep_recordings_days", "null")],
            &FOUR,
        );
        let calls = Cell::new(0);
        let result = tokio::runtime::Runtime::new().unwrap().block_on(run_cleanup(&fixture.db, |_| {
            calls.set(calls.get() + 1);
            Err(anyhow::anyhow!("no disk"))
        }));
        assert!(result.is_err());
        assert_eq!(calls.get(), 1);
        assert_eq!(fixture.files().len(), 4);
    }

    /// Run on a 10,000-byte disk whose used bytes are `used(number of the call)`
    fn run_with_usage(fixture: &Fixture, used: impl Fn(u32) -> u64) -> Vec<String> {
        let calls = Cell::new(0);
        let disk = |_: &Path| {
            calls.set(calls.get() + 1);
            let used_bytes = used(calls.get());
            Ok(DiskInfo {
                total_bytes: 10_000,
                available_bytes: 10_000 - used_bytes,
                used_bytes,
                usage_percent: used_bytes as f64 / 100.0,
            })
        };
        tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(run_cleanup(&fixture.db, disk))
            .unwrap();
        fixture.files()
    }

    const QUOTA_ONLY: [(&str, &str); 2] =
        [("auto_cleanup_enabled", "true"), ("keep_recordings_days", "null")];

    #[test]
    fn stops_when_something_else_frees_the_space() {
        // 99% used needs two deletions, but the disk is at 50% before the second one
        let fixture = Fixture::new(&QUOTA_ONLY, &FOUR);
        assert_eq!(run_with_usage(&fixture, |call| if call <= 2 { 9_900 } else { 5_000 }), ["b", "c", "d"]);
    }

    #[test]
    fn stops_when_auto_cleanup_is_switched_off_during_the_run() {
        let fixture = Fixture::new(&QUOTA_ONLY, &FOUR);
        let left = run_with_usage(&fixture, |call| {
            if call == 3 {
                let conn = fixture.db.get_conn().unwrap();
                conn.execute(
                    "UPDATE dvr_settings SET value = 'false' WHERE key = 'auto_cleanup_enabled'",
                    [],
                )
                .unwrap();
            }
            9_900
        });
        assert_eq!(left, ["b", "c", "d"]);
    }

    #[test]
    fn a_disk_that_reports_freed_space_late_does_not_lose_everything() {
        // Stays at 95%: the two deleted recordings cover the 15% that has to go
        let fixture = Fixture::new(&QUOTA_ONLY, &FOUR);
        assert_eq!(run_with_usage(&fixture, |_| 9_500), ["c", "d"]);
    }

    #[test]
    fn a_failed_removal_frees_nothing_and_the_next_file_goes() {
        let fixture = Fixture::new(&QUOTA_ONLY, &FOUR);
        // A directory cannot be removed as a file
        let stuck = fixture.dir.path().join("a");
        std::fs::remove_file(&stuck).unwrap();
        std::fs::create_dir(&stuck).unwrap();
        std::fs::write(stuck.join("x"), "x").unwrap();
        assert_eq!(fixture.run(5_500), ["a", "d"]);
        assert_eq!(fixture.db.get_completed_recordings().unwrap().len(), 2);
    }

    #[test]
    fn ends_when_no_file_can_be_removed() {
        let fixture = Fixture::new(&QUOTA_ONLY, &FOUR);
        for name in ["a", "b", "c", "d"] {
            let stuck = fixture.dir.path().join(name);
            std::fs::remove_file(&stuck).unwrap();
            std::fs::create_dir(&stuck).unwrap();
            std::fs::write(stuck.join("x"), "x").unwrap();
        }
        assert_eq!(fixture.run(5_500).len(), 4);
        assert_eq!(fixture.db.get_completed_recordings().unwrap().len(), 4);
    }

    #[test]
    fn picks_the_longest_matching_mount() {
        let mounts = ["/", "/mnt/rec", "/mnt", "/mnt/recordings-old"].map(Path::new);
        let find = |path: &str| longest_mount(Path::new(path), &mounts, false);
        assert_eq!(find("/mnt/rec/IPTV"), Some(Path::new("/mnt/rec")));
        assert_eq!(find("/mnt/recordings/IPTV"), Some(Path::new("/mnt")));
        assert_eq!(find("/mnt/Rec/IPTV"), Some(Path::new("/mnt")));
        assert_eq!(find("/home/me"), Some(Path::new("/")));
        assert_eq!(longest_mount(Path::new("/x"), &[], false), None);
    }

    #[test]
    fn mount_matching_can_ignore_case_but_keeps_whole_components() {
        let mounts = ["/", "/Mnt", "/Mnt/Rec"].map(Path::new);
        let find = |path: &str| longest_mount(Path::new(path), &mounts, true);
        assert_eq!(find("/mnt/rec"), Some(Path::new("/Mnt/Rec")));
        assert_eq!(find("/MNT/REC/IPTV"), Some(Path::new("/Mnt/Rec")));
        assert_eq!(find("/mnt/recordings/IPTV"), Some(Path::new("/Mnt")));
        assert_eq!(find("/mnt"), Some(Path::new("/Mnt")));
    }

    #[test]
    fn paths_without_a_known_mount_are_never_on_the_same_disk() {
        let mounts = ["/data"].map(Path::new);
        let same = |a: &str, b: &str| on_same_mount(Path::new(a), Path::new(b), &mounts, false);
        assert!(same("/data/a", "/data/b"));
        assert!(!same("/data/a", "/other/b"));
        assert!(!same("/other/a", "/other/b"));
    }

    #[cfg(windows)]
    #[test]
    fn windows_folder_mounts_match_in_any_case() {
        let mounts = [r"C:\", r"C:\Rec\"].map(Path::new);
        let find = |path: &str| longest_mount(Path::new(path), &mounts, PATHS_IGNORE_CASE);
        assert_eq!(find(r"c:\rec\IPTV"), Some(Path::new(r"C:\Rec\")));
        assert_eq!(find(r"C:\Recordings"), Some(Path::new(r"C:\")));
    }

    #[test]
    fn only_the_first_caller_starts_the_loop() {
        let flag = AtomicBool::new(false);
        assert!(claim_once(&flag));
        assert!(!claim_once(&flag));
        assert!(!claim_once(&flag));
    }
}
