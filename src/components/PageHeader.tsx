import type { ReactNode } from "react";
import { StatusPill } from "./StatusPill";

interface PageHeaderProps {
  title: string;
  subtitle: string;
  actions?: ReactNode;
}

/**
 * Unified top header shared across all 5 pages.
 * Keeps macOS WKWebView `data-tauri-drag-region` active across the title strip.
 */
export function PageHeader({ title, subtitle, actions }: PageHeaderProps) {
  return (
    <header
      data-tauri-drag-region
      className="titlebar-drag mb-5 flex flex-wrap items-center justify-between gap-3 pt-1 select-none"
    >
      <div className="pointer-events-none min-w-0">
        <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-[var(--ink-primary)]">
          {title}
        </h1>
        <p className="mt-1 truncate text-[13px] font-normal text-[var(--ink-muted)]">
          {subtitle}
        </p>
      </div>

      <div className="titlebar-no-drag flex flex-wrap items-center gap-2.5">
        {actions}
        <StatusPill />
      </div>
    </header>
  );
}
