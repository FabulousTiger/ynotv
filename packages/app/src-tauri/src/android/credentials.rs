// moved to COMMENTS.md (was line 1)

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

fn entry_path(dir: &Path, name: &str) -> Result<PathBuf, String> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Err(format!("invalid credential name: {name:?}"));
    }
    Ok(dir.join(format!("{name}.secret")))
}

pub fn save(dir: &Path, name: &str, secret: &str) -> Result<(), String> {
    let path = entry_path(dir, name)?;
    fs::create_dir_all(dir).map_err(|e| format!("credential dir: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    let tmp = path.with_extension("tmp");
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(&tmp).map_err(|e| format!("credential write: {e}"))?;
    f.write_all(secret.as_bytes()).map_err(|e| format!("credential write: {e}"))?;
    f.sync_all().map_err(|e| format!("credential write: {e}"))?;
    drop(f);
    fs::rename(&tmp, &path).map_err(|e| format!("credential write: {e}"))
}

pub fn load(dir: &Path, name: &str) -> Result<Option<String>, String> {
    match fs::read_to_string(entry_path(dir, name)?) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("credential read: {e}")),
    }
}

pub fn delete(dir: &Path, name: &str) -> Result<(), String> {
    match fs::remove_file(entry_path(dir, name)?) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("credential delete: {e}")),
    }
}

/// Private credential dir of the app (`/data/data/<id>/files/...` on Android).
#[cfg(mobile)]
pub fn dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path()
        .app_data_dir()
        .map(|d| d.join("credentials"))
        .map_err(|e| format!("app data dir: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_overwrite_and_delete() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("credentials");
        assert_eq!(load(&dir, "os").unwrap(), None);
        save(&dir, "os", "user:pa:ss").unwrap();
        assert_eq!(load(&dir, "os").unwrap().as_deref(), Some("user:pa:ss"));
        save(&dir, "os", "u2:p2").unwrap();
        assert_eq!(load(&dir, "os").unwrap().as_deref(), Some("u2:p2"));
        delete(&dir, "os").unwrap();
        assert_eq!(load(&dir, "os").unwrap(), None);
        delete(&dir, "os").unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn file_is_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        save(tmp.path(), "os", "secret").unwrap();
        let mode = fs::metadata(tmp.path().join("os.secret")).unwrap().permissions().mode();
        assert_eq!(mode & 0o077, 0, "mode {mode:o} is readable by others");
    }

    #[test]
    fn rejects_path_names() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(save(tmp.path(), "../x", "s").is_err());
        assert!(save(tmp.path(), "", "s").is_err());
    }
}
