//! Manages the Python ONNX Sidecar lifecycle with dynamic localhost port allocation.

use serde::{Deserialize, Serialize};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
#[cfg(target_os = "windows")]
use std::os::windows::io::AsRawHandle;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager};

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(target_os = "windows")]
fn attach_kill_on_close_job(child: &Child) -> Option<isize> {
    use std::ffi::c_void;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    unsafe {
        let Ok(job) = CreateJobObjectW(None, None) else {
            log::warn!("CreateJobObjectW failed; falling back to taskkill on shutdown");
            return None;
        };
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
        .is_err()
        {
            log::warn!("SetInformationJobObject failed; falling back to taskkill on shutdown");
            let _ = CloseHandle(job);
            return None;
        }
        let proc_handle = HANDLE(child.as_raw_handle() as *mut c_void);
        if AssignProcessToJobObject(job, proc_handle).is_err() {
            log::warn!("AssignProcessToJobObject failed; falling back to taskkill on shutdown");
            let _ = CloseHandle(job);
            return None;
        }
        Some(job.0 as isize)
    }
}

#[cfg(target_os = "windows")]
fn close_job_handle(raw: isize) {
    use std::ffi::c_void;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    unsafe {
        let _ = CloseHandle(HANDLE(raw as *mut c_void));
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SidecarStatus {
    pub running: bool,
    pub port: u16,
    pub exit_code: Option<i32>,
    pub error: Option<String>,
    pub log_path: Option<String>,
}

pub struct SidecarState {
    pub port: u16,
    child: Arc<Mutex<Option<Child>>>,
    #[cfg(target_os = "windows")]
    job_handle: Arc<Mutex<Option<isize>>>,
    spawn_error: Option<String>,
    last_exit_code: Arc<Mutex<Option<i32>>>,
    log_path: Option<PathBuf>,
}

fn resolve_log_path() -> Option<PathBuf> {
    if cfg!(target_os = "windows") {
        let base = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("USERPROFILE").map(|p| PathBuf::from(p).join("AppData").join("Roaming")))?;
        Some(base.join("Lumi").join("lumi-engine.log"))
    } else if cfg!(target_os = "macos") {
        let home = std::env::var_os("HOME").map(PathBuf::from)?;
        Some(home.join("Library").join("Application Support").join("Lumi").join("lumi-engine.log"))
    } else {
        let base = std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|p| PathBuf::from(p).join(".local").join("share")))?;
        Some(base.join("lumi").join("lumi-engine.log"))
    }
}

impl SidecarState {
    pub fn start(app: &AppHandle) -> Result<Self, String> {
        let port = allocate_free_port()?;
        let child = spawn_engine_process(app, port)?;
        #[cfg(target_os = "windows")]
        let job_handle = attach_kill_on_close_job(&child);
        Ok(Self {
            port,
            child: Arc::new(Mutex::new(Some(child))),
            #[cfg(target_os = "windows")]
            job_handle: Arc::new(Mutex::new(job_handle)),
            spawn_error: None,
            last_exit_code: Arc::new(Mutex::new(None)),
            log_path: resolve_log_path(),
        })
    }

    pub fn failed(err: String) -> Self {
        Self {
            port: 0,
            child: Arc::new(Mutex::new(None)),
            #[cfg(target_os = "windows")]
            job_handle: Arc::new(Mutex::new(None)),
            spawn_error: Some(err),
            last_exit_code: Arc::new(Mutex::new(None)),
            log_path: resolve_log_path(),
        }
    }

    pub fn status(&self) -> SidecarStatus {
        let log_path = self.log_path.as_ref().map(|p| p.to_string_lossy().to_string());
        if let Some(err) = &self.spawn_error {
            return SidecarStatus {
                running: false,
                port: self.port,
                exit_code: None,
                error: Some(err.clone()),
                log_path,
            };
        }

        let mut running = false;
        let mut exit_code = self.last_exit_code.lock().ok().and_then(|g| *g);

        if let Ok(mut guard) = self.child.lock() {
            if let Some(proc) = guard.as_mut() {
                match proc.try_wait() {
                    Ok(None) => {
                        running = true;
                        exit_code = None;
                    }
                    Ok(Some(status)) => {
                        exit_code = status.code();
                        if let Ok(mut code_guard) = self.last_exit_code.lock() {
                            *code_guard = exit_code;
                        }
                        *guard = None;
                    }
                    Err(_) => {
                        running = false;
                    }
                }
            }
        }

        let error = if running {
            None
        } else if let Some(code) = exit_code {
            Some(format!("视觉引擎已异常退出（退出码 {code}），请查看引擎日志"))
        } else {
            Some("视觉引擎未在运行，请尝试重启 Lumi 或查看引擎日志".to_string())
        };

        SidecarStatus {
            running,
            port: self.port,
            exit_code,
            error,
            log_path,
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut proc) = guard.take() {
                log::info!("Shutting down Python vision engine sidecar (pid={})", proc.id());
                #[cfg(unix)]
                {
                    let _ = Command::new("kill")
                        .args(["-TERM", &proc.id().to_string()])
                        .status();
                    // Brief wait for graceful cleanup before force kill
                    for _ in 0..10 {
                        if let Ok(Some(_)) = proc.try_wait() {
                            return;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(80));
                    }
                }
                #[cfg(target_os = "windows")]
                {
                    // Kill entire PyInstaller --onefile bootloader + child process tree
                    let _ = Command::new("taskkill")
                        .args(["/F", "/T", "/PID", &proc.id().to_string()])
                        .creation_flags(CREATE_NO_WINDOW)
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .status();
                }
                let _ = proc.kill();
                let _ = proc.wait();
            }
        }
        #[cfg(target_os = "windows")]
        if let Ok(mut job_guard) = self.job_handle.lock() {
            if let Some(raw) = job_guard.take() {
                close_job_handle(raw);
            }
        }
    }
}

impl Drop for SidecarState {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn allocate_free_port() -> Result<u16, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|e| format!("Failed to allocate free localhost port: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read allocated port: {e}"))?
        .port();
    drop(listener);
    Ok(port)
}

fn find_workspace_root() -> Option<PathBuf> {
    // When running `npm run tauri dev`, current_dir is either repo root or src-tauri/
    if let Ok(cwd) = std::env::current_dir() {
        if cwd.join("engine").join("main.py").exists() {
            return Some(cwd);
        }
        if let Some(parent) = cwd.parent() {
            if parent.join("engine").join("main.py").exists() {
                return Some(parent.to_path_buf());
            }
        }
    }
    // Fallback relative to executable in target/debug/
    if let Ok(exe) = std::env::current_exe() {
        for anc in exe.ancestors() {
            if anc.join("engine").join("main.py").exists() {
                return Some(anc.to_path_buf());
            }
        }
    }
    None
}

fn find_bundled_sidecar(app: &AppHandle) -> Option<PathBuf> {
    let exe_names: &[&str] = if cfg!(target_os = "windows") {
        &["lumi-engine.exe", "prism-shield-engine.exe"]
    } else {
        &["lumi-engine", "prism-shield-engine"]
    };

    // 1. Tauri 2 externalBin places sidecars directly beside the main executable
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            for name in exe_names {
                let candidate = exe_dir.join(name);
                if candidate.exists() {
                    return Some(candidate);
                }
            }
        }
    }

    // 2. Fallback inside resource_dir and resource_dir/binaries
    if let Ok(resource_dir) = app.path().resource_dir() {
        for name in exe_names {
            let candidate = resource_dir.join(name);
            if candidate.exists() {
                return Some(candidate);
            }
        }
        let bin_dir = resource_dir.join("binaries");
        if let Ok(entries) = std::fs::read_dir(bin_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file()
                    && p.file_name().and_then(|n| n.to_str()).is_some_and(|n| {
                        n.starts_with("lumi-engine") || n.starts_with("prism-shield-engine")
                    })
                {
                    return Some(p);
                }
            }
        }
    }
    None
}

fn spawn_engine_process(app: &AppHandle, port: u16) -> Result<Child, String> {
    let port_str = port.to_string();

    if let Some(bin) = find_bundled_sidecar(app) {
        log::info!("Starting bundled sidecar {:?} on 127.0.0.1:{}", bin, port);
        let mut cmd = Command::new(bin);
        cmd.args(["--host", "127.0.0.1", "--port", &port_str])
            .stdin(Stdio::null())
            .stdout(Stdio::inherit())
            .stderr(Stdio::inherit());
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);
        if let Ok(resource_dir) = app.path().resource_dir() {
            let models_dir = resource_dir.join("models");
            if models_dir.exists() {
                cmd.env("LUMI_MODELS_DIR", &models_dir);
                cmd.env("PRISM_SHIELD_MODELS_DIR", &models_dir);
            }
        }
        return cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn bundled sidecar: {e}"));
    }

    let root = find_workspace_root()
        .ok_or_else(|| "Unable to locate workspace root containing engine/main.py".to_string())?;

    let venv_python = if cfg!(target_os = "windows") {
        root.join(".venv").join("Scripts").join("python.exe")
    } else {
        root.join(".venv").join("bin").join("python")
    };
    let python_bin = if venv_python.exists() {
        venv_python
    } else if cfg!(target_os = "windows") {
        PathBuf::from("python")
    } else {
        PathBuf::from("python3")
    };

    log::info!(
        "Starting dev Python engine {:?} on 127.0.0.1:{} (cwd={:?})",
        python_bin,
        port,
        root
    );
    let mut cmd = Command::new(&python_bin);
    cmd.current_dir(&root)
        .args([
            "-m",
            "uvicorn",
            "engine.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            &port_str,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.spawn()
        .map_err(|e| format!("Failed to spawn Python engine ({python_bin:?}): {e}"))
}
