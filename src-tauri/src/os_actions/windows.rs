//! Windows 10/11 (x64) native Win32 & Core Audio adapter.

use std::os::windows::process::CommandExt;
use std::process::Command;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::System::Shutdown::LockWorkStation;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_MEDIA_PLAY_PAUSE,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowTextLengthW, GetWindowTextW, IsWindowVisible, SetForegroundWindow,
    ShowWindow, SW_RESTORE,
};

use super::{PermissionStatus, WindowInfo};

unsafe extern "system" fn enum_windows_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
    if !IsWindowVisible(hwnd).as_bool() {
        return BOOL(1);
    }
    let len = GetWindowTextLengthW(hwnd);
    if len <= 0 {
        return BOOL(1);
    }
    let mut buf = vec![0u16; (len + 1) as usize];
    let copied = GetWindowTextW(hwnd, &mut buf);
    if copied <= 0 {
        return BOOL(1);
    }
    let title = String::from_utf16_lossy(&buf[..copied as usize]).trim().to_string();
    if !title.is_empty() && title != "Lumi" && title != "Prism Shield" && title != "Program Manager" {
        let out = &mut *(lparam.0 as *mut Vec<WindowInfo>);
        out.push(WindowInfo {
            app_name: title.clone(),
            window_title: title,
        });
    }
    BOOL(1)
}

pub fn list_open_windows() -> Result<Vec<WindowInfo>, String> {
    let mut results: Vec<WindowInfo> = Vec::new();
    unsafe {
        let ptr = &mut results as *mut Vec<WindowInfo> as isize;
        let _ = EnumWindows(Some(enum_windows_cb), LPARAM(ptr));
    }
    results.sort_by(|a, b| a.app_name.to_lowercase().cmp(&b.app_name.to_lowercase()));
    results.dedup_by(|a, b| a.app_name == b.app_name);
    Ok(results)
}

struct FindWindowCtx {
    target_lower: String,
    found: Option<HWND>,
}

unsafe extern "system" fn find_window_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
    if !IsWindowVisible(hwnd).as_bool() {
        return BOOL(1);
    }
    let len = GetWindowTextLengthW(hwnd);
    if len <= 0 {
        return BOOL(1);
    }
    let mut buf = vec![0u16; (len + 1) as usize];
    let copied = GetWindowTextW(hwnd, &mut buf);
    if copied <= 0 {
        return BOOL(1);
    }
    let title = String::from_utf16_lossy(&buf[..copied as usize]).to_lowercase();
    let ctx = &mut *(lparam.0 as *mut FindWindowCtx);
    if title.contains(&ctx.target_lower) {
        ctx.found = Some(hwnd);
        return BOOL(0);
    }
    BOOL(1)
}

pub fn switch_to_app(target_app: &str) -> Result<(), String> {
    let mut ctx = FindWindowCtx {
        target_lower: target_app.to_lowercase(),
        found: None,
    };
    unsafe {
        let ptr = &mut ctx as *mut FindWindowCtx as isize;
        let _ = EnumWindows(Some(find_window_cb), LPARAM(ptr));
        if let Some(hwnd) = ctx.found {
            let _ = ShowWindow(hwnd, SW_RESTORE);
            let _ = SetForegroundWindow(hwnd);
            Ok(())
        } else {
            Err(format!("Window not found: {target_app}"))
        }
    }
}

pub fn mute_system_audio() -> Result<(), String> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                .map_err(|e| format!("CoCreateInstance failed: {e}"))?;
        let device = enumerator
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .map_err(|e| format!("GetDefaultAudioEndpoint failed: {e}"))?;
        let volume: IAudioEndpointVolume = device
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| format!("Activate IAudioEndpointVolume failed: {e}"))?;
        volume
            .SetMute(true, std::ptr::null())
            .map_err(|e| format!("SetMute failed: {e}"))?;
        Ok(())
    }
}

pub fn pause_media_playback() -> Result<(), String> {
    let inputs = [
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VK_MEDIA_PLAY_PAUSE,
                    wScan: 0,
                    dwFlags: Default::default(),
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        },
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VK_MEDIA_PLAY_PAUSE,
                    wScan: 0,
                    dwFlags: KEYEVENTF_KEYUP,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        },
    ];
    unsafe {
        let sent = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
        if sent == 0 {
            return Err("SendInput VK_MEDIA_PLAY_PAUSE returned 0".to_string());
        }
    }
    Ok(())
}

pub fn lock_screen() -> Result<(), String> {
    unsafe {
        LockWorkStation().map_err(|e| format!("LockWorkStation failed: {e}"))?;
    }
    Ok(())
}

pub fn request_camera_permission_if_needed() {
    // Windows handles webcam consent globally in System Settings.
}

pub fn check_permissions() -> PermissionStatus {
    PermissionStatus {
        platform: "windows".to_string(),
        camera_granted: true,
        accessibility_granted: true,
        camera_message: "Windows 无需额外辅助功能授权。".to_string(),
        accessibility_message: "窗口切换与系统静音已就绪。".to_string(),
    }
}

pub fn open_permission_settings(kind: &str) -> Result<(), String> {
    let uri = if kind == "camera" {
        "ms-settings:privacy-webcam"
    } else {
        "ms-settings:appsfeatures"
    };
    Command::new("cmd")
        .args(["/C", "start", uri])
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map_err(|e| format!("Failed to open Windows settings: {e}"))?;
    Ok(())
}

pub fn reveal_in_file_manager(path: &str) -> Result<(), String> {
    Command::new("explorer")
        .args([format!("/select,{path}")])
        .status()
        .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    Ok(())
}
