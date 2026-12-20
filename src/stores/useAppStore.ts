import { create } from "zustand";
import { engineApi, getEngineWsUrl, osApi, resolveEnginePort } from "../services/api";
import type {
  AppSettings,
  DashboardStats,
  EngineWsMessage,
  PageRoute,
  PermissionStatus,
  PrismAccent,
  PrismTheme,
  ShieldState,
  SidecarStatus,
  TelemetryEvent,
  ToastItem,
} from "../types";

const DEFAULT_SETTINGS: AppSettings = {
  shield_enabled: true,
  shield_level: "L2",
  l3_mode: "disguise",
  target_app: "Visual Studio Code",
  mute_audio: true,
  pause_media: true,
  anti_comeback: true,
  resume_shortcut: "CommandOrControl+Shift+R",
  min_area_ratio: 0.025,
  debounce_frames: 3,
  peeking_dwell_seconds: 0.9,
  owner_seat_guard: true,
  similarity_threshold: 0.363,
  auto_burn_24h: true,
  stealth_preview: false,
  blur_style: "gaussian",
  blur_strength: 35,
  bbox_expand_ratio: 0.15,
  camera_index: 0,
  virtual_cam_enabled: false,
  gpu_acceleration: true,
};

const THEME_STORAGE_KEY = "prism-shield-theme";
const ACCENT_STORAGE_KEY = "prism-shield-accent";
const VALID_THEMES: PrismTheme[] = ["system", "crystal", "alabaster", "obsidian", "charcoal"];
const VALID_ACCENTS: PrismAccent[] = ["cobalt", "iris", "amber", "mono"];

type ResolvedPrismTheme = "crystal" | "alabaster" | "obsidian" | "charcoal";

function resolveAppliedTheme(pref: PrismTheme): ResolvedPrismTheme {
  if (pref === "system") {
    if (typeof window !== "undefined" && window.matchMedia) {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "obsidian" : "crystal";
    }
    return "crystal";
  }
  return pref;
}

function readInitialTheme(): PrismTheme {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY) as PrismTheme | null;
    if (saved && VALID_THEMES.includes(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return "crystal";
}

function readInitialAccent(): PrismAccent {
  try {
    const saved = localStorage.getItem(ACCENT_STORAGE_KEY) as PrismAccent | null;
    if (saved && VALID_ACCENTS.includes(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return "cobalt";
}

function applyPrismTheme(theme: PrismTheme): void {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-prism-theme", resolveAppliedTheme(theme));
  }
}

function applyPrismAccent(accent: PrismAccent): void {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-prism-accent", accent);
  }
}

interface AppStore {
  activePage: PageRoute;
  prismTheme: PrismTheme;
  prismAccent: PrismAccent;
  connected: boolean;
  engineReady: boolean;
  platform: string;
  provider: string;
  faceDetectorModel: string;
  recognizerModel: string;
  embeddingDim: number;
  threatScore: number;
  ownerSeated: boolean;
  settings: AppSettings;
  telemetry: TelemetryEvent | null;
  stats: DashboardStats;
  shieldState: ShieldState;
  shieldLocked: boolean;
  areaClearReady: boolean;
  edgeGlowActive: boolean;
  disguiseActive: boolean;
  permissions: PermissionStatus | null;
  sidecarStatus: SidecarStatus | null;
  toasts: ToastItem[];
  setActivePage: (page: PageRoute) => void;
  setPrismTheme: (theme: PrismTheme) => void;
  setPrismAccent: (accent: PrismAccent) => void;
  setDisguiseActive: (active: boolean) => void;
  pushToast: (toast: Omit<ToastItem, "id">) => void;
  dismissToast: (id: string) => void;
  initialize: () => Promise<() => void>;
  refreshStatus: () => Promise<void>;
  refreshPermissions: () => Promise<void>;
  refreshSidecarStatus: () => Promise<void>;
  refreshDiagnostics: () => Promise<void>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  resumeShield: () => Promise<void>;
}

let wsInstance: WebSocket | null = null;
let reconnectTimer: number | null = null;
let lastTrayState: ShieldState | null = null;
let glowTimer: number | null = null;

function syncTray(state: ShieldState): void {
  if (lastTrayState !== state) {
    lastTrayState = state;
    void osApi.updateTrayStatus(state);
  }
}

export const useAppStore = create<AppStore>((set, get) => ({
  activePage: "dashboard",
  prismTheme: readInitialTheme(),
  prismAccent: readInitialAccent(),
  connected: false,
  engineReady: false,
  platform: "",
  provider: "CPUExecutionProvider",
  faceDetectorModel: "scrfd_10g",
  recognizerModel: "arcface_w600k_r50",
  embeddingDim: 512,
  threatScore: 0,
  ownerSeated: false,
  settings: DEFAULT_SETTINGS,
  telemetry: null,
  stats: {
    today_blocked: 0,
    total_masked_people: 0,
    total_identities: 0,
    enabled_identities: 0,
  },
  shieldState: "safe",
  shieldLocked: false,
  areaClearReady: false,
  edgeGlowActive: false,
  disguiseActive: false,
  permissions: null,
  sidecarStatus: null,
  toasts: [],

  setActivePage: (page) => set({ activePage: page }),
  setPrismTheme: (prismTheme) => {
    applyPrismTheme(prismTheme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, prismTheme);
    } catch {
      // ignore storage errors
    }
    set({ prismTheme });
  },
  setPrismAccent: (prismAccent) => {
    applyPrismAccent(prismAccent);
    try {
      localStorage.setItem(ACCENT_STORAGE_KEY, prismAccent);
    } catch {
      // ignore storage errors
    }
    set({ prismAccent });
  },
  setDisguiseActive: (active) => set({ disguiseActive: active }),

  pushToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
    window.setTimeout(() => {
      get().dismissToast(id);
    }, 4200);
  },

  dismissToast: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  refreshStatus: async () => {
    try {
      const status = await engineApi.getStatus();
      const currentPerms = get().permissions;
      set({
        platform: status.platform,
        stats: status.stats,
        telemetry: status,
        shieldState: status.shield_state,
        shieldLocked: status.shield_locked,
        areaClearReady: status.area_clear,
        provider: status.providers[0] ?? "CPUExecutionProvider",
        faceDetectorModel: status.face_detector_model ?? get().faceDetectorModel,
        recognizerModel: status.recognizer_model ?? get().recognizerModel,
        embeddingDim: status.embedding_dim ?? get().embeddingDim,
        threatScore: status.threat_score ?? get().threatScore,
        ownerSeated: status.owner_seated ?? get().ownerSeated,
        permissions:
          status.camera_available && currentPerms && !currentPerms.camera_granted
            ? { ...currentPerms, camera_granted: true }
            : currentPerms,
      });
    } catch {
      // Engine may still be warming up
    }
  },

  refreshPermissions: async () => {
    try {
      const permissions = await osApi.checkPermissions();
      set({ permissions });
    } catch {
      // Ignore permission query errors
    }
  },

  refreshSidecarStatus: async () => {
    try {
      const sidecarStatus = await osApi.getSidecarStatus();
      set({ sidecarStatus });
    } catch {
      // Ignore sidecar status query errors
    }
  },

  refreshDiagnostics: async () => {
    await Promise.all([
      get().refreshPermissions(),
      get().refreshSidecarStatus(),
      get().refreshStatus(),
    ]);
  },

  updateSettings: async (patch) => {
    const prev = get().settings;
    set({ settings: { ...prev, ...patch } });
    try {
      const updated = await engineApi.updateSettings(patch);
      set({ settings: updated });
      if (patch.resume_shortcut) {
        await osApi.registerResumeShortcut(patch.resume_shortcut);
      }
    } catch (err) {
      set({ settings: prev });
      get().pushToast({
        type: "error",
        title: "保存设置失败",
        description: err instanceof Error ? err.message : "请确认视觉引擎正在运行",
      });
    }
  },

  resumeShield: async () => {
    try {
      await engineApi.resumeShield();
      set({
        shieldLocked: false,
        areaClearReady: false,
        shieldState: "safe",
        edgeGlowActive: false,
        disguiseActive: false,
      });
      syncTray("safe");
      get().pushToast({
        type: "success",
        title: "已解除防偷窥锁定",
        description: "护盾已恢复安全值守状态",
      });
    } catch (err) {
      get().pushToast({
        type: "error",
        title: "恢复失败",
        description: err instanceof Error ? err.message : "无法连接视觉引擎",
      });
    }
  },

  initialize: async () => {
    let disposed = false;
    await resolveEnginePort();

    const loadInitial = async () => {
      for (let attempt = 0; attempt < 25 && !disposed; attempt += 1) {
        try {
          const [health, settings, status] = await Promise.all([
            engineApi.health(),
            engineApi.getSettings(),
            engineApi.getStatus(),
          ]);
          if (disposed) return;
          set({
            engineReady: true,
            provider: health.provider,
            platform: health.platform,
            settings,
            telemetry: status,
            stats: status.stats,
            shieldState: status.shield_state,
            shieldLocked: status.shield_locked,
            areaClearReady: status.area_clear,
            faceDetectorModel: status.face_detector_model ?? get().faceDetectorModel,
            recognizerModel: status.recognizer_model ?? get().recognizerModel,
            embeddingDim: status.embedding_dim ?? get().embeddingDim,
            threatScore: status.threat_score ?? get().threatScore,
            ownerSeated: status.owner_seated ?? get().ownerSeated,
          });
          syncTray(status.shield_state);
          return;
        } catch {
          await new Promise((r) => window.setTimeout(r, 350));
        }
      }
    };

    const connectWs = () => {
      if (disposed) return;
      if (wsInstance) {
        wsInstance.close();
        wsInstance = null;
      }
      const ws = new WebSocket(getEngineWsUrl());
      wsInstance = ws;

      ws.onopen = () => {
        if (!disposed) set({ connected: true });
      };

      ws.onclose = () => {
        if (disposed) return;
        set({ connected: false });
        reconnectTimer = window.setTimeout(connectWs, 1200);
      };

      ws.onerror = () => {
        ws.close();
      };

      ws.onmessage = (evt) => {
        let msg: EngineWsMessage;
        try {
          msg = JSON.parse(String(evt.data)) as EngineWsMessage;
        } catch {
          return;
        }

        if (msg.type === "telemetry") {
          set({
            telemetry: msg,
            shieldState: msg.shield_state,
            shieldLocked: msg.shield_locked,
            areaClearReady: msg.area_clear,
            provider: msg.providers[0] ?? get().provider,
            faceDetectorModel: msg.face_detector_model ?? get().faceDetectorModel,
            recognizerModel: msg.recognizer_model ?? get().recognizerModel,
            embeddingDim: msg.embedding_dim ?? get().embeddingDim,
            threatScore: msg.threat_score ?? get().threatScore,
            ownerSeated: msg.owner_seated ?? get().ownerSeated,
          });
          syncTray(msg.shield_state);
          return;
        }

        if (msg.type === "shield_trigger") {
          const { settings } = get();
          set({ shieldState: "triggered", shieldLocked: true, areaClearReady: false });
          syncTray("triggered");

          // L1 edge glow warning
          if (glowTimer !== null) window.clearTimeout(glowTimer);
          set({ edgeGlowActive: true });
          if (msg.level === "L1") {
            glowTimer = window.setTimeout(() => set({ edgeGlowActive: false }), 6000);
          }

          // L3 built-in disguise overlay when not locking OS directly
          if (msg.level === "L3" && settings.l3_mode === "disguise") {
            set({ disguiseActive: true });
          }

          // Trigger native OS cut-screen / mute / media pause / lock
          if (msg.level !== "L1") {
            void osApi
              .executeShieldAction({
                level: msg.level,
                targetApp: settings.target_app,
                muteAudio: settings.mute_audio,
                pauseMedia: settings.pause_media,
                l3Mode: settings.l3_mode,
              })
              .catch((err) => {
                get().pushToast({
                  type: "warning",
                  title: "部分系统动作执行受限",
                  description: err instanceof Error ? err.message : "请检查系统辅助功能权限",
                });
              });
          }

          get().pushToast({
            type: "warning",
            title: msg.reason === "blacklist_detected" ? "黑名单人员秒级拦截" : "检测到背后偷窥",
            description: `已执行 ${msg.level} 防护策略`,
          });
          void get().refreshStatus();
          return;
        }

        if (msg.type === "area_clear") {
          // Anti-comeback: turn tray green, DO NOT auto-switch back
          set({ shieldState: "safe", areaClearReady: true, edgeGlowActive: false });
          syncTray("safe");
          get().pushToast({
            type: "success",
            title: "警报解除",
            description: msg.message,
          });
        }
      };
    };

    applyPrismTheme(get().prismTheme);
    const mediaQuery =
      typeof window !== "undefined" && window.matchMedia
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    const onSystemThemeChange = () => {
      if (get().prismTheme === "system") {
        applyPrismTheme("system");
      }
    };
    mediaQuery?.addEventListener("change", onSystemThemeChange);

    void get().refreshPermissions();
    void get().refreshSidecarStatus();
    void loadInitial().then(() => connectWs());
    const unlistenHotkey = await osApi.onResumeHotkey(() => {
      void get().resumeShield();
    });

    const statsTimer = window.setInterval(() => {
      if (disposed) return;
      if (get().engineReady) {
        void get().refreshStatus();
      } else {
        void get().refreshSidecarStatus();
      }
    }, 5000);

    return () => {
      disposed = true;
      mediaQuery?.removeEventListener("change", onSystemThemeChange);
      unlistenHotkey();
      window.clearInterval(statsTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (glowTimer !== null) window.clearTimeout(glowTimer);
      if (wsInstance) {
        wsInstance.close();
        wsInstance = null;
      }
    };
  },
}));
