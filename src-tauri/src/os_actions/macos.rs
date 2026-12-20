//! macOS (x86_64 Hackintosh & arm64) native OS action adapter.

use std::ffi::{c_char, c_void};
use std::path::Path;
use std::process::Command;

use super::{PermissionStatus, WindowInfo};

#[link(name = "AVFoundation", kind = "framework")]
extern "C" {
    static AVMediaTypeVideo: *const c_void;
}

#[link(name = "objc")]
extern "C" {
    fn objc_getClass(name: *const c_char) -> *const c_void;
    fn sel_registerName(name: *const c_char) -> *const c_void;
    fn objc_msgSend();
}

extern "C" {
    static _NSConcreteGlobalBlock: u8;
}

#[repr(C)]
struct BlockDescriptor {
    reserved: usize,
    size: usize,
}

#[repr(C)]
struct GlobalBlock {
    isa: *const c_void,
    flags: i32,
    reserved: i32,
    invoke: extern "C" fn(*const c_void, i8),
    descriptor: *const BlockDescriptor,
}

unsafe impl Send for BlockDescriptor {}
unsafe impl Sync for BlockDescriptor {}
unsafe impl Send for GlobalBlock {}
unsafe impl Sync for GlobalBlock {}

extern "C" fn camera_access_completion(_block: *const c_void, granted: i8) {
    log::info!("macOS camera permission prompt completed: granted={}", granted != 0);
}

static CAMERA_BLOCK_DESCRIPTOR: BlockDescriptor = BlockDescriptor {
    reserved: 0,
    size: std::mem::size_of::<GlobalBlock>(),
};

#[inline]
fn global_camera_block() -> GlobalBlock {
    // 1 << 28 = BLOCK_IS_GLOBAL (safe static layout for async Obj-C completion handler)
    GlobalBlock {
        isa: unsafe { &_NSConcreteGlobalBlock as *const u8 as *const c_void },
        flags: 1 << 28,
        reserved: 0,
        invoke: camera_access_completion,
        descriptor: &CAMERA_BLOCK_DESCRIPTOR,
    }
}

pub fn camera_authorization_status() -> isize {
    unsafe {
        let cls = objc_getClass(b"AVCaptureDevice\0".as_ptr().cast());
        if cls.is_null() {
            return 0;
        }
        let sel = sel_registerName(b"authorizationStatusForMediaType:\0".as_ptr().cast());
        let msg_send: extern "C" fn(*const c_void, *const c_void, *const c_void) -> isize =
            std::mem::transmute(objc_msgSend as *const c_void);
        msg_send(cls, sel, AVMediaTypeVideo)
    }
}

pub fn request_camera_permission_if_needed() {
    if camera_authorization_status() != 0 {
        return;
    }
    static ONCE: std::sync::OnceLock<GlobalBlock> = std::sync::OnceLock::new();
    let block = ONCE.get_or_init(global_camera_block);
    unsafe {
        let cls = objc_getClass(b"AVCaptureDevice\0".as_ptr().cast());
        if cls.is_null() {
            return;
        }
        let sel = sel_registerName(b"requestAccessForMediaType:completionHandler:\0".as_ptr().cast());
        let msg_send: extern "C" fn(*const c_void, *const c_void, *const c_void, *const c_void) =
            std::mem::transmute(objc_msgSend as *const c_void);
        msg_send(cls, sel, AVMediaTypeVideo, block as *const GlobalBlock as *const c_void);
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RunningMacApp {
    display_name: String,
    bundle_id: Option<String>,
    bundle_path: Option<String>,
    exec_name: Option<String>,
}

fn is_self_app(app: &RunningMacApp) -> bool {
    let lower_name = app.display_name.to_lowercase();
    if lower_name == "lumi" || lower_name == "prism shield" || lower_name == "prism-shield" {
        return true;
    }
    if app.bundle_id.as_deref().is_some_and(|bid| {
        bid.eq_ignore_ascii_case("app.lumi.shield")
            || bid.eq_ignore_ascii_case("io.prismshield.desktop")
    }) {
        return true;
    }
    if app
        .exec_name
        .as_deref()
        .is_some_and(|name| name.eq_ignore_ascii_case("lumi") || name.eq_ignore_ascii_case("prism-shield"))
    {
        return true;
    }
    false
}

fn extract_quoted_field(line: &str, key: &str) -> Option<String> {
    let trimmed = line.trim_start();
    let rest = trimmed.strip_prefix(key)?;
    if rest.starts_with("[ NULL ]") {
        return None;
    }
    let inner = rest.strip_prefix('"')?;
    let end = inner.find('"')?;
    let val = inner[..end].trim();
    if val.is_empty() {
        None
    } else {
        Some(val.to_string())
    }
}

fn parse_lsappinfo_header_name(line: &str) -> Option<String> {
    let trimmed = line.trim_start();
    let paren_idx = trimmed.find(") \"")?;
    if paren_idx == 0 || !trimmed[..paren_idx].chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let rest = &trimmed[paren_idx + 3..];
    let end_quote = rest.find("\" ASN:")?;
    let name = rest[..end_quote].trim();
    if name.is_empty() {
        None
    } else {
        Some(name.to_string())
    }
}

fn parse_lsappinfo_foreground_apps(raw: &str) -> Vec<RunningMacApp> {
    let mut apps = Vec::new();
    let mut current_name: Option<String> = None;
    let mut current_bundle_id: Option<String> = None;
    let mut current_bundle_path: Option<String> = None;
    let mut current_exec_name: Option<String> = None;
    let mut is_foreground = false;

    let flush = |apps: &mut Vec<RunningMacApp>,
                 name: &mut Option<String>,
                 bundle_id: &mut Option<String>,
                 bundle_path: &mut Option<String>,
                 exec_name: &mut Option<String>,
                 foreground: &mut bool| {
        if let Some(display_name) = name.take() {
            let app = RunningMacApp {
                display_name,
                bundle_id: bundle_id.take(),
                bundle_path: bundle_path.take(),
                exec_name: exec_name.take(),
            };
            if *foreground && !is_self_app(&app) {
                apps.push(app);
            }
        } else {
            bundle_id.take();
            bundle_path.take();
            exec_name.take();
        }
        *foreground = false;
    };

    for line in raw.lines() {
        if let Some(header_name) = parse_lsappinfo_header_name(line) {
            flush(
                &mut apps,
                &mut current_name,
                &mut current_bundle_id,
                &mut current_bundle_path,
                &mut current_exec_name,
                &mut is_foreground,
            );
            current_name = Some(header_name);
            continue;
        }
        if current_name.is_none() {
            continue;
        }
        if line.contains("type=\"Foreground\"") {
            is_foreground = true;
        }
        if current_bundle_id.is_none() {
            current_bundle_id = extract_quoted_field(line, "bundleID=");
        }
        if current_bundle_path.is_none() {
            current_bundle_path = extract_quoted_field(line, "bundle path=");
        }
        if current_exec_name.is_none() {
            if let Some(exec_path) = extract_quoted_field(line, "executable path=") {
                current_exec_name = Path::new(&exec_path)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .map(|s| s.to_string());
            }
        }
    }

    flush(
        &mut apps,
        &mut current_name,
        &mut current_bundle_id,
        &mut current_bundle_path,
        &mut current_exec_name,
        &mut is_foreground,
    );

    apps
}

fn list_running_apps() -> Result<Vec<RunningMacApp>, String> {
    let output = Command::new("lsappinfo")
        .arg("list")
        .output()
        .map_err(|e| format!("Failed to invoke lsappinfo: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("lsappinfo failed: {}", stderr.trim()));
    }

    let raw = String::from_utf8_lossy(&output.stdout);
    Ok(parse_lsappinfo_foreground_apps(&raw))
}

fn resolve_running_app<'a>(apps: &'a [RunningMacApp], target: &str) -> Option<&'a RunningMacApp> {
    let needle = target.trim();
    if needle.is_empty() {
        return None;
    }

    // 1. display_name
    if let Some(app) = apps
        .iter()
        .find(|a| a.display_name.eq_ignore_ascii_case(needle))
    {
        return Some(app);
    }
    // 2. bundle_id
    if let Some(app) = apps.iter().find(|a| {
        a.bundle_id
            .as_deref()
            .is_some_and(|bid| bid.eq_ignore_ascii_case(needle))
    }) {
        return Some(app);
    }
    // 3. exec_name
    if let Some(app) = apps.iter().find(|a| {
        a.exec_name
            .as_deref()
            .is_some_and(|name| name.eq_ignore_ascii_case(needle))
    }) {
        return Some(app);
    }
    // 4. .app stem of bundle_path
    apps.iter().find(|a| {
        a.bundle_path.as_deref().is_some_and(|p| {
            Path::new(p)
                .file_stem()
                .and_then(|s| s.to_str())
                .is_some_and(|stem| stem.eq_ignore_ascii_case(needle))
        })
    })
}

fn list_open_windows_fallback_osascript() -> Result<Vec<WindowInfo>, String> {
    let script = r#"tell application "System Events" to get name of every process whose background only is false"#;
    let output = Command::new("osascript")
        .args(["-e", script])
        .output()
        .map_err(|e| format!("Failed to invoke osascript: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("osascript failed: {}", stderr.trim()));
    }

    let raw = String::from_utf8_lossy(&output.stdout);
    let mut windows: Vec<WindowInfo> = raw
        .split(',')
        .map(|s| s.trim())
        .filter(|s| {
            !s.is_empty()
                && !s.eq_ignore_ascii_case("Prism Shield")
                && !s.eq_ignore_ascii_case("prism-shield")
        })
        .map(|name| WindowInfo {
            app_name: name.to_string(),
            window_title: name.to_string(),
        })
        .collect();
    windows.sort_by(|a, b| a.app_name.to_lowercase().cmp(&b.app_name.to_lowercase()));
    windows.dedup_by(|a, b| a.app_name == b.app_name);
    Ok(windows)
}

pub fn list_open_windows() -> Result<Vec<WindowInfo>, String> {
    match list_running_apps() {
        Ok(apps) => {
            let mut windows: Vec<WindowInfo> = apps
                .into_iter()
                .map(|app| {
                    let window_title = app.bundle_id.unwrap_or_else(|| app.display_name.clone());
                    WindowInfo {
                        app_name: app.display_name,
                        window_title,
                    }
                })
                .collect();
            windows.sort_by(|a, b| a.app_name.to_lowercase().cmp(&b.app_name.to_lowercase()));
            windows.dedup_by(|a, b| a.app_name == b.app_name);
            Ok(windows)
        }
        Err(_) => list_open_windows_fallback_osascript(),
    }
}

fn run_open(args: &[&str]) -> Result<(), String> {
    let output = Command::new("/usr/bin/open")
        .args(args)
        .output()
        .map_err(|e| format!("Failed to invoke /usr/bin/open: {e}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        Err(format!(
            "open {} failed: {}",
            args.join(" "),
            stderr.trim()
        ))
    }
}

pub fn switch_to_app(target_app: &str) -> Result<(), String> {
    let trimmed = target_app.trim();
    if trimmed.is_empty() {
        return Err("未指定目标切换软件".to_string());
    }

    let mut errors: Vec<String> = Vec::new();
    let matched = list_running_apps()
        .ok()
        .and_then(|apps| resolve_running_app(&apps, trimmed).cloned());

    if let Some(app) = matched {
        if let Some(bundle_path) = app.bundle_path.as_deref() {
            if bundle_path.ends_with(".app") {
                match run_open(&["-a", bundle_path]) {
                    Ok(()) => return Ok(()),
                    Err(e) => errors.push(e),
                }
            }
        }
        if let Some(bundle_id) = app.bundle_id.as_deref() {
            match run_open(&["-b", bundle_id]) {
                Ok(()) => return Ok(()),
                Err(e) => errors.push(e),
            }
        }
    } else {
        match run_open(&["-a", trimmed]) {
            Ok(()) => return Ok(()),
            Err(e) => errors.push(e),
        }
    }

    // Fallback to AppleScript activate only if all LaunchServices `open` attempts fail
    let output = Command::new("osascript")
        .args([
            "-e",
            "on run argv",
            "-e",
            "tell application (item 1 of argv) to activate",
            "-e",
            "end run",
            "--",
            trimmed,
        ])
        .output()
        .map_err(|e| format!("Failed to run osascript activate: {e}"))?;

    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    errors.push(format!("osascript: {}", stderr.trim()));
    Err(errors.join(" | "))
}

pub fn mute_system_audio() -> Result<(), String> {
    let output = Command::new("osascript")
        .args(["-e", "set volume output muted true"])
        .output()
        .map_err(|e| format!("Failed to mute audio: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(())
}

pub fn pause_media_playback() -> Result<(), String> {
    // Pause commonly used media apps only if already running (never launch closed apps)
    let script = r#"
tell application "System Events"
    set runningApps to name of every process
end tell
if runningApps contains "Music" then
    try
        tell application "Music" to pause
    end try
end if
if runningApps contains "Spotify" then
    try
        tell application "Spotify" to pause
    end try
end if
if runningApps contains "QuickTime Player" then
    try
        tell application "QuickTime Player" to pause every document
    end try
end if
if runningApps contains "VLC" then
    try
        tell application "VLC" to stop
    end try
end if
if runningApps contains "IINA" then
    try
        tell application "IINA" to pause
    end try
end if
"#;
    let output = Command::new("osascript")
        .args(["-e", script])
        .output()
        .map_err(|e| format!("Failed to pause media: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(())
}

pub fn lock_screen() -> Result<(), String> {
    let status = Command::new("pmset")
        .args(["displaysleepnow"])
        .status()
        .map_err(|e| format!("Failed to invoke pmset: {e}"))?;
    if status.success() {
        return Ok(());
    }
    let fallback = Command::new("/System/Library/CoreServices/Menu Extras/User.menu/Contents/Resources/CGSession")
        .args(["-suspend"])
        .status()
        .map_err(|e| format!("Failed to invoke CGSession lock: {e}"))?;
    if fallback.success() {
        Ok(())
    } else {
        Err("Unable to lock macOS screen".to_string())
    }
}

pub fn check_permissions() -> PermissionStatus {
    let cam_status = camera_authorization_status();
    let camera_granted = cam_status == 3;
    let camera_message = match cam_status {
        3 => "摄像头权限已授权。".to_string(),
        0 => "首次使用请允许 Lumi 访问摄像头，或在系统设置 -> 隐私与安全性 -> 摄像头中开启。".to_string(),
        _ => "请前往 系统设置 -> 隐私与安全性 -> 摄像头 授权 Lumi，授权后将自动恢复画面。".to_string(),
    };

    // Non-blocking check for Accessibility by querying System Events process count
    let accessibility_ok = Command::new("osascript")
        .args([
            "-e",
            "tell application \"System Events\" to get count of processes",
        ])
        .output()
        .is_ok_and(|out| out.status.success());

    PermissionStatus {
        platform: "macos".to_string(),
        camera_granted,
        accessibility_granted: accessibility_ok,
        camera_message,
        accessibility_message: if accessibility_ok {
            "辅助功能已授权，可正常切换目标窗口。".to_string()
        } else {
            "请前往 系统设置 -> 隐私与安全性 -> 辅助功能 授权 Lumi。".to_string()
        },
    }
}

pub fn open_permission_settings(kind: &str) -> Result<(), String> {
    let url = if kind == "camera" {
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera"
    } else {
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
    };
    Command::new("open")
        .arg(url)
        .status()
        .map_err(|e| format!("Failed to open System Settings: {e}"))?;
    Ok(())
}

pub fn reveal_in_file_manager(path: &str) -> Result<(), String> {
    Command::new("open")
        .args(["-R", path])
        .status()
        .map_err(|e| format!("Failed to reveal file in Finder: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_open_macos_windows() {
        let result = list_open_windows();
        assert!(result.is_ok(), "list_open_windows failed: {:?}", result.err());
        let windows = result.unwrap();
        assert!(
            windows.iter().all(|w| {
                !w.app_name.eq_ignore_ascii_case("lumi")
                    && !w.app_name.eq_ignore_ascii_case("prism-shield")
                    && !w.app_name.eq_ignore_ascii_case("Prism Shield")
            }),
            "Lumi itself must be excluded from window list"
        );
    }

    #[test]
    fn parses_lsappinfo_foreground_apps_and_resolves_aliases() {
        let sample = r#"
 1) "loginwindow" ASN:0x0-0x6006: 
    bundleID="com.apple.loginwindow"
    bundle path="/System/Library/CoreServices/loginwindow.app"
    executable path="/System/Library/CoreServices/loginwindow.app/Contents/MacOS/loginwindow"
    pid = 174 type="UIElement" flavor=3 Version="3085.6.3.100" Arch=x86_64 
58) "deepmilk" ASN:0x0-0x66066: 
    bundleID="com.deepseek.harness"
    bundle path="/Applications/deepmilk.app"
    executable path="/Applications/deepmilk.app/Contents/MacOS/deepmilk"
    pid = 5294 type="Foreground" flavor=3 Version="0.2.3-alpha.4" Arch=x86_64 
66) "WPS Office" ASN:0x0-0x75075: 
    bundleID="com.kingsoft.wpsoffice.mac"
    bundle path="/Applications/wpsoffice.app"
    executable path="/Applications/wpsoffice.app/Contents/MacOS/wpsoffice"
    pid = 5971 type="Foreground" flavor=3 Version="30313" Arch=x86_64 sandboxed 
101) "prism-shield" ASN:0x0-0x24e24e: (in front) 
    bundleID=[ NULL ] 
    bundle path=[ NULL ] 
    executable path="/Users/Antigravity/Prism Shield/src-tauri/target/debug/prism-shield"
    pid = 42241 type="Foreground" flavor=3 Version=[ NULL ] Arch=x86_64 
102) "Lumi" ASN:0x0-0x25e25e:
    bundleID="app.lumi.shield"
    bundle path="/Applications/Lumi.app"
    executable path="/Applications/Lumi.app/Contents/MacOS/lumi"
    pid = 42242 type="Foreground" flavor=3 Version="1.0.0" Arch=arm64 
"#;
        let apps = parse_lsappinfo_foreground_apps(sample);
        assert_eq!(apps.len(), 2);

        let deepmilk = resolve_running_app(&apps, "deepmilk").expect("resolve deepmilk");
        assert_eq!(deepmilk.bundle_path.as_deref(), Some("/Applications/deepmilk.app"));

        let deepmilk_by_id =
            resolve_running_app(&apps, "com.deepseek.harness").expect("resolve bundle id");
        assert_eq!(deepmilk_by_id.display_name, "deepmilk");

        let wps_by_exec = resolve_running_app(&apps, "wpsoffice").expect("resolve legacy exec name");
        assert_eq!(wps_by_exec.display_name, "WPS Office");

        let wps_by_display =
            resolve_running_app(&apps, "WPS Office").expect("resolve display name");
        assert_eq!(wps_by_display.bundle_id.as_deref(), Some("com.kingsoft.wpsoffice.mac"));

        assert!(resolve_running_app(&apps, "lumi").is_none());
        assert!(resolve_running_app(&apps, "app.lumi.shield").is_none());
        assert!(resolve_running_app(&apps, "prism-shield").is_none());
        assert!(resolve_running_app(&apps, "loginwindow").is_none());
    }

    #[test]
    fn queries_macos_camera_auth_status() {
        let status = camera_authorization_status();
        assert!(
            (0..=3).contains(&status),
            "Unexpected AVAuthorizationStatus: {status}"
        );
    }
}
