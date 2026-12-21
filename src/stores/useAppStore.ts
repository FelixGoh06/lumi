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
  ScenePreset,
  ShieldState,
  SidecarStatus,
  TelemetryEvent,
  ThreatDirection,
  ToastItem,
} from "../types";

export const DEFAULT_SENSITIVITY_SETTINGS = {
  min_area_ratio: 0.025,
  peeking_dwell_seconds: 0.9,
  debounce_frames: 3,
  similarity_threshold: 0.363,
} as const;

export const DEFAULT_STUDIO_MASK_SETTINGS = {
  blur_style: "gaussian" as const,
  blur_strength: 35,
  bbox_expand_ratio: 0.15,
};

export const BUILTIN_SCENE_PRESETS: ScenePreset[] = [
  {
    id: "office",
    label: "办公摸鱼",
    desc: "L2 切屏静音",
    icon: "office",
    builtin: true,
    pinnedToHome: true,
    patch: {
      shield_enabled: true,
      shield_level: "L2",
      mute_audio: true,
      pause_media: true,
      anti_comeback: true,
      stealth_preview: false,
    },
    virtualCam: false,
  },
  {
    id: "study",
    label: "自习防窥",
    desc: "L1 光晕雷达",
    icon: "study",
    builtin: true,
    pinnedToHome: true,
    patch: {
      shield_enabled: true,
      shield_level: "L1",
      mute_audio: false,
      pause_media: false,
      stealth_preview: false,
    },
    virtualCam: false,
  },
  {
    id: "meeting",
    label: "宿舍开会",
    desc: "实时打码出镜",
    icon: "meeting",
    builtin: true,
    pinnedToHome: true,
    patch: {
      shield_enabled: true,
      shield_level: "L1",
      mute_audio: false,
      pause_media: false,
      blur_style: "gaussian",
      stealth_preview: false,
    },
    virtualCam: true,
  },
  {
    id: "sleep",
    label: "极简待机",
    desc: "静音低功耗",
    icon: "sleep",
    builtin: true,
    pinnedToHome: true,
    patch: {
      shield_enabled: false,
      stealth_preview: true,
    },
    virtualCam: false,
  },
];

const CUSTOM_PRESETS_STORAGE_KEY = "lumi-custom-presets-v1";

const SCENE_DEFINING_KEYS: ReadonlySet<keyof AppSettings> = new Set([
  "shield_enabled",
  "shield_level",
  "l3_mode",
  "disguise_template",
  "mute_audio",
  "pause_media",
  "anti_comeback",
  "away_auto_lock",
  "virtual_cam_enabled",
]);

function readInitialCustomPresets(): ScenePreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ScenePreset =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as ScenePreset).id === "string" &&
        typeof (item as ScenePreset).label === "string" &&
        typeof (item as ScenePreset).patch === "object",
    );
  } catch {
    return [];
  }
}

function writeCustomPresets(presets: ScenePreset[]): void {
  try {
    localStorage.setItem(CUSTOM_PRESETS_STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage errors
  }
}

export function matchScenePreset(
  settings: AppSettings,
  presets: ScenePreset[],
): ScenePreset | null {
  for (const preset of presets) {
    const p = preset.patch;
    const shieldMatch =
      p.shield_enabled === undefined || p.shield_enabled === settings.shield_enabled;
    const levelMatch =
      p.shield_level === undefined ||
      !settings.shield_enabled ||
      p.shield_level === settings.shield_level;
    const l3Match =
      p.l3_mode === undefined ||
      settings.shield_level !== "L3" ||
      p.l3_mode === settings.l3_mode;
    const tplMatch =
      p.disguise_template === undefined ||
      settings.shield_level !== "L3" ||
      settings.l3_mode !== "disguise" ||
      p.disguise_template === settings.disguise_template;
    const muteMatch = p.mute_audio === undefined || p.mute_audio === settings.mute_audio;
    const pauseMatch = p.pause_media === undefined || p.pause_media === settings.pause_media;
    const antiMatch =
      p.anti_comeback === undefined || p.anti_comeback === settings.anti_comeback;
    const awayMatch =
      p.away_auto_lock === undefined || p.away_auto_lock === settings.away_auto_lock;
    const vcamMatch = preset.virtualCam === settings.virtual_cam_enabled;
    if (
      shieldMatch &&
      levelMatch &&
      l3Match &&
      tplMatch &&
      muteMatch &&
      pauseMatch &&
      antiMatch &&
      awayMatch &&
      vcamMatch
    ) {
      return preset;
    }
  }
  return null;
}

const DEFAULT_SETTINGS: AppSettings = {
  shield_enabled: true,
  shield_level: "L2",
  l3_mode: "disguise",
  disguise_template: "vscode",
  away_auto_lock: false,
  away_lock_seconds: 15,
  target_app: "Visual Studio Code",
  mute_audio: true,
  pause_media: true,
  anti_comeback: true,
  resume_shortcut: "CommandOrControl+Shift+R",
  min_area_ratio: DEFAULT_SENSITIVITY_SETTINGS.min_area_ratio,
  debounce_frames: DEFAULT_SENSITIVITY_SETTINGS.debounce_frames,
  peeking_dwell_seconds: DEFAULT_SENSITIVITY_SETTINGS.peeking_dwell_seconds,
  owner_seat_guard: true,
  ignore_back_of_head: true,
  similarity_threshold: DEFAULT_SENSITIVITY_SETTINGS.similarity_threshold,
  auto_burn_24h: true,
  stealth_preview: false,
  show_name_tags: true,
  name_tag_scope: "all",
  blur_style: DEFAULT_STUDIO_MASK_SETTINGS.blur_style,
  blur_strength: DEFAULT_STUDIO_MASK_SETTINGS.blur_strength,
  bbox_expand_ratio: DEFAULT_STUDIO_MASK_SETTINGS.bbox_expand_ratio,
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

export type ScenePresetId = string | null;

interface AppStore {
  activePage: PageRoute;
  activeScenePreset: ScenePresetId;
  customPresets: ScenePreset[];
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
  edgeGlowDirection: ThreatDirection;
  disguiseActive: boolean;
  miniHudVisible: boolean;
  permissions: PermissionStatus | null;
  sidecarStatus: SidecarStatus | null;
  toasts: ToastItem[];
  setActivePage: (page: PageRoute) => void;
  setActiveScenePreset: (preset: ScenePresetId) => void;
  saveCustomPreset: (
    preset: Omit<ScenePreset, "id" | "builtin"> & { id?: string },
  ) => ScenePreset;
  deleteCustomPreset: (id: string) => void;
  applyScenePreset: (preset: ScenePreset) => Promise<void>;
  setPrismTheme: (theme: PrismTheme) => void;
  setPrismAccent: (accent: PrismAccent) => void;
  setDisguiseActive: (active: boolean) => void;
  toggleMiniHud: (show?: boolean) => Promise<void>;
  refreshMiniHudVisible: () => Promise<void>;
  pushToast: (toast: Omit<ToastItem, "id">) => void;
  dismissToast: (id: string) => void;
  initialize: () => Promise<() => void>;
  refreshStatus: () => Promise<void>;
  refreshPermissions: () => Promise<void>;
  refreshSidecarStatus: () => Promise<void>;
  refreshDiagnostics: () => Promise<void>;
  updateSettings: (
    patch: Partial<AppSettings>,
    options?: { keepPreset?: boolean },
  ) => Promise<void>;
  resumeShield: () => Promise<void>;
}

let wsInstance: WebSocket | null = null;
let reconnectTimer: number | null = null;
let lastTrayState: ShieldState | null = null;
let glowTimer: number | null = null;
let initEpoch = 0;

function syncTray(state: ShieldState): void {
  if (lastTrayState !== state) {
    lastTrayState = state;
    void osApi.updateTrayStatus(state);
  }
}

export const useAppStore = create<AppStore>((set, get) => ({
  activePage: "dashboard",
  activeScenePreset: null,
  customPresets: readInitialCustomPresets(),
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
  edgeGlowDirection: "none",
  disguiseActive: false,
  miniHudVisible: false,
  permissions: null,
  sidecarStatus: null,
  toasts: [],

  setActivePage: (page) => set({ activePage: page }),
  setActiveScenePreset: (activeScenePreset) => set({ activeScenePreset }),
  saveCustomPreset: (input) => {
    const id =
      input.id ?? `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const saved: ScenePreset = {
      id,
      label: input.label.trim(),
      desc: input.desc.trim(),
      icon: input.icon,
      builtin: false,
      pinnedToHome: input.pinnedToHome,
      patch: input.patch,
      virtualCam: input.virtualCam,
    };
    const existing = get().customPresets;
    const next = existing.some((p) => p.id === id)
      ? existing.map((p) => (p.id === id ? saved : p))
      : [...existing, saved];
    writeCustomPresets(next);
    set({ customPresets: next });
    return saved;
  },
  deleteCustomPreset: (id) => {
    const next = get().customPresets.filter((p) => p.id !== id);
    writeCustomPresets(next);
    set((s) => ({
      customPresets: next,
      activeScenePreset: s.activeScenePreset === id ? null : s.activeScenePreset,
    }));
  },
  applyScenePreset: async (preset) => {
    set({ activeScenePreset: preset.id });
    const current = get().settings;
    await get().updateSettings(preset.patch, { keepPreset: true });
    let vcamFailed = false;
    if (preset.virtualCam !== current.virtual_cam_enabled) {
      try {
        const res = await engineApi.toggleVirtualCam({
          enabled: preset.virtualCam,
          blur_style: preset.patch.blur_style ?? current.blur_style,
          blur_strength: preset.patch.blur_strength ?? current.blur_strength,
          bbox_expand_ratio: preset.patch.bbox_expand_ratio ?? current.bbox_expand_ratio,
        });
        await get().updateSettings({ virtual_cam_enabled: res.enabled }, { keepPreset: true });
        if (preset.virtualCam && !res.ok) {
          vcamFailed = true;
        }
      } catch {
        if (preset.virtualCam) vcamFailed = true;
      }
    }
    if (vcamFailed) {
      get().pushToast({
        type: "warning",
        title: `已切换至「${preset.label}」`,
        description: "未检测到 OBS 虚拟摄像头，已先开启本地打码预览",
      });
    } else {
      get().pushToast({
        type: "success",
        title: `已切换至「${preset.label}」模式`,
        description: preset.desc,
      });
    }
  },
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
  refreshMiniHudVisible: async () => {
    const visible = await osApi.getMiniHudVisible();
    set({ miniHudVisible: visible });
  },
  toggleMiniHud: async (show) => {
    try {
      const visible = await osApi.toggleMiniHud(show);
      set({ miniHudVisible: visible });
    } catch (err) {
      get().pushToast({
        type: "warning",
        title: "灵动小胶囊暂不可用",
        description: err instanceof Error ? err.message : "请使用桌面客户端体验悬浮胶囊",
      });
    }
  },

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

  updateSettings: async (patch, options) => {
    const prev = get().settings;
    const touchesScene = Object.keys(patch).some((k) =>
      SCENE_DEFINING_KEYS.has(k as keyof AppSettings),
    );
    const shouldClearPreset = touchesScene && !options?.keepPreset;
    set({
      settings: { ...prev, ...patch },
      ...(shouldClearPreset ? { activeScenePreset: null } : {}),
    });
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
        edgeGlowDirection: "none",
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
    const myEpoch = ++initEpoch;
    let disposed = false;
    const isStale = () => disposed || myEpoch !== initEpoch;

    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (wsInstance) {
      wsInstance.close();
      wsInstance = null;
    }

    await resolveEnginePort();
    if (isStale()) return () => {};

    const loadInitial = async () => {
      for (let attempt = 0; attempt < 25 && !isStale(); attempt += 1) {
        try {
          const [health, settings, status] = await Promise.all([
            engineApi.health(),
            engineApi.getSettings(),
            engineApi.getStatus(),
          ]);
          if (isStale()) return;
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
      if (isStale()) return;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (wsInstance) {
        wsInstance.close();
        wsInstance = null;
      }
      const ws = new WebSocket(getEngineWsUrl());
      wsInstance = ws;

      ws.onopen = () => {
        if (!isStale()) set({ connected: true });
      };

      ws.onclose = () => {
        if (isStale() || wsInstance !== ws) return;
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
          const nextDir: ThreatDirection = msg.threat_direction ?? "none";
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
            edgeGlowDirection:
              msg.shield_state === "warning" || msg.shield_state === "triggered"
                ? nextDir
                : get().edgeGlowActive
                  ? get().edgeGlowDirection
                  : "none",
          });
          syncTray(msg.shield_state);
          return;
        }

        if (msg.type === "away_lock") {
          void osApi
            .executeShieldAction({
              level: "L3",
              targetApp: "",
              muteAudio: false,
              pauseMedia: true,
              l3Mode: "lock",
            })
            .catch(() => {});
          get().pushToast({
            type: "info",
            title: "已触发离座自动锁屏",
            description: `检测到离开超过 ${msg.away_seconds} 秒，已锁定屏幕保护隐私`,
          });
          void get().refreshStatus();
          return;
        }

        if (msg.type === "shield_trigger") {
          const { settings } = get();
          const dir: ThreatDirection =
            msg.direction && msg.direction !== "none" ? msg.direction : "both";
          set({
            shieldState: "triggered",
            shieldLocked: true,
            areaClearReady: false,
            edgeGlowDirection: dir,
          });
          syncTray("triggered");

          // L1 directional edge glow radar
          if (glowTimer !== null) window.clearTimeout(glowTimer);
          set({ edgeGlowActive: true });
          if (msg.level === "L1") {
            glowTimer = window.setTimeout(
              () => set({ edgeGlowActive: false, edgeGlowDirection: "none" }),
              6000,
            );
          }

          // L3 built-in disguise workbench when not locking OS directly
          if (msg.level === "L3" && settings.l3_mode === "disguise") {
            set({ disguiseActive: true });
            void osApi.showMainWindow().catch(() => {});
          }

          // Trigger native OS cut-screen / mute / media pause / lock
          if (msg.level === "L2") {
            const hasTarget = settings.target_app.trim().length > 0;
            if (!hasTarget) {
              set({ disguiseActive: true });
              void osApi.showMainWindow().catch(() => {});
            } else {
              void osApi
                .executeShieldAction({
                  level: msg.level,
                  targetApp: settings.target_app,
                  muteAudio: settings.mute_audio,
                  pauseMedia: settings.pause_media,
                  l3Mode: settings.l3_mode,
                })
                .catch((err) => {
                  const errMsg = err instanceof Error ? err.message : String(err);
                  if (errMsg.includes("switch_to_app:")) {
                    set({ disguiseActive: true });
                    void osApi.showMainWindow().catch(() => {});
                    get().pushToast({
                      type: "warning",
                      title: "目标窗口切屏失败，已切换至内置伪装",
                      description: errMsg,
                    });
                  } else {
                    get().pushToast({
                      type: "info",
                      title: "已切屏（部分附加动作受限）",
                      description: errMsg,
                    });
                  }
                });
            }
          } else if (msg.level === "L3" && settings.l3_mode === "lock") {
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
                  description: err instanceof Error ? err.message : "请检查系统权限",
                });
              });
          }

          const dirLabel =
            dir === "left" ? "左侧" : dir === "right" ? "右侧" : "画面周边";
          get().pushToast({
            type: "warning",
            title:
              msg.reason === "blacklist_detected"
                ? "黑名单人员秒级拦截"
                : `检测到${dirLabel}有人偷窥`,
            description: `已执行 ${msg.level} 防护策略`,
          });
          void get().refreshStatus();
          return;
        }

        if (msg.type === "area_clear") {
          // Anti-comeback: turn tray green, DO NOT auto-switch back
          set({
            shieldState: "safe",
            areaClearReady: true,
            edgeGlowActive: false,
            edgeGlowDirection: "none",
          });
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
    void get().refreshMiniHudVisible();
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
