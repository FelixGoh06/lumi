import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import { AppleSelect } from "../components/AppleSelect";
import { AppleSwitch } from "../components/AppleSwitch";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { PageHeader } from "../components/PageHeader";
import {
  PrismAlertIcon,
  PrismBotFace,
  PrismCloseIcon,
  PrismDownloadIcon,
  PrismEyeIcon,
  PrismFlameIcon,
  PrismSparkIcon,
  PrismTrashIcon,
} from "../components/PrismIcons";
import { engineApi, mediaUrl } from "../services/api";
import { useAppStore } from "../stores/useAppStore";
import type { EventType, PrivacyEvent, WeeklyAuditDay } from "../types";

const SPRING = { type: "spring" as const, stiffness: 400, damping: 32 };

const EVENT_LABEL: Record<EventType, { label: string; colorClass: string }> = {
  peeking_l1: { label: "L1 边缘预警", colorClass: "bg-[var(--status-warn-soft)] text-[var(--status-warn)]" },
  peeking_l2: { label: "L2 切屏拦截", colorClass: "bg-[var(--status-danger-soft)] text-[var(--status-danger)]" },
  peeking_l3: { label: "L3 遮罩/锁屏", colorClass: "bg-[var(--status-danger-soft)] text-[var(--status-danger)]" },
  blacklist_alert: { label: "黑名单直通", colorClass: "border border-[var(--status-danger)]/50 bg-[var(--status-danger-soft)] text-[var(--status-danger)]" },
  mosaic_export: { label: "视频脱敏导出", colorClass: "bg-[var(--prism-accent-soft)] text-[var(--prism-accent)]" },
};

const BLUR_STYLE_LABEL: Record<string, string> = {
  gaussian: "高斯模糊",
  pixelate: "像素马赛克",
  emoji: "趣味贴纸",
};

function formatActionTaken(raw: string): string {
  const parts = raw
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((part) => {
      if (part === "edge_glow_alert") return "屏幕边缘光晕提醒";
      if (part === "screen_lock") return "已锁定系统屏幕";
      if (part === "away_auto_lock") return "离座 15 秒自动锁屏";
      if (part === "disguise_overlay") return "已展开伪装遮罩";
      if (part === "muted") return "已静音";
      if (part === "media_paused") return "已暂停播放";
      if (part.startsWith("switched_to:")) {
        return `已切屏至 ${part.slice("switched_to:".length).trim()}`;
      }
      if (part.startsWith("exported:")) {
        const rest = part.slice("exported:".length).trim();
        const match = rest.match(/^(.*?)\s*\((gaussian|pixelate|emoji)\)\s*$/);
        if (match) {
          return `已导出脱敏视频：${match[1]}（${BLUR_STYLE_LABEL[match[2]] ?? match[2]}）`;
        }
        return `已导出脱敏视频：${rest}`;
      }
      return part;
    });
  return parts.join(" · ") || raw;
}

export function AuditLog() {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const pushToast = useAppStore((s) => s.pushToast);
  const refreshStatus = useAppStore((s) => s.refreshStatus);

  const [eventType, setEventType] = useState("");
  const [events, setEvents] = useState<PrivacyEvent[]>([]);
  const [weekly, setWeekly] = useState<WeeklyAuditDay[]>([]);
  const [previewEvent, setPreviewEvent] = useState<PrivacyEvent | null>(null);
  const [deletingIds, setDeletingIds] = useState<Record<number, boolean>>({});
  const [clearOpen, setClearOpen] = useState(false);

  const loadWeekly = useCallback(async () => {
    try {
      const data = await engineApi.getWeeklySummary(7);
      setWeekly(data);
    } catch {
      // Engine may be initializing
    }
  }, []);

  const loadEvents = useCallback(async () => {
    try {
      const page = await engineApi.listEvents({
        event_type: eventType || undefined,
        limit: 80,
      });
      setEvents(page.items);
    } catch {
      // Engine may be initializing
    }
  }, [eventType]);

  useEffect(() => {
    void loadEvents();
    void loadWeekly();
  }, [loadEvents, loadWeekly]);

  useEffect(() => {
    if (!previewEvent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewEvent(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewEvent]);

  const handleDeleteOne = async (ev: PrivacyEvent) => {
    if (deletingIds[ev.event_id]) return;
    setDeletingIds((prev) => ({ ...prev, [ev.event_id]: true }));
    try {
      await engineApi.deleteEvent(ev.event_id);
      setEvents((prev) => prev.filter((item) => item.event_id !== ev.event_id));
      if (previewEvent?.event_id === ev.event_id) {
        setPreviewEvent(null);
      }
      void refreshStatus();
      void loadWeekly();
      pushToast({
        type: "success",
        title: "已删除该条记录",
      });
    } catch (err) {
      pushToast({
        type: "error",
        title: "删除失败",
        description: err instanceof Error ? err.message : "请重启应用后重试",
      });
    } finally {
      setDeletingIds((prev) => {
        const next = { ...prev };
        delete next[ev.event_id];
        return next;
      });
    }
  };

  const handleClear = async () => {
    try {
      const res = await engineApi.clearEvents();
      setEvents([]);
      setPreviewEvent(null);
      void refreshStatus();
      void loadWeekly();
      pushToast({
        type: "success",
        title: "审计日志已清空",
        description: `共清理 ${res.deleted} 条记录与关联抓拍图`,
      });
    } catch (err) {
      pushToast({
        type: "error",
        title: "清空失败",
        description: err instanceof Error ? err.message : "请重试",
      });
    } finally {
      setClearOpen(false);
    }
  };

  const previewUrl = previewEvent ? mediaUrl(previewEvent.snapshot_url) : null;
  const previewMeta = previewEvent
    ? (EVENT_LABEL[previewEvent.event_type] ?? {
        label: previewEvent.event_type,
        colorClass: "bg-[var(--rail-active-bg)] text-[var(--ink-primary)]",
      })
    : null;

  const maxBarValue = Math.max(
    1,
    ...weekly.map((d) => d.peeking_count + d.masked_count),
  );
  const weeklyPeekingTotal = weekly.reduce((sum, d) => sum + d.peeking_count, 0);
  const weeklyMaskedTotal = weekly.reduce((sum, d) => sum + d.masked_count, 0);

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING}
      className="space-y-5"
    >
      <PageHeader
        title="安全审计日志"
        subtitle="抓拍缩略图默认模糊防社死，支持点击放大与自动焚毁"
      />

      {/* Weekly Privacy Protection Mini Bar Chart */}
      <div className="prism-card rounded-[16px] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14.5px] font-semibold text-[var(--ink-primary)]">
              本周隐私防护趋势
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--ink-muted)]">
              统计近 7 天偷窥拦截与视频脱敏保护次数
            </p>
          </div>
          <div className="flex items-center gap-4 text-[12px] tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-[var(--ink-secondary)]">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--status-danger)]" />
              拦截 <strong className="font-semibold text-[var(--ink-primary)]">{weeklyPeekingTotal}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5 text-[var(--ink-secondary)]">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--prism-accent)]" />
              脱敏 <strong className="font-semibold text-[var(--ink-primary)]">{weeklyMaskedTotal}</strong>
            </span>
          </div>
        </div>

        <div className="mt-5 grid h-28 grid-cols-7 items-end gap-2.5">
          {(weekly.length > 0
            ? weekly
            : [
                { date: "1", label: "周一", peeking_count: 0, masked_count: 0 },
                { date: "2", label: "周二", peeking_count: 0, masked_count: 0 },
                { date: "3", label: "周三", peeking_count: 0, masked_count: 0 },
                { date: "4", label: "周四", peeking_count: 0, masked_count: 0 },
                { date: "5", label: "周五", peeking_count: 0, masked_count: 0 },
                { date: "6", label: "周六", peeking_count: 0, masked_count: 0 },
                { date: "7", label: "今天", peeking_count: 0, masked_count: 0 },
              ]
          ).map((day) => {
            const total = day.peeking_count + day.masked_count;
            const peekPct = total > 0 ? Math.max(8, (day.peeking_count / maxBarValue) * 100) : 0;
            const maskPct = total > 0 ? Math.max(8, (day.masked_count / maxBarValue) * 100) : 0;
            return (
              <div
                key={day.date}
                title={`${day.label}：拦截 ${day.peeking_count} 次 · 脱敏 ${day.masked_count} 人次`}
                className="group flex h-full flex-col items-center justify-end gap-1.5"
              >
                <div className="relative flex h-20 w-full max-w-[32px] flex-col justify-end overflow-hidden rounded-[6px] bg-[var(--prism-recessed)] p-[2px]">
                  {total === 0 ? (
                    <div className="h-[3px] w-full rounded-full bg-[var(--border-crisp)]" />
                  ) : (
                    <div className="flex h-full w-full flex-col justify-end gap-[2px]">
                      {day.masked_count > 0 && (
                        <div
                          className="w-full rounded-[4px] bg-[var(--prism-accent)] transition-all duration-300"
                          style={{ height: `${Math.min(100, maskPct)}%` }}
                        />
                      )}
                      {day.peeking_count > 0 && (
                        <div
                          className="w-full rounded-[4px] bg-[var(--status-danger)] transition-all duration-300"
                          style={{ height: `${Math.min(100, peekPct)}%` }}
                        />
                      )}
                    </div>
                  )}
                </div>
                <span
                  className={`text-[11px] tabular-nums ${
                    day.label === "今天"
                      ? "font-semibold text-[var(--ink-primary)]"
                      : "text-[var(--ink-muted)]"
                  }`}
                >
                  {day.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Toolbar */}
      <div className="prism-card flex flex-wrap items-center justify-between gap-4 rounded-[16px] p-4">
        <div className="w-52">
          <AppleSelect
            value={eventType}
            onChange={setEventType}
            placeholder="全部事件类型"
            options={[
              { value: "", label: "全部事件类型" },
              { value: "peeking_l1", label: "L1 边缘预警" },
              { value: "peeking_l2", label: "L2 切屏拦截" },
              { value: "peeking_l3", label: "L3 遮罩 / 锁屏" },
              { value: "blacklist_alert", label: "黑名单直通告警" },
              { value: "mosaic_export", label: "视频脱敏导出" },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="prism-surface flex items-center gap-2 rounded-[10px] px-3 py-1.5">
            <PrismFlameIcon className="h-3.5 w-3.5 text-[var(--status-warn)]" />
            <span className="text-xs font-medium text-[var(--ink-primary)]">
              24h 自动焚毁抓拍
            </span>
            <AppleSwitch
              size="sm"
              checked={settings.auto_burn_24h}
              onChange={(v) => void updateSettings({ auto_burn_24h: v })}
            />
          </div>

          <a
            href={engineApi.exportCsvUrl()}
            download="lumi_audit_log.csv"
            className="prism-btn-primary px-3.5 py-2 text-xs"
          >
            <PrismDownloadIcon className="h-3.5 w-3.5" />
            导出 CSV
          </a>

          <button
            type="button"
            onClick={() => setClearOpen(true)}
            className="prism-btn-danger px-3.5 py-2 text-xs"
          >
            <PrismTrashIcon className="h-3.5 w-3.5" />
            清空日志
          </button>
        </div>
      </div>

      {/* Timeline Cards */}
      {events.length === 0 ? (
        <div className="prism-card flex flex-col items-center justify-center rounded-[16px] p-14 text-center">
          <PrismBotFace state="safe" className="h-14 w-14 opacity-95" />
          <div className="mt-3 text-[14px] font-semibold text-[var(--ink-primary)]">
            暂无安全审计记录
          </div>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            发生偷窥拦截或完成离线视频脱敏导出后，事件将自动记录于此
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {events.map((ev) => {
            const meta = EVENT_LABEL[ev.event_type] ?? {
              label: ev.event_type,
              colorClass: "bg-[var(--rail-active-bg)] text-[var(--ink-primary)]",
            };
            const snapUrl = mediaUrl(ev.snapshot_url);
            const isDeleting = Boolean(deletingIds[ev.event_id]);

            return (
              <div
                key={ev.event_id}
                className="prism-card flex items-center justify-between gap-4 rounded-[16px] p-4"
              >
                <div className="flex min-w-0 flex-1 items-center gap-4">
                  {snapUrl ? (
                    <button
                      type="button"
                      onClick={() => setPreviewEvent(ev)}
                      title="点击放大查看原图"
                      className="group relative h-16 w-24 shrink-0 cursor-zoom-in overflow-hidden rounded-[10px] border border-[var(--prism-hairline)] bg-black"
                    >
                      <img
                        src={snapUrl}
                        alt="Alert snapshot"
                        className="h-full w-full object-cover blur-md transition duration-200 group-hover:scale-105 group-hover:blur-0"
                      />
                      <span className="absolute inset-0 flex items-center justify-center bg-black/30 text-white transition-opacity group-hover:opacity-0">
                        <PrismEyeIcon className="h-4 w-4" />
                      </span>
                    </button>
                  ) : (
                    <div className="flex h-16 w-24 shrink-0 items-center justify-center rounded-[10px] border border-[var(--prism-hairline)] bg-[var(--prism-recessed)] text-[var(--ink-muted)]">
                      {ev.event_type === "mosaic_export" ? (
                        <PrismSparkIcon className="h-5 w-5 text-[var(--prism-accent)]" />
                      ) : (
                        <PrismAlertIcon className="h-5 w-5 opacity-60" />
                      )}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-medium ${meta.colorClass}`}
                      >
                        {meta.label}
                      </span>
                      <span className="font-mono-prism text-[11px] tabular-nums text-[var(--ink-muted)]">
                        {ev.event_type === "mosaic_export"
                          ? `保护 ${ev.stranger_count} 人次`
                          : `画面陌生人 ${ev.stranger_count} 人`}
                      </span>
                    </div>
                    <div className="mt-1.5 truncate text-[13px] font-medium text-[var(--ink-primary)]">
                      {formatActionTaken(ev.action_taken)}
                    </div>
                    <div className="font-mono-prism mt-0.5 text-[10.5px] tabular-nums text-[var(--ink-muted)]">
                      {ev.created_at.replace("T", " ").slice(0, 19)}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => void handleDeleteOne(ev)}
                  title="删除这条记录"
                  aria-label="删除这条记录"
                  className="shrink-0 cursor-pointer rounded-[10px] p-2 text-[var(--ink-muted)] transition-colors hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <PrismTrashIcon className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Full-size Obsidian Prism Photo Lightbox */}
      <AnimatePresence>
        {previewEvent && previewUrl && previewMeta && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setPreviewEvent(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/68 p-6 backdrop-blur-md"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              transition={SPRING}
              onClick={(e) => e.stopPropagation()}
              className="prism-popover flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-[18px]"
            >
              <div className="flex items-center justify-between gap-3 border-b border-[var(--prism-hairline)] px-5 py-3.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-medium ${previewMeta.colorClass}`}
                  >
                    {previewMeta.label}
                  </span>
                  <span className="truncate text-[13px] font-medium text-[var(--ink-primary)]">
                    {formatActionTaken(previewEvent.action_taken)}
                  </span>
                  <span className="font-mono-prism text-[11px] tabular-nums text-[var(--ink-muted)]">
                    {previewEvent.created_at.replace("T", " ").slice(0, 19)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewEvent(null)}
                  aria-label="关闭大图预览"
                  className="prism-btn-ghost p-1.5"
                >
                  <PrismCloseIcon className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-1 items-center justify-center overflow-auto bg-[var(--prism-recessed)] p-4">
                <img
                  src={previewUrl}
                  alt="抓拍大图"
                  className="max-h-[68vh] max-w-full rounded-[12px] border border-[var(--prism-hairline)] object-contain shadow-md"
                />
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-[var(--prism-hairline)] px-5 py-3">
                <span className="font-mono-prism text-[11px] tabular-nums text-[var(--ink-muted)]">
                  画面陌生人 {previewEvent.stranger_count} 人 · 按 Esc 关闭
                </span>
                <button
                  type="button"
                  disabled={Boolean(deletingIds[previewEvent.event_id])}
                  onClick={() => void handleDeleteOne(previewEvent)}
                  className="prism-btn-danger px-3.5 py-1.5 text-xs disabled:opacity-45"
                >
                  <PrismTrashIcon className="h-3.5 w-3.5" />
                  删除这条记录
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={clearOpen}
        title="清空全部审计日志"
        description="将清空所有安全记录及关联抓拍图片，此操作不可恢复。"
        confirmLabel="清空"
        destructive
        onConfirm={() => void handleClear()}
        onCancel={() => setClearOpen(false)}
      />
    </motion.div>
  );
}
