//! Tauri IPC commands exposed to the React frontend.

use tauri::{AppHandle, State};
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
