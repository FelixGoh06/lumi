import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PrismCheckIcon, PrismChevronDownIcon } from "./PrismIcons";

export interface SelectOption {
  value: string;
  label: string;
  subtitle?: string;
}

interface AppleSelectProps {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
}

interface MenuCoords {
  top: number;
  left: number;
  width: number;
  openUp: boolean;
}

const SPRING = { type: "spring" as const, stiffness: 420, damping: 32 };
const ESTIMATED_MENU_HEIGHT = 220;

export function AppleSelect({
  options,
  value,
  onChange,
  placeholder = "请选择...",
  disabled = false,
}: AppleSelectProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords>({
    top: 0,
    left: 0,
    width: 0,
    openUp: false,
  });
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const updateCoords = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUp = spaceBelow < ESTIMATED_MENU_HEIGHT && spaceAbove > spaceBelow;
    setCoords({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left: rect.left,
      width: rect.width,
      openUp,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updateCoords();
  }, [open, updateCoords]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onViewportChange = () => updateCoords();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, updateCoords]);

  const selected = options.find((o) => o.value === value);

  const menu =
    typeof document !== "undefined"
      ? createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                ref={menuRef}
                initial={{ opacity: 0, y: coords.openUp ? 4 : -4, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: coords.openUp ? 4 : -4, scale: 0.98 }}
                transition={SPRING}
                style={{
                  position: "fixed",
                  left: coords.left,
                  top: coords.top,
                  width: coords.width,
                  transform: coords.openUp ? "translateY(-100%)" : undefined,
                }}
                className="prism-popover z-[70] max-h-60 overflow-y-auto rounded-[12px] p-1.5"
              >
                {options.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-[var(--ink-muted)]">暂无可选窗口</div>
                ) : (
                  options.map((opt) => {
                    const isSelected = opt.value === value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          onChange(opt.value);
                          setOpen(false);
                        }}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] px-3 py-2 text-left text-[12.5px] transition-colors ${
                          isSelected
                            ? "bg-[var(--seg-active-bg)] text-[var(--ink-primary)]"
                            : "text-[var(--ink-secondary)] hover:bg-[var(--prism-hover)] hover:text-[var(--ink-primary)]"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium">{opt.label}</div>
                          {opt.subtitle && opt.subtitle !== opt.label && (
                            <div className="font-mono-prism truncate text-[10.5px] text-[var(--ink-muted)]">
                              {opt.subtitle}
                            </div>
                          )}
                        </div>
                        {isSelected && (
                          <PrismCheckIcon className="h-3.5 w-3.5 shrink-0 text-[var(--prism-accent)]" />
                        )}
                      </button>
                    );
                  })
                )}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )
      : null;

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border border-[var(--prism-hairline)] bg-[var(--prism-recessed)] px-3.5 py-2 text-left text-[12.5px] transition-colors hover:border-[var(--prism-hairline-strong)] focus:outline-none focus-visible:border-[var(--prism-accent)] ${
          disabled ? "cursor-not-allowed opacity-45" : ""
        }`}
      >
        <span className="truncate font-medium text-[var(--ink-primary)]">
          {selected ? selected.label : value || placeholder}
        </span>
        <PrismChevronDownIcon
          className={`h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)] transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>
      {menu}
    </div>
  );
}
