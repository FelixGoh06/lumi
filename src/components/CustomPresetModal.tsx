import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { useAppStore } from "../stores/useAppStore";
import type {
  DisguiseTemplate,
  L3Mode,
  PresetIconKey,
  ScenePreset,
  ShieldLevel,
} from "../types";
import { AppleSwitch } from "./AppleSwitch";
import {
  PrismCloseIcon,
  PrismCodeIcon,
  PrismLockIcon,
  PrismPresetMeetingIcon,
  PrismPresetOfficeIcon,
  PrismPresetSleepIcon,
  PrismPresetStudyIcon,
  PrismSparkIcon,
  PrismTrashIcon,
} from "./PrismIcons";
import { SegmentedControl } from "./SegmentedControl";

export const PRESET_ICON_MAP: Record<PresetIconKey, typeof PrismPresetOfficeIcon> = {
  office: PrismPresetOfficeIcon,
  study: PrismPresetStudyIcon,
  meeting: PrismPresetMeetingIcon,
  sleep: PrismPresetSleepIcon,
  spark: PrismSparkIcon,
  code: PrismCodeIcon,
  lock: PrismLockIcon,
};

const ICON_OPTIONS: { key: PresetIconKey; label: string }[] = [
  { key: "office", label: "办公" },
  { key: "study", label: "自习" },
  { key: "meeting", label: "会议" },
  { key: "sleep", label: "待机" },
  { key: "code", label: "代码" },
  { key: "lock", label: "锁屏" },
  { key: "spark", label: "个性" },
];

const SPRING = { type: "spring" as const, stiffness: 420, damping: 32 };

interface CustomPresetModalProps {
  open: boolean;
  editingPreset: ScenePreset | null;
  initialFromCurrent?: boolean;
  onClose: () => void;
}

function buildAutoDesc(opts: {
  shieldEnabled: boolean;
  shieldLevel: ShieldLevel;
  l3Mode: L3Mode;
  muteAudio: boolean;
  awayAutoLock: boolean;
  virtualCam: boolean;
}): string {
  if (!opts.shieldEnabled && !opts.virtualCam) return "低功耗待机";
  const parts: string[] = [];
  if (opts.shieldEnabled) {
    if (opts.shieldLevel === "L1") parts.push("L1 光晕");
    else if (opts.shieldLevel === "L2") parts.push(opts.muteAudio ? "L2 切屏静音" : "L2 切屏");
    else parts.push(opts.l3Mode === "lock" ? "L3 锁屏" : "L3 伪装");
  }
  if (opts.virtualCam) parts.push("实时打码");
  if (opts.awayAutoLock) parts.push("离座锁屏");
  return parts.slice(0, 2).join(" · ") || "自定义策略";
}

export function CustomPresetModal({
  open,
  editingPreset,
  initialFromCurrent = true,
  onClose,
}: CustomPresetModalProps) {
  const settings = useAppStore((s) => s.settings);
  const saveCustomPreset = useAppStore((s) => s.saveCustomPreset);
  const deleteCustomPreset = useAppStore((s) => s.deleteCustomPreset);
  const applyScenePreset = useAppStore((s) => s.applyScenePreset);
  const pushToast = useAppStore((s) => s.pushToast);

  const [label, setLabel] = useState("");
  const [desc, setDesc] = useState("");
  const [icon, setIcon] = useState<PresetIconKey>("spark");
  const [shieldEnabled, setShieldEnabled] = useState(true);
  const [shieldLevel, setShieldLevel] = useState<ShieldLevel>("L2");
  const [l3Mode, setL3Mode] = useState<L3Mode>("disguise");
  const [disguiseTemplate, setDisguiseTemplate] = useState<DisguiseTemplate>("vscode");
  const [muteAudio, setMuteAudio] = useState(true);
  const [pauseMedia, setPauseMedia] = useState(true);
  const [antiComeback, setAntiComeback] = useState(true);
  const [awayAutoLock, setAwayAutoLock] = useState(false);
  const [stealthPreview, setStealthPreview] = useState(false);
  const [virtualCam, setVirtualCam] = useState(false);
  const [pinnedToHome, setPinnedToHome] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    if (editingPreset) {
      setLabel(editingPreset.label);
      setDesc(editingPreset.desc);
      setIcon(editingPreset.icon);
      setShieldEnabled(editingPreset.patch.shield_enabled ?? settings.shield_enabled);
      setShieldLevel(editingPreset.patch.shield_level ?? settings.shield_level);
      setL3Mode(editingPreset.patch.l3_mode ?? settings.l3_mode);
      setDisguiseTemplate(
        editingPreset.patch.disguise_template ?? settings.disguise_template,
      );
      setMuteAudio(editingPreset.patch.mute_audio ?? settings.mute_audio);
      setPauseMedia(editingPreset.patch.pause_media ?? settings.pause_media);
      setAntiComeback(editingPreset.patch.anti_comeback ?? settings.anti_comeback);
      setAwayAutoLock(editingPreset.patch.away_auto_lock ?? settings.away_auto_lock);
      setStealthPreview(editingPreset.patch.stealth_preview ?? false);
      setVirtualCam(editingPreset.virtualCam);
      setPinnedToHome(editingPreset.pinnedToHome);
    } else if (initialFromCurrent) {
      setLabel("");
      setDesc("");
      setIcon("spark");
      setShieldEnabled(settings.shield_enabled);
      setShieldLevel(settings.shield_level);
      setL3Mode(settings.l3_mode);
      setDisguiseTemplate(settings.disguise_template);
      setMuteAudio(settings.mute_audio);
      setPauseMedia(settings.pause_media);
      setAntiComeback(settings.anti_comeback);
      setAwayAutoLock(settings.away_auto_lock);
      setStealthPreview(settings.stealth_preview);
      setVirtualCam(settings.virtual_cam_enabled);
      setPinnedToHome(true);
    } else {
      setLabel("");
      setDesc("");
      setIcon("spark");
      setShieldEnabled(true);
      setShieldLevel("L2");
      setL3Mode("disguise");
      setDisguiseTemplate("vscode");
      setMuteAudio(true);
      setPauseMedia(true);
      setAntiComeback(true);
      setAwayAutoLock(false);
      setStealthPreview(false);
      setVirtualCam(false);
      setPinnedToHome(true);
    }
  }, [open, editingPreset, initialFromCurrent, settings]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const handleLoadCurrent = () => {
    setShieldEnabled(settings.shield_enabled);
    setShieldLevel(settings.shield_level);
    setL3Mode(settings.l3_mode);
    setDisguiseTemplate(settings.disguise_template);
    setMuteAudio(settings.mute_audio);
    setPauseMedia(settings.pause_media);
    setAntiComeback(settings.anti_comeback);
    setAwayAutoLock(settings.away_auto_lock);
    setStealthPreview(settings.stealth_preview);
    setVirtualCam(settings.virtual_cam_enabled);
    pushToast({ type: "info", title: "已填入当前生效的防护配置" });
  };

  const handleSave = async (applyNow: boolean) => {
    const trimmedName = label.trim();
    if (!trimmedName) {
      pushToast({
        type: "warning",
        title: "请输入模式名称",
        description: "例如：咖啡馆防窥、深夜赶代码",
      });
      return;
    }
    const finalDesc =
      desc.trim() ||
      buildAutoDesc({
        shieldEnabled,
        shieldLevel,
        l3Mode,
        muteAudio,
        awayAutoLock,
        virtualCam,
      });
    const saved = saveCustomPreset({
      id: editingPreset?.id,
      label: trimmedName,
      desc: finalDesc,
      icon,
      pinnedToHome,
      virtualCam,
      patch: {
        shield_enabled: shieldEnabled,
        shield_level: shieldLevel,
        l3_mode: l3Mode,
        disguise_template: disguiseTemplate,
        mute_audio: muteAudio,
        pause_media: pauseMedia,
        anti_comeback: antiComeback,
        away_auto_lock: awayAutoLock,
        stealth_preview: stealthPreview,
      },
    });
    if (applyNow) {
      await applyScenePreset(saved);
    } else {
      pushToast({
        type: "success",
        title: editingPreset ? `已更新「${saved.label}」` : `已保存「${saved.label}」`,
        description: pinnedToHome ? "已固定到主页情景栏" : "已保存至自定义模式列表",
      });
    }
    onClose();
  };

  const handleDelete = () => {
    if (!editingPreset) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    deleteCustomPreset(editingPreset.id);
    pushToast({ type: "success", title: `已删除「${editingPreset.label}」` });
    onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={SPRING}
            onClick={(e) => e.stopPropagation()}
            className="prism-popover flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-[18px]"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[var(--border-crisp)] px-5 py-4">
              <div>
                <h2 className="text-[16px] font-semibold text-[var(--ink-primary)]">
                  {editingPreset ? "编辑自定义模式" : "创建自定义情景模式"}
                </h2>
                <p className="mt-0.5 text-[12px] text-[var(--ink-muted)]">
                  组合你常用的策略开关，固定到主页一键切换
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[var(--ink-muted)] hover:bg-[var(--prism-hover)] hover:text-[var(--ink-primary)]"
              >
                <PrismCloseIcon className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[var(--ink-secondary)]">
                    模式名称
                  </label>
                  <input
                    type="text"
                    maxLength={12}
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="如：咖啡馆防窥"
                    className="w-full rounded-[10px] border border-[var(--border-crisp)] bg-[var(--prism-recessed)] px-3 py-2 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-placeholder)] focus:border-[var(--prism-accent)]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[var(--ink-secondary)]">
                    简短副标（选填）
                  </label>
                  <input
                    type="text"
                    maxLength={14}
                    value={desc}
                    onChange={(e) => setDesc(e.target.value)}
                    placeholder="留空则自动生成"
                    className="w-full rounded-[10px] border border-[var(--border-crisp)] bg-[var(--prism-recessed)] px-3 py-2 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-placeholder)] focus:border-[var(--prism-accent)]"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[12px] font-medium text-[var(--ink-secondary)]">
                    选择图标
                  </span>
                  <button
                    type="button"
                    onClick={handleLoadCurrent}
                    className="cursor-pointer text-[11.5px] font-medium text-[var(--prism-accent)] hover:underline"
                  >
                    填入当前配置
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {ICON_OPTIONS.map((opt) => {
                    const Icon = PRESET_ICON_MAP[opt.key];
                    const active = icon === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setIcon(opt.key)}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[9px] border px-2.5 py-1.5 text-[11.5px] font-medium transition-colors ${
                          active
                            ? "border-[var(--prism-accent)] bg-[var(--prism-accent-soft)] text-[var(--ink-primary)]"
                            : "border-[var(--border-crisp)] bg-[var(--prism-surface)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Shield Core */}
              <div className="prism-surface space-y-3 rounded-[12px] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[var(--ink-primary)]">
                    启用防偷窥护盾
                  </span>
                  <AppleSwitch
                    size="sm"
                    checked={shieldEnabled}
                    onChange={setShieldEnabled}
                  />
                </div>

                {shieldEnabled && (
                  <>
                    <div className="border-t border-[var(--border-crisp)] pt-3">
                      <div className="mb-2 text-[12px] text-[var(--ink-muted)]">
                        防护响应等级
                      </div>
                      <SegmentedControl<ShieldLevel>
                        size="sm"
                        value={shieldLevel}
                        onChange={setShieldLevel}
                        options={[
                          { value: "L1", label: "L1 光晕雷达" },
                          { value: "L2", label: "L2 切屏静音" },
                          { value: "L3", label: "L3 伪装 / 锁屏" },
                        ]}
                      />
                    </div>

                    {shieldLevel === "L3" && (
                      <div className="flex flex-wrap items-center gap-3 border-t border-[var(--border-crisp)] pt-3">
                        <SegmentedControl<L3Mode>
                          size="sm"
                          value={l3Mode}
                          onChange={setL3Mode}
                          options={[
                            { value: "disguise", label: "伪装工作台" },
                            { value: "lock", label: "系统锁屏" },
                          ]}
                        />
                        {l3Mode === "disguise" && (
                          <SegmentedControl<DisguiseTemplate>
                            size="sm"
                            value={disguiseTemplate}
                            onChange={setDisguiseTemplate}
                            options={[
                              { value: "vscode", label: "VS Code" },
                              { value: "terminal", label: "终端动画" },
                            ]}
                          />
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Linked Toggles */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {[
                  { label: "自动静音音量", value: muteAudio, set: setMuteAudio },
                  { label: "自动暂停媒体", value: pauseMedia, set: setPauseMedia },
                  { label: "防“回马枪”锁定", value: antiComeback, set: setAntiComeback },
                  { label: "离座 15s 锁屏", value: awayAutoLock, set: setAwayAutoLock },
                  { label: "隐蔽模式（隐藏预览）", value: stealthPreview, set: setStealthPreview },
                  { label: "虚拟摄像头打码", value: virtualCam, set: setVirtualCam },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between rounded-[10px] border border-[var(--border-crisp)] bg-[var(--prism-surface)] px-3 py-2"
                  >
                    <span className="text-[12px] font-medium text-[var(--ink-secondary)]">
                      {item.label}
                    </span>
                    <AppleSwitch size="sm" checked={item.value} onChange={item.set} />
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between rounded-[10px] border border-[var(--border-crisp)] bg-[var(--prism-surface)] px-3.5 py-2.5">
                <div>
                  <div className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                    固定到主页情景栏
                  </div>
                  <div className="text-[11px] text-[var(--ink-muted)]">
                    显示在「守护总览」顶部预设胶囊中
                  </div>
                </div>
                <AppleSwitch size="sm" checked={pinnedToHome} onChange={setPinnedToHome} />
              </div>
            </div>

            {/* Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-crisp)] px-5 py-3.5">
              <div>
                {editingPreset && (
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="prism-btn-danger px-3 py-1.5 text-xs"
                  >
                    <PrismTrashIcon className="h-3.5 w-3.5" />
                    {confirmDelete ? "确认删除" : "删除模式"}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="prism-btn-ghost px-3 py-1.5 text-xs"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave(false)}
                  className="prism-btn-subtle px-3 py-1.5 text-xs"
                >
                  仅保存
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave(true)}
                  className="prism-btn-primary px-3.5 py-1.5 text-xs"
                >
                  保存并启用
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
