//! Cancellation for stream probes. A preempted probe must drop its provider
//! connection at once, so playback does not open a second one next to it.

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Mutex, MutexGuard};

use once_cell::sync::Lazy;
use tokio_util::sync::CancellationToken;

pub const CANCELLED: &str = "Probe cancelled";

static PROBES: Lazy<Mutex<HashMap<String, CancellationToken>>> = Lazy::new(Default::default);

fn probes() -> MutexGuard<'static, HashMap<String, CancellationToken>> {
    PROBES.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Creates the token when missing, so a cancel that overtakes its probe still counts.
fn token_for(id: &str) -> CancellationToken {
    probes().entry(id.to_string()).or_default().clone()
}

/// Runs `work` until it finishes or `token` is cancelled; cancelling drops `work`
/// (and with it its HTTP request and any `kill_on_drop` child) before returning.
pub async fn until<T>(token: &CancellationToken, work: impl Future<Output = T>) -> Option<T> {
    tokio::select! {
        biased;
        _ = token.cancelled() => None,
        value = work => Some(value),
    }
}

/// A one-off probe that `cancel_single_probe` can stop by its id.
pub async fn run<T>(
    probe_id: Option<String>,
    work: impl Future<Output = Result<T, String>>,
) -> Result<T, String> {
    let Some(id) = probe_id else {
        return work.await;
    };
    let token = token_for(&id);
    let result = until(&token, work).await;
    probes().remove(&id);
    result.unwrap_or_else(|| Err(CANCELLED.to_string()))
}

#[tauri::command]
pub async fn cancel_single_probe(probe_id: String) -> Result<(), String> {
    token_for(&probe_id).cancel();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[tokio::test]
    async fn cancel_stops_a_running_probe() {
        let probe = tokio::spawn(run(Some("running".into()), async {
            tokio::time::sleep(Duration::from_secs(30)).await;
            Ok(())
        }));
        tokio::time::sleep(Duration::from_millis(50)).await;
        cancel_single_probe("running".into()).await.unwrap();
        let result = tokio::time::timeout(Duration::from_secs(1), probe).await;
        assert_eq!(result.expect("still running").unwrap(), Err(CANCELLED.to_string()));
    }

    #[tokio::test]
    async fn cancel_that_arrives_first_still_counts() {
        cancel_single_probe("early".into()).await.unwrap();
        let result: Result<(), String> = run(Some("early".into()), async { Ok(()) }).await;
        assert_eq!(result, Err(CANCELLED.to_string()));
    }
}
