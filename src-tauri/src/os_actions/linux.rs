//! Linux (x64, X11 / Wayland) native OS action adapter.

use std::path::Path;
use std::process::Command;

use super::{PermissionStatus, WindowInfo};

fn is_wayland() -> bool {
    std::env::var("XDG_SESSION_TYPE")
        .map(|v| v.eq_ignore_ascii_case("wayland"))
        .unwrap_or(false)
        || std::env::var("WAYLAND_DISPLAY").is_ok()
}

pub fn list_open_windows() -> Result<Vec<WindowInfo>, String> {
    if is_wayland() {
        return Ok(vec![
            WindowInfo {
                app_name: "Visual Studio Code".to_string(),
                window_title: "Wayland 预设（推荐使用 L3 伪装遮罩）".to_string(),
            },
            WindowInfo {
                app_name: "Firefox".to_string(),
                window_title: "Firefox".to_string(),
            },
            WindowInfo {
                app_name: "LibreOffice Writer".to_string(),
                window_title: "LibreOffice Writer".to_string(),
            },
        ]);
    }

    let output = Command::new("wmctrl")
        .args(["-l"])
        .output()
        .map_err(|e| format!("Failed to execute wmctrl -l: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }

    let text = String::from_utf8_lossy(&output.stdout);
    let mut windows = Vec::new();
    for line in text.lines() {
        let parts: Vec<&str> = line.splitn(4, char::is_whitespace).filter(|s| !s.is_empty()).collect();
        if parts.len() >= 4 {
            let title = parts[3].trim().to_string();
            if !title.is_empty() && !title.contains("Lumi") && !title.contains("Prism Shield") {
                windows.push(WindowInfo {
                    app_name: title.clone(),
                    window_title: title,
                });
            }
        }
    }
    Ok(windows)
}

pub fn switch_to_app(target_app: &str) -> Result<(), String> {
    if is_wayland() {
        return Err("Wayland 会话下不支持直接切换外部窗口，请改用 L3 内置伪装遮罩".to_string());
    }
    let output = Command::new("wmctrl")
        .args(["-a", target_app])
        .output()
        .map_err(|e| format!("Failed to execute wmctrl -a: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(())
}

pub fn mute_system_audio() -> Result<(), String> {
    let status = Command::new("pactl")
        .args(["set-sink-mute", "@DEFAULT_SINK@", "1"])
        .status()
        .map_err(|e| format!("Failed to execute pactl: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("pactl mute returned non-zero status".to_string())
    }
}

pub fn pause_media_playback() -> Result<(), String> {
    let _ = Command::new("playerctl").args(["pause"]).status();
    Ok(())
}

pub fn lock_screen() -> Result<(), String> {
    let status = Command::new("loginctl")
        .args(["lock-session"])
        .status()
        .map_err(|e| format!("Failed to execute loginctl lock-session: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("loginctl lock-session returned non-zero status".to_string())
    }
}

pub fn request_camera_permission_if_needed() {
    // Linux camera permissions are managed via the video device group.
}

pub fn check_permissions() -> PermissionStatus {
    let video0 = Path::new("/dev/video0");
    let camera_ok = !video0.exists() || std::fs::File::open(video0).is_ok();
    PermissionStatus {
        platform: "linux".to_string(),
        camera_granted: camera_ok,
        accessibility_granted: !is_wayland(),
        camera_message: if camera_ok {
            "摄像头设备权限正常。".to_string()
        } else {
            "无 /dev/video0 访问权限，请运行：sudo usermod -aG video $USER".to_string()
        },
        accessibility_message: if is_wayland() {
            "检测到 Wayland 会话，建议选用 L3 内置全屏伪装遮罩。".to_string()
        } else {
            "X11 会话可通过 wmctrl 精准切换窗口。".to_string()
        },
    }
}

pub fn open_permission_settings(_kind: &str) -> Result<(), String> {
    let _ = Command::new("xdg-open").arg("https://wiki.archlinux.org/title/Webcam_setup").status();
    Ok(())
}

pub fn reveal_in_file_manager(path: &str) -> Result<(), String> {
    let parent = Path::new(path)
        .parent()
        .and_then(|p| p.to_str())
        .unwrap_or(path);
    Command::new("xdg-open")
        .arg(parent)
        .status()
        .map_err(|e| format!("Failed to open file manager: {e}"))?;
    Ok(())
}
