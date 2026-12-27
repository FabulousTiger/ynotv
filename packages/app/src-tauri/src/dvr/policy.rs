//! Recording decisions that need neither FFmpeg nor Tauri.

use crate::dvr::models::ScheduleStatus;

/// The `-t` limit for FFmpeg. Only a finite (catch-up) download gets one: a live
/// recording is ended by the end-time waiter, which follows edits to the end time
/// and does not count the length from the moment FFmpeg started.
pub fn ffmpeg_time_limit(duration_secs: i64, is_manual_stop: bool, is_catchup: bool) -> Option<i64> {
    (is_catchup && !is_manual_stop).then_some(duration_secs)
}

/// Whether the stream is a replay of something that already aired.
/// `scheduled_end == 0` means "record until stop", which is live.
pub fn is_catchup(scheduled_end: i64, started_at: i64, stream_url: &str) -> bool {
    (scheduled_end != 0 && scheduled_end <= started_at)
        || ["start=", "utc=", "replay", "timeshift"]
            .iter()
            .any(|marker| stream_url.contains(marker))
}

/// Whether the end-time waiter must leave FFmpeg alone: a replay whose end has
/// already passed runs to the end of its input. A live recording whose end has
/// passed is stopped at once.
pub fn waits_for_input_end(end: i64, now: i64, is_catchup: bool) -> bool {
    is_catchup && end <= now
}

/// Start and end of the next repeat after `now`, or `None` if it does not repeat.
/// With `may_be_running`, a repeat that is on right now counts (it starts late).
pub fn next_occurrence(
    scheduled_start: i64,
    scheduled_end: i64,
    end_padding_sec: i64,
    recurrence: &str,
    now: i64,
    may_be_running: bool,
) -> Option<(i64, i64)> {
    let days = match recurrence {
        "daily" => 1,
        "weekly" => 7,
        _ => recurrence.strip_prefix("every:")?.parse::<i64>().ok()?,
    };
    if days <= 0 {
        return None;
    }
    let step = days * 24 * 3600;
    let open_ended = scheduled_end == 0;
    let mut start = scheduled_start + step;
    let mut end = if open_ended { 0 } else { scheduled_end + step };
    loop {
        let over = if may_be_running && !open_ended {
            end + end_padding_sec <= now
        } else {
            start <= now
        };
        if !over {
            return Some((start, end));
        }
        start += step;
        if !open_ended {
            end += step;
        }
    }
}

/// Stops asked for before FFmpeg was running, by schedule id.
#[derive(Default)]
pub struct CancelRequests(std::sync::Mutex<std::collections::HashSet<i64>>);

impl CancelRequests {
    pub fn request(&self, schedule_id: i64) {
        self.0.lock().unwrap().insert(schedule_id);
    }

    pub fn is_requested(&self, schedule_id: i64) -> bool {
        self.0.lock().unwrap().contains(&schedule_id)
    }

    /// Returns whether a stop was asked for, and forgets it.
    pub fn take(&self, schedule_id: i64) -> bool {
        self.0.lock().unwrap().remove(&schedule_id)
    }
}

/// How a schedule ends when the user stops it: never as failed.
pub fn status_after_user_stop(file_size: i64) -> ScheduleStatus {
    if file_size > 0 {
        ScheduleStatus::Completed
    } else {
        ScheduleStatus::Canceled
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stop_during_start_is_remembered_once() {
        let requests = CancelRequests::default();
        requests.request(7);
        assert!(requests.is_requested(7) && !requests.is_requested(8));
        assert!(requests.take(7));
        assert!(!requests.take(7));
        assert_eq!(status_after_user_stop(10), ScheduleStatus::Completed);
        assert_eq!(status_after_user_stop(0), ScheduleStatus::Canceled);
    }

    #[test]
    fn record_until_stop_is_live() {
        assert!(!is_catchup(0, 1000, "http://h/live/1.m3u8"));
        assert!(is_catchup(999, 1000, "http://h/live/1.m3u8"));
        assert!(!is_catchup(2000, 1000, "http://h/live/1.m3u8"));
        assert!(is_catchup(2000, 1000, "http://h/timeshift/1.ts"));
    }

    #[test]
    fn only_a_finished_replay_waits_for_its_input_to_end() {
        assert!(waits_for_input_end(999, 1000, true));
        assert!(!waits_for_input_end(999, 1000, false));
        assert!(!waits_for_input_end(2000, 1000, true));
    }

    #[test]
    fn a_live_recording_has_no_fixed_length() {
        assert_eq!(ffmpeg_time_limit(3600, false, false), None);
        assert_eq!(ffmpeg_time_limit(3600, false, true), Some(3600));
        assert_eq!(ffmpeg_time_limit(3600, true, false), None);
        assert_eq!(ffmpeg_time_limit(3600, true, true), None);
    }
}
