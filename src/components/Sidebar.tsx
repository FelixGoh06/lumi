import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useRef, useState, type ReactNode } from "react";
import prismBotIcon from "../assets/prism-bot.png";
import { useAppStore } from "../stores/useAppStore";
import type { PageRoute, PrismAccent, PrismTheme } from "../types";
import { AppleSwitch } from "./AppleSwitch";
import {
  PrismAuditIcon,
  PrismIdentitiesIcon,
  PrismOverviewIcon,
  PrismSettingsIcon,
  PrismShieldIcon,
  PrismStudioIcon,
} from "./PrismIcons";

interface NavItem {
  id: PageRoute;
  label: string;
  icon: ReactNode;
}

const NAV_ITEMS: NavItem[] = [
  { id: "dashboard", label: "守护总览", icon: <PrismOverviewIcon className="h-[17px] w-[17px]" /> },
  { id: "shield", label: "防偷窥与老板键", icon: <PrismShieldIcon className="h-[17px] w-[17px]" /> },
  { id: "studio", label: "脱敏工作台", icon: <PrismStudioIcon className="h-[17px] w-[17px]" /> },
  { id: "identities", label: "身份特征库", icon: <PrismIdentitiesIcon className="h-[17px] w-[17px]" /> },
  { id: "audit", label: "安全审计日志", icon: <PrismAuditIcon className="h-[17px] w-[17px]" /> },
];

const THEME_SWATCHES: { id: PrismTheme; label: string; bg: string; ring: string }[] = [
  {
    id: "system",
    label: "自动",
    bg: "linear-gradient(135deg, #f3f4f6 50%, #111318 50%)",
    ring: "rgba(100,116,139,0.45)",
  },
  { id: "crystal", label: "浅色", bg: "#f3f4f6", ring: "rgba(15,23,42,0.22)" },
  { id: "alabaster", label: "暖纸", bg: "#f5f2ec", ring: "rgba(68,52,36,0.24)" },
  { id: "obsidian", label: "深色", bg: "#0e0f12", ring: "rgba(255,255,255,0.25)" },
];

const ACCENT_DOTS: { id: PrismAccent; label: string; color: string }[] = [
  { id: "cobalt", label: "海蓝", color: "#3b82f6" },
  { id: "iris", label: "鸢尾", color: "#8b5cf6" },
  { id: "amber", label: "琥珀", color: "#f59e0b" },
  { id: "mono", label: "石墨", color: "#64748b" },
];

const SPRING = { type: "spring" as const, stiffness: 420, damping: 32 };

export function Sidebar() {
  const activePage = useAppStore((s) => s.activePage);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const prismTheme = useAppStore((s) => s.prismTheme);
  const setPrismTheme = useAppStore((s) => s.setPrismTheme);
  const prismAccent = useAppStore((s) => s.prismAccent);
  const setPrismAccent = useAppStore((s) => s.setPrismAccent);
  const shieldState = useAppStore((s) => s.shieldState);
  const miniHudVisible = useAppStore((s) => s.miniHudVisible);
  const toggleMiniHud = useAppStore((s) => s.toggleMiniHud);

  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!popoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPopoverOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [popoverOpen]);

  const dotColor =
    shieldState === "triggered"
      ? "bg-[var(--status-danger)]"
      : shieldState === "warning"
        ? "bg-[var(--status-warn)]"
        : "bg-[var(--status-ok)]";

  return (
    <aside className="prism-sidebar flex h-full w-[226px] shrink-0 flex-col justify-between select-none">
      <div>
        {/* macOS overlay traffic lights spacer & drag zone */}
        <div data-tauri-drag-region className="titlebar-drag h-11 w-full" />

        {/* Grokbot-style Lumi Brand Header */}
        <div
          data-tauri-drag-region
          className="titlebar-drag mb-6 flex items-center gap-3 px-4"
        >
          <div className="pointer-events-none relative h-10 w-10 shrink-0">
            <img
              src={prismBotIcon}
              alt="Lumi"
              className="h-10 w-10 rounded-[11px] border border-[var(--border-crisp)] object-cover"
            />
            {/* Online indicator with crisp 2.5px sidebar-matched ring buffer */}
            <span
              className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ${dotColor}`}
              style={{ boxShadow: "0 0 0 2.5px var(--prism-rail)" }}
            />
          </div>
          <div className="pointer-events-none min-w-0">
            <div className="truncate text-[14.5px] leading-tight font-semibold tracking-tight text-[var(--ink-primary)]">
              Lumi
            </div>
            <div className="mt-0.5 truncate text-[11px] font-normal text-[var(--ink-muted)]">
              离线隐私守护
            </div>
          </div>
        </div>

        {/* Navigation Rail */}
        <nav className="flex flex-col gap-1 px-2.5">
          {NAV_ITEMS.map((item) => {
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                className={`relative flex cursor-pointer items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-[13px] font-medium transition-colors ${
                  active
                    ? "text-[var(--ink-primary)]"
                    : "text-[var(--ink-muted)] hover:bg-[var(--prism-hover)] hover:text-[var(--ink-primary)]"
                }`}
              >
                {active && (
                  <>
                    <motion.span
                      layoutId="sidebar-active-surface"
                      transition={SPRING}
                      className="absolute inset-0 rounded-[10px] border border-[var(--border-crisp)] bg-[var(--rail-active-bg)]"
                    />
                    <motion.span
                      layoutId="sidebar-active-blade"
                      transition={SPRING}
                      style={{ background: "var(--rail-blade)" }}
                      className="absolute top-2 bottom-2 left-0 w-[2.5px] rounded-full"
                    />
                  </>
                )}
                <span className="relative z-10">{item.icon}</span>
                <span className="relative z-10 truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Minimalist Footer with Theme Popover */}
      <div ref={popoverRef} className="relative p-3">
        <AnimatePresence>
          {popoverOpen && (
            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.97 }}
              transition={{ duration: 0.16 }}
              className="prism-popover absolute right-3 bottom-14 left-3 z-50 space-y-3 rounded-[14px] p-3.5"
            >
              <div>
                <div className="mb-2 text-[11px] font-medium text-[var(--ink-muted)]">
                  外观主题
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {THEME_SWATCHES.map((t) => {
                    const selected =
                      prismTheme === t.id || (t.id === "obsidian" && prismTheme === "charcoal");
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setPrismTheme(t.id)}
                        className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-[9px] border px-1.5 py-2 text-[11px] font-medium transition-colors ${
                          selected
                            ? "border-[var(--prism-accent)] bg-[var(--prism-accent-soft)] text-[var(--ink-primary)]"
                            : "border-transparent text-[var(--ink-muted)] hover:bg-[var(--prism-hover)] hover:text-[var(--ink-primary)]"
                        }`}
                      >
                        <span
                          className="h-4 w-4 rounded-full"
                          style={{
                            background: t.bg,
                            boxShadow: `inset 0 0 0 1px ${t.ring}`,
                          }}
                        />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-[var(--border-crisp)] pt-3">
                <div className="mb-2 text-[11px] font-medium text-[var(--ink-muted)]">
                  强调色
                </div>
                <div className="flex items-center justify-between gap-2">
                  {ACCENT_DOTS.map((a) => {
                    const selected = prismAccent === a.id;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        title={a.label}
                        aria-label={a.label}
                        onClick={() => setPrismAccent(a.id)}
                        className={`flex flex-1 cursor-pointer flex-col items-center gap-1 rounded-[8px] py-1.5 transition-colors ${
                          selected ? "bg-[var(--rail-active-bg)]" : "hover:bg-[var(--prism-hover)]"
                        }`}
                      >
                        <span
                          className="h-3.5 w-3.5 rounded-full"
                          style={{
                            background: a.color,
                            boxShadow: selected
                              ? `0 0 0 2px var(--prism-card-solid), 0 0 0 3.5px ${a.color}`
                              : "none",
                          }}
                        />
                        <span className="text-[10px] font-medium text-[var(--ink-muted)]">
                          {a.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-[var(--border-crisp)] pt-3">
                <div>
                  <div className="text-[11.5px] font-medium text-[var(--ink-primary)]">
                    灵动小胶囊
                  </div>
                  <div className="text-[10.5px] text-[var(--ink-muted)]">
                    桌面置顶状态浮窗
                  </div>
                </div>
                <AppleSwitch
                  size="sm"
                  checked={miniHudVisible}
                  onChange={(v) => void toggleMiniHud(v)}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="flex items-center justify-between rounded-[11px] border border-[var(--border-crisp)] bg-[var(--prism-surface)] px-3 py-2">
          <div className="flex min-w-0 items-center gap-2 text-[11.5px] font-medium text-[var(--ink-secondary)]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-ok)]" />
            <span className="truncate">完全离线 · 仅存本机</span>
          </div>
          <button
            type="button"
            onClick={() => setPopoverOpen((v) => !v)}
            aria-label="外观与悬浮设置"
            title="外观主题与灵动小胶囊"
            className={`flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[8px] transition-colors ${
              popoverOpen
                ? "bg-[var(--prism-accent-soft)] text-[var(--prism-accent)]"
                : "text-[var(--ink-muted)] hover:bg-[var(--prism-hover)] hover:text-[var(--ink-primary)]"
            }`}
          >
            <PrismSettingsIcon className="h-4 w-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}
