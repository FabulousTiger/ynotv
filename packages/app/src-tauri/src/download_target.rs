//! Which files a download may write and remove: only the ones it created itself.
//! Std only, so it can be tested alone: `rustc --test src/download_target.rs`.

use std::ffi::OsString;
use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};

pub struct Target {
    /// Where the finished file goes; the UI records this path.
    pub path: PathBuf,
    /// The file the downloader writes (a temporary `.temp.ts` when remuxing).
    pub active: PathBuf,
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = OsString::from(path.as_os_str());
    name.push(suffix);
    PathBuf::from(name)
}

fn numbered(path: &Path, n: u32) -> PathBuf {
    if n < 2 {
        return path.to_path_buf();
    }
    let mut name = path.file_stem().unwrap_or_default().to_os_string();
    name.push(format!(" ({})", n));
    if let Some(ext) = path.extension() {
        name.push(".");
        name.push(ext);
    }
    path.with_file_name(name)
}

/// Lower-cased names in the target's folder (Windows file names ignore case).
fn sibling_names(path: &Path) -> io::Result<Vec<String>> {
    let dir = match path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    fs::read_dir(dir)?
        .map(|e| e.map(|e| e.file_name().to_string_lossy().to_lowercase()))
        .collect()
}

/// True if the file or any `<name>.*` companion (.part, .temp.ts, subtitles) exists.
fn name_taken(path: &Path, siblings: &[String]) -> bool {
    let name = path.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    let prefix = format!("{}.", name);
    siblings.iter().any(|s| *s == name || s.starts_with(&prefix))
}

fn create_new(path: &Path) -> io::Result<bool> {
    match OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == ErrorKind::AlreadyExists => Ok(false),
        Err(e) => Err(e),
    }
}

/// Picks the files for a download. A new download gets the first free name and an empty
/// placeholder reserving it; a resumed one keeps the path it was given before.
pub fn claim(requested: &Path, remux: bool, resume: bool) -> io::Result<Target> {
    let active_of = |path: &Path| if remux { with_suffix(path, ".temp.ts") } else { path.to_path_buf() };
    if resume {
        return Ok(Target { path: requested.to_path_buf(), active: active_of(requested) });
    }
    let siblings = sibling_names(requested)?;
    for n in 1..1000 {
        let path = numbered(requested, n);
        if name_taken(&path, &siblings) {
            continue;
        }
        let active = active_of(&path);
        if create_new(&active)? {
            return Ok(Target { path, active });
        }
    }
    Err(io::Error::new(ErrorKind::AlreadyExists, "no free file name"))
}

/// Reserves the remux output, which may have appeared since the download started.
pub fn claim_output(requested: &Path) -> io::Result<PathBuf> {
    if create_new(requested)? {
        return Ok(requested.to_path_buf());
    }
    claim(requested, false, false).map(|t| t.path)
}

/// Removes what a download wrote. Only for paths returned by `claim` or `claim_output`.
pub fn discard(active: &Path) {
    let _ = fs::remove_file(active);
    let _ = fs::remove_file(with_suffix(active, ".part"));
    let _ = fs::remove_file(with_suffix(active, ".ytdl"));
}

/// Drops an unused placeholder (yt-dlp would take it for a finished download).
pub fn discard_if_empty(active: &Path) {
    if fs::metadata(active).is_ok_and(|m| m.is_file() && m.len() == 0) {
        let _ = fs::remove_file(active);
    }
}

/// After a failed download: keeps what was written (it can be resumed), drops an
/// empty placeholder, and returns how many bytes are left.
pub fn keep_after_failure(active: &Path) -> u64 {
    let len = |path: &Path| fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    discard_if_empty(active);
    len(active).max(len(&with_suffix(active, ".part")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ynotv-dl-{}-{}", std::process::id(), name));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn failed_download_keeps_a_finished_file_of_the_same_name() {
        let d = dir("failed");
        let finished = d.join("Film.mp4");
        fs::write(&finished, b"finished").unwrap();
        let t = claim(&finished, false, false).unwrap();
        assert_eq!(t.path, d.join("Film (2).mp4"));
        // The request fails before writing anything.
        discard(&t.active);
        assert_eq!(fs::read(&finished).unwrap(), b"finished");
        assert!(!t.active.exists());
    }

    #[test]
    fn hls_download_keeps_a_finished_mkv() {
        let d = dir("hls");
        let finished = d.join("Film.mkv");
        fs::write(&finished, b"finished").unwrap();
        let t = claim(&finished, true, false).unwrap();
        assert_eq!(t.path, d.join("Film (2).mkv"));
        assert_eq!(t.active, d.join("Film (2).mkv.temp.ts"));
        discard(&t.active);
        assert_eq!(fs::read(&finished).unwrap(), b"finished");
    }

    #[test]
    fn another_downloads_partial_files_take_the_name() {
        let d = dir("partial");
        fs::write(d.join("film.MP4.part"), b"x").unwrap();
        fs::write(d.join("Film (2).mp4.temp.ts"), b"x").unwrap();
        let t = claim(&d.join("Film.mp4"), false, false).unwrap();
        assert_eq!(t.path, d.join("Film (3).mp4"));
    }

    #[test]
    fn two_new_downloads_never_share_a_file() {
        let d = dir("twice");
        let a = claim(&d.join("Film.mkv"), true, false).unwrap();
        let b = claim(&d.join("Film.mkv"), true, false).unwrap();
        assert_ne!(a.path, b.path);
        assert_ne!(a.active, b.active);
    }

    #[test]
    fn resume_keeps_its_own_path_and_content() {
        let d = dir("resume");
        let own = d.join("Film.mp4");
        fs::write(&own, b"half").unwrap();
        let t = claim(&own, false, true).unwrap();
        assert_eq!(t.active, own);
        discard_if_empty(&t.active);
        assert_eq!(fs::read(&own).unwrap(), b"half");
    }

    #[test]
    fn remux_output_does_not_replace_a_file_that_appeared() {
        let d = dir("remux");
        let t = claim(&d.join("Film.mkv"), true, false).unwrap();
        fs::write(&t.path, b"someone else").unwrap();
        let out = claim_output(&t.path).unwrap();
        assert_eq!(out, d.join("Film (2).mkv"));
        discard(&out);
        assert_eq!(fs::read(&t.path).unwrap(), b"someone else");
    }

    #[test]
    fn remux_output_uses_the_claimed_name_when_free() {
        let d = dir("remux-free");
        let t = claim(&d.join("Film.mkv"), true, false).unwrap();
        assert_eq!(claim_output(&t.path).unwrap(), t.path);
    }
}

/// The `n`th candidate directory beside `active` for a from-scratch retry. The file inside
/// keeps the download's name (FFmpeg picks the format from the extension).
fn retry_name(active: &Path, n: u32) -> PathBuf {
    let mut suffix = String::from(".retry");
    if n > 1 {
        suffix.push_str(&n.to_string());
    }
    let mut name = with_suffix(active, &suffix).into_os_string();
    if let Some(ext) = active.extension() {
        name.push(".");
        name.push(ext);
    }
    PathBuf::from(name)
}

/// The retry file one download attempt created, if it needed one.
#[derive(Default)]
pub struct Retry(Option<PathBuf>);

impl Retry {
    /// Where to write when the download has to start over: `active` itself unless it
    /// already holds data, which must survive until the new copy is complete.
    pub fn path(&mut self, active: &Path) -> io::Result<PathBuf> {
        if !fs::metadata(active).is_ok_and(|m| m.len() > 0) {
            return Ok(active.to_path_buf());
        }
        if let Some(path) = &self.0 {
            return Ok(path.clone());
        }
        // A directory of its own, so no other download's files can share a name with ours
        let name = active.file_name().ok_or_else(|| io::Error::from(ErrorKind::InvalidInput))?;
        for n in 1..1000 {
            let dir = retry_name(active, n);
            match fs::create_dir(&dir) {
                Ok(()) => {
                    let path = dir.join(name);
                    self.0 = Some(path.clone());
                    return Ok(path);
                }
                Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
                Err(e) => return Err(e),
            }
        }
        Err(io::Error::new(ErrorKind::AlreadyExists, "no free retry file name"))
    }

    /// Ends the attempt. A successful retry replaces `active`; anything else removes
    /// the retry file and leaves `active` alone. Does nothing without a retry file.
    pub fn finish(self, active: &Path, success: bool) -> io::Result<()> {
        let Some(retry) = self.0 else { return Ok(()) };
        // Only ever removes an empty directory
        let drop_dir = || retry.parent().map(fs::remove_dir);
        if success && fs::metadata(&retry).is_ok_and(|m| m.len() > 0) {
            fs::rename(&retry, active)?;
            let _ = drop_dir();
            return Ok(());
        }
        // A file that cannot be removed yet must not turn a cancel into a failure
        let _ = fs::remove_file(&retry);
        let _ = drop_dir();
        if success {
            return Err(io::Error::other("the retry produced an empty file"));
        }
        Ok(())
    }
}

#[cfg(test)]
mod retry_tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ynotv-retry-{}-{}", std::process::id(), name));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_retry_replaces_saved_data_only_when_it_succeeds() {
        let dir = dir("replace");
        for name in ["a.mp4", "b.mkv.temp.ts"] {
            let active = dir.join(name);
            fs::write(&active, b"saved bytes").unwrap();
            // A failed retry and an empty "successful" one both leave the data
            for (content, success) in [(&b"x"[..], false), (b"", true)] {
                let mut retry = Retry::default();
                let path = retry.path(&active).unwrap();
                assert_ne!(path, active);
                assert_eq!(path.extension(), active.extension());
                fs::write(&path, content).unwrap();
                assert_eq!(retry.finish(&active, success).is_err(), success);
                assert_eq!(fs::read(&active).unwrap(), b"saved bytes");
                assert!(!path.exists());
            }
            // No retry file: nothing changes
            Retry::default().finish(&active, true).unwrap();
            let mut retry = Retry::default();
            fs::write(retry.path(&active).unwrap(), b"whole file").unwrap();
            retry.finish(&active, true).unwrap();
            assert_eq!(fs::read(&active).unwrap(), b"whole file");
        }
        let fresh = dir.join("c.mp4");
        assert_eq!(Retry::default().path(&fresh).unwrap(), fresh);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_retry_never_touches_a_file_it_did_not_create() {
        let dir = dir("others");
        let (active, other) = (dir.join("movie.mp4"), dir.join("movie.mp4.retry.mp4"));
        fs::write(&active, b"saved").unwrap();
        fs::write(&other, b"another download").unwrap();
        for success in [false, true] {
            let mut retry = Retry::default();
            let path = retry.path(&active).unwrap();
            assert_ne!(path, other);
            fs::write(&path, b"new").unwrap();
            // Another download's partial file must not be able to share the name
            assert_ne!(path.parent(), active.parent());
            retry.finish(&active, success).unwrap();
            assert!(!path.parent().unwrap().exists());
        }
        discard(&active);
        assert_eq!(fs::read(&other).unwrap(), b"another download");
        fs::remove_dir_all(&dir).unwrap();
    }
}

#[cfg(test)]
mod keep_tests {
    use super::*;

    #[test]
    fn a_failure_keeps_data_and_drops_an_empty_placeholder() {
        let dir = std::env::temp_dir().join(format!("ynotv-keep-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let (data, part, empty) = (dir.join("a.mp4"), dir.join("b.mp4"), dir.join("c.mp4"));
        fs::write(&data, b"12345").unwrap();
        fs::write(&part, b"").unwrap();
        fs::write(with_suffix(&part, ".part"), b"123").unwrap();
        fs::write(&empty, b"").unwrap();
        assert_eq!(keep_after_failure(&data), 5);
        assert_eq!(keep_after_failure(&part), 3);
        assert_eq!(keep_after_failure(&empty), 0);
        assert!(data.exists() && with_suffix(&part, ".part").exists() && !empty.exists());
        fs::remove_dir_all(&dir).unwrap();
    }
}
