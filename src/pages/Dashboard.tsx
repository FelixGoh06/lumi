import { motion } from "framer-motion";
import { useState } from "react";
import { AppleSwitch } from "../components/AppleSwitch";
import {
  PrismAlertIcon,
  PrismBotFace,
  PrismChevronDownIcon,
  PrismChevronUpIcon,
  PrismEyeIcon,
  PrismEyeOffIcon,
  PrismIdentitiesIcon,
  PrismShieldIcon,
  PrismSparkIcon,
  PrismStudioIcon,
} from "../components/PrismIcons";
import { engineApi, getEngineBaseUrl, osApi } from "../services/api";
import { useAppStore } from "../stores/useAppStore";

const SPRING = { type: "spring" as const, stiffness: 400, damping: 32 };

export function Dashboard() {
  const settings = useAppStore((s) => s.settings);
  const stats = useAppStore((s) => s.stats);
  const telemetry = useAppStore((s) => s.telemetry);
  const permissions = useAppStore((s) => s.permissions);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const pushToast = useAppStore((s) => s.pushToast);
  const [previewExpanded, setPreviewExpanded] = useState(true);
  const [vcamBusy, setVcamBusy] = useState(false);

  const handleToggleVirtualCam = async (enabled: boolean) => {
    setVcamBusy(true);
    try {
      const res = await engineApi.toggleVirtualCam({
        enabled,
        blur_style: settings.blur_style,
        blur_strength: settings.blur_strength,
        bbox_expand_ratio: settings.bbox_expand_ratio,
      });
      await updateSettings({ virtual_cam_enabled: res.enabled });
      if (!res.ok) {
        pushToast({
          type: "warning",
          title: "虚拟摄像头不可用",
          description: res.install_guide ?? res.message,
        });
      } else {
        pushToast({
          type: "success",
          title: enabled ? "虚拟摄像头已开启" : "虚拟摄像头已停止",
          description: res.message,
        });
      }
    } catch (err) {
      pushToast({
        type: "error",
        title: "操作失败",
        description: err instanceof Error ? err.message : "请检查视觉引擎状态",
      });
    } finally {
      setVcamBusy(false);
    }
  };

  const streamSrc = `${getEngineBaseUrl()}/api/stream?mode=${
    settings.virtual_cam_enabled ? "studio" : "shield"
  }`;

  const needsPermissionBanner =
    permissions &&
    permissions.platform === "macos" &&
    (!permissions.accessibility_granted || !permissions.camera_granted);

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING}
      className="space-y-5"
    >
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-[var(--ink-primary)]">
          守护总览
        </h1>
        <p className="mt-1 text-[13px] text-[var(--ink-muted)]">
          全程本地离线检测，画面与隐私数据绝不上传云端
        </p>
      </div>

      {needsPermissionBanner && (
        <div className="prism-card flex flex-wrap items-center justify-between gap-3 rounded-[16px] border-[var(--status-warn)]/35 bg-[var(--status-warn-soft)] p-4">
          <div className="flex items-center gap-3">
            <PrismAlertIcon className="h-5 w-5 shrink-0 text-[var(--status-warn)]" />
            <div>
              <div className="text-[13px] font-semibold text-[var(--ink-primary)]">
                需要系统权限以启用完整防偷窥功能
              </div>
              <div className="text-xs text-[var(--ink-muted)]">
                {!permissions.camera_granted ? "请授权摄像头权限；" : ""}
                {!permissions.accessibility_granted ? "请授权辅助功能以支持自动切屏置顶。" : ""}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!permissions.camera_granted && (
              <button
                type="button"
                onClick={() => void osApi.openPermissionSettings("camera")}
                className="prism-btn-subtle px-3 py-1.5 text-xs"
              >
                打开相机设置
              </button>
            )}
            {!permissions.accessibility_granted && (
              <button
                type="button"
                onClick={() => void osApi.openPermissionSettings("accessibility")}
                className="prism-btn-primary px-3 py-1.5 text-xs"
              >
                打开辅助功能
              </button>
            )}
          </div>
        </div>
      )}

      {/* Dual Hero Switches */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="prism-card flex flex-col justify-between rounded-[16px] p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div
                className={`flex h-11 w-11 items-center justify-center rounded-[12px] border transition-colors ${
                  settings.shield_enabled
                    ? "border-[var(--prism-hairline-strong)] bg-[var(--seg-active-bg)] text-[var(--ink-primary)]"
                    : "border-[var(--prism-hairline)] bg-[var(--prism-recessed)] text-[var(--ink-muted)]"
                }`}
              >
                <PrismShieldIcon className="h-[22px] w-[22px]" />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                  防偷窥护盾总开关
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                  当前策略：
                  {settings.shield_level === "L1"
                    ? "边缘提醒"
                    : settings.shield_level === "L2"
                      ? "智能切屏"
                      : "伪装锁屏"}
                </p>
              </div>
            </div>
            <AppleSwitch
              checked={settings.shield_enabled}
              onChange={(v) => void updateSettings({ shield_enabled: v })}
              ariaLabel="防偷窥护盾总开关"
            />
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-[var(--prism-hairline)] pt-3 text-xs text-[var(--ink-muted)]">
            <span>
              状态：
              <strong className="ml-1 font-medium text-[var(--ink-secondary)]">
                {telemetry?.mode === "active" ? "实时监测中" : "低功耗待机"}
              </strong>
            </span>
            <span className="font-mono-prism tabular-nums">
              {telemetry?.detected_faces.length ?? 0} 人在镜
            </span>
          </div>
        </div>

        <div className="prism-card flex flex-col justify-between rounded-[16px] p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div
                className={`flex h-11 w-11 items-center justify-center rounded-[12px] border transition-colors ${
                  settings.virtual_cam_enabled
                    ? "border-[var(--prism-hairline-strong)] bg-[var(--seg-active-bg)] text-[var(--ink-primary)]"
                    : "border-[var(--prism-hairline)] bg-[var(--prism-recessed)] text-[var(--ink-muted)]"
                }`}
              >
                <PrismStudioIcon className="h-[22px] w-[22px]" />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                  虚拟摄像头脱敏
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                  熟人高清原画，路人自动实时打码直出
                </p>
              </div>
            </div>
            <AppleSwitch
              checked={settings.virtual_cam_enabled}
              disabled={vcamBusy}
              onChange={(v) => void handleToggleVirtualCam(v)}
              ariaLabel="虚拟摄像头脱敏开关"
            />
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-[var(--prism-hairline)] pt-3 text-xs text-[var(--ink-muted)]">
            <span>
              样式：
              <strong className="ml-1 font-medium text-[var(--ink-secondary)]">
                {settings.blur_style === "gaussian"
                  ? "高斯模糊"
                  : settings.blur_style === "pixelate"
                    ? "像素马赛克"
                    : "趣味贴纸"}
              </strong>
            </span>
            <span className="font-mono-prism truncate text-[11px]">
              {telemetry?.virtual_cam_device || "OBS Virtual Camera"}
            </span>
          </div>
        </div>
      </div>

      {/* Collapsible Live Preview Card */}
      <div className="prism-card rounded-[16px]">
        <div className="flex items-center justify-between px-5 py-3.5">
          <button
            type="button"
            onClick={() => setPreviewExpanded((v) => !v)}
            className="flex cursor-pointer items-center gap-2 text-[14px] font-semibold text-[var(--ink-primary)]"
          >
            {previewExpanded ? (
              <PrismChevronUpIcon className="h-4 w-4 text-[var(--ink-muted)]" />
            ) : (
              <PrismChevronDownIcon className="h-4 w-4 text-[var(--ink-muted)]" />
            )}
            实时监控预览
          </button>

          <button
            type="button"
            onClick={() =>
              void updateSettings({ stealth_preview: !settings.stealth_preview })
            }
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              settings.stealth_preview
                ? "border-[var(--prism-hairline-strong)] bg-[var(--seg-active-bg)] text-[var(--ink-primary)]"
                : "border-[var(--prism-hairline)] bg-[var(--rail-active-bg)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            }`}
          >
            {settings.stealth_preview ? (
              <>
                <PrismEyeOffIcon className="h-3.5 w-3.5" />
                隐蔽模式已开启
              </>
            ) : (
              <>
                <PrismEyeIcon className="h-3.5 w-3.5" />
                隐藏画面（隐蔽模式）
              </>
            )}
          </button>
        </div>

        {previewExpanded && (
          <div className="border-t border-[var(--prism-hairline)] bg-[var(--prism-recessed)] p-3">
            {settings.stealth_preview ? (
              <div className="flex h-64 flex-col items-center justify-center gap-2.5 rounded-[12px] border border-[var(--prism-hairline)] bg-[var(--prism-card)]">
                <PrismBotFace state="sleep" className="h-14 w-14 opacity-95" />
                <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                  隐蔽模式运行中
                </div>
                <div className="text-xs text-[var(--ink-muted)]">
                  Lumi 正在幕后低功耗值守，前台不显示监控画面
                </div>
              </div>
            ) : (
              <div className="relative flex h-64 items-center justify-center overflow-hidden rounded-[12px] border border-[var(--prism-hairline)] bg-[#09090b]">
                <img
                  src={streamSrc}
                  alt="Lumi live preview"
                  className="h-full w-full object-contain"
                />
                {telemetry?.camera_error && (
                  <div className="absolute bottom-3 rounded-full border border-white/10 bg-black/75 px-3 py-1 text-[11px] text-white/85 backdrop-blur">
                    {telemetry.camera_error}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom 3 Metric Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="prism-card rounded-[16px] p-5">
          <div className="flex items-center justify-between text-[var(--ink-muted)]">
            <span className="text-xs font-medium">今日拦截偷窥次数</span>
            <PrismAlertIcon className="h-4 w-4 text-[var(--status-danger)]" />
          </div>
          <div className="font-mono-prism mt-2.5 text-3xl font-semibold tracking-tight tabular-nums text-[var(--ink-primary)]">
            {stats.today_blocked}
          </div>
          <div className="mt-1 text-[11px] text-[var(--ink-muted)]">仅保存在本机</div>
        </div>

        <div className="prism-card rounded-[16px] p-5">
          <div className="flex items-center justify-between text-[var(--ink-muted)]">
            <span className="text-xs font-medium">累计脱敏路人人次</span>
            <PrismSparkIcon className="h-4 w-4 text-[var(--prism-accent)]" />
          </div>
          <div className="font-mono-prism mt-2.5 text-3xl font-semibold tracking-tight tabular-nums text-[var(--ink-primary)]">
            {stats.total_masked_people}
          </div>
          <div className="mt-1 text-[11px] text-[var(--ink-muted)]">虚拟摄像头与视频处理</div>
        </div>

        <div className="prism-card rounded-[16px] p-5">
          <div className="flex items-center justify-between text-[var(--ink-muted)]">
            <span className="text-xs font-medium">已录入身份总数</span>
            <PrismIdentitiesIcon className="h-4 w-4 text-[var(--status-ok)]" />
          </div>
          <div className="font-mono-prism mt-2.5 text-3xl font-semibold tracking-tight tabular-nums text-[var(--ink-primary)]">
            {stats.total_identities}
          </div>
          <div className="mt-1 text-[11px] tabular-nums text-[var(--ink-muted)]">
            当前启用 {stats.enabled_identities} 人
          </div>
        </div>
      </div>
    </motion.div>
  );
}
