import { motion } from "framer-motion";
import { useAppStore } from "../stores/useAppStore";
import { PrismBotFace, PrismMiniHudIcon, PrismUnlockIcon } from "./PrismIcons";

export function StatusPill() {
  const connected = useAppStore((s) => s.connected);
  const engineReady = useAppStore((s) => s.engineReady);
  const shieldState = useAppStore((s) => s.shieldState);
  const shieldLocked = useAppStore((s) => s.shieldLocked);
  const areaClearReady = useAppStore((s) => s.areaClearReady);
  const settings = useAppStore((s) => s.settings);
  const telemetry = useAppStore((s) => s.telemetry);
  const miniHudVisible = useAppStore((s) => s.miniHudVisible);
  const toggleMiniHud = useAppStore((s) => s.toggleMiniHud);
  const resumeShield = useAppStore((s) => s.resumeShield);

  let dotClass = "bg-[var(--status-ok)]";
  let botState: "safe" | "warning" | "triggered" | "sleep" = "safe";
  let label = "守护中";

  if (!engineReady || !connected) {
    dotClass = "bg-[var(--status-warn)]";
    botState = "warning";
    label = "启动中";
  } else if (!settings.shield_enabled) {
    dotClass = "bg-[var(--ink-placeholder)]";
    botState = "sleep";
    label = "已暂停";
  } else if (areaClearReady && shieldLocked) {
    dotClass = "bg-[var(--status-ok)]";
    botState = "safe";
    label = "安全 · 待恢复";
  } else if (shieldState === "triggered") {
    dotClass = "bg-[var(--status-danger)]";
    botState = "triggered";
    label = "已拦截";
  } else if (shieldState === "warning") {
    dotClass = "bg-[var(--status-warn)]";
    botState = "warning";
    label = "预警中";
  }

  const showMetrics = engineReady && connected && telemetry && settings.shield_enabled;
  const fpsText = showMetrics ? `${Math.round(telemetry.fps)} FPS` : null;
  const cpuText = showMetrics ? `CPU ${telemetry.cpu_percent.toFixed(1)}%` : null;

  return (
    <motion.div
      layout
      data-tauri-drag-region
      className="titlebar-drag prism-card-plain inline-flex items-center gap-2 rounded-full py-1 pr-1.5 pl-2.5 text-[12px] select-none"
    >
      <PrismBotFace state={botState} className="pointer-events-none h-4.5 w-4.5 shrink-0" />
      <span className="pointer-events-none relative flex h-2 w-2 shrink-0">
        <span
          className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-45 ${dotClass}`}
        />
        <span className={`relative inline-flex h-2 w-2 rounded-full ${dotClass}`} />
      </span>
      <span className="pointer-events-none font-medium text-[var(--ink-primary)] whitespace-nowrap">
        {label}
      </span>

      {showMetrics && (
        <span className="pointer-events-none hidden items-center gap-1.5 text-[11.5px] font-normal tabular-nums text-[var(--ink-muted)] sm:inline-flex">
          <span className="opacity-45">·</span>
          <span>{fpsText}</span>
          <span className="opacity-45">·</span>
          <span>{cpuText}</span>
        </span>
      )}

      {shieldLocked && (
        <button
          type="button"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => void resumeShield()}
          className="titlebar-no-drag prism-btn-subtle pointer-events-auto rounded-full px-2.5 py-0.5 text-[11px]"
        >
          <PrismUnlockIcon className="h-3 w-3" />
          恢复
        </button>
      )}

      <button
        type="button"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => void toggleMiniHud()}
        title={miniHudVisible ? "隐藏桌面灵动小胶囊" : "显示桌面灵动小胶囊"}
        aria-label="切换灵动小胶囊"
        className={`titlebar-no-drag pointer-events-auto flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors ${
          miniHudVisible
            ? "bg-[var(--prism-accent-soft)] text-[var(--prism-accent)]"
            : "text-[var(--ink-muted)] hover:bg-[var(--prism-hover)] hover:text-[var(--ink-primary)]"
        }`}
      >
        <PrismMiniHudIcon className="h-3.5 w-3.5" />
      </button>
    </motion.div>
  );
}
