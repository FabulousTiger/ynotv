# Android version

Plan and decisions for the Android build. Status: phases 1 and 2 built (arm64-v8a APK, Media3 player);
phase 4 touch UI built and checked in a phone-sized browser with mocked data; nothing yet tested on a phone.

## Touch UI (phase 4)

`main.tsx` lazy-loads `packages/ui/src/mobile/MobileApp.tsx` on Android instead of the desktop `App`.
It reuses the shared database, sync (`useAutoSync`, `syncSource`, `syncVodForSource`), stream resolver
and bridge player.

- Bottom navigation: Live, Guide, Movies, Search, More. Safe-area insets via `env(safe-area-inset-*)`.
- Back button: every open layer (sheet, player, detail page, non-Live tab) pushes a history entry;
  the WebView's back closes the newest layer, then leaves the app (`mobile/back.ts`).
- Lists are paged straight from SQLite (`mobile/logic.ts` builds the SQL, `mobile/data.ts` runs it,
  100 rows per page, at most 12 pages kept) and virtualized with `@tanstack/react-virtual`.
- Playlists: Xtream, M3U URL and Stalker, add/edit/enable/delete, sync with progress banner.
  Not yet: M3U file import, EPG-only sources, backup credentials (use the desktop form fields later).
- Live TV: all, favourites, recent and provider categories with now/next. Guide: now and later per
  channel, phone-sized. Search: channels (and hands off to movie/series search).
- Player: video box on top with the list below in portrait, full screen in landscape; play/pause,
  10 s seek, channel up/down, audio/subtitle tracks, favourite toggle, close. The native video
  surface follows the box through `setAndroidVideoRect` in `android-player.ts`.
- Movies and series: paged poster grid, categories, continue watching, series seasons/episodes,
  resume position saved every 10 s.
- Settings: refresh intervals and the existing About panel.

Open questions for the first phone test: whether the Media3 surface follows `setAndroidVideoRect`
(portrait box), whether the WebView's back button goes through history as expected, and the real
insets on edge-to-edge devices.

Phone screenshots: `scripts`-free Playwright run in `Workspace/sandbox/ynotv-android/` (`shots.mjs`)
against the production build with `public/tauri-mock.js` and a 20,000-channel SQL mock.

## Building the APK

Build host: claude-ct, tools in `~/android-build` (`scripts/android/setup-build-host.sh`).

1. `scripts/android/init-gen.sh` once: generates `packages/app/src-tauri/gen/android` (committed).
2. `scripts/android/build-apk.sh`: syncs the checkout to `~/ynotv-build`, builds a stripped release APK
   for arm64-v8a (`ANDROID_TARGET=x86_64` for the emulator), output in
   `gen/android/app/build/outputs/apk/universal/release/`.
3. `scripts/android/ui-check.sh`: type check, unit tests and production build of the UI.

GitHub Actions (`.github/workflows/android.yml`, pushes to `android` and `android-ci`) runs the same checks and
uploads arm64-v8a and x86_64 APKs with sha256 as run artifacts. Each run signs with a new debug key, so
uninstall an older CI build before installing.

Release build settings in `gen/android/app/build.gradle.kts`: cleartext http allowed (IPTV providers
use plain http), signed with the debug keystore (`~/.android/debug.keystore`) for sideloading,
R8 minify off until keep rules cover plugin classes loaded by reflection.

## Android stand-ins

- Credentials: no OS keyring. `src/android/credentials.rs` stores each secret as a 0600 file in the
  app-private data dir. Not encrypted; Android Keystore encryption is a later step.
- mpv, canvas, gamepad, Discord and window calls are no-ops (`src/android/`).
- Player: `packages/ui/src/services/android-player.ts` drives tauri-video-plugin (Media3) and emits the
  same `mpv-*` events, wired in `tauri-bridge.ts`, so the existing player hooks work unchanged.

Branch `android` starts from `fork-beta` (`09aab3cb`), on top of upstream 2.5.7.

## Decisions

- One codebase. Android is added beside the Windows build; desktop code is gated, not removed.
- Android phone first. Android TV after the phone version works.
- New touch UI for Android (compact, Android style) on top of the shared data, sync, playlist and guide code.
- Player: prebuilt [tauri-video-plugin](https://github.com/get-air/tauri-video-plugin), Media3 by default.
- LibVLC (bundled in the app) is added only if Media3 fails on real streams.
- All playback stays in the app. No hand-off to external player apps.
- Streams: HLS and MPEG-TS. No playback speed control; seek forward and back is required.
- Memory use matters, especially on TV. APK size matters, but less.

## Keeping Windows and upstream merges safe

- Put Android code in new files and folders where possible.
- Gate desktop-only code with `#[cfg(desktop)]` or `[target.'cfg(...)'.dependencies]`.
- Keep edits to upstream files small; do not move or reformat upstream code.

## Phases

1. Get an empty Android build compiling.
2. Add the player and run the checks below.
3. Import a full playlist and guide; measure load time, scrolling and memory.
4. Build the touch UI: live TV, guide, search, favourites, then movies and series.
5. Background sync and reminders, picture-in-picture.
6. Later features.

## Player checks (phase 2)

- HLS and TS live channels play on a phone.
- Sound works, including AC3 and MP2 channels.
- Seek forward and back works.
- The plugin reports the buffered amount and allows a larger buffer limit.

## Desktop-only parts to gate

Found by reading `packages/app/src-tauri`; not yet confirmed by an Android build.

| Part | Where |
|---|---|
| libmpv crates and link step | `Cargo.toml` (`libmpv2`, `libmpv2-sys`), `build.rs` |
| mpv player modules | `mpv_core`, `mpv_canvas`, `mpv_popout`; `init_mpv` in `lib.rs` sends Android to `mpv_core` today |
| mpv sidecar | `tauri.conf.json` `externalBin` |
| Gamepad libraries | `gilrs`, `hidapi` (`gamepad.rs`, `raw_hid_gamepad.rs`) |
| Discord presence | `discord-rich-presence`, `discord_rp.rs` |
| Desktop shell | `tray-icon` feature, updater plugin, `keyring` |

`lib.rs` already has `tauri::mobile_entry_point`.

Unverified on Android: `rust_cast`, `mdns-sd`, `sysinfo`, `which`.

## Live rewind

- Movies and series seek normally.
- Live HLS rewinds only as far as the provider's stream window.
- Live TS usually has no rewind: use the provider's HLS variant, or record a local buffer.

## Later features

- Buffer button: pause, measure how fast video arrives (`r` = seconds of video downloaded per second),
  and resume when enough is buffered. Watching `T` without stalls needs about `T × (1 − r)` when `r < 1`,
  plus a margin. Show the expected wait and a "play now" option.
- Local live rewind buffer on storage.
- Recording.
