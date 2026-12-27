//! Recording decisions that need neither FFmpeg nor Tauri.

/// The `-t` limit for FFmpeg. Only a finite (catch-up) download gets one: a live
/// recording is ended by the end-time waiter, which follows edits to the end time
/// and does not count the length from the moment FFmpeg started.
pub fn ffmpeg_time_limit(duration_secs: i64, is_manual_stop: bool, is_catchup: bool) -> Option<i64> {
    (is_catchup && !is_manual_stop).then_some(duration_secs)
}

/// Whether the stream is a replay of something that already aired.
/// `scheduled_end == 0` means "record until stop", which is live.
pub fn is_catchup(scheduled_end: i64, now: i64, stream_url: &str) -> bool {
    (scheduled_end != 0 && scheduled_end <= now)
        || ["start=", "utc=", "replay", "timeshift"]
            .iter()
            .any(|marker| stream_url.contains(marker))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn record_until_stop_is_live() {
        assert!(!is_catchup(0, 1000, "http://h/live/1.m3u8"));
        assert!(is_catchup(999, 1000, "http://h/live/1.m3u8"));
        assert!(!is_catchup(2000, 1000, "http://h/live/1.m3u8"));
        assert!(is_catchup(2000, 1000, "http://h/timeshift/1.ts"));
    }

    #[test]
    fn a_live_recording_has_no_fixed_length() {
        assert_eq!(ffmpeg_time_limit(3600, false, false), None);
        assert_eq!(ffmpeg_time_limit(3600, false, true), Some(3600));
        assert_eq!(ffmpeg_time_limit(3600, true, false), None);
        assert_eq!(ffmpeg_time_limit(3600, true, true), None);
    }
}
