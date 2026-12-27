//! Lets a download's Cancel or Pause interrupt a wait.

use std::future::Future;
use tokio::sync::watch;

/// Runs `work` until it finishes, or until a control that `stops` accepts arrives.
/// `work` is dropped in that case, and the control is returned.
pub async fn unless_stopped<F: Future, C: Copy>(
    work: F,
    control: &mut watch::Receiver<Option<C>>,
    stops: impl Fn(C) -> bool,
) -> Result<F::Output, C> {
    tokio::pin!(work);
    loop {
        tokio::select! {
            done = &mut work => return Ok(done),
            Ok(()) = control.changed() => {
                let latest = *control.borrow();
                if let Some(c) = latest.filter(|c| stops(*c)) {
                    return Err(c);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Control {
        Cancel,
        Pause,
    }

    #[tokio::test]
    async fn a_stalled_wait_can_be_canceled() {
        let (tx, mut rx) = watch::channel(None);
        tx.send(Some(Control::Cancel)).unwrap();
        let stalled = std::future::pending::<()>();
        assert_eq!(unless_stopped(stalled, &mut rx, |_| true).await, Err(Control::Cancel));
    }

    #[tokio::test]
    async fn a_control_that_does_not_stop_is_ignored() {
        let (tx, mut rx) = watch::channel(None);
        tx.send(Some(Control::Pause)).unwrap();
        let work = tokio::time::sleep(std::time::Duration::from_millis(20));
        assert_eq!(unless_stopped(work, &mut rx, |c| c == Control::Cancel).await, Ok(()));
    }
}
