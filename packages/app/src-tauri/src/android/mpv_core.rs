//! Android stand-in for `mpv_core.rs`: there is no libmpv on Android.
//! Playback runs through tauri-plugin-video (Media3) from the frontend, so
//! every mpv command reports that mpv is unavailable (docs/ANDROID.md).
#![allow(dead_code)]

use serde_json::Value;
use std::collections::HashMap;
use tauri::{AppHandle, Runtime};

pub const NO_MPV: &str = "mpv is not available on Android; playback uses the native player";

pub struct MpvCoreState;

/// Stands in for the per-platform sidecar `MpvState` (Windows/macOS).
pub struct MpvState;

impl MpvState {
    pub fn new() -> Self {
        Self
    }
}

impl MpvCoreState {
    pub fn new() -> Self {
        Self
    }
}

fn unavailable<T>() -> Result<T, String> {
    Err(NO_MPV.to_string())
}

pub async fn init_mpv_with_params<R: Runtime>(_app: AppHandle<R>, _params: Vec<String>) -> Result<(), String> {
    unavailable()
}
pub async fn set_verbose_logging<R: Runtime>(_app: &AppHandle<R>, _enabled: bool) -> Result<(), String> {
    unavailable()
}
pub async fn get_log<R: Runtime>(_app: &AppHandle<R>, _tail: usize) -> Result<Value, String> {
    Ok(serde_json::json!({ "lines": [], "note": NO_MPV }))
}
pub async fn load_file<R: Runtime>(_app: &AppHandle<R>, _url: String) -> Result<(), String> {
    unavailable()
}
pub async fn play<R: Runtime>(_app: &AppHandle<R>) -> Result<(), String> {
    unavailable()
}
pub async fn pause<R: Runtime>(_app: &AppHandle<R>) -> Result<(), String> {
    unavailable()
}
pub async fn resume<R: Runtime>(_app: &AppHandle<R>) -> Result<(), String> {
    unavailable()
}
pub async fn stop<R: Runtime>(_app: &AppHandle<R>) -> Result<(), String> {
    Ok(())
}
pub async fn seek<R: Runtime>(_app: &AppHandle<R>, _seconds: f64) -> Result<(), String> {
    unavailable()
}
pub async fn set_volume<R: Runtime>(_app: &AppHandle<R>, _volume: f64) -> Result<(), String> {
    unavailable()
}
pub async fn toggle_mute<R: Runtime>(_app: &AppHandle<R>) -> Result<(), String> {
    unavailable()
}
pub async fn cycle_audio<R: Runtime>(_app: &AppHandle<R>) -> Result<(), String> {
    unavailable()
}
pub async fn cycle_sub<R: Runtime>(_app: &AppHandle<R>) -> Result<(), String> {
    unavailable()
}
pub async fn get_track_list<R: Runtime>(_app: &AppHandle<R>) -> Result<Value, String> {
    Ok(Value::Array(Vec::new()))
}
pub async fn set_audio_track<R: Runtime>(_app: &AppHandle<R>, _id: i64) -> Result<(), String> {
    unavailable()
}
pub async fn set_subtitle_track<R: Runtime>(_app: &AppHandle<R>, _id: i64) -> Result<(), String> {
    unavailable()
}
pub async fn resolve_external_subtitle(file_path: &str) -> String {
    file_path.to_string()
}
pub fn is_jellyfin_subtitle_temp(path: &str) -> bool {
    path.to_ascii_lowercase().contains("ynotv-jellyfin-subs")
}
pub async fn add_subtitle_file<R: Runtime>(
    _app: &AppHandle<R>,
    _file_path: String,
    _flag: Option<String>,
    _title: Option<String>,
    _lang: Option<String>,
) -> Result<String, String> {
    unavailable()
}
pub async fn remove_subtitle_file<R: Runtime>(_app: &AppHandle<R>, _file_path: String) -> Result<(), String> {
    unavailable()
}
pub async fn set_property<R: Runtime>(_app: &AppHandle<R>, _name: String, _value: Value) -> Result<(), String> {
    unavailable()
}
pub async fn set_properties<R: Runtime>(_app: &AppHandle<R>, _properties: HashMap<String, Value>) -> Result<(), String> {
    unavailable()
}
pub async fn get_property<R: Runtime>(_app: &AppHandle<R>, _name: String) -> Result<Value, String> {
    unavailable()
}
pub async fn toggle_stats<R: Runtime>(_app: &AppHandle<R>) -> Result<(), String> {
    unavailable()
}
pub async fn sync_window<R: Runtime>(_app: &AppHandle<R>) -> Result<(), String> {
    Ok(())
}
pub async fn set_geometry<R: Runtime>(_app: &AppHandle<R>, _x: i32, _y: i32, _width: u32, _height: u32) -> Result<(), String> {
    Ok(())
}
pub async fn kill_mpv<R: Runtime>(_app: &AppHandle<R>) {}
