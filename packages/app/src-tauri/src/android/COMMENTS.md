# Comments moved out of code

Blocks of 4+ comment lines are moved here by .claude/hooks/strip-comment-bloat.py; the code keeps a one-line pointer.

## credentials.rs line 1 (4 lines, 2026-12-23)

```
//! Android replacement for the OS keyring (keyring has no Android backend and
//! would fall back to an in-memory mock that loses secrets on restart).
//! Secrets live in the app's private data dir (Android app sandbox), written
//! atomically with owner-only permissions. Backups are off in the manifest.
```

## window_ext.rs line 1 (4 lines, 2026-12-23)

```
//! Android: Tauri's mobile `Window`/`Webview` lack the desktop window methods
//! (maximize, fullscreen, child webviews). These no-op stand-ins let the shared
//! window-state and Jellyfin-embed code compile; Android has one full-screen
//! activity window, so there is nothing to resize.
```

