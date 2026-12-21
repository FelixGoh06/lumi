import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import { AppleSelect } from "../components/AppleSelect";
import { AppleSwitch } from "../components/AppleSwitch";
import { CustomPresetModal } from "../components/CustomPresetModal";
import { PageHeader } from "../components/PageHeader";
import {
  PrismAlertIcon,
  PrismCheckCircleIcon,
  PrismChevronDownIcon,
  PrismChevronUpIcon,
  PrismCloseCircleIcon,
  PrismFolderIcon,
  PrismInfoIcon,
  PrismPlusIcon,
  PrismRefreshIcon,
  PrismRotateIcon,
  PrismShieldIcon,
  PrismSwitchAppIcon,
} from "../components/PrismIcons";
import { SegmentedControl } from "../components/SegmentedControl";
import { osApi } from "../services/api";
import {
  BUILTIN_SCENE_PRESETS,
  DEFAULT_SENSITIVITY_SETTINGS,
  matchScenePreset,
  useAppStore,
} from "../stores/useAppStore";
import type { DisguiseTemplate, L3Mode, NameTagScope, ShieldLevel, WindowInfo } from "../types";

const SPRING = { type: "spring" as const, stiffness: 400, damping: 32 };

type GuidePlatform = "windows" | "macos" | "linux";

interface TroubleshootingItem {
  id: string;
  title: string;
  summary: string;
  steps: string[];
}

const CAMERA_INDEX_OPTIONS = [
  { value: "0", label: "摄像头 0（默认主摄像头）", subtitle: "大多数笔记本内置镜头" },
  { value: "1", label: "摄像头 1", subtitle: "外接 USB / 副摄像头" },
  { value: "2", label: "摄像头 2", subtitle: "虚拟或额外视频设备" },
  { value: "3", label: "摄像头 3", subtitle: "多机位设备" },
];

const TROUBLESHOOTING_GUIDES: Record<GuidePlatform, TroubleshootingItem[]> = {
  windows: [
    {
      id: "win-camera",
      title: "摄像头无法工作 / 预览黑屏",
      summary: "检查 Windows 隐私权限、设备占用以及摄像头编号",
      steps: [
        "点击上方“打开相机设置”，确认已开启“相机访问”总开关以及“允许桌面应用访问你的相机”。",
        "关闭可能正在独占摄像头的软件（如微信/QQ 视频、腾讯会议、Zoom、OBS、浏览器标签页或 Windows 相机应用）。",
        "如果电脑同时有红外镜头、虚拟摄像头或外接 USB 摄像头，尝试在上方将“摄像头编号”切换为 1 或 2。",
        "检查笔记本键盘物理相机开关（如 F8/Fn 快捷键）或镜头物理隐私遮挡片是否已打开。",
      ],
    },
    {
      id: "win-switch",
      title: "测试切屏不生效 / 无法切换目标窗口",
      summary: "处理 Windows 前台焦点锁、托盘最小化与 UIPI 管理员隔离",
      steps: [
        "点击“刷新窗口”，确认目标软件当前处于打开状态（若仅最小化到右下角系统托盘，系统无法直接置顶）。",
        "如果目标软件以“管理员身份运行”（如管理员终端、任务管理器），Windows UIPI 会拦截普通权限程序置顶它。解决方法：右键以管理员身份运行 Lumi，或改选普通权限的伪装窗口。",
        "游戏或视频的全屏独占模式可能抢占前台焦点，建议改用“L3 伪装遮罩”获得最可靠的即时遮挡。",
        "点击“测试切屏”后若提示未找到窗口，请重新从下拉列表选择当前已打开的窗口。",
      ],
    },
    {
      id: "win-engine",
      title: "顶部一直提示“正在启动”或引擎异常退出",
      summary: "排查视觉引擎 Sidecar 日志与安全软件拦截",
      steps: [
        "点击诊断卡片中的“打开日志位置”，查看 lumi-engine.log 末尾的报错信息。",
        "检查 Windows 安全中心或第三方杀毒软件是否误拦/隔离了安装目录下的 lumi-engine.exe。",
        "确认当前目录磁盘空间充足且未被锁定，关闭托盘中的 Lumi 后重新启动应用。",
      ],
    },
  ],
  macos: [
    {
      id: "mac-camera",
      title: "摄像头无法工作 / 预览黑屏",
      summary: "授予 macOS 相机访问权限并重新启动应用",
      steps: [
        "前往“系统设置 → 隐私与安全性 → 摄像头”，找到并勾选 Lumi。",
        "若权限列表中尚未出现 Lumi，请完全退出（Cmd + Q）后重新打开 Lumi 触发系统授权弹窗。",
        "确认 FaceTime、Photo Booth、Zoom 或 OBS 等软件未独占占用摄像头。",
      ],
    },
    {
      id: "mac-switch",
      title: "测试切屏不生效 / 无法切换目标窗口",
      summary: "检查辅助功能与自动化权限",
      steps: [
        "前往“系统设置 → 隐私与安全性 → 辅助功能”，开启 Lumi；同时检查“自动化”中是否允许控制 System Events。",
        "点击“刷新窗口”重新拉取当前处于前台空间的应用列表，避免选择已退出的软件。",
        "若更新应用后权限失效，可在辅助功能列表中将 Lumi 移除（-）后重新添加并重启。",
      ],
    },
    {
      id: "mac-engine",
      title: "顶部一直提示“正在启动”或引擎异常退出",
      summary: "排查本地模型加载与 Sidecar 日志",
      steps: [
        "首次启动加载本地 ONNX 模型可能需要数秒，请稍候片刻或点击“重新检测”。",
        "若长时间无响应，点击“打开日志位置”查看 lumi-engine.log 并重启 Lumi。",
      ],
    },
  ],
  linux: [
    {
      id: "linux-camera",
      title: "摄像头无法工作 / 无 /dev/video0 权限",
      summary: "确认当前用户已加入 video 设备组",
      steps: [
        "在终端执行：sudo usermod -aG video $USER，然后注销并重新登录以生效。",
        "使用 ls -l /dev/video* 查看设备编号，必要时在上方切换摄像头编号。",
        "确保没有其他程序（如 Cheese、OBS、浏览器）独占打开设备。",
      ],
    },
    {
      id: "linux-switch",
      title: "测试切屏不生效（X11 / Wayland）",
      summary: "确认 X11 wmctrl 或改用 Wayland 推荐方案",
      steps: [
        "X11 会话下请确认已安装 wmctrl（例如 sudo apt install wmctrl）。",
        "Wayland 出于安全策略限制外部应用强行置顶其他窗口，推荐直接使用“L3 内置伪装遮罩”。",
      ],
    },
    {
      id: "linux-engine",
      title: "顶部一直提示“正在启动”或引擎异常退出",
      summary: "排查共享库依赖与运行日志",
      steps: [
        "点击“打开日志位置”查看 ~/.local/share/lumi/lumi-engine.log。",
        "确保系统已安装 libgl1、libglib2.0-0 与 ffmpeg 等基础运行库。",
      ],
    },
  ],
};

function resolveGuidePlatform(platform?: string): GuidePlatform {
  const lower = (platform ?? "").toLowerCase();
  if (lower.includes("win")) return "windows";
  if (lower.includes("mac") || lower.includes("darwin")) return "macos";
  if (lower.includes("linux")) return "linux";
  if (typeof navigator !== "undefined") {
    const ua = navigator.userAgent.toLowerCase();
    if (ua.includes("mac")) return "macos";
    if (ua.includes("linux")) return "linux";
  }
  return "windows";
}

function StatusBadge({
  tone,
  label,
}: {
  tone: "ok" | "warn" | "error" | "info";
  label: string;
}) {
  const cls =
    tone === "ok"
      ? "bg-[var(--status-ok)]/12 text-[var(--status-ok)] border-[var(--status-ok)]/25"
      : tone === "error"
        ? "bg-[var(--status-danger-soft)] text-[var(--status-danger)] border-[var(--status-danger)]/25"
        : tone === "warn"
          ? "bg-[var(--status-warn-soft)] text-[var(--status-warn)] border-[var(--status-warn)]/25"
          : "bg-[var(--prism-recessed)] text-[var(--ink-secondary)] border-[var(--prism-hairline)]";

  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${cls}`}
    >
      {tone === "ok" ? (
        <PrismCheckCircleIcon className="h-3 w-3" />
      ) : tone === "error" ? (
        <PrismCloseCircleIcon className="h-3 w-3" />
      ) : tone === "warn" ? (
        <PrismAlertIcon className="h-3 w-3" />
      ) : (
        <PrismInfoIcon className="h-3 w-3" />
      )}
      {label}
    </span>
  );
}

export function ShieldSettings() {
  const settings = useAppStore((s) => s.settings);
  const engineReady = useAppStore((s) => s.engineReady);
  const connected = useAppStore((s) => s.connected);
  const provider = useAppStore((s) => s.provider);
  const telemetry = useAppStore((s) => s.telemetry);
  const permissions = useAppStore((s) => s.permissions);
  const sidecarStatus = useAppStore((s) => s.sidecarStatus);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const refreshDiagnostics = useAppStore((s) => s.refreshDiagnostics);
  const setDisguiseActive = useAppStore((s) => s.setDisguiseActive);
  const miniHudVisible = useAppStore((s) => s.miniHudVisible);
  const toggleMiniHud = useAppStore((s) => s.toggleMiniHud);
  const activeScenePreset = useAppStore((s) => s.activeScenePreset);
  const customPresets = useAppStore((s) => s.customPresets);
  const pushToast = useAppStore((s) => s.pushToast);

  const [windows, setWindows] = useState<WindowInfo[]>([]);
  const [loadingWin, setLoadingWin] = useState(false);
  const [checkingDiag, setCheckingDiag] = useState(false);
  const [recordingKey, setRecordingKey] = useState(false);
  const [autostart, setAutostart] = useState(false);
  const [saveModeOpen, setSaveModeOpen] = useState(false);
  const [selectedTarget, setSelectedTarget] = useState(settings.target_app);
  const [guidePlatform, setGuidePlatform] = useState<GuidePlatform>(() =>
    resolveGuidePlatform(permissions?.platform),
  );
  const [openGuideId, setOpenGuideId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedTarget(settings.target_app);
  }, [settings.target_app]);

  useEffect(() => {
    if (permissions?.platform && permissions.platform !== "browser") {
      setGuidePlatform(resolveGuidePlatform(permissions.platform));
    }
  }, [permissions?.platform]);

  const refreshWindows = useCallback(async () => {
    setLoadingWin(true);
    try {
      const list = await osApi.listOpenWindows();
      setWindows(list);
    } catch (err) {
      pushToast({
        type: "warning",
        title: "获取窗口列表失败",
        description: err instanceof Error ? err.message : "请检查系统权限",
      });
    } finally {
      setLoadingWin(false);
    }
  }, [pushToast]);

  const handleRecheckDiagnostics = useCallback(async () => {
    setCheckingDiag(true);
    try {
      await Promise.all([refreshDiagnostics(), refreshWindows()]);
      pushToast({
        type: "info",
        title: "已完成权限与设备检测",
      });
    } finally {
      setCheckingDiag(false);
    }
  }, [refreshDiagnostics, refreshWindows, pushToast]);

  useEffect(() => {
    void refreshWindows();
    void refreshDiagnostics();
    void osApi.getAutostartEnabled().then(setAutostart);
  }, [refreshWindows, refreshDiagnostics]);

  useEffect(() => {
    if (!recordingKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
      const parts: string[] = [];
      if (e.metaKey || e.ctrlKey) parts.push("CommandOrControl");
      if (e.altKey) parts.push("Alt");
      if (e.shiftKey) parts.push("Shift");
      const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      parts.push(key);
      const combo = parts.join("+");
      setRecordingKey(false);
      void updateSettings({ resume_shortcut: combo });
      pushToast({
        type: "success",
        title: "全局恢复快捷键已更新",
        description: combo.replace("CommandOrControl", "Cmd/Ctrl"),
      });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingKey, updateSettings, pushToast]);

  const handleSelectTarget = (value: string) => {
    setSelectedTarget(value);
    void updateSettings({ target_app: value });
  };

  const handleTestSwitch = async () => {
    const target = selectedTarget.trim();
    if (!target) {
      pushToast({
        type: "warning",
        title: "请先选择伪装目标软件",
      });
      return;
    }
    try {
      await osApi.executeShieldAction({
        level: "L2",
        targetApp: target,
        muteAudio: false,
        pauseMedia: false,
        l3Mode: settings.l3_mode,
      });
      pushToast({
        type: "success",
        title: "已执行测试切屏",
        description: `目标软件：${target}`,
      });
    } catch (err) {
      pushToast({
        type: "error",
        title: "切屏测试失败",
        description: err instanceof Error ? err.message : "请检查目标应用是否可用",
      });
    }
  };

  const handleOpenLogLocation = async () => {
    const logPath = sidecarStatus?.log_path;
    if (!logPath) {
      pushToast({
        type: "warning",
        title: "暂无引擎日志路径",
        description: "请使用桌面客户端运行后重试",
      });
      return;
    }
    try {
      await osApi.revealInFileManager(logPath);
    } catch (err) {
      pushToast({
        type: "warning",
        title: "打开日志位置失败",
        description: err instanceof Error ? err.message : logPath,
      });
    }
  };

  const handleOpenSettings = async (kind: "camera" | "accessibility" | "taskbar") => {
    try {
      await osApi.openPermissionSettings(kind);
    } catch (err) {
      pushToast({
        type: "warning",
        title: "无法打开系统设置",
        description: err instanceof Error ? err.message : "请手动前往系统设置",
      });
    }
  };

  const handleAutostartChange = async (enabled: boolean) => {
    try {
      const result = await osApi.setAutostartEnabled(enabled);
      setAutostart(result);
    } catch (err) {
      pushToast({
        type: "warning",
        title: "开机自启设置失败",
        description: err instanceof Error ? err.message : "当前环境暂不支持",
      });
    }
  };

  const windowOptions = windows.map((w) => ({
    value: w.app_name,
    label: w.app_name,
    subtitle: w.window_title,
  }));

  const sidecarDown = Boolean(sidecarStatus && !sidecarStatus.running);
  const engineTone: "ok" | "warn" | "error" | "info" = sidecarDown
    ? "error"
    : engineReady && connected
      ? "ok"
      : "warn";
  const engineLabel = sidecarDown
    ? "异常"
    : engineReady && connected
      ? "正常"
      : "启动中";
  const isGpuProvider =
    provider.includes("Dml") || provider.includes("CoreML") || provider.includes("CUDA");
  const providerSummary = isGpuProvider
    ? `GPU 加速 (${provider})`
    : `CPU 模式 (${provider})`;
  const fpsText =
    telemetry && typeof telemetry.fps === "number"
      ? ` · ${telemetry.fps.toFixed(1)} FPS`
      : "";
  const engineDetail = sidecarDown
    ? sidecarStatus?.error ||
      (sidecarStatus?.exit_code !== null && sidecarStatus?.exit_code !== undefined
        ? `视觉引擎已退出（退出码 ${sidecarStatus.exit_code}）`
        : "视觉引擎未运行")
    : engineReady && connected
      ? `本地端口 ${sidecarStatus?.port || "已连接"} · ${providerSummary}${fpsText}`
      : "正在启动本地视觉引擎并加载模型...";

  const cameraGranted = permissions ? permissions.camera_granted : true;
  const cameraAvailable = telemetry?.camera_available ?? false;
  const cameraTone: "ok" | "warn" | "error" | "info" = !cameraGranted
    ? "error"
    : engineReady
      ? cameraAvailable
        ? "ok"
        : "warn"
      : "info";
  const cameraLabel = !cameraGranted
    ? "未授权"
    : engineReady
      ? cameraAvailable
        ? "正常"
        : "不可用"
      : "待检测";
  const cameraDetail = !cameraGranted
    ? permissions?.camera_message || "请先在系统设置中开启相机权限"
    : engineReady
      ? cameraAvailable
        ? `摄像头编号 ${telemetry?.camera_index ?? settings.camera_index}${
            telemetry?.camera_backend ? ` · 后端 ${telemetry.camera_backend}` : ""
          } · ${permissions?.camera_message || "画面读取正常"}`
        : telemetry?.camera_error || "摄像头画面暂不可用，请检查占用或切换编号"
      : permissions?.camera_message || "等待视觉引擎启动后检测摄像头设备";

  const accessGranted = permissions ? permissions.accessibility_granted : true;
  const accessTone: "ok" | "warn" | "error" = accessGranted ? "ok" : "warn";
  const accessLabel = accessGranted ? "就绪" : "未授权";
  const accessDetail = `${
    permissions?.accessibility_message || "已就绪"
  }（当前识别到 ${windows.length} 个可切换窗口）`;

  const activeGuides = TROUBLESHOOTING_GUIDES[guidePlatform];
  const allPresets = [...BUILTIN_SCENE_PRESETS, ...customPresets];
  const matchedPreset = activeScenePreset
    ? allPresets.find((p) => p.id === activeScenePreset) ?? null
    : matchScenePreset(settings, allPresets);

  const isSensitivityModified =
    Math.abs(settings.min_area_ratio - DEFAULT_SENSITIVITY_SETTINGS.min_area_ratio) > 1e-4 ||
    Math.abs(
      settings.peeking_dwell_seconds - DEFAULT_SENSITIVITY_SETTINGS.peeking_dwell_seconds,
    ) > 1e-4 ||
    settings.debounce_frames !== DEFAULT_SENSITIVITY_SETTINGS.debounce_frames ||
    Math.abs(
      settings.similarity_threshold - DEFAULT_SENSITIVITY_SETTINGS.similarity_threshold,
    ) > 1e-4;

  const handleResetSensitivity = async () => {
    await updateSettings({ ...DEFAULT_SENSITIVITY_SETTINGS }, { keepPreset: true });
    pushToast({
      type: "success",
      title: "已恢复默认灵敏度参数",
      description: "检测距离 2.5% · 驻留 0.9s · 缓冲 3 帧 · 严格度 0.363",
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING}
      className="space-y-5"
    >
      <PageHeader
        title="防偷窥与老板键"
        subtitle="配置三级防护策略、伪装模板与离座锁屏"
      />

      {/* Shield Level */}
      <div className="prism-card space-y-4 rounded-[16px] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <PrismShieldIcon className="h-5 w-5 text-[var(--ink-primary)]" />
            <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">防护响应等级</h2>
            <span className="rounded-full border border-[var(--border-crisp)] bg-[var(--prism-surface)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
              {matchedPreset
                ? `当前场景：${matchedPreset.label}`
                : "当前为自定义配置"}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSaveModeOpen(true)}
              className="prism-btn-subtle px-2.5 py-1 text-[11.5px]"
            >
              <PrismPlusIcon className="h-3.5 w-3.5" />
              存为自定义模式
            </button>
            <span className="rounded-full bg-[var(--status-danger-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--status-danger)]">
              黑名单 1 帧直通拦截
            </span>
          </div>
        </div>

        <p className="text-[12px] text-[var(--ink-muted)]">
          {matchedPreset
            ? "主页情景模式是此处策略的快捷组合；手动修改任意选项后将自动转为自定义配置"
            : "可点击右上角“存为自定义模式”固定到主页情景栏，方便一键切换"}
        </p>

        <div>
          <SegmentedControl<ShieldLevel>
            value={settings.shield_level}
            onChange={(v) => void updateSettings({ shield_level: v })}
            options={[
              { value: "L1", label: "L1 光晕雷达" },
              { value: "L2", label: "L2 切屏静音" },
              { value: "L3", label: "L3 伪装 / 锁屏" },
            ]}
          />
        </div>

        {settings.shield_level === "L3" && (
          <div className="prism-surface space-y-3 rounded-[12px] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[13px] font-medium text-[var(--ink-primary)]">L3 执行方式</div>
                <div className="text-[12px] text-[var(--ink-muted)]">
                  弹出全屏仿真工作台或直接锁定系统
                </div>
              </div>
              <div className="flex items-center gap-2.5">
                {settings.l3_mode === "disguise" && (
                  <button
                    type="button"
                    onClick={() => setDisguiseActive(true)}
                    className="prism-btn-subtle px-3 py-1.5 text-xs"
                  >
                    预览遮罩
                  </button>
                )}
                <SegmentedControl<L3Mode>
                  size="sm"
                  value={settings.l3_mode}
                  onChange={(v) => void updateSettings({ l3_mode: v })}
                  options={[
                    { value: "disguise", label: "伪装遮罩" },
                    { value: "lock", label: "系统锁屏" },
                  ]}
                />
              </div>
            </div>

            {settings.l3_mode === "disguise" && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-crisp)] pt-3">
                <div>
                  <div className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                    伪装工作台模板
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-muted)]">
                    按 Cmd/Ctrl + Shift + R 一键恢复
                  </div>
                </div>
                <SegmentedControl<DisguiseTemplate>
                  size="sm"
                  value={settings.disguise_template}
                  onChange={(v) => void updateSettings({ disguise_template: v })}
                  options={[
                    { value: "vscode", label: "VS Code 代码" },
                    { value: "terminal", label: "终端编译动画" },
                  ]}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Target Window Selector */}
      <div className="prism-card space-y-4 rounded-[16px] p-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">伪装目标软件</h2>
            <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
              实时读取系统已打开窗口列表，触发 L2 时自动置顶切换
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshWindows()}
            className="prism-btn-subtle px-3 py-1.5 text-xs"
          >
            <PrismRefreshIcon className={`h-3.5 w-3.5 ${loadingWin ? "animate-spin" : ""}`} />
            刷新窗口
          </button>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex-1">
            <AppleSelect
              options={windowOptions}
              value={selectedTarget}
              onChange={handleSelectTarget}
              placeholder="选择要置顶的工作软件"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleTestSwitch()}
            className="prism-btn-primary shrink-0 px-4 py-2 text-[12.5px]"
          >
            <PrismSwitchAppIcon className="h-4 w-4" />
            测试切屏
          </button>
        </div>
      </div>

      {/* Permissions Check & Troubleshooting */}
      <div className="prism-card space-y-4 rounded-[16px] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
              权限检查与故障排查
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
              实时检测系统权限、视觉引擎与摄像头状态，并提供对应平台的解决方法
            </p>
          </div>
          <button
            type="button"
            disabled={checkingDiag}
            onClick={() => void handleRecheckDiagnostics()}
            className="prism-btn-subtle px-3 py-1.5 text-xs"
          >
            <PrismRefreshIcon className={`h-3.5 w-3.5 ${checkingDiag ? "animate-spin" : ""}`} />
            重新检测
          </button>
        </div>

        <div className="divide-y divide-[var(--prism-hairline)] overflow-hidden rounded-[12px] border border-[var(--prism-hairline)] bg-[var(--prism-recessed)]/60">
          {/* Engine Sidecar Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium text-[var(--ink-primary)]">
                  视觉引擎（Sidecar）
                </span>
                <StatusBadge tone={engineTone} label={engineLabel} />
              </div>
              <div className="font-mono-prism text-xs tabular-nums text-[var(--ink-muted)]">
                {engineDetail}
              </div>
            </div>
            {sidecarStatus?.log_path && (
              <button
                type="button"
                onClick={() => void handleOpenLogLocation()}
                className="prism-btn-subtle shrink-0 px-3 py-1.5 text-xs"
              >
                <PrismFolderIcon className="h-3.5 w-3.5" />
                打开日志位置
              </button>
            )}
          </div>

          {/* Camera Permission & Device Row */}
          <div className="space-y-3 px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-[var(--ink-primary)]">
                    摄像头权限与设备
                  </span>
                  <StatusBadge tone={cameraTone} label={cameraLabel} />
                </div>
                <div className="text-xs text-[var(--ink-muted)]">{cameraDetail}</div>
              </div>
              <button
                type="button"
                onClick={() => void handleOpenSettings("camera")}
                className="prism-btn-subtle shrink-0 px-3 py-1.5 text-xs"
              >
                打开系统相机设置
              </button>
            </div>

            <div className="flex flex-col gap-2 rounded-[10px] border border-[var(--prism-hairline)] bg-[var(--prism-card)]/70 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs text-[var(--ink-secondary)]">
                摄像头编号（若内置镜头无画面或存在多个摄像头，请切换测试）
              </div>
              <div className="w-full sm:w-64">
                <AppleSelect
                  options={CAMERA_INDEX_OPTIONS}
                  value={String(settings.camera_index)}
                  onChange={(v) => void updateSettings({ camera_index: Number(v) })}
                  placeholder="选择摄像头编号"
                />
              </div>
            </div>
          </div>

          {/* Window Switch & OS Control Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium text-[var(--ink-primary)]">
                  窗口切换与系统控制
                </span>
                <StatusBadge tone={accessTone} label={accessLabel} />
              </div>
              <div className="text-xs text-[var(--ink-muted)] tabular-nums">{accessDetail}</div>
            </div>
            <button
              type="button"
              onClick={() => void handleOpenSettings("accessibility")}
              className="prism-btn-subtle shrink-0 px-3 py-1.5 text-xs"
            >
              {permissions?.platform === "macos" ? "打开辅助功能设置" : "打开系统隐私设置"}
            </button>
          </div>

          {/* Windows Taskbar Tray Pinning Row */}
          {permissions?.platform === "windows" && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                  任务栏托盘常驻显示
                </div>
                <div className="text-xs text-[var(--ink-muted)]">
                  Windows 11 默认将新托盘图标收进“^”菜单。可将其直接拖到右下角任务栏，或在“其他系统托盘图标”中开启 Lumi。
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleOpenSettings("taskbar")}
                className="prism-btn-subtle shrink-0 px-3 py-1.5 text-xs"
              >
                打开任务栏托盘设置
              </button>
            </div>
          )}
        </div>

        {/* Platform Troubleshooting Guides */}
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-[var(--ink-primary)]">
              常见故障与解决方法
            </h3>
            <SegmentedControl<GuidePlatform>
              size="sm"
              value={guidePlatform}
              onChange={(v) => {
                setGuidePlatform(v);
                setOpenGuideId(null);
              }}
              options={[
                { value: "windows", label: "Windows" },
                { value: "macos", label: "macOS" },
                { value: "linux", label: "Linux" },
              ]}
            />
          </div>

          <div className="space-y-2">
            {activeGuides.map((item) => {
              const expanded = openGuideId === item.id;
              return (
                <div
                  key={item.id}
                  className="overflow-hidden rounded-[12px] border border-[var(--prism-hairline)] bg-[var(--prism-recessed)]/45"
                >
                  <button
                    type="button"
                    onClick={() => setOpenGuideId(expanded ? null : item.id)}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--prism-hover)]"
                  >
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                        {item.title}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                        {item.summary}
                      </div>
                    </div>
                    {expanded ? (
                      <PrismChevronUpIcon className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" />
                    ) : (
                      <PrismChevronDownIcon className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" />
                    )}
                  </button>
                  <AnimatePresence initial={false}>
                    {expanded && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.18 }}
                        className="overflow-hidden"
                      >
                        <ol className="list-decimal space-y-1.5 border-t border-[var(--prism-hairline)] px-8 py-3 text-xs leading-relaxed text-[var(--ink-secondary)]">
                          {item.steps.map((step, idx) => (
                            <li key={idx}>{step}</li>
                          ))}
                        </ol>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Behavior Toggles */}
      <div className="prism-card divide-y divide-[var(--prism-hairline)] rounded-[16px] px-6">
        <div className="flex items-center justify-between gap-4 py-4">
          <div>
            <div className="text-[13px] font-medium text-[var(--ink-primary)]">
              前景机主在座防误报（低头 / 露半脸豁免）
            </div>
            <div className="text-xs text-[var(--ink-muted)]">
              只要只有你 1 人在屏幕前，低头看手机或只露半个头都不会误判为偷窥
            </div>
          </div>
          <AppleSwitch
            checked={settings.owner_seat_guard}
            onChange={(v) => void updateSettings({ owner_seat_guard: v })}
          />
        </div>

        <div className="flex items-center justify-between gap-4 py-4">
          <div>
            <div className="text-[13px] font-medium text-[var(--ink-primary)]">
              忽略背影与邻座静止身影（自习室防误报）
            </div>
            <div className="text-xs text-[var(--ink-muted)]">
              未检测到面向屏幕的人脸时，自动忽略后脑勺与周边固定工位；对方转头看屏或背后靠近时仍会立即拦截
            </div>
          </div>
          <AppleSwitch
            checked={settings.ignore_back_of_head}
            onChange={(v) => void updateSettings({ ignore_back_of_head: v })}
          />
        </div>

        <div className="space-y-3 py-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                预览画面头顶姓名牌
              </div>
              <div className="text-xs text-[var(--ink-muted)]">
                根据白名单与黑名单身份，在识别到的人脸头顶悬浮显示姓名与角色标签
              </div>
            </div>
            <AppleSwitch
              checked={settings.show_name_tags}
              onChange={(v) => void updateSettings({ show_name_tags: v })}
            />
          </div>

          {settings.show_name_tags && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[11px] border border-[var(--border-crisp)] bg-[var(--prism-recessed)]/65 px-3.5 py-2.5">
              <div className="text-[12.5px] font-medium text-[var(--ink-secondary)]">
                显示对象范围
              </div>
              <SegmentedControl<NameTagScope>
                size="sm"
                value={settings.name_tag_scope}
                onChange={(v) => void updateSettings({ name_tag_scope: v })}
                options={[
                  { value: "all", label: "全部人员" },
                  { value: "listed", label: "白/黑名单" },
                  { value: "whitelist", label: "仅白名单" },
                  { value: "blacklist", label: "仅黑名单" },
                ]}
              />
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-4 py-4">
          <div>
            <div className="text-[13px] font-medium text-[var(--ink-primary)]">自动静音系统音量</div>
            <div className="text-xs text-[var(--ink-muted)]">触发 L2/L3 时立即静音输出设备</div>
          </div>
          <AppleSwitch
            checked={settings.mute_audio}
            onChange={(v) => void updateSettings({ mute_audio: v })}
          />
        </div>

        <div className="flex items-center justify-between gap-4 py-4">
          <div>
            <div className="text-[13px] font-medium text-[var(--ink-primary)]">自动暂停媒体播放</div>
            <div className="text-xs text-[var(--ink-muted)]">向正在播放的音乐/视频应用发送暂停指令</div>
          </div>
          <AppleSwitch
            checked={settings.pause_media}
            onChange={(v) => void updateSettings({ pause_media: v })}
          />
        </div>

        <div className="flex items-center justify-between gap-4 py-4">
          <div>
            <div className="text-[13px] font-medium text-[var(--ink-primary)]">
              启用防“回马枪”手动恢复
            </div>
            <div className="text-xs text-[var(--ink-muted)]">
              陌生人离开后绝不自动切回原窗口，仅将托盘变绿并等待快捷键恢复
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setRecordingKey((v) => !v)}
              className={`prism-kbd px-3 py-1.5 text-[11px] font-medium ${
                recordingKey ? "border-[var(--prism-accent)] text-[var(--prism-accent)]" : ""
              }`}
            >
              {recordingKey
                ? "请按下组合键..."
                : settings.resume_shortcut.replace("CommandOrControl", "Cmd/Ctrl")}
            </button>
            <AppleSwitch
              checked={settings.anti_comeback}
              onChange={(v) => void updateSettings({ anti_comeback: v })}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 py-4">
          <div>
            <div className="text-[13px] font-medium text-[var(--ink-primary)]">
              硬件加速
            </div>
            <div className="text-xs text-[var(--ink-muted)]">
              开启显卡加速，让画面监测更流畅、更省电
            </div>
          </div>
          <AppleSwitch
            checked={settings.gpu_acceleration}
            onChange={(v) => void updateSettings({ gpu_acceleration: v })}
          />
        </div>

        <div className="flex items-center justify-between gap-4 py-4">
          <div>
            <div className="text-[13px] font-medium text-[var(--ink-primary)]">
              离座 15 秒自动锁屏
            </div>
            <div className="text-xs text-[var(--ink-muted)]">
              画面连续 15 秒无人时自动锁定屏幕保护隐私
            </div>
          </div>
          <AppleSwitch
            checked={settings.away_auto_lock}
            onChange={(v) => void updateSettings({ away_auto_lock: v })}
          />
        </div>

        <div className="flex items-center justify-between gap-4 py-4">
          <div>
            <div className="text-[13px] font-medium text-[var(--ink-primary)]">
              桌面灵动小胶囊
            </div>
            <div className="text-xs text-[var(--ink-muted)]">
              收起主窗口后置顶显示状态与在镜人数，双击快速显隐
            </div>
          </div>
          <AppleSwitch
            checked={miniHudVisible}
            onChange={(v) => void toggleMiniHud(v)}
          />
        </div>

        <div className="flex items-center justify-between gap-4 py-4">
          <div>
            <div className="text-[13px] font-medium text-[var(--ink-primary)]">开机自动启动</div>
            <div className="text-xs text-[var(--ink-muted)]">系统登录后自动常驻托盘低功耗值守</div>
          </div>
          <AppleSwitch checked={autostart} onChange={(v) => void handleAutostartChange(v)} />
        </div>
      </div>

      {/* Sliders */}
      <div className="prism-card space-y-5 rounded-[16px] p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
              灵敏度与防误触阈值
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--ink-muted)]">
              微调识别与防误报参数，随时可一键恢复出厂推荐值
            </p>
          </div>
          <button
            type="button"
            disabled={!isSensitivityModified}
            onClick={() => void handleResetSensitivity()}
            className="prism-btn-subtle px-3 py-1.5 text-xs"
          >
            <PrismRotateIcon className="h-3.5 w-3.5" />
            恢复默认
          </button>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between text-[13px]">
            <span className="text-[var(--ink-primary)]">防偷窥检测距离</span>
            <span className="text-xs font-medium tabular-nums text-[var(--ink-secondary)]">
              {(settings.min_area_ratio * 100).toFixed(1)}%
              {Math.abs(settings.min_area_ratio - DEFAULT_SENSITIVITY_SETTINGS.min_area_ratio) >
                1e-4 && (
                <span className="ml-2 text-[11px] font-normal text-[var(--ink-muted)]">
                  默认 2.5%
                </span>
              )}
            </span>
          </div>
          <input
            type="range"
            min={0.01}
            max={0.15}
            step={0.005}
            value={settings.min_area_ratio}
            onChange={(e) => void updateSettings({ min_area_ratio: Number(e.target.value) })}
            className="prism-slider w-full"
          />
          <div className="mt-1.5 flex justify-between text-[11px] text-[var(--ink-muted)]">
            <span>更灵敏（远距离也触发）</span>
            <span>仅近距离贴脸触发</span>
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between text-[13px]">
            <span className="text-[var(--ink-primary)]">偷窥驻留确认时间（防路过误报）</span>
            <span className="text-xs font-medium tabular-nums text-[var(--ink-secondary)]">
              {settings.peeking_dwell_seconds.toFixed(1)} s
              {Math.abs(
                settings.peeking_dwell_seconds -
                  DEFAULT_SENSITIVITY_SETTINGS.peeking_dwell_seconds,
              ) > 1e-4 && (
                <span className="ml-2 text-[11px] font-normal text-[var(--ink-muted)]">
                  默认 0.9 s
                </span>
              )}
            </span>
          </div>
          <input
            type="range"
            min={0.3}
            max={3.0}
            step={0.1}
            value={settings.peeking_dwell_seconds}
            onChange={(e) => void updateSettings({ peeking_dwell_seconds: Number(e.target.value) })}
            className="prism-slider w-full"
          />
          <div className="mt-1.5 flex justify-between text-[11px] text-[var(--ink-muted)]">
            <span>极敏（0.3s）</span>
            <span>快速经过的同事或路人会自动忽略（推荐 0.9 秒）</span>
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between text-[13px]">
            <span className="text-[var(--ink-primary)]">防误触缓冲</span>
            <span className="text-xs font-medium tabular-nums text-[var(--ink-secondary)]">
              {settings.debounce_frames} 帧
              {settings.debounce_frames !== DEFAULT_SENSITIVITY_SETTINGS.debounce_frames && (
                <span className="ml-2 text-[11px] font-normal text-[var(--ink-muted)]">
                  默认 3 帧
                </span>
              )}
            </span>
          </div>
          <input
            type="range"
            min={1}
            max={10}
            step={1}
            value={settings.debounce_frames}
            onChange={(e) => void updateSettings({ debounce_frames: Number(e.target.value) })}
            className="prism-slider w-full"
          />
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between text-[13px]">
            <span className="text-[var(--ink-primary)]">人脸识别严格度</span>
            <span className="text-xs font-medium tabular-nums text-[var(--ink-secondary)]">
              {settings.similarity_threshold.toFixed(3)}
              {Math.abs(
                settings.similarity_threshold -
                  DEFAULT_SENSITIVITY_SETTINGS.similarity_threshold,
              ) > 1e-4 && (
                <span className="ml-2 text-[11px] font-normal text-[var(--ink-muted)]">
                  默认 0.363
                </span>
              )}
            </span>
          </div>
          <input
            type="range"
            min={0.25}
            max={0.65}
            step={0.005}
            value={settings.similarity_threshold}
            onChange={(e) => void updateSettings({ similarity_threshold: Number(e.target.value) })}
            className="prism-slider w-full"
          />
          <div className="mt-1.5 flex justify-between text-[11px] text-[var(--ink-muted)]">
            <span>更宽松（减少误认熟人）</span>
            <span>更严格</span>
          </div>
        </div>
      </div>

      <CustomPresetModal
        open={saveModeOpen}
        editingPreset={null}
        initialFromCurrent
        onClose={() => setSaveModeOpen(false)}
      />
    </motion.div>
  );
}
