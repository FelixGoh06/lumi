import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { engineApi, getEngineBaseUrl } from "../services/api";
import { useAppStore } from "../stores/useAppStore";
import type { Identity, RoleType } from "../types";
import {
  PrismCheckIcon,
  PrismCloseIcon,
  PrismRotateIcon,
  PrismScanFaceIcon,
  PrismSpinnerIcon,
  PrismStopIcon,
  PrismUploadIcon,
} from "./PrismIcons";
import { SegmentedControl } from "./SegmentedControl";

interface FaceEnrollModalProps {
  open: boolean;
  defaultRole?: RoleType;
  appendIdentity?: Identity | null;
  onClose: () => void;
  onEnrolled: () => void;
}

const SPRING = { type: "spring" as const, stiffness: 380, damping: 30 };
const TOTAL_SAMPLES = 5;
const TICK_COUNT = 36;
const POLL_INTERVAL_MS = 320;
const MIN_ACCEPT_GAP_MS = 450;

const STAGE_PROMPTS = [
  "请将正脸对准圆框",
  "保持正视，正在建立正面特征",
  "请缓慢向左微微转头",
  "请缓慢向右微微转头",
  "保持自然姿势，即将完成",
];

function matchesDesiredAngle(step: number, signedYaw: number, elapsedMs: number): boolean {
  // Gently relax angle requirement after 3 seconds so scanning never gets stuck
  if (elapsedMs > 3000) return true;
  if (step === 0 || step === 1) return Math.abs(signedYaw) <= 0.28;
  if (step === 2) return signedYaw <= -0.06;
  if (step === 3) return signedYaw >= 0.06;
  return Math.abs(signedYaw) <= 0.38;
}

export function FaceEnrollModal({
  open,
  defaultRole = "owner",
  appendIdentity = null,
  onClose,
  onEnrolled,
}: FaceEnrollModalProps) {
  const pushToast = useAppStore((s) => s.pushToast);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [roleType, setRoleType] = useState<RoleType>(defaultRole);
  const [frames, setFrames] = useState<string[]>([]);
  const [uploadedPreview, setUploadedPreview] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [liveHint, setLiveHint] = useState("点击“开始人像录入”自动采集多角度人像");
  const [qualityScore, setQualityScore] = useState<number | null>(null);
  const [faceLocked, setFaceLocked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const scanTimerRef = useRef<number | null>(null);
  const inFlightRef = useRef(false);
  const lastAcceptRef = useRef(0);
  const stageStartRef = useRef(0);
  const framesCountRef = useRef(0);

  const stopScanning = () => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    setIsScanning(false);
    inFlightRef.current = false;
  };

  useEffect(() => {
    if (open) {
      stopScanning();
      setRoleType(appendIdentity?.role_type ?? defaultRole);
      setName(appendIdentity?.name ?? "");
      setNote(appendIdentity?.note ?? "");
      setFrames([]);
      framesCountRef.current = 0;
      setUploadedPreview(null);
      setQualityScore(null);
      setFaceLocked(false);
      setErrorMsg(null);
      setSubmitting(false);
      setLiveHint("点击“开始人像录入”自动采集 5 帧多角度人像");
    } else {
      stopScanning();
    }
    return () => stopScanning();
  }, [open, defaultRole, appendIdentity]);

  const startAutoScan = () => {
    setErrorMsg(null);
    setUploadedPreview(null);
    setFrames([]);
    framesCountRef.current = 0;
    lastAcceptRef.current = 0;
    stageStartRef.current = Date.now();
    setIsScanning(true);
    setLiveHint(STAGE_PROMPTS[0]);

    const tick = async () => {
      if (inFlightRef.current || framesCountRef.current >= TOTAL_SAMPLES) return;
      inFlightRef.current = true;
      try {
        const snap = await engineApi.captureSnapshot();
        setFaceLocked(snap.face_detected);
        if (typeof snap.quality_score === "number") {
          setQualityScore(snap.quality_score);
        }

        if (!snap.face_detected) {
          setLiveHint("未检测到人脸，请将面部置于圆框中央");
          return;
        }
        if (snap.is_partial) {
          setLiveHint("请完整露出面部，不要贴边遮挡");
          return;
        }
        if (snap.is_low_quality) {
          setLiveHint(snap.quality_hint ?? "画面略模糊，请保持稳定");
          return;
        }

        const now = Date.now();
        const step = framesCountRef.current;
        const yaw = typeof snap.signed_yaw === "number" ? snap.signed_yaw : 0;
        const stageElapsed = now - stageStartRef.current;

        if (now - lastAcceptRef.current < MIN_ACCEPT_GAP_MS) {
          return;
        }

        if (!matchesDesiredAngle(step, yaw, stageElapsed)) {
          setLiveHint(STAGE_PROMPTS[step] ?? "请轻微转动头部");
          return;
        }

        lastAcceptRef.current = now;
        stageStartRef.current = now;
        framesCountRef.current = step + 1;
        setFrames((prev) => [...prev, snap.image_base64]);

        if (framesCountRef.current >= TOTAL_SAMPLES) {
          stopScanning();
          setLiveHint("多角度人像采集完成！");
        } else {
          setLiveHint(STAGE_PROMPTS[framesCountRef.current] ?? "保持自然姿势");
        }
      } catch (err) {
        stopScanning();
        setErrorMsg(err instanceof Error ? err.message : "摄像头采集失败，请确认相机权限或改用上传照片");
      } finally {
        inFlightRef.current = false;
      }
    };

    void tick();
    scanTimerRef.current = window.setInterval(() => {
      void tick();
    }, POLL_INTERVAL_MS);
  };

  const handleUploadPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    stopScanning();
    setErrorMsg(null);
    const loaded: string[] = [];
    for (const file of Array.from(files).slice(0, TOTAL_SAMPLES)) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("读取图片失败"));
        reader.readAsDataURL(file);
      });
      loaded.push(dataUrl);
    }
    if (loaded.length > 0) {
      setUploadedPreview(loaded[loaded.length - 1]);
      setFaceLocked(true);
      setFrames((prev) => {
        const next = [...prev, ...loaded].slice(0, TOTAL_SAMPLES);
        framesCountRef.current = next.length;
        return next;
      });
      setLiveHint(`已选择 ${Math.min(TOTAL_SAMPLES, frames.length + loaded.length)} 张照片`);
    }
  };

  const handleSubmit = async () => {
    if (!appendIdentity && !name.trim()) {
      setErrorMsg("请先输入成员姓名");
      return;
    }
    if (frames.length === 0) {
      setErrorMsg("请先完成人像采集或上传照片");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (appendIdentity) {
        const updated = await engineApi.addTemplates(appendIdentity.id, frames);
        pushToast({
          type: "success",
          title: `已更新 ${updated.name}`,
          description: `已新增 ${updated.added_templates} 组高清人像`,
        });
      } else {
        const created = await engineApi.enrollIdentity({
          name: name.trim(),
          role_type: roleType,
          note: note.trim(),
          frames_base64: frames,
        });
        pushToast({
          type: "success",
          title: `已录入 ${created.name}`,
          description: `已保存 ${created.template_count ?? created.frames_used} 组多角度人像，即刻生效`,
        });
      }
      onEnrolled();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存失败，请重试");
    } finally {
      setSubmitting(false);
    }
  };

  const progress = Math.min(1, frames.length / TOTAL_SAMPLES);
  const litTicks = Math.round(progress * TICK_COUNT);
  const done = frames.length >= TOTAL_SAMPLES;
  const rawStreamSrc = `${getEngineBaseUrl()}/api/stream?mode=raw`;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/52 p-4 backdrop-blur-md"
          onClick={() => {
            stopScanning();
            onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={SPRING}
            onClick={(e) => e.stopPropagation()}
            className="prism-popover w-full max-w-md rounded-[22px] p-6"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-[16px] font-semibold text-[var(--ink-primary)]">
                  {appendIdentity ? `重新录入 · ${appendIdentity.name}` : "人像录入"}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                  跟随引导转动头部，自动采集 {TOTAL_SAMPLES} 组多角度人像
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopScanning();
                  onClose();
                }}
                className="prism-btn-ghost p-1.5"
                aria-label="关闭窗口"
              >
                <PrismCloseIcon className="h-4 w-4" />
              </button>
            </div>

            {/* Live Mirrored Face ID Viewfinder with 36 Radial SVG Ticks */}
            <div className="mt-5 flex flex-col items-center">
              <div className="relative flex h-60 w-60 items-center justify-center">
                <svg className="absolute inset-0 h-60 w-60 -rotate-90" viewBox="0 0 240 240">
                  {Array.from({ length: TICK_COUNT }).map((_, i) => {
                    const angle = (i / TICK_COUNT) * Math.PI * 2;
                    const r1 = 104;
                    const r2 = i < litTicks ? 117 : 112;
                    const x1 = 120 + r1 * Math.cos(angle);
                    const y1 = 120 + r1 * Math.sin(angle);
                    const x2 = 120 + r2 * Math.cos(angle);
                    const y2 = 120 + r2 * Math.sin(angle);
                    const isLit = i < litTicks;
                    return (
                      <line
                        key={i}
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={
                          isLit
                            ? done
                              ? "var(--status-ok)"
                              : roleType === "blacklist"
                                ? "var(--status-danger)"
                                : "var(--prism-accent)"
                            : "var(--ink-muted)"
                        }
                        strokeOpacity={isLit ? 0.95 : 0.25}
                        strokeWidth={isLit ? 4 : 2.5}
                        strokeLinecap="round"
                        className="transition-all duration-200"
                      />
                    );
                  })}
                </svg>

                <div className="relative h-48 w-48 overflow-hidden rounded-full border border-[var(--prism-hairline-strong)] bg-[var(--prism-recessed)]">
                  {uploadedPreview ? (
                    <img
                      src={uploadedPreview}
                      alt="Uploaded face preview"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <img
                      src={rawStreamSrc}
                      alt="Face ID live camera"
                      className="h-full w-full object-cover"
                    />
                  )}
                  {done && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.85 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={SPRING}
                      className="absolute inset-0 flex items-center justify-center bg-[var(--status-ok-soft)] backdrop-blur-[1px]"
                    >
                      <div className="flex h-14 w-14 items-center justify-center rounded-full border border-[var(--status-ok)] bg-[var(--prism-card-solid)] text-[var(--status-ok)] shadow-lg">
                        <PrismCheckIcon className="h-7 w-7" />
                      </div>
                    </motion.div>
                  )}
                </div>
              </div>

              {/* Live Guidance & Quality Status */}
              <div className="mt-3 flex flex-col items-center gap-1.5 text-center">
                <div className="text-[13px] font-medium text-[var(--ink-primary)]">{liveHint}</div>
                <div className="font-mono-prism flex items-center gap-2 text-[11.5px] tabular-nums text-[var(--ink-muted)]">
                  <span>
                    进度 {frames.length} / {TOTAL_SAMPLES}
                  </span>
                  {faceLocked && qualityScore !== null && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        qualityScore >= 0.45
                          ? "bg-[var(--status-ok-soft)] text-[var(--status-ok)]"
                          : "bg-[var(--status-warn-soft)] text-[var(--status-warn)]"
                      }`}
                    >
                      清晰度 {(qualityScore * 100).toFixed(0)}
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-3.5 flex items-center gap-2">
                {isScanning ? (
                  <button
                    type="button"
                    onClick={stopScanning}
                    className="prism-btn-danger px-4 py-2 text-[12.5px]"
                  >
                    <PrismStopIcon className="h-3.5 w-3.5" />
                    停止扫描
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={startAutoScan}
                    className="prism-btn-primary px-4 py-2 text-[12.5px]"
                  >
                    {done ? <PrismRotateIcon className="h-4 w-4" /> : <PrismScanFaceIcon className="h-4 w-4" />}
                    {done ? "重新录入" : "开始人像录入"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="prism-btn-subtle px-3.5 py-2 text-[12.5px]"
                >
                  <PrismUploadIcon className="h-4 w-4" />
                  上传照片
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleUploadPhotos(e.target.files)}
                />
              </div>
            </div>

            {!appendIdentity && (
              <div className="mt-5 space-y-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]">
                    身份类型
                  </label>
                  <SegmentedControl<RoleType>
                    fullWidth
                    size="sm"
                    value={roleType}
                    onChange={setRoleType}
                    options={[
                      { value: "owner", label: "机主" },
                      { value: "trusted", label: "信任协作者" },
                      { value: "blacklist", label: "高危黑名单" },
                    ]}
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]">
                    名称
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：机主、同事小李、主管"
                    className="w-full rounded-[10px] border border-[var(--prism-hairline)] bg-[var(--prism-recessed)] px-3.5 py-2 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-placeholder)] outline-none focus:border-[var(--prism-accent)]"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]">
                    备注（可选）
                  </label>
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="例如：宿舍/工位常用白名单"
                    className="w-full rounded-[10px] border border-[var(--prism-hairline)] bg-[var(--prism-recessed)] px-3.5 py-2 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-placeholder)] outline-none focus:border-[var(--prism-accent)]"
                  />
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="mt-3 rounded-[10px] bg-[var(--status-danger-soft)] px-3 py-2 text-xs text-[var(--status-danger)]">
                {errorMsg}
              </div>
            )}

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  stopScanning();
                  onClose();
                }}
                className="prism-btn-subtle px-4 py-2 text-[12.5px]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={submitting || frames.length === 0 || (!appendIdentity && !name.trim())}
                onClick={() => void handleSubmit()}
                className="prism-btn-primary px-5 py-2 text-[12.5px]"
              >
                {submitting && <PrismSpinnerIcon className="h-4 w-4 animate-spin" />}
                {appendIdentity ? "保存更新" : "保存入库"}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
