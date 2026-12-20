import { motion } from "framer-motion";
import { useAppStore } from "../stores/useAppStore";
import { PrismBotFace, PrismUnlockIcon } from "./PrismIcons";

export function StatusPill() {
  const connected = useAppStore((s) => s.connected);
  const engineReady = useAppStore((s) => s.engineReady);
  const shieldState = useAppStore((s) => s.shieldState);
  const shieldLocked = useAppStore((s) => s.shieldLocked);
  const areaClearReady = useAppStore((s) => s.areaClearReady);
  const settings = useAppStore((s) => s.settings);
  const resumeShield = useAppStore((s) => s.resumeShield);

  let dotClass = "bg-[var(--status-ok)]";
  let botState: "safe" | "warning" | "triggered" | "sleep" = "safe";
  let label = "护盾值守中";

  if (!engineReady || !connected) {
    dotClass = "bg-[var(--status-warn)]";
    botState = "warning";
    label = "正在启动";
  } else if (!settings.shield_enabled) {
    dotClass = "bg-[var(--ink-placeholder)]";
    botState = "sleep";
    label = "护盾已暂停";
  } else if (areaClearReady && shieldLocked) {
    dotClass = "bg-[var(--status-ok)]";
    botState = "safe";
    label = "区域安全 · 待恢复";
  } else if (shieldState === "triggered") {
    dotClass = "bg-[var(--status-danger)]";
    botState = "triggered";
    label = "已触发拦截";
  } else if (shieldState === "warning") {
    dotClass = "bg-[var(--status-warn)]";
    botState = "warning";
    label = "边缘预警中";
  }

  return (
    <motion.div
      layout
      className="titlebar-no-drag prism-card-plain inline-flex items-center gap-2 rounded-full px-3.5 py-1 text-[12px] backdrop-blur-xl"
    >
      <PrismBotFace state={botState} className="h-5 w-5 shrink-0" />
      <span className="relative flex h-2 w-2">
        <span
          className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-45 ${dotClass}`}
        />
        <span className={`relative inline-flex h-2 w-2 rounded-full ${dotClass}`} />
      </span>
      <span className="font-medium text-[var(--ink-primary)]">{label}</span>
      {shieldLocked && (
        <button
          type="button"
          onClick={() => void resumeShield()}
          className="prism-btn-subtle ml-1 rounded-full px-2.5 py-0.5 text-[11px]"
        >
          <PrismUnlockIcon className="h-3 w-3" />
          恢复
        </button>
      )}
    </motion.div>
  );
}
