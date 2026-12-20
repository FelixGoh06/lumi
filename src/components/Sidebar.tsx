import { motion } from "framer-motion";
import type { ReactNode } from "react";
import prismBotIcon from "../assets/prism-bot.png";
import { useAppStore } from "../stores/useAppStore";
import type { PageRoute, PrismAccent, PrismTheme } from "../types";
import {
  PrismAuditIcon,
  PrismIdentitiesIcon,
  PrismOverviewIcon,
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
    label: "跟随系统",
    bg: "linear-gradient(135deg, #f6f8fc 50%, #14151a 50%)",
    ring: "rgba(100,116,139,0.45)",
  },
  { id: "crystal", label: "水晶白", bg: "#f6f8fc", ring: "rgba(15,23,42,0.26)" },
  { id: "alabaster", label: "暖雪白", bg: "#faf7f2", ring: "rgba(68,52,36,0.28)" },
  { id: "obsidian", label: "黑曜石", bg: "#0e0e11", ring: "rgba(255,255,255,0.28)" },
  { id: "charcoal", label: "暖炭黑", bg: "#241f1b", ring: "rgba(244,232,214,0.34)" },
];

const ACCENT_DOTS: { id: PrismAccent; label: string; color: string }[] = [
  { id: "cobalt", label: "Cobalt", color: "#60a5fa" },
  { id: "iris", label: "Iris", color: "#a78bfa" },
  { id: "amber", label: "Amber", color: "#f2b84b" },
  { id: "mono", label: "Mono", color: "#94a3b8" },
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

  const dotColor =
    shieldState === "triggered"
      ? "bg-[var(--status-danger)]"
      : shieldState === "warning"
        ? "bg-[var(--status-warn)]"
        : "bg-[var(--status-ok)]";

  return (
    <aside className="prism-sidebar flex h-full w-[232px] shrink-0 flex-col justify-between select-none">
      <div>
        {/* macOS overlay traffic lights spacer & drag zone */}
        <div className="titlebar-drag h-11 w-full" />

        {/* Grokbot-style Prism Bot Brand Header */}
        <div className="mb-6 flex items-center gap-3 px-4">
          <div className="relative h-10 w-10 shrink-0">
            <img
              src={prismBotIcon}
              alt="Lumi"
              className="h-10 w-10 rounded-[11px] border border-[var(--prism-hairline-strong)] object-cover shadow-sm"
            />
            <span
              className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--prism-rail)] ${dotColor}`}
            />
          </div>
          <div className="min-w-0">
            <div className="truncate text-[14px] leading-tight font-semibold tracking-tight text-[var(--ink-primary)]">
              Lumi
            </div>
            <div className="mt-0.5 truncate text-[10.5px] text-[var(--ink-muted)]">
              离线隐私守护
            </div>
          </div>
        </div>

        {/* Navigation Rail with Obsidian Prism Vertical Optical Blade */}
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
                      className="absolute inset-0 rounded-[10px] border border-[var(--prism-hairline)] bg-[var(--rail-active-bg)]"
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

      {/* Footer: 4-Theme / 4-Accent Optical Switcher + Local ONNX Status */}
      <div className="space-y-2.5 p-3">
        <div className="prism-surface rounded-[12px] px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-medium text-[var(--ink-muted)]">主题棱镜</span>
            <div className="flex items-center gap-1.5">
              {THEME_SWATCHES.map((t) => {
                const selected = prismTheme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    title={t.label}
                    aria-label={t.label}
                    onClick={() => setPrismTheme(t.id)}
                    style={{
                      background: t.bg,
                      boxShadow: selected
                        ? `0 0 0 1.5px var(--prism-accent), 0 0 0 3px var(--prism-rail)`
                        : `inset 0 0 0 1px ${t.ring}`,
                    }}
                    className="h-4 w-4 cursor-pointer rounded-full transition-transform hover:scale-110"
                  />
                );
              })}
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-[var(--prism-hairline)] pt-2">
            <span className="text-[10.5px] font-medium text-[var(--ink-muted)]">光学色泽</span>
            <div className="flex items-center gap-2">
              {ACCENT_DOTS.map((a) => {
                const selected = prismAccent === a.id;
                return (
                  <button
                    key={a.id}
                    type="button"
                    title={a.label}
                    aria-label={a.label}
                    onClick={() => setPrismAccent(a.id)}
                    style={{
                      background: a.color,
                      boxShadow: selected
                        ? `0 0 0 2px var(--prism-rail), 0 0 0 3.5px ${a.color}`
                        : "none",
                      opacity: selected ? 1 : 0.65,
                    }}
                    className="h-2.5 w-2.5 cursor-pointer rounded-full transition-all hover:scale-125 hover:opacity-100"
                  />
                );
              })}
            </div>
          </div>
        </div>

        <div className="prism-surface flex items-center gap-2 rounded-[12px] px-3 py-2.5">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} />
          <span className="truncate text-[11px] font-medium text-[var(--ink-secondary)]">
            离线运行 · 数据仅存本机
          </span>
        </div>
      </div>
    </aside>
  );
}
