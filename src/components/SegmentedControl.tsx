import { motion } from "framer-motion";
import { useId } from "react";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  fullWidth?: boolean;
  size?: "sm" | "md";
}

const SPRING = { type: "spring" as const, stiffness: 420, damping: 32 };

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  fullWidth = false,
  size = "md",
}: SegmentedControlProps<T>) {
  const layoutGroup = useId();
  return (
    <div
      className={`inline-flex gap-[3px] rounded-[10px] border border-[var(--prism-hairline)] bg-[var(--prism-recessed)] p-[3px] ${
        fullWidth ? "w-full" : ""
      }`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`relative cursor-pointer rounded-[7px] font-medium transition-colors duration-150 ${
              fullWidth ? "flex-1" : ""
            } ${size === "sm" ? "px-3 py-1 text-[11.5px]" : "px-3.5 py-1.5 text-[12.5px]"} ${
              active
                ? "text-[var(--seg-active-ink)]"
                : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            }`}
          >
            {active && (
              <motion.span
                layoutId={`seg-${layoutGroup}`}
                transition={SPRING}
                style={{
                  background: "var(--seg-active-bg)",
                  boxShadow: "var(--seg-active-shadow)",
                }}
                className="absolute inset-0 rounded-[7px]"
              />
            )}
            <span className="relative z-10 whitespace-nowrap">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
