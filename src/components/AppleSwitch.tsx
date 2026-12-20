import { motion } from "framer-motion";

interface AppleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  size?: "sm" | "md";
  accent?: "green" | "blue" | "red";
  ariaLabel?: string;
}

const SPRING = { type: "spring" as const, stiffness: 420, damping: 32 };

/**
 * Obsidian Prism monochrome calm switch (Four Zeros baseline: zero loud iOS green/cyan plastic toggles).
 * Preserves component name `AppleSwitch` for call-site compatibility.
 */
export function AppleSwitch({
  checked,
  onChange,
  disabled = false,
  size = "md",
  accent = "green",
  ariaLabel,
}: AppleSwitchProps) {
  const width = size === "sm" ? 34 : 38;
  const height = size === "sm" ? 20 : 22;
  const knob = size === "sm" ? 14 : 16;
  const pad = 3;

  const isDanger = accent === "red";
  const trackStyle = checked
    ? isDanger
      ? {
          background: "var(--status-danger-soft)",
          boxShadow: "inset 0 0 0 1px var(--status-danger)",
        }
      : {
          background: "var(--switch-track-on)",
          boxShadow: "inset 0 0 0 1px var(--prism-hairline-strong)",
        }
    : {
        background: "var(--switch-track)",
        boxShadow: "inset 0 0 0 1px var(--prism-hairline)",
      };

  const thumbBackground = checked
    ? isDanger
      ? "var(--status-danger)"
      : "var(--switch-thumb-on)"
    : "var(--switch-thumb)";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      style={{ width, height, padding: pad, ...trackStyle }}
      className={`relative inline-flex shrink-0 items-center rounded-full transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--prism-accent)]/45 ${
        disabled ? "cursor-not-allowed opacity-42" : "cursor-pointer"
      }`}
    >
      <motion.span
        layout
        transition={SPRING}
        style={{
          width: knob,
          height: knob,
          background: thumbBackground,
          boxShadow: "0 1px 2px rgba(0, 0, 0, 0.28)",
        }}
        animate={{ x: checked ? width - knob - pad * 2 : 0 }}
        className="pointer-events-none block rounded-full"
      />
    </button>
  );
}
