//! Android stand-in for `gamepad.rs` and `raw_hid_gamepad.rs` (gilrs and
//! hidapi are desktop-only). Android delivers controllers to the WebView as
//! key events and the browser Gamepad API, so the native listener is empty.
#![allow(dead_code)]

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GamepadInfo {
    pub id: usize,
    pub name: String,
    pub is_connected: bool,
    pub uuid: String,
}

pub fn debug_enabled() -> bool {
    false
}

pub fn get_connected_gamepads() -> Vec<GamepadInfo> {
    Vec::new()
}

pub fn register_connected(_info: GamepadInfo) {}

pub fn unregister_connected(_id: usize) {}

pub fn broadcast_status(_handle: &AppHandle) {}

pub fn start(_app_handle: &AppHandle) {}

pub fn shutdown() {}
