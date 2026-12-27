//! FFmpeg rewrites its progress line with `\r`, so lines end at `\r` or `\n`.

use tokio::io::{AsyncBufRead, AsyncBufReadExt};

/// The next non-empty line. `pending` holds a half-read one, so the future can be
/// dropped (as in `select!`) without losing output.
pub async fn next_line<R: AsyncBufRead + Unpin>(
    reader: &mut R,
    pending: &mut Vec<u8>,
) -> std::io::Result<Option<String>> {
    loop {
        let chunk = reader.fill_buf().await?;
        let at_end = chunk.is_empty();
        let end = chunk.iter().position(|b| *b == b'\r' || *b == b'\n');
        let taken = end.unwrap_or(chunk.len());
        pending.extend_from_slice(&chunk[..taken]);
        reader.consume(taken + usize::from(end.is_some()));
        if end.is_some() || at_end {
            if !pending.is_empty() {
                let line = String::from_utf8_lossy(pending).into_owned();
                pending.clear();
                return Ok(Some(line));
            }
            if at_end {
                return Ok(None);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn carriage_returns_end_lines() {
        let output: &[u8] = b"Duration: 1\r\ntime=00:00:01\rtime=00:00:02\rlast";
        let mut reader = tokio::io::BufReader::with_capacity(4, output);
        let mut pending = Vec::new();
        let mut lines = Vec::new();
        while let Some(line) = next_line(&mut reader, &mut pending).await.unwrap() {
            lines.push(line);
        }
        assert_eq!(lines, ["Duration: 1", "time=00:00:01", "time=00:00:02", "last"]);
    }
}
