import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppSettings,
  BlurStyle,
  EngineStatusResponse,
  FrameSnapshotResponse,
  Identity,
  PermissionStatus,
  PrivacyEventsPage,
  RoleType,
  ShieldState,
  SidecarStatus,
  VideoTaskStatus,
  VirtualCamResult,
  WeeklyAuditDay,
  WindowInfo,
} from "../types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

let cachedPort = 18080;

export async function resolveEnginePort(): Promise<number> {
  if (isTauriRuntime()) {
    try {
      const port = await invoke<number>("get_engine_port");
      if (port > 0) {
        cachedPort = port;
        return port;
      }
    } catch {
      return cachedPort;
    }
  }
  return cachedPort;
}

export function getEngineBaseUrl(): string {
  return `http://127.0.0.1:${cachedPort}`;
}

export function getEngineWsUrl(): string {
  return `ws://127.0.0.1:${cachedPort}/ws/events`;
}

export function mediaUrl(relativePath: string | null): string | null {
  if (!relativePath) return null;
  if (relativePath.startsWith("http://") || relativePath.startsWith("data:")) return relativePath;
  return `${getEngineBaseUrl()}${relativePath}`;
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${getEngineBaseUrl()}${path}`;
  const resp = await fetch(url, init);
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const data = (await resp.json()) as { detail?: string };
      if (data.detail) detail = data.detail;
    } catch {
      // Keep HTTP status detail
    }
    throw new Error(detail);
  }
  return (await resp.json()) as T;
}

export const engineApi = {
  health: () =>
    apiRequest<{ status: string; provider: string; platform: string }>("/api/health"),

  getStatus: () => apiRequest<EngineStatusResponse>("/api/status"),

  getSettings: () => apiRequest<AppSettings>("/api/settings"),

  updateSettings: (patch: Partial<AppSettings>) =>
    apiRequest<AppSettings>("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),

  resumeShield: () =>
    apiRequest<{ shield_locked: boolean; shield_state: ShieldState }>("/api/shield/resume", {
      method: "POST",
    }),

  listIdentities: () => apiRequest<Identity[]>("/api/identities"),

  enrollIdentity: (payload: {
    name: string;
    role_type: RoleType;
    note: string;
    frames_base64: string[];
  }) =>
    apiRequest<Identity & { frames_used: number }>("/api/identities/enroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  addTemplates: (id: number, frames_base64: string[]) =>
    apiRequest<Identity & { added_templates: number }>(`/api/identities/${id}/templates`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ frames_base64 }),
    }),

  updateIdentity: (
    id: number,
    patch: { name?: string; role_type?: RoleType; enabled?: boolean; note?: string },
  ) =>
    apiRequest<Identity>(`/api/identities/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),

  deleteIdentity: (id: number) =>
    apiRequest<{ deleted: boolean }>(`/api/identities/${id}`, {
      method: "DELETE",
    }),

  captureSnapshot: () => apiRequest<FrameSnapshotResponse>("/api/studio/frame-snapshot"),

  toggleVirtualCam: (payload: {
    enabled: boolean;
    blur_style?: BlurStyle;
    blur_strength?: number;
    bbox_expand_ratio?: number;
  }) =>
    apiRequest<VirtualCamResult>("/api/studio/virtual-cam", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  processVideo: (
    file: File,
    options: { blur_style: BlurStyle; blur_strength: number; bbox_expand_ratio: number },
  ) => {
    const form = new FormData();
    form.append("file", file);
    form.append("blur_style", options.blur_style);
    form.append("blur_strength", String(options.blur_strength));
    form.append("bbox_expand_ratio", String(options.bbox_expand_ratio));
    return apiRequest<VideoTaskStatus>("/api/studio/process-video", {
      method: "POST",
      body: form,
    });
  },

  listVideoTasks: () => apiRequest<VideoTaskStatus[]>("/api/studio/tasks"),

  getVideoTask: (taskId: string) => apiRequest<VideoTaskStatus>(`/api/studio/tasks/${taskId}`),

  listEvents: (params?: { event_type?: string; limit?: number; offset?: number }) => {
    const q = new URLSearchParams();
    if (params?.event_type) q.set("event_type", params.event_type);
    if (params?.limit) q.set("limit", String(params.limit));
    if (params?.offset) q.set("offset", String(params.offset));
    const qs = q.toString();
    return apiRequest<PrivacyEventsPage>(`/api/audit/events${qs ? `?${qs}` : ""}`);
  },

  purgeExpired: () =>
    apiRequest<{ purged: number }>("/api/audit/purge-expired", { method: "POST" }),

  clearEvents: () =>
    apiRequest<{ deleted: number }>("/api/audit/events", { method: "DELETE" }),

  deleteEvent: (eventId: number) =>
    apiRequest<{ deleted: boolean }>(`/api/audit/events/${eventId}`, { method: "DELETE" }),

  getWeeklySummary: (days = 7) =>
    apiRequest<WeeklyAuditDay[]>(`/api/audit/weekly-summary?days=${days}`),

  exportCsvUrl: () => `${getEngineBaseUrl()}/api/audit/export-csv`,
};

export const osApi = {
  async listOpenWindows(): Promise<WindowInfo[]> {
    if (!isTauriRuntime()) {
      return [
        { app_name: "Visual Studio Code", window_title: "Visual Studio Code" },
        { app_name: "Safari", window_title: "Safari" },
        { app_name: "Finder", window_title: "Finder" },
        { app_name: "Notes", window_title: "Notes" },
      ];
    }
    return invoke<WindowInfo[]>("list_open_windows");
  },

  async executeShieldAction(params: {
    level: string;
    targetApp: string;
    muteAudio: boolean;
    pauseMedia: boolean;
    l3Mode?: string;
  }): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("execute_shield_action", {
      level: params.level,
      targetApp: params.targetApp,
      muteAudio: params.muteAudio,
      pauseMedia: params.pauseMedia,
      l3Mode: params.l3Mode ?? "disguise",
    });
  },

  async updateTrayStatus(state: ShieldState): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("update_tray_status", { state });
  },

  async checkPermissions(): Promise<PermissionStatus> {
    if (!isTauriRuntime()) {
      return {
        platform: "browser",
        camera_granted: true,
        accessibility_granted: true,
        camera_message: "浏览器预览模式",
        accessibility_message: "请使用 Tauri 桌面版测试系统级切屏与静音",
      };
    }
    return invoke<PermissionStatus>("check_os_permissions");
  },

  async getSidecarStatus(): Promise<SidecarStatus> {
    if (!isTauriRuntime()) {
      return {
        running: true,
        port: cachedPort,
        exit_code: null,
        error: null,
        log_path: null,
      };
    }
    return invoke<SidecarStatus>("get_sidecar_status");
  },

  async openPermissionSettings(kind: "camera" | "accessibility" | "taskbar"): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("open_permission_settings", { kind });
  },

  async revealInFileManager(path: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("reveal_in_file_manager", { path });
  },

  async registerResumeShortcut(shortcut: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("register_resume_shortcut", { shortcut });
  },

  async getAutostartEnabled(): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    try {
      return await invoke<boolean>("get_autostart_enabled");
    } catch {
      return false;
    }
  },

  async setAutostartEnabled(enabled: boolean): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    return invoke<boolean>("set_autostart_enabled", { enabled });
  },

  async onResumeHotkey(callback: () => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return () => {};
    return listen("shield-resume-hotkey", () => callback());
  },

  async toggleMiniHud(show?: boolean): Promise<boolean> {
    if (!isTauriRuntime()) return Boolean(show);
    return invoke<boolean>("toggle_mini_hud", { show: show ?? null });
  },

  async getMiniHudVisible(): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    try {
      return await invoke<boolean>("get_mini_hud_visible");
    } catch {
      return false;
    }
  },

  async toggleMainWindow(): Promise<boolean> {
    if (!isTauriRuntime()) return true;
    return invoke<boolean>("toggle_main_window");
  },

  async showMainWindow(): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("show_main_window");
  },
};
