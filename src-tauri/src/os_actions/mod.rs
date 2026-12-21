//! Cross-platform OS actions strictly isolated by #[cfg(target_os = "...")].

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowInfo {
    pub app_name: String,
    pub window_title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PermissionStatus {
    pub platform: String,
    pub camera_granted: bool,
    pub accessibility_granted: bool,
    pub camera_message: String,
    pub accessibility_message: String,
}

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "linux")]
mod linux;

#[cfg(target_os = "macos")]
use macos as platform_impl;
#[cfg(target_os = "windows")]
use windows as platform_impl;
#[cfg(target_os = "linux")]
use linux as platform_impl;

pub fn list_open_windows() -> Result<Vec<WindowInfo>, String> {
    platform_impl::list_open_windows()
}

pub fn execute_shield_action(
    level: &str,
    target_app: &str,
    mute_audio: bool,
    pause_media: bool,
    l3_mode: &str,
) -> Result<(), String> {
    if level == "L1" {
        return Ok(());
    }

    let mut errors: Vec<String> = Vec::new();
    // Execute window switch FIRST so screen protection happens immediately with 0ms delay
    if level == "L2" && !target_app.trim().is_empty() {
        if let Err(e) = platform_impl::switch_to_app(target_app) {
            errors.push(format!("switch_to_app: {e}"));
        }
    }

    if mute_audio {
        if let Err(e) = platform_impl::mute_system_audio() {
            errors.push(format!("mute: {e}"));
        }
    }
    if pause_media {
        if let Err(e) = platform_impl::pause_media_playback() {
            errors.push(format!("pause_media: {e}"));
        }
    }

    if level == "L3" && l3_mode == "lock" {
        if let Err(e) = platform_impl::lock_screen() {
            errors.push(format!("lock: {e}"));
        }
    }

    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors.join(" | "))
    }
}

pub fn request_camera_permission_if_needed() {
    platform_impl::request_camera_permission_if_needed();
}

pub fn check_permissions() -> PermissionStatus {
    platform_impl::check_permissions()
}

pub fn open_permission_settings(kind: &str) -> Result<(), String> {
    platform_impl::open_permission_settings(kind)
}

pub fn reveal_in_file_manager(path: &str) -> Result<(), String> {
    platform_impl::reveal_in_file_manager(path)
}
