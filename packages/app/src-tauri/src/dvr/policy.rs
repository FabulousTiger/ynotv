//! Recording decisions that need neither FFmpeg nor Tauri.

/// The `-t` limit for FFmpeg. Only a finite (catch-up) download gets one: a live
/// recording is ended by the end-time waiter, which follows edits to the end time
/// and does not count the length from the moment FFmpeg started.
pub fn ffmpeg_time_limit(duration_secs: i64, is_manual_stop: bool, is_catchup: bool) -> Option<i64> {
    (is_catchup && !is_manual_stop).then_some(duration_secs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_live_recording_has_no_fixed_length() {
        assert_eq!(ffmpeg_time_limit(3600, false, false), None);
        assert_eq!(ffmpeg_time_limit(3600, false, true), Some(3600));
        assert_eq!(ffmpeg_time_limit(3600, true, false), None);
        assert_eq!(ffmpeg_time_limit(3600, true, true), None);
    }
}
