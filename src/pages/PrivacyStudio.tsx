import { motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { AppleSwitch } from "../components/AppleSwitch";
import { CameraStage } from "../components/CameraStage";
import { PageHeader } from "../components/PageHeader";
import {
  PrismAlertIcon,
  PrismCheckCircleIcon,
  PrismDownloadIcon,
  PrismFolderIcon,
  PrismRotateIcon,
  PrismSpinnerIcon,
  PrismStudioIcon,
  PrismUploadIcon,
} from "../components/PrismIcons";
import { SegmentedControl } from "../components/SegmentedControl";
import { engineApi, getEngineBaseUrl, mediaUrl, osApi } from "../services/api";
import { DEFAULT_STUDIO_MASK_SETTINGS, useAppStore } from "../stores/useAppStore";
import type { BlurStyle, VideoTaskStatus } from "../types";

const SPRING = { type: "spring" as const, stiffness: 400, damping: 32 };

type StudioTab = "live" | "batch";

export function PrivacyStudio() {
  const settings = useAppStore((s) => s.settings);
  const telemetry = useAppStore((s) => s.telemetry);
  const engineReady = useAppStore((s) => s.engineReady);
  const refreshStatus = useAppStore((s) => s.refreshStatus);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const pushToast = useAppStore((s) => s.pushToast);

  const [tab, setTab] = useState<StudioTab>("live");
  const [vcamBusy, setVcamBusy] = useState(false);
  const [vcamGuide, setVcamGuide] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [tasks, setTasks] = useState<VideoTaskStatus[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void engineApi
      .listVideoTasks()
      .then(setTasks)
      .catch(() => {});
  }, []);

  useEffect(() => {
    const active = tasks.filter((t) =>
      ["queued", "processing", "muxing"].includes(t.status),
    );
    if (active.length === 0) return;

    const timer = window.setInterval(() => {
      void Promise.all(active.map((t) => engineApi.getVideoTask(t.task_id))).then(
        (updatedList) => {
          setTasks((prev) =>
            prev.map((item) => {
              const found = updatedList.find((u) => u.task_id === item.task_id);
              return found ?? item;
            }),
          );
        },
      );
    }, 600);
    return () => window.clearInterval(timer);
  }, [tasks]);

  const handleToggleVirtualCam = async (enabled: boolean) => {
    setVcamBusy(true);
    setVcamGuide(null);
    try {
      const res = await engineApi.toggleVirtualCam({
        enabled,
        blur_style: settings.blur_style,
        blur_strength: settings.blur_strength,
        bbox_expand_ratio: settings.bbox_expand_ratio,
      });
      await updateSettings({ virtual_cam_enabled: res.enabled });
      if (!res.ok) {
        setVcamGuide(res.install_guide ?? res.message);
        pushToast({
          type: "warning",
          title: "未检测到虚拟摄像头驱动",
          description: res.message,
        });
      } else {
        pushToast({
          type: "success",
          title: enabled ? "虚拟摄像头已启动" : "虚拟摄像头已停止",
          description: res.message,
        });
      }
    } catch (err) {
      pushToast({
        type: "error",
        title: "虚拟摄像头操作失败",
        description: err instanceof Error ? err.message : "请检查引擎连接",
      });
    } finally {
      setVcamBusy(false);
    }
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const task = await engineApi.processVideo(file, {
        blur_style: settings.blur_style,
        blur_strength: settings.blur_strength,
        bbox_expand_ratio: settings.bbox_expand_ratio,
      });
      setTasks((prev) => [task, ...prev]);
      pushToast({
        type: "info",
        title: "已提交视频脱敏任务",
        description: file.name,
      });
    } catch (err) {
      pushToast({
        type: "error",
        title: "提交失败",
        description: err instanceof Error ? err.message : "仅支持 .mp4 / .mov 格式",
      });
    }
  };

  const studioStreamSrc = `${getEngineBaseUrl()}/api/stream?mode=studio`;
  const isMaskModified =
    settings.blur_style !== DEFAULT_STUDIO_MASK_SETTINGS.blur_style ||
    settings.blur_strength !== DEFAULT_STUDIO_MASK_SETTINGS.blur_strength ||
    Math.abs(settings.bbox_expand_ratio - DEFAULT_STUDIO_MASK_SETTINGS.bbox_expand_ratio) > 1e-4;

  const handleResetMask = async () => {
    await updateSettings({ ...DEFAULT_STUDIO_MASK_SETTINGS }, { keepPreset: true });
    pushToast({
      type: "success",
      title: "已恢复默认脱敏参数",
      description: "高斯模糊 · 强度 35 · 外扩 15%",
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
        title="脱敏工作台"
        subtitle="熟人保持原画，陌生人自动打码保护"
      />

      <div>
        <SegmentedControl<StudioTab>
          value={tab}
          onChange={setTab}
          options={[
            { value: "live", label: "虚拟摄像头实时脱敏" },
            { value: "batch", label: "本地视频批处理" },
          ]}
        />
      </div>

      {/* Shared Mask Styling Controls */}
      <div className="prism-card grid grid-cols-1 gap-5 rounded-[16px] p-5 md:grid-cols-3">
        <div className="flex flex-wrap items-start justify-between gap-3 md:col-span-3">
          <div>
            <div className="mb-2 text-[13px] font-medium text-[var(--ink-primary)]">
              脱敏遮罩样式
            </div>
            <SegmentedControl<BlurStyle>
              value={settings.blur_style}
              onChange={(v) => void updateSettings({ blur_style: v })}
              options={[
                { value: "gaussian", label: "高斯模糊" },
                { value: "pixelate", label: "像素马赛克" },
                { value: "emoji", label: "趣味贴纸" },
              ]}
            />
          </div>
          <button
            type="button"
            disabled={!isMaskModified}
            onClick={() => void handleResetMask()}
            className="prism-btn-subtle px-3 py-1.5 text-xs"
          >
            <PrismRotateIcon className="h-3.5 w-3.5" />
            恢复默认
          </button>
        </div>

        <div className="md:col-span-2">
          <div className="mb-2 flex justify-between text-[13px]">
            <span className="text-[var(--ink-primary)]">模糊 / 马赛克强度</span>
            <span className="font-mono-prism text-xs font-medium tabular-nums text-[var(--ink-secondary)]">
              {settings.blur_strength}
            </span>
          </div>
          <input
            type="range"
            min={5}
            max={100}
            value={settings.blur_strength}
            onChange={(e) => void updateSettings({ blur_strength: Number(e.target.value) })}
            className="prism-slider w-full"
          />
        </div>

        <div>
          <div className="mb-2 flex justify-between text-[13px]">
            <span className="text-[var(--ink-primary)]">遮挡范围外扩</span>
            <span className="font-mono-prism text-xs font-medium tabular-nums text-[var(--ink-secondary)]">
              {Math.round(settings.bbox_expand_ratio * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={0.45}
            step={0.01}
            value={settings.bbox_expand_ratio}
            onChange={(e) => void updateSettings({ bbox_expand_ratio: Number(e.target.value) })}
            className="prism-slider w-full"
          />
        </div>
      </div>

      {tab === "live" ? (
        <div className="space-y-4">
          <div className="prism-card flex items-center justify-between rounded-[16px] p-5">
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 items-center justify-center rounded-[12px] border border-[var(--prism-hairline)] bg-[var(--prism-recessed)] text-[var(--ink-primary)]">
                <PrismStudioIcon className="h-[22px] w-[22px]" />
              </div>
              <div>
                <div className="text-[14px] font-semibold text-[var(--ink-primary)]">
                  输出至虚拟摄像头
                </div>
                <div className="text-xs text-[var(--ink-muted)]">
                  {telemetry?.virtual_cam_enabled
                    ? `正在推流至 ${telemetry.virtual_cam_device ?? "Virtual Camera"}`
                    : "可在腾讯会议 / Zoom / OBS 中选择 OBS Virtual Camera"}
                </div>
              </div>
            </div>
            <AppleSwitch
              checked={settings.virtual_cam_enabled}
              disabled={vcamBusy}
              onChange={(v) => void handleToggleVirtualCam(v)}
            />
          </div>

          {vcamGuide && (
            <div className="flex items-start gap-3 rounded-[14px] border border-[var(--status-warn)]/30 bg-[var(--status-warn-soft)] p-4">
              <PrismAlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warn)]" />
              <div className="text-xs leading-relaxed text-[var(--ink-primary)]">
                <div className="font-semibold">尚未检测到虚拟摄像头驱动</div>
                <p className="mt-1 text-[var(--ink-muted)]">{vcamGuide}</p>
              </div>
            </div>
          )}

          <div className="prism-card rounded-[16px] bg-[var(--prism-recessed)] p-3">
            <CameraStage
              streamSrc={studioStreamSrc}
              ready={engineReady}
              available={Boolean(telemetry?.camera_available)}
              error={telemetry?.camera_error}
              heightClass="h-80"
              onOpenCameraSettings={() => void osApi.openPermissionSettings("camera")}
              onRetry={() => void refreshStatus()}
            />
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void handleFileUpload(e.dataTransfer.files[0]);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`prism-card flex cursor-pointer flex-col items-center justify-center rounded-[16px] border-2 border-dashed p-10 transition-colors ${
              dragging
                ? "border-[var(--prism-accent)] bg-[var(--prism-accent-soft)]"
                : "border-[var(--prism-hairline-strong)] hover:border-[var(--ink-muted)]"
            }`}
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-[14px] border border-[var(--prism-hairline)] bg-[var(--prism-recessed)] text-[var(--ink-primary)]">
              <PrismUploadIcon className="h-6 w-6" />
            </div>
            <div className="mt-3.5 text-[14.5px] font-semibold text-[var(--ink-primary)]">
              拖拽 .mp4 / .mov 视频至此，或点击选择文件
            </div>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              自动识别陌生人并打码，导出时完整保留原视频声音
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp4,.mov,.m4v,video/mp4,video/quicktime"
              className="hidden"
              onChange={(e) => {
                void handleFileUpload(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>

          {tasks.length > 0 && (
            <div className="space-y-3">
              {tasks.map((task) => {
                const exportUrl = mediaUrl(task.output_url);
                return (
                  <div key={task.task_id} className="prism-card space-y-3 rounded-[16px] p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[14px] font-semibold text-[var(--ink-primary)]">
                          {task.input_filename}
                        </div>
                        <div className="font-mono-prism mt-0.5 text-[11px] tabular-nums text-[var(--ink-muted)]">
                          {task.status === "queued" && "排队中..."}
                          {task.status === "processing" &&
                            `逐帧脱敏中 ${task.processed_frames}/${task.total_frames || "?"} 帧 · 剩余约 ${task.eta_seconds ?? "--"}s`}
                          {task.status === "muxing" && "正在合成原视频声音..."}
                          {task.status === "completed" &&
                            `已完成 · 脱敏保护 ${task.protected_faces} 个目标`}
                          {task.status === "failed" && `处理失败：${task.error ?? "未知错误"}`}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {task.status === "completed" ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-ok-soft)] px-2.5 py-1 text-xs font-medium text-[var(--status-ok)]">
                            <PrismCheckCircleIcon className="h-3.5 w-3.5" />
                            100%
                          </span>
                        ) : task.status === "failed" ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-danger-soft)] px-2.5 py-1 text-xs font-medium text-[var(--status-danger)]">
                            <PrismAlertIcon className="h-3.5 w-3.5" />
                            失败
                          </span>
                        ) : (
                          <span className="prism-badge px-2.5 py-1 text-xs font-medium">
                            <PrismSpinnerIcon className="h-3.5 w-3.5 animate-spin text-[var(--prism-accent)]" />
                            {task.progress.toFixed(0)}%
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--prism-recessed)]">
                      <motion.div
                        className={`h-full rounded-full ${
                          task.status === "completed"
                            ? "bg-[var(--status-ok)]"
                            : task.status === "failed"
                              ? "bg-[var(--status-danger)]"
                              : "bg-[var(--prism-accent)]"
                        }`}
                        animate={{ width: `${Math.min(100, Math.max(2, task.progress))}%` }}
                        transition={SPRING}
                      />
                    </div>

                    {task.status === "completed" && exportUrl && (
                      <div className="space-y-3 pt-2">
                        <video
                          controls
                          src={exportUrl}
                          className="max-h-72 w-full rounded-[12px] border border-[var(--prism-hairline)] bg-black"
                        />
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {task.output_path && (
                            <button
                              type="button"
                              onClick={() => void osApi.revealInFileManager(task.output_path!)}
                              className="prism-btn-subtle px-3.5 py-1.5 text-xs"
                            >
                              <PrismFolderIcon className="h-3.5 w-3.5" />
                              在访达中显示
                            </button>
                          )}
                          <a
                            href={exportUrl}
                            download={task.output_filename ?? "lumi_export.mp4"}
                            className="prism-btn-primary px-3.5 py-1.5 text-xs"
                          >
                            <PrismDownloadIcon className="h-3.5 w-3.5" />
                            下载成品视频
                          </a>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
}
