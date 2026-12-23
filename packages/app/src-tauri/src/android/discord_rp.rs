//! Android stand-in for `discord_rp.rs`: Discord Rich Presence needs the
//! desktop Discord IPC socket, so these commands do nothing on Android.

use tauri::AppHandle;

pub struct DiscordState;

impl DiscordState {
    pub fn new() -> Self {
        Self
    }
}

#[tauri::command]
pub fn discord_set_presence(state: tauri::State<'_, DiscordState>, p: serde_json::Value) {
    let _ = (state, p);
}

#[tauri::command]
pub fn discord_clear(state: tauri::State<'_, DiscordState>) {
    let _ = state;
}

#[tauri::command]
pub fn discord_set_enabled(state: tauri::State<'_, DiscordState>, on: bool) {
    let _ = (state, on);
}

pub fn shutdown(_app: &AppHandle) {}

pub fn run_loop(_app: AppHandle) {}
