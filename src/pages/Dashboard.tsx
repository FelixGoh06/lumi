import { motion } from "framer-motion";
import { useState } from "react";
import { AppleSwitch } from "../components/AppleSwitch";
import { CameraStage } from "../components/CameraStage";
import { CustomPresetModal, PRESET_ICON_MAP } from "../components/CustomPresetModal";
import { PageHeader } from "../components/PageHeader";
import {
  PrismAlertIcon,
  PrismChevronDownIcon,
  PrismChevronUpIcon,
  PrismEditIcon,
  PrismEyeIcon,
  PrismEyeOffIcon,
  PrismIdentitiesIcon,
  PrismPlusIcon,
  PrismShieldIcon,
  PrismSparkIcon,
  PrismStudioIcon,
  PrismUserCheckIcon,
} from "../components/PrismIcons";
import { engineApi, getEngineBaseUrl, osApi } from "../services/api";
import {
  BUILTIN_SCENE_PRESETS,
  matchScenePreset,
  useAppStore,
} from "../stores/useAppStore";
import type { NameTagScope, ScenePreset } from "../types";

const NAME_TAG_SCOPE_OPTIONS: { value: NameTagScope; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "listed", label: "白/黑名单" },
  { value: "whitelist", label: "仅白名单" },
  { value: "blacklist", label: "仅黑名单" },
];

const SPRING = { type: "spring" as const, stiffness: 400, damping: 32 };

export function Dashboard() {
  const settings = useAppStore((s) => s.settings);
  const stats = useAppStore((s) => s.stats);
  const telemetry = useAppStore((s) => s.telemetry);
  const engineReady = useAppStore((s) => s.engineReady);
  const permissions = useAppStore((s) => s.permissions);
  const sidecarStatus = useAppStore((s) => s.sidecarStatus);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const activeScenePreset = useAppStore((s) => s.activeScenePreset);
  const customPresets = useAppStore((s) => s.customPresets);
  const applyScenePreset = useAppStore((s) => s.applyScenePreset);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const refreshStatus = useAppStore((s) => s.refreshStatus);
  const pushToast = useAppStore((s) => s.pushToast);

  const [previewExpanded, setPreviewExpanded] = useState(true);
  const [vcamBusy, setVcamBusy] = useState(false);
  const [presetBusy, setPresetBusy] = useState<string | null>(null);
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [editingPreset, setEditingPreset] = useState<ScenePreset | null>(null);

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

  const handleApplyPreset = async (preset: ScenePreset) => {
    setPresetBusy(preset.id);
    try {
      await applyScenePreset(preset);
    } finally {
      setPresetBusy(null);
    }
  };

  const pinnedCustomPresets = customPresets.filter((p) => p.pinnedToHome);
  const allPresets = [...BUILTIN_SCENE_PRESETS, ...customPresets];
  const visiblePresets = [...BUILTIN_SCENE_PRESETS, ...pinnedCustomPresets];

  const resolvedPreset = activeScenePreset
    ? allPresets.find((p) => p.id === activeScenePreset) ?? null
    : matchScenePreset(settings, allPresets);
  const activePresetId = resolvedPreset?.id ?? null;

  const streamSrc = `${getEngineBaseUrl()}/api/stream?mode=${
    settings.virtual_cam_enabled || activePresetId === "meeting" ? "studio" : "shield"
  }`;

  const sidecarDown = Boolean(sidecarStatus && !sidecarStatus.running);
  const cameraPermDenied = Boolean(permissions && !permissions.camera_granted);
  const accessPermDenied = Boolean(permissions && !permissions.accessibility_granted);
  const cameraUnavailable = Boolean(engineReady && telemetry && !telemetry.camera_available);
  const needsPermissionBanner =
    sidecarDown || cameraPermDenied || accessPermDenied || cameraUnavailable;

  const bannerTitle = sidecarDown
    ? "视觉引擎启动异常"
    : cameraPermDenied || accessPermDenied
      ? "需要系统权限以启用完整功能"
      : "摄像头暂不可用";

  const bannerMessages: string[] = [];
  if (sidecarDown && sidecarStatus?.error) {
    bannerMessages.push(sidecarStatus.error);
  }
  if (cameraPermDenied && permissions?.camera_message) {
    bannerMessages.push(permissions.camera_message);
  } else if (cameraUnavailable && telemetry?.camera_error) {
    bannerMessages.push(telemetry.camera_error);
  }
  if (accessPermDenied && permissions?.accessibility_message) {
    bannerMessages.push(permissions.accessibility_message);
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING}
      className="space-y-5"
    >
      <PageHeader
        title="守护总览"
        subtitle="全程本地离线监测，画面与隐私数据仅存本机"
      />

      {/* Scene Mode Quick-Apply Bar (Built-in + Pinned DIY Custom Modes) */}
      <div className="flex flex-wrap items-center gap-2">
        {visiblePresets.map((preset) => {
          const Icon = PRESET_ICON_MAP[preset.icon] ?? PrismSparkIcon;
          const active = activePresetId === preset.id;
          const busy = presetBusy === preset.id;
          return (
            <div
              key={preset.id}
              className={`group inline-flex items-center rounded-full border transition-colors ${
                active
                  ? "border-[var(--prism-accent)] bg-[var(--prism-accent-soft)] text-[var(--ink-primary)]"
                  : "border-[var(--border-crisp)] bg-[var(--prism-card)] text-[var(--ink-secondary)] hover:bg-[var(--prism-card-hover)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleApplyPreset(preset)}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-full py-1.5 text-[12.5px] font-medium disabled:opacity-60 ${
                  preset.builtin ? "px-3.5" : "pr-1.5 pl-3.5"
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${
                    active ? "text-[var(--prism-accent)]" : "text-[var(--ink-muted)]"
                  }`}
                />
                <span>{preset.label}</span>
                <span className="text-[11px] font-normal text-[var(--ink-muted)]">
                  {preset.desc}
                </span>
              </button>
              {!preset.builtin && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingPreset(preset);
                    setPresetModalOpen(true);
                  }}
                  title={`编辑「${preset.label}」`}
                  aria-label={`编辑 ${preset.label}`}
                  className="mr-1.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-[var(--ink-muted)] opacity-65 transition-opacity hover:bg-[var(--prism-hover)] hover:text-[var(--ink-primary)] group-hover:opacity-100"
                >
                  <PrismEditIcon className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}

        {!activePresetId && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-[var(--prism-hairline-strong)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--ink-muted)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--prism-accent)]" />
            自定义配置
          </span>
        )}

        <button
          type="button"
          onClick={() => {
            setEditingPreset(null);
            setPresetModalOpen(true);
          }}
          className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-dashed border-[var(--prism-hairline-strong)] bg-transparent px-3 py-1.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors hover:border-[var(--prism-accent)] hover:bg-[var(--prism-accent-soft)] hover:text-[var(--ink-primary)]"
        >
          <PrismPlusIcon className="h-3.5 w-3.5" />
          自定义
        </button>
      </div>

      {needsPermissionBanner && (
        <div
          className={`prism-card flex flex-wrap items-center justify-between gap-3 rounded-[16px] p-4 ${
            sidecarDown
              ? "border-[var(--status-danger)]/35 bg-[var(--status-danger-soft)]"
              : "border-[var(--status-warn)]/35 bg-[var(--status-warn-soft)]"
          }`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <PrismAlertIcon
              className={`h-5 w-5 shrink-0 ${
                sidecarDown ? "text-[var(--status-danger)]" : "text-[var(--status-warn)]"
              }`}
            />
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-[var(--ink-primary)]">
                {bannerTitle}
              </div>
              <div className="text-[12px] text-[var(--ink-muted)]">
                {bannerMessages.join(" ")}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(cameraPermDenied || cameraUnavailable) && (
              <button
                type="button"
                onClick={() => void osApi.openPermissionSettings("camera")}
                className="prism-btn-subtle px-3 py-1.5 text-xs"
              >
                打开相机设置
              </button>
            )}
            {accessPermDenied && (
              <button
                type="button"
                onClick={() => void osApi.openPermissionSettings("accessibility")}
                className="prism-btn-subtle px-3 py-1.5 text-xs"
              >
                {permissions?.platform === "macos" ? "打开辅助功能" : "打开隐私设置"}
              </button>
            )}
            <button
              type="button"
              onClick={() => setActivePage("shield")}
              className="prism-btn-primary px-3 py-1.5 text-xs"
            >
              查看排查
            </button>
          </div>
        </div>
      )}

      {/* Dual Hero Switches */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="prism-card flex flex-col justify-between rounded-[16px] p-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] border transition-colors ${
                  settings.shield_enabled
                    ? "border-[var(--prism-hairline-strong)] bg-[var(--seg-active-bg)] text-[var(--ink-primary)]"
                    : "border-[var(--border-crisp)] bg-[var(--prism-recessed)] text-[var(--ink-muted)]"
                }`}
              >
                <PrismShieldIcon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[14.5px] font-semibold text-[var(--ink-primary)]">
                  防偷窥护盾
                </h2>
                <p className="mt-0.5 truncate text-[12px] text-[var(--ink-muted)]">
                  当前策略：
                  {settings.shield_level === "L1"
                    ? "边缘光晕雷达"
                    : settings.shield_level === "L2"
                      ? "智能切屏静音"
                      : "伪装工作台 / 锁屏"}
                </p>
              </div>
            </div>
            <AppleSwitch
              checked={settings.shield_enabled}
              onChange={(v) => void updateSettings({ shield_enabled: v })}
              ariaLabel="防偷窥护盾总开关"
            />
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-[var(--border-crisp)] pt-3 text-[12px] text-[var(--ink-muted)]">
            <span>
              状态：
              <strong className="ml-1 font-medium text-[var(--ink-secondary)]">
                {!settings.shield_enabled
                  ? "已暂停"
                  : telemetry?.mode === "active"
                    ? "实时监测"
                    : "低功耗待机"}
              </strong>
            </span>
            <span className="tabular-nums">
              {telemetry?.detected_faces.length ?? 0} 人在镜
            </span>
          </div>
        </div>

        <div className="prism-card flex flex-col justify-between rounded-[16px] p-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] border transition-colors ${
                  settings.virtual_cam_enabled
                    ? "border-[var(--prism-hairline-strong)] bg-[var(--seg-active-bg)] text-[var(--ink-primary)]"
                    : "border-[var(--border-crisp)] bg-[var(--prism-recessed)] text-[var(--ink-muted)]"
                }`}
              >
                <PrismStudioIcon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[14.5px] font-semibold text-[var(--ink-primary)]">
                  虚拟摄像头脱敏
                </h2>
                <p className="mt-0.5 truncate text-[12px] text-[var(--ink-muted)]">
                  熟人高清直出，路人实时模糊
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
          <div className="mt-4 flex items-center justify-between border-t border-[var(--border-crisp)] pt-3 text-[12px] text-[var(--ink-muted)]">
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
            <span className="truncate text-[11.5px]">
              {telemetry?.virtual_cam_device || "OBS Virtual Camera"}
            </span>
          </div>
        </div>
      </div>

      {/* Collapsible Live Preview Card */}
      <div className="prism-card overflow-hidden rounded-[16px]">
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

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                void updateSettings({ show_name_tags: !settings.show_name_tags })
              }
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
                settings.show_name_tags
                  ? "border-[var(--prism-accent)] bg-[var(--prism-accent-soft)] text-[var(--ink-primary)]"
                  : "border-[var(--border-crisp)] bg-[var(--rail-active-bg)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <PrismUserCheckIcon
                className={`h-3.5 w-3.5 ${
                  settings.show_name_tags ? "text-[var(--prism-accent)]" : ""
                }`}
              />
              头顶姓名牌
            </button>

            <button
              type="button"
              onClick={() =>
                void updateSettings({ stealth_preview: !settings.stealth_preview })
              }
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
                settings.stealth_preview
                  ? "border-[var(--prism-hairline-strong)] bg-[var(--seg-active-bg)] text-[var(--ink-primary)]"
                  : "border-[var(--border-crisp)] bg-[var(--rail-active-bg)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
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
                  隐蔽模式
                </>
              )}
            </button>
          </div>
        </div>

        {previewExpanded && (
          <div className="space-y-2.5 border-t border-[var(--border-crisp)] bg-[var(--prism-recessed)] p-3">
            <CameraStage
              streamSrc={streamSrc}
              ready={engineReady}
              available={Boolean(telemetry?.camera_available)}
              stealth={settings.stealth_preview}
              error={sidecarDown ? sidecarStatus?.error : telemetry?.camera_error}
              onEnablePreview={() => void updateSettings({ stealth_preview: false })}
              onOpenCameraSettings={() => void osApi.openPermissionSettings("camera")}
              onRetry={() => void refreshStatus()}
            />

            {!settings.stealth_preview && settings.show_name_tags && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[11px] border border-[var(--border-crisp)] bg-[var(--prism-card)] px-3 py-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  {telemetry?.detected_faces && telemetry.detected_faces.length > 0 ? (
                    telemetry.detected_faces.map((face) => {
                      const isOwner =
                        face.role_type === "owner" || face.intent_label === "owner_seated";
                      const isTrusted = face.role_type === "trusted";
                      const isBlack = face.role_type === "blacklist";
                      const dotCls = isOwner
                        ? "bg-[var(--status-ok)]"
                        : isTrusted
                          ? "bg-sky-400"
                          : isBlack
                            ? "bg-[var(--status-danger)]"
                            : "bg-[var(--status-warn)]";
                      const roleLabel = isOwner
                        ? "机主"
                        : isTrusted
                          ? "白名单"
                          : isBlack
                            ? "黑名单"
                            : face.intent_label === "passing"
                              ? "路人"
                              : "陌生人";
                      const displayName =
                        face.name && face.name !== "陌生人" ? face.name : roleLabel;
                      const chipText =
                        face.name && face.name !== "陌生人"
                          ? `${displayName} · ${roleLabel}`
                          : roleLabel;
                      return (
                        <span
                          key={face.track_id}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-crisp)] bg-[var(--prism-recessed)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--ink-primary)]"
                        >
                          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotCls}`} />
                          {chipText}
                        </span>
                      );
                    })
                  ) : (
                    <span className="text-[11.5px] text-[var(--ink-muted)]">
                      实时监测中 · 识别到人脸将自动在头顶显示姓名
                    </span>
                  )}
                </div>

                <div className="inline-flex shrink-0 items-center gap-1">
                  {NAME_TAG_SCOPE_OPTIONS.map((opt) => {
                    const active = settings.name_tag_scope === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => void updateSettings({ name_tag_scope: opt.value })}
                        className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                          active
                            ? "bg-[var(--prism-accent-soft)] text-[var(--prism-accent)]"
                            : "text-[var(--ink-muted)] hover:bg-[var(--prism-hover)] hover:text-[var(--ink-primary)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom 3 KPI Cards (28px SemiBold tabular-nums) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="prism-card rounded-[16px] p-5">
          <div className="flex items-center justify-between text-[var(--ink-muted)]">
            <span className="text-[12.5px] font-medium">今日拦截偷窥</span>
            <PrismAlertIcon className="h-4 w-4 text-[var(--status-danger)]" />
          </div>
          <div className="mt-2 text-[28px] leading-tight font-semibold tracking-tight tabular-nums text-[var(--ink-primary)]">
            {stats.today_blocked}
          </div>
          <div className="mt-1 text-[11.5px] text-[var(--ink-muted)]">仅保存在本机</div>
        </div>

        <div className="prism-card rounded-[16px] p-5">
          <div className="flex items-center justify-between text-[var(--ink-muted)]">
            <span className="text-[12.5px] font-medium">累计脱敏保护</span>
            <PrismSparkIcon className="h-4 w-4 text-[var(--prism-accent)]" />
          </div>
          <div className="mt-2 text-[28px] leading-tight font-semibold tracking-tight tabular-nums text-[var(--ink-primary)]">
            {stats.total_masked_people}
          </div>
          <div className="mt-1 text-[11.5px] text-[var(--ink-muted)]">虚拟镜头与视频处理</div>
        </div>

        <div className="prism-card rounded-[16px] p-5">
          <div className="flex items-center justify-between text-[var(--ink-muted)]">
            <span className="text-[12.5px] font-medium">已录入身份</span>
            <PrismIdentitiesIcon className="h-4 w-4 text-[var(--status-ok)]" />
          </div>
          <div className="mt-2 text-[28px] leading-tight font-semibold tracking-tight tabular-nums text-[var(--ink-primary)]">
            {stats.total_identities}
          </div>
          <div className="mt-1 text-[11.5px] tabular-nums text-[var(--ink-muted)]">
            当前启用 {stats.enabled_identities} 人
          </div>
        </div>
      </div>

      <CustomPresetModal
        open={presetModalOpen}
        editingPreset={editingPreset}
        initialFromCurrent={!editingPreset}
        onClose={() => {
          setPresetModalOpen(false);
          setEditingPreset(null);
        }}
      />
    </motion.div>
  );
}
