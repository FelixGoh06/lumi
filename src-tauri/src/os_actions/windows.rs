//! Windows 10/11 (x64) native Win32 & Core Audio adapter.

use std::ffi::c_void;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{BOOL, CloseHandle, HANDLE, HWND, LPARAM, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
use windows::Win32::Security::{
    GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::System::Registry::{
    RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
    KEY_READ, REG_VALUE_TYPE,
};
use windows::Win32::System::Shutdown::LockWorkStation;
use windows::Win32::System::Threading::{
    AttachThreadInput, GetCurrentProcess, GetCurrentThreadId, OpenProcess, OpenProcessToken,
    QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_MEDIA_PLAY_PAUSE,
    VK_MENU,
};
use windows::Win32::UI::WindowsAndMessaging::{
    AllowSetForegroundWindow, BringWindowToTop, EnumWindows, GetForegroundWindow, GetWindow,
    GetWindowLongPtrW, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
    GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, SetWindowPos,
    ShowWindow, ASFW_ANY, GWL_EXSTYLE, GW_OWNER, HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOMOVE,
    SWP_NOSIZE, SWP_SHOWWINDOW, SW_RESTORE, SW_SHOW, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
};

use super::{PermissionStatus, WindowInfo};

#[derive(Debug, Clone)]
struct WindowEntry {
    hwnd: HWND,
    pid: u32,
    process_stem: String,
    app_name: String,
    window_title: String,
    minimized: bool,
}

struct EnumWindowsCtx {
    self_pid: u32,
    entries: Vec<WindowEntry>,
}

fn friendly_app_name(stem: &str, title: &str) -> String {
    let lower = stem.trim().to_lowercase();
    let mapped = match lower.as_str() {
        "code" | "code - insiders" => Some("Visual Studio Code"),
        "msedge" => Some("Microsoft Edge"),
        "chrome" => Some("Google Chrome"),
        "firefox" => Some("Firefox"),
        "brave" => Some("Brave"),
        "explorer" => Some("文件资源管理器"),
        "notepad" | "notepad++" => Some("记事本"),
        "windowsterminal" | "wt" => Some("Windows Terminal"),
        "powershell" | "pwsh" => Some("PowerShell"),
        "cmd" => Some("命令提示符"),
        "winword" => Some("Microsoft Word"),
        "excel" => Some("Microsoft Excel"),
        "powerpnt" => Some("Microsoft PowerPoint"),
        "wps" => Some("WPS Office"),
        "et" => Some("WPS 表格"),
        "wpp" => Some("WPS 演示"),
        "wechat" | "weixin" => Some("微信"),
        "qq" => Some("QQ"),
        "dingtalk" => Some("钉钉"),
        "feishu" | "lark" => Some("飞书"),
        "spotify" => Some("Spotify"),
        "obs64" | "obs32" => Some("OBS Studio"),
        "slack" => Some("Slack"),
        "discord" => Some("Discord"),
        "devenv" => Some("Visual Studio"),
        "idea64" => Some("IntelliJ IDEA"),
        "pycharm64" => Some("PyCharm"),
        "applicationframehost" | "" => None,
        _ => None,
    };
    if let Some(name) = mapped {
        return name.to_string();
    }
    let stem_trimmed = stem.trim();
    if stem_trimmed.is_empty() || stem_trimmed.eq_ignore_ascii_case("applicationframehost") {
        title.to_string()
    } else {
        stem_trimmed.to_string()
    }
}

fn is_ignored_shell_title(title: &str) -> bool {
    matches!(
        title,
        "" | "Lumi"
            | "Prism Shield"
            | "Program Manager"
            | "Windows Input Experience"
            | "Microsoft Text Input Application"
    )
}

fn get_process_stem(pid: u32) -> String {
    if pid == 0 {
        return String::new();
    }
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut buf = vec![0u16; 1024];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buf.as_mut_ptr()),
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(handle);
        if !ok || size == 0 {
            return String::new();
        }
        let path_str = String::from_utf16_lossy(&buf[..size as usize]);
        Path::new(&path_str)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string()
    }
}

fn is_cloaked(hwnd: HWND) -> bool {
    unsafe {
        let mut cloaked: u32 = 0;
        let res = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut c_void,
            std::mem::size_of::<u32>() as u32,
        );
        res.is_ok() && cloaked != 0
    }
}

fn get_window_title(hwnd: HWND) -> String {
    unsafe {
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return String::new();
        }
        let mut buf = vec![0u16; (len + 1) as usize];
        let copied = GetWindowTextW(hwnd, &mut buf);
        if copied <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..copied as usize])
            .trim()
            .to_string()
    }
}

fn is_switchable_window(hwnd: HWND, self_pid: u32) -> Option<(u32, String, bool)> {
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() {
            return None;
        }
        if is_cloaked(hwnd) {
            return None;
        }
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let is_app_window = (ex_style & WS_EX_APPWINDOW.0) != 0;
        let is_tool_window = (ex_style & WS_EX_TOOLWINDOW.0) != 0;
        if is_tool_window && !is_app_window {
            return None;
        }
        let has_owner = GetWindow(hwnd, GW_OWNER)
            .map(|h| !h.is_invalid())
            .unwrap_or(false);
        if has_owner && !is_app_window {
            return None;
        }

        let mut pid: u32 = 0;
        let _ = GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 || pid == self_pid {
            return None;
        }

        let title = get_window_title(hwnd);
        if is_ignored_shell_title(&title) {
            return None;
        }

        let minimized = IsIconic(hwnd).as_bool();
        if !minimized {
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_ok() {
                let w = rect.right - rect.left;
                let h = rect.bottom - rect.top;
                if w <= 1 || h <= 1 {
                    return None;
                }
            }
        }

        Some((pid, title, minimized))
    }
}

unsafe extern "system" fn enum_windows_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let ctx = &mut *(lparam.0 as *mut EnumWindowsCtx);
    if let Some((pid, title, minimized)) = is_switchable_window(hwnd, ctx.self_pid) {
        let process_stem = get_process_stem(pid);
        let app_name = friendly_app_name(&process_stem, &title);
        if !app_name.eq_ignore_ascii_case("lumi")
            && !app_name.eq_ignore_ascii_case("prism-shield")
        {
            ctx.entries.push(WindowEntry {
                hwnd,
                pid,
                process_stem,
                app_name,
                window_title: title,
                minimized,
            });
        }
    }
    BOOL(1)
}

fn enumerate_switchable_windows() -> Vec<WindowEntry> {
    let mut ctx = EnumWindowsCtx {
        self_pid: std::process::id(),
        entries: Vec::new(),
    };
    unsafe {
        let ptr = &mut ctx as *mut EnumWindowsCtx as isize;
        let _ = EnumWindows(Some(enum_windows_cb), LPARAM(ptr));
    }
    ctx.entries
}

pub fn list_open_windows() -> Result<Vec<WindowInfo>, String> {
    let mut entries = enumerate_switchable_windows();
    // Sort by app_name case-insensitively, preferring non-minimized windows first for each app
    entries.sort_by(|a, b| {
        a.app_name
            .to_lowercase()
            .cmp(&b.app_name.to_lowercase())
            .then_with(|| a.minimized.cmp(&b.minimized))
    });
    entries.dedup_by(|a, b| a.app_name.eq_ignore_ascii_case(&b.app_name));
    Ok(entries
        .into_iter()
        .map(|e| WindowInfo {
            app_name: e.app_name,
            window_title: e.window_title,
        })
        .collect())
}

fn select_best_window_match<'a>(entries: &'a [WindowEntry], target: &str) -> Option<&'a WindowEntry> {
    let needle = target.trim().to_lowercase();
    if needle.is_empty() {
        return None;
    }

    let best_in = |pred: &dyn Fn(&WindowEntry) -> bool| -> Option<&'a WindowEntry> {
        entries
            .iter()
            .filter(|e| pred(e))
            .min_by_key(|e| e.minimized)
    };

    // 1. Exact match on friendly app_name or process stem
    if let Some(m) = best_in(&|e| {
        e.app_name.to_lowercase() == needle || e.process_stem.to_lowercase() == needle
    }) {
        return Some(m);
    }
    // 2. Exact match on window_title
    if let Some(m) = best_in(&|e| e.window_title.to_lowercase() == needle) {
        return Some(m);
    }
    // 3. Substring match on app_name, process stem, or window_title
    best_in(&|e| {
        e.app_name.to_lowercase().contains(&needle)
            || (!e.process_stem.is_empty() && e.process_stem.to_lowercase().contains(&needle))
            || e.window_title.to_lowercase().contains(&needle)
    })
}

fn is_handle_elevated(process_handle: HANDLE) -> Option<bool> {
    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(process_handle, TOKEN_QUERY, &mut token).is_err() {
            return None;
        }
        let mut elevation = TOKEN_ELEVATION::default();
        let mut ret_len: u32 = 0;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            Some(&mut elevation as *mut TOKEN_ELEVATION as *mut c_void),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut ret_len,
        )
        .is_ok();
        let _ = CloseHandle(token);
        if ok {
            Some(elevation.TokenIsElevated != 0)
        } else {
            None
        }
    }
}

fn is_current_process_elevated() -> Option<bool> {
    unsafe { is_handle_elevated(GetCurrentProcess()) }
}

fn is_target_process_elevated(pid: u32) -> Option<bool> {
    if pid == 0 {
        return None;
    }
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return None;
        };
        let res = is_handle_elevated(handle);
        let _ = CloseHandle(handle);
        res
    }
}

fn send_alt_tap() {
    let inputs = [
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VK_MENU,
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
                    wVk: VK_MENU,
                    wScan: 0,
                    dwFlags: KEYEVENTF_KEYUP,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        },
    ];
    unsafe {
        let _ = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

pub fn switch_to_app(target_app: &str) -> Result<(), String> {
    let trimmed = target_app.trim();
    if trimmed.is_empty() {
        return Err("未指定目标切换软件".to_string());
    }

    let entries = enumerate_switchable_windows();
    let Some(entry) = select_best_window_match(&entries, trimmed) else {
        return Err(format!(
            "未找到可切换的目标窗口：{trimmed}。请点击“刷新窗口”确认该软件已打开且未最小化到系统托盘。"
        ));
    };

    let hwnd = entry.hwnd;
    unsafe {
        // Preserve maximized windows instead of forcing SW_RESTORE
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        } else {
            let _ = ShowWindow(hwnd, SW_SHOW);
        }

        let _ = AllowSetForegroundWindow(ASFW_ANY);
        let _ = SetForegroundWindow(hwnd);
        if GetForegroundWindow() == hwnd {
            return Ok(());
        }

        // Fallback 1: attach thread input and pulse TOPMOST -> NOTOPMOST
        let fg_hwnd = GetForegroundWindow();
        let fg_thread = if !fg_hwnd.is_invalid() {
            GetWindowThreadProcessId(fg_hwnd, None)
        } else {
            0
        };
        let cur_thread = GetCurrentThreadId();
        let target_thread = GetWindowThreadProcessId(hwnd, None);

        let attached_fg = fg_thread != 0 && fg_thread != cur_thread
            && AttachThreadInput(cur_thread, fg_thread, true).as_bool();
        let attached_target = target_thread != 0 && target_thread != cur_thread
            && target_thread != fg_thread
            && AttachThreadInput(cur_thread, target_thread, true).as_bool();

        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        let _ = SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
        let _ = SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);

        if attached_target {
            let _ = AttachThreadInput(cur_thread, target_thread, false);
        }
        if attached_fg {
            let _ = AttachThreadInput(cur_thread, fg_thread, false);
        }

        if GetForegroundWindow() == hwnd {
            return Ok(());
        }

        // Fallback 2: synthetic Alt tap to release Windows Foreground Lock Timeout
        send_alt_tap();
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);

        if GetForegroundWindow() == hwnd {
            return Ok(());
        }
    }

    let self_elevated = is_current_process_elevated().unwrap_or(false);
    let target_elevated = is_target_process_elevated(entry.pid);
    if !self_elevated && target_elevated == Some(true) {
        return Err(format!(
            "Windows 拦截了对管理员权限窗口“{}”的置顶切换（UIPI 隔离）。请以管理员身份运行 Lumi，或改用普通权限目标窗口 / L3 伪装遮罩。",
            entry.app_name
        ));
    }

    Err(format!(
        "无法将“{}”置顶到前台，可能被 Windows 前台焦点锁或 UIPI 权限隔离限制。建议重试、更换目标窗口，或改用 L3 内置伪装遮罩。",
        entry.app_name
    ))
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

fn read_registry_string(root: HKEY, subkey: &str, value_name: &str) -> Option<String> {
    let subkey_w: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
    let val_w: Vec<u16> = value_name.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(root, PCWSTR(subkey_w.as_ptr()), 0, KEY_READ, &mut hkey).is_err() {
            return None;
        }
        let mut val_type = REG_VALUE_TYPE::default();
        let mut data_len: u32 = 0;
        let query_len = RegQueryValueExW(
            hkey,
            PCWSTR(val_w.as_ptr()),
            None,
            Some(&mut val_type),
            None,
            Some(&mut data_len),
        );
        if query_len.is_err() || data_len == 0 {
            let _ = RegCloseKey(hkey);
            return None;
        }
        let mut buf = vec![0u8; data_len as usize];
        let query_data = RegQueryValueExW(
            hkey,
            PCWSTR(val_w.as_ptr()),
            None,
            Some(&mut val_type),
            Some(buf.as_mut_ptr()),
            Some(&mut data_len),
        );
        let _ = RegCloseKey(hkey);
        if query_data.is_err() {
            return None;
        }
        let u16_slice = std::slice::from_raw_parts(buf.as_ptr() as *const u16, (data_len as usize) / 2);
        let text = String::from_utf16_lossy(u16_slice);
        Some(text.trim_end_matches('\0').trim().to_string())
    }
}

pub fn check_permissions() -> PermissionStatus {
    let hklm_webcam = read_registry_string(
        HKEY_LOCAL_MACHINE,
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\webcam",
        "Value",
    );
    let hkcu_webcam = read_registry_string(
        HKEY_CURRENT_USER,
        r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\webcam",
        "Value",
    );
    let hkcu_nonpackaged = read_registry_string(
        HKEY_CURRENT_USER,
        r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\webcam\NonPackaged",
        "Value",
    );

    let denied_global = hklm_webcam
        .as_deref()
        .is_some_and(|v| v.eq_ignore_ascii_case("deny"))
        || hkcu_webcam
            .as_deref()
            .is_some_and(|v| v.eq_ignore_ascii_case("deny"));
    let denied_desktop = hkcu_nonpackaged
        .as_deref()
        .is_some_and(|v| v.eq_ignore_ascii_case("deny"));

    let (camera_granted, camera_message) = if denied_global {
        (
            false,
            "Windows 系统相机隐私总开关已关闭。请前往 设置 → 隐私和安全性 → 相机 开启“相机访问”。".to_string(),
        )
    } else if denied_desktop {
        (
            false,
            "未允许桌面应用访问相机。请前往 设置 → 隐私和安全性 → 相机 开启“允许桌面应用访问你的相机”。".to_string(),
        )
    } else {
        (
            true,
            "Windows 相机隐私权限已允许桌面应用访问。".to_string(),
        )
    };

    let elevated = is_current_process_elevated().unwrap_or(false);
    let accessibility_message = if elevated {
        "已以管理员权限运行，窗口切换与系统静音均已就绪。".to_string()
    } else {
        "Windows 无需辅助功能授权；但切换管理员权限窗口可能受 UIPI 隔离限制（可改用 L3 伪装遮罩）。".to_string()
    };

    PermissionStatus {
        platform: "windows".to_string(),
        camera_granted,
        accessibility_granted: true,
        camera_message,
        accessibility_message,
    }
}

pub fn open_permission_settings(kind: &str) -> Result<(), String> {
    let uri = match kind {
        "camera" => "ms-settings:privacy-webcam",
        "taskbar" => "ms-settings:taskbar",
        _ => "ms-settings:privacy",
    };
    Command::new("cmd")
        .args(["/C", "start", "", uri])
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_common_process_stems_to_friendly_names() {
        assert_eq!(friendly_app_name("code", "main.rs - VS Code"), "Visual Studio Code");
        assert_eq!(friendly_app_name("msedge", "New Tab"), "Microsoft Edge");
        assert_eq!(friendly_app_name("chrome", "GitHub"), "Google Chrome");
        assert_eq!(friendly_app_name("explorer", "Downloads"), "文件资源管理器");
        assert_eq!(friendly_app_name("ApplicationFrameHost", "设置"), "设置");
        assert_eq!(friendly_app_name("", "自定义窗口"), "自定义窗口");
    }

    #[test]
    fn lists_windows_excluding_lumi() {
        let windows = list_open_windows().expect("list_open_windows failed");
        assert!(windows.iter().all(|w| {
            !w.app_name.eq_ignore_ascii_case("lumi")
                && !w.app_name.eq_ignore_ascii_case("prism-shield")
                && !w.window_title.eq_ignore_ascii_case("lumi")
        }));
    }

    #[test]
    fn checks_windows_permissions() {
        let status = check_permissions();
        assert_eq!(status.platform, "windows");
        assert!(!status.camera_message.is_empty());
        assert!(!status.accessibility_message.is_empty());
    }
}
