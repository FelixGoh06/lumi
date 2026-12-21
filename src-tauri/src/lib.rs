//! Tauri 2.0 application builder, tray icon, global shortcuts, vibrancy, and sidecar lifecycle.

mod commands;
mod os_actions;
mod sidecar;

use std::sync::Mutex;

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, RunEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState as HotkeyState};

use sidecar::SidecarState;

pub struct ShortcutState {
    pub current: Mutex<Option<Shortcut>>,
}

/// Generate a crisp 32x32 RGBA circular status tray icon (green=safe / orange=warning / red=triggered).
pub fn build_tray_icon(state: &str) -> Image<'static> {
    let size: usize = 32;
    let mut rgba = vec![0u8; size * size * 4];
    let (cr, cg, cb) = match state {
        "triggered" => (255u8, 59u8, 48u8),
        "warning" => (255u8, 149u8, 0u8),
        _ => (52u8, 199u8, 89u8),
    };
    let center = (size as f32 - 1.0) / 2.0;
    let outer_r = 12.5_f32;
    let inner_r = 8.5_f32;

    for y in 0..size {
        for x in 0..size {
            let dist = ((x as f32 - center).powi(2) + (y as f32 - center).powi(2)).sqrt();
            let idx = (y * size + x) * 4;
            let alpha = (outer_r + 0.5 - dist).clamp(0.0, 1.0);
            if alpha <= 0.0 {
                continue;
            }
            if dist <= inner_r {
                rgba[idx] = cr;
                rgba[idx + 1] = cg;
                rgba[idx + 2] = cb;
                rgba[idx + 3] = (alpha * 255.0) as u8;
            } else {
                // Soft white ring border for contrast on both light and dark menu bars
                rgba[idx] = 255;
                rgba[idx + 1] = 255;
                rgba[idx + 2] = 255;
                rgba[idx + 3] = (alpha * 225.0) as u8;
            }
        }
    }
    Image::new_owned(rgba, size as u32, size as u32)
}

fn apply_window_vibrancy(app: &tauri::App) {
    if let Some(window) = app.get_webview_window("main") {
        #[cfg(target_os = "macos")]
        {
            use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial};
            let _ = apply_vibrancy(&window, NSVisualEffectMaterial::Sidebar, None, None);
        }
        #[cfg(target_os = "windows")]
        {
            use window_vibrancy::{apply_acrylic, apply_mica};
            if apply_mica(&window, None).is_err() {
                let _ = apply_acrylic(&window, Some((24, 24, 28, 190)));
            }
        }
    }
}

fn setup_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let show_item = MenuItem::with_id(app, "show", "打开主界面", true, None::<&str>)?;
    let hud_item = MenuItem::with_id(app, "toggle-hud", "显示 / 隐藏灵动小胶囊", true, None::<&str>)?;
    let resume_item = MenuItem::with_id(app, "resume", "解除防偷窥锁定", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出 Lumi", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &hud_item, &resume_item, &quit_item])?;

    let _tray = TrayIconBuilder::with_id("main-tray")
        .icon(build_tray_icon("safe"))
        .tooltip("Lumi — 隐私护盾安全运行中")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.unminimize();
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            "toggle-hud" => {
                let _ = commands::toggle_mini_hud(app.clone(), None);
            }
            "resume" => {
                let _ = app.emit("shield-resume-hotkey", ());
            }
            "quit" => {
                if let Some(sidecar) = app.try_state::<SidecarState>() {
                    sidecar.shutdown();
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
        })
        .build(app)?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let shortcut_plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _shortcut, event| {
            if event.state == HotkeyState::Pressed {
                let _ = app.emit("shield-resume-hotkey", ());
            }
        })
        .build();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(shortcut_plugin)
        .manage(ShortcutState {
            current: Mutex::new(None),
        })
        .setup(|app| {
            // Request OS camera consent from the main GUI bundle before spawning the sidecar
            os_actions::request_camera_permission_if_needed();

            // Start Python ONNX vision engine sidecar on a free localhost port
            match SidecarState::start(app.handle()) {
                Ok(state) => {
                    app.manage(state);
                }
                Err(err) => {
                    log::error!("Failed to launch sidecar: {err}");
                    app.manage(SidecarState::failed(err));
                }
            }

            apply_window_vibrancy(app);
            setup_tray(app)?;

            // Register default global recovery shortcut Cmd/Ctrl + Shift + R
            if let Ok(default_sc) = "CommandOrControl+Shift+R".parse::<Shortcut>() {
                if app.global_shortcut().register(default_sc).is_ok() {
                    if let Some(sc_state) = app.try_state::<ShortcutState>() {
                        if let Ok(mut guard) = sc_state.current.lock() {
                            *guard = Some(default_sc);
                        }
                    }
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_engine_port,
            commands::get_sidecar_status,
            commands::list_open_windows,
            commands::execute_shield_action,
            commands::update_tray_status,
            commands::check_os_permissions,
            commands::open_permission_settings,
            commands::reveal_in_file_manager,
            commands::register_resume_shortcut,
            commands::get_autostart_enabled,
            commands::set_autostart_enabled,
            commands::toggle_mini_hud,
            commands::get_mini_hud_visible,
            commands::toggle_main_window,
            commands::show_main_window,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Lumi");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(sidecar) = app_handle.try_state::<SidecarState>() {
                sidecar.shutdown();
            }
        }
    });
}
