//! Task handling for the phone remote server.

use std::sync::atomic::{AtomicU64, Ordering};
use tokio::sync::broadcast::{self, error::RecvError};
use tokio::task::JoinHandle;

/// The next message to send. A receiver that fell behind skips what it missed
/// and carries on; `None` only once the channel is closed.
pub async fn next_message<T: Clone>(rx: &mut broadcast::Receiver<T>) -> Option<T> {
    loop {
        match rx.recv().await {
            Ok(message) => return Some(message),
            Err(RecvError::Lagged(_)) => continue,
            Err(RecvError::Closed) => return None,
        }
    }
}

/// Waits for either side of a connection to end, or for the server to stop, then
/// ends both tasks. Dropping a handle would leave its task running.
pub async fn run_connection(
    mut write_task: JoinHandle<()>,
    mut read_task: JoinHandle<()>,
    shutdown: &mut broadcast::Receiver<()>,
) {
    tokio::select! {
        _ = &mut write_task => {},
        _ = &mut read_task => {},
        _ = shutdown.recv() => {},
    }
    write_task.abort();
    read_task.abort();
}

/// Whether the server started as number `generation` is still the latest one.
pub fn is_latest(generation: u64, started: &AtomicU64) -> bool {
    started.load(Ordering::SeqCst) == generation + 1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_slow_receiver_keeps_receiving() {
        let (tx, mut rx) = broadcast::channel(2);
        for n in 0..5 {
            tx.send(n).unwrap();
        }
        assert_eq!(next_message(&mut rx).await, Some(3));
        assert_eq!(next_message(&mut rx).await, Some(4));
        drop(tx);
        assert_eq!(next_message(&mut rx).await, None);
    }

    #[tokio::test]
    async fn stopping_the_server_ends_both_tasks() {
        let (stop, mut stopped) = broadcast::channel(1);
        let (alive, mut ended) = tokio::sync::mpsc::channel::<()>(1);
        let task = |alive: tokio::sync::mpsc::Sender<()>| {
            tokio::spawn(async move {
                let _alive = alive;
                std::future::pending::<()>().await;
            })
        };
        let (write, read) = (task(alive.clone()), task(alive));
        stop.send(()).unwrap();
        run_connection(write, read, &mut stopped).await;
        // Closes only when both tasks were dropped
        let closed = tokio::time::timeout(std::time::Duration::from_secs(2), ended.recv()).await;
        assert_eq!(closed, Ok(None));
    }

    #[test]
    fn an_old_server_is_not_the_latest() {
        let started = AtomicU64::new(2);
        assert!(!is_latest(0, &started));
        assert!(is_latest(1, &started));
    }
}
