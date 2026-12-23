//! Android stand-in for `mpv_canvas.rs` (libmpv canvas multiview). Multiview
//! is not available on Android yet; the commands stay registered so the
//! frontend gets a clear error instead of "command not found".

use serde_json::Value;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

#[derive(Default)]
pub struct CanvasMultiviewState;

impl CanvasMultiviewState {
    pub fn new() -> Self {
        Self
    }
}

const NO_MULTIVIEW: &str = "multiview is not available on Android";

#[tauri::command]
pub async fn multiview_canvas_start(
    slot_id: u8,
    url: String,
    width: u32,
    height: u32,
    channel: Channel<InvokeResponseBody>,
    state: State<'_, CanvasMultiviewState>,
) -> Result<(), String> {
    let _ = (slot_id, url, width, height, channel, state);
    Err(NO_MULTIVIEW.to_string())
}

#[tauri::command]
pub async fn multiview_canvas_ack(slot_id: u8, state: State<'_, CanvasMultiviewState>) -> Result<(), String> {
    let _ = (slot_id, state);
    Ok(())
}

#[tauri::command]
pub async fn multiview_canvas_stop(slot_id: u8, state: State<'_, CanvasMultiviewState>) -> Result<(), String> {
    let _ = (slot_id, state);
    Ok(())
}

#[tauri::command]
pub async fn multiview_canvas_resize(
    slot_id: u8,
    width: u32,
    height: u32,
    state: State<'_, CanvasMultiviewState>,
) -> Result<(), String> {
    let _ = (slot_id, width, height, state);
    Ok(())
}

#[tauri::command]
pub async fn multiview_canvas_set_property(
    slot_id: u8,
    property: String,
    value: Value,
    state: State<'_, CanvasMultiviewState>,
) -> Result<(), String> {
    let _ = (slot_id, property, value, state);
    Err(NO_MULTIVIEW.to_string())
}

#[tauri::command]
pub async fn multiview_canvas_stop_all(state: State<'_, CanvasMultiviewState>) -> Result<(), String> {
    let _ = state;
    Ok(())
}
