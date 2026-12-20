import { motion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import { AppleSelect } from "../components/AppleSelect";
import { AppleSwitch } from "../components/AppleSwitch";
import {
  PrismRefreshIcon,
  PrismShieldIcon,
  PrismSwitchAppIcon,
} from "../components/PrismIcons";
import { SegmentedControl } from "../components/SegmentedControl";
import { osApi } from "../services/api";
import { useAppStore } from "../stores/useAppStore";
import type { L3Mode, ShieldLevel, WindowInfo } from "../types";

const SPRING = { type: "spring" as const, stiffness: 400, damping: 32 };

export function ShieldSettings() {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setDisguiseActive = useAppStore((s) => s.setDisguiseActive);
  const pushToast = useAppStore((s) => s.pushToast);

  const [windows, setWindows] = useState<WindowInfo[]>([]);
  const [loadingWin, setLoadingWin] = useState(false);
  const [recordingKey, setRecordingKey] = useState(false);
  const [autostart, setAutostart] = useState(false);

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

  useEffect(() => {
    void refreshWindows();
    void osApi.getAutostartEnabled().then(setAutostart);
  }, [refreshWindows]);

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

  const handleTestSwitch = async () => {
    const target = settings.target_app.trim();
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

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING}
      className="space-y-5"
    >
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-[var(--ink-primary)]">
          防偷窥与老板键
        </h1>
        <p className="mt-1 text-[13px] text-[var(--ink-muted)]">
          配置三级预警策略、伪装工作软件与防“回马枪”手动恢复机制
        </p>
      </div>

      {/* Shield Level */}
      <div className="prism-card space-y-4 rounded-[16px] p-6">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <PrismShieldIcon className="h-5 w-5 text-[var(--ink-primary)]" />
            <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">防护响应等级</h2>
          </div>
          <span className="rounded-full bg-[var(--status-danger-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--status-danger)]">
            黑名单 1 帧直通拦截
          </span>
        </div>

        <SegmentedControl<ShieldLevel>
          fullWidth
          value={settings.shield_level}
          onChange={(v) => void updateSettings({ shield_level: v })}
          options={[
            { value: "L1", label: "L1 边缘光晕提醒" },
            { value: "L2", label: "L2 智能切屏 + 静音" },
            { value: "L3", label: "L3 伪装遮罩 / 锁屏" },
          ]}
        />

        {settings.shield_level === "L3" && (
          <div className="prism-surface flex flex-wrap items-center justify-between gap-3 rounded-[12px] px-4 py-3">
            <div>
              <div className="text-[13px] font-medium text-[var(--ink-primary)]">L3 执行方式</div>
              <div className="text-xs text-[var(--ink-muted)]">
                可选择内置代码编辑器全屏遮罩或直接锁定操作系统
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
              value={settings.target_app}
              onChange={(v) => void updateSettings({ target_app: v })}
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
            <div className="text-[13px] font-medium text-[var(--ink-primary)]">开机自动启动</div>
            <div className="text-xs text-[var(--ink-muted)]">系统登录后自动常驻托盘低功耗值守</div>
          </div>
          <AppleSwitch checked={autostart} onChange={(v) => void handleAutostartChange(v)} />
        </div>
      </div>

      {/* Sliders */}
      <div className="prism-card space-y-5 rounded-[16px] p-6">
        <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">灵敏度与防误触阈值</h2>

        <div>
          <div className="mb-2 flex items-center justify-between text-[13px]">
            <span className="text-[var(--ink-primary)]">防偷窥检测距离</span>
            <span className="font-mono-prism text-xs font-medium tabular-nums text-[var(--ink-secondary)]">
              {(settings.min_area_ratio * 100).toFixed(1)}%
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
            <span className="font-mono-prism text-xs font-medium tabular-nums text-[var(--ink-secondary)]">
              {settings.peeking_dwell_seconds.toFixed(1)} s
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
            <span className="font-mono-prism text-xs font-medium tabular-nums text-[var(--ink-secondary)]">
              {settings.debounce_frames} 帧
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
            <span className="font-mono-prism text-xs font-medium tabular-nums text-[var(--ink-secondary)]">
              {settings.similarity_threshold.toFixed(3)}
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
    </motion.div>
  );
}
