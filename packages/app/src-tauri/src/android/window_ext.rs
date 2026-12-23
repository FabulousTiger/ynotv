// moved to COMMENTS.md (was line 1)

use tauri::{Position, Runtime, Size, Webview, WebviewBuilder, Window};

fn not_on_android<T>(what: &str) -> tauri::Result<T> {
    Err(tauri::Error::Io(std::io::Error::other(format!("{what} is not available on Android"))))
}

pub trait MobileWindowExt<R: Runtime> {
    fn maximize(&self) -> tauri::Result<()> {
        Ok(())
    }
    fn unminimize(&self) -> tauri::Result<()> {
        Ok(())
    }
    fn set_fullscreen(&self, _fullscreen: bool) -> tauri::Result<()> {
        Ok(())
    }
    fn add_child<P: Into<Position>, S: Into<Size>>(
        &self,
        _builder: WebviewBuilder<R>,
        _position: P,
        _size: S,
    ) -> tauri::Result<Webview<R>> {
        not_on_android("embedded child webview")
    }
}

impl<R: Runtime> MobileWindowExt<R> for Window<R> {}

pub trait MobileWebviewExt {
    fn show(&self) -> tauri::Result<()> {
        Ok(())
    }
    fn hide(&self) -> tauri::Result<()> {
        Ok(())
    }
    fn close(&self) -> tauri::Result<()> {
        Ok(())
    }
    fn set_position<P: Into<Position>>(&self, _position: P) -> tauri::Result<()> {
        Ok(())
    }
    fn set_size<S: Into<Size>>(&self, _size: S) -> tauri::Result<()> {
        Ok(())
    }
    fn set_auto_resize(&self, _auto_resize: bool) -> tauri::Result<()> {
        Ok(())
    }
}

impl<R: Runtime> MobileWebviewExt for Webview<R> {}
