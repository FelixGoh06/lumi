//! Tauri IPC commands exposed to the React frontend.

use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use crate::os_actions::{self, PermissionStatus, WindowInfo};
use crate::sidecar::{SidecarState, SidecarStatus};
use crate::{build_tray_icon, ShortcutState};

#[tauri::command]
pub fn get_engine_port(sidecar: State<'_, SidecarState>) -> u16 {
    sidecar.port
}

#[tauri::command]
pub fn get_sidecar_status(sidecar: State<'_, SidecarState>) -> SidecarStatus {
    sidecar.status()
}

#[tauri::command]
pub fn list_open_windows() -> Result<Vec<WindowInfo>, String> {
    os_actions::list_open_windows()
}

#[tauri::command]
pub fn execute_shield_action(
    level: String,
    target_app: String,
    mute_audio: bool,
    pause_media: bool,
    l3_mode: Option<String>,
) -> Result<(), String> {
    let mode = l3_mode.unwrap_or_else(|| "disguise".to_string());
    os_actions::execute_shield_action(&level, &target_app, mute_audio, pause_media, &mode)
}

#[tauri::command]
pub fn update_tray_status(app: AppHandle, state: String) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id("main-tray") {
        let icon = build_tray_icon(&state);
        tray.set_icon(Some(icon))
            .map_err(|e| format!("Failed to update tray icon: {e}"))?;
        let tooltip = match state.as_str() {
            "triggered" => "Lumi — 已触发偷窥拦截",
            "warning" => "Lumi — 边缘预警监测中",
            _ => "Lumi — 隐私护盾安全运行中",
        };
        let _ = tray.set_tooltip(Some(tooltip));
    }
    Ok(())
}

#[tauri::command]
pub fn check_os_permissions() -> PermissionStatus {
    os_actions::check_permissions()
}

#[tauri::command]
pub fn open_permission_settings(kind: String) -> Result<(), String> {
    os_actions::open_permission_settings(&kind)
}

#[tauri::command]
pub fn reveal_in_file_manager(path: String) -> Result<(), String> {
    os_actions::reveal_in_file_manager(&path)
}

#[tauri::command]
pub fn register_resume_shortcut(
    app: AppHandle,
    shortcut_state: State<'_, ShortcutState>,
    shortcut: String,
) -> Result<(), String> {
    let parsed: Shortcut = shortcut
        .parse()
        .map_err(|e| format!("Invalid shortcut '{shortcut}': {e}"))?;

    let mut guard = shortcut_state
        .current
        .lock()
        .map_err(|_| "Shortcut lock poisoned".to_string())?;
    let gs = app.global_shortcut();
    if let Some(old) = guard.take() {
        let _ = gs.unregister(old);
    }
    gs.register(parsed)
        .map_err(|e| format!("Failed to register global shortcut '{shortcut}': {e}"))?;
    *guard = Some(parsed);
    Ok(())
}

#[tauri::command]
pub fn get_autostart_enabled(app: AppHandle) -> Result<bool, String> {
    app.autolaunch()
        .is_enabled()
        .map_err(|e| format!("Failed to query autostart: {e}"))
}

#[tauri::command]
pub fn set_autostart_enabled(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let manager = app.autolaunch();
    if enabled {
        manager
            .enable()
            .map_err(|e| format!("Failed to enable autostart: {e}"))?;
    } else {
        manager
            .disable()
            .map_err(|e| format!("Failed to disable autostart: {e}"))?;
    }
    manager
        .is_enabled()
        .map_err(|e| format!("Failed to verify autostart state: {e}"))
}

#[tauri::command]
pub fn toggle_mini_hud(app: AppHandle, show: Option<bool>) -> Result<bool, String> {
    if let Some(hud) = app.get_webview_window("hud") {
        let currently_visible = hud.is_visible().unwrap_or(false);
        let next_visible = show.unwrap_or(!currently_visible);
        if next_visible {
            let _ = hud.show();
            let _ = hud.set_always_on_top(true);
        } else {
            let _ = hud.hide();
        }
        return Ok(next_visible);
    }

    if show == Some(false) {
        return Ok(false);
    }

    let mut pos_x = 960.0;
    let mut pos_y = 48.0;
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let scale = monitor.scale_factor();
        let width_logical = monitor.size().width as f64 / scale;
        let origin_x = monitor.position().x as f64 / scale;
        let origin_y = monitor.position().y as f64 / scale;
        pos_x = (origin_x + width_logical - 280.0).max(origin_x + 16.0);
        pos_y = origin_y + 44.0;
    }

    let hud = WebviewWindowBuilder::new(
        &app,
        "hud",
        WebviewUrl::App("index.html?window=hud".into()),
    )
    .title("Lumi HUD")
    .inner_size(252.0, 44.0)
    .position(pos_x, pos_y)
    .resizable(false)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(true)
    .build()
    .map_err(|e| format!("Failed to create Mini HUD window: {e}"))?;

    let _ = hud.show();
    Ok(true)
}

#[tauri::command]
pub fn get_mini_hud_visible(app: AppHandle) -> bool {
    app.get_webview_window("hud")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false)
}

#[tauri::command]
pub fn toggle_main_window(app: AppHandle) -> Result<bool, String> {
    if let Some(w) = app.get_webview_window("main") {
        let visible = w.is_visible().unwrap_or(false);
        let minimized = w.is_minimized().unwrap_or(false);
        if visible && !minimized {
            let _ = w.hide();
            return Ok(false);
        }
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(true);
    }
    Err("Main window not found".to_string())
}

#[tauri::command]
pub fn show_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    Err("Main window not found".to_string())
}
