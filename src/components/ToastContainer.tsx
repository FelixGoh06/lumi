import { AnimatePresence, motion } from "framer-motion";
import { useAppStore } from "../stores/useAppStore";
import {
  PrismAlertIcon,
  PrismCheckCircleIcon,
  PrismCloseCircleIcon,
  PrismCloseIcon,
  PrismInfoIcon,
} from "./PrismIcons";

const SPRING = { type: "spring" as const, stiffness: 420, damping: 32 };

export function ToastContainer() {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  return (
    <div className="pointer-events-none fixed right-5 bottom-5 z-50 flex w-80 flex-col gap-2">
      <AnimatePresence>
        {toasts.map((t) => {
          const icon =
            t.type === "success" ? (
              <PrismCheckCircleIcon className="h-4 w-4 shrink-0 text-[var(--status-ok)]" />
            ) : t.type === "warning" ? (
              <PrismAlertIcon className="h-4 w-4 shrink-0 text-[var(--status-warn)]" />
            ) : t.type === "error" ? (
              <PrismCloseCircleIcon className="h-4 w-4 shrink-0 text-[var(--status-danger)]" />
            ) : (
              <PrismInfoIcon className="h-4 w-4 shrink-0 text-[var(--prism-accent)]" />
            );

          return (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 14, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 20, scale: 0.96 }}
              transition={SPRING}
              className="prism-popover pointer-events-auto flex items-start gap-3 rounded-[14px] px-4 py-3"
            >
              <div className="mt-0.5">{icon}</div>
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-semibold text-[var(--ink-primary)]">{t.title}</div>
                {t.description && (
                  <div className="mt-0.5 text-[11.5px] leading-snug text-[var(--ink-muted)]">
                    {t.description}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="prism-btn-ghost p-1"
                aria-label="关闭提示"
              >
                <PrismCloseIcon className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
