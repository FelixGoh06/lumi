/**
 * Bespoke Obsidian Prism Optical Duotone Icon Library
 * Unified 24x24 geometric facet system: 1.65px rounded stroke + soft 0.16 translucent core fill.
 * Plus reactive Grokbot-style <PrismBotFace /> mascot (capsule eyes, zero nose/mouth, soft blush).
 */

interface IconProps {
  className?: string;
}

const DEFAULT_CLS = "h-4 w-4";

export function PrismBotFace({
  className = "h-6 w-6",
  state = "safe",
}: IconProps & { state?: "safe" | "warning" | "triggered" | "sleep" }) {
  const eyeColor =
    state === "triggered"
      ? "var(--status-danger)"
      : state === "warning"
        ? "var(--status-warn)"
        : "#16171d";
  const blushOpacity = state === "triggered" ? 0.55 : state === "sleep" ? 0.25 : 0.42;

  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      {/* Cute tiny prism crystal ear-crown accent */}
      <path
        d="M21.5 3.6L25.6 7.4L22.2 10.2L19.1 7.2L21.5 3.6Z"
        fill="var(--prism-accent)"
        fillOpacity="0.88"
        stroke="currentColor"
        strokeWidth="0.9"
        strokeLinejoin="round"
        strokeOpacity="0.25"
      />
      <path
        d="M21.5 3.6L22.2 10.2"
        stroke="#ffffff"
        strokeOpacity="0.45"
        strokeWidth="0.7"
      />
      {/* Chubby tilted Grokbot head */}
      <g transform="rotate(-7 16 17)">
        <rect
          x="5.5"
          y="7"
          width="21"
          height="19.5"
          rx="9.75"
          fill="#f1f2f6"
          stroke="rgba(15, 23, 42, 0.22)"
          strokeWidth="1.2"
        />
        {/* Subtle top rim highlight */}
        <path
          d="M10.5 9.6C12.8 8.5 19.2 8.5 21.5 9.6"
          stroke="#ffffff"
          strokeWidth="1.1"
          strokeLinecap="round"
          strokeOpacity="0.75"
        />
        {/* Soft rosy oval blush marks */}
        <ellipse
          cx="9.8"
          cy="19.2"
          rx="2.1"
          ry="1.15"
          fill="#f48fb1"
          fillOpacity={blushOpacity}
        />
        <ellipse
          cx="22.2"
          cy="19.2"
          rx="2.1"
          ry="1.15"
          fill="#f48fb1"
          fillOpacity={blushOpacity}
        />
        {/* Signature solid vertical capsule eyes (no nose, no mouth) */}
        {state === "sleep" ? (
          <>
            <path
              d="M10.8 16.5C11.6 17.5 13.0 17.5 13.8 16.5"
              stroke="#1e2028"
              strokeWidth="1.65"
              strokeLinecap="round"
            />
            <path
              d="M18.2 16.5C19.0 17.5 20.4 17.5 21.2 16.5"
              stroke="#1e2028"
              strokeWidth="1.65"
              strokeLinecap="round"
            />
          </>
        ) : state === "triggered" ? (
          <>
            <rect x="11.1" y="13.9" width="2.4" height="4.8" rx="1.2" fill={eyeColor} />
            <rect x="18.5" y="13.9" width="2.4" height="4.8" rx="1.2" fill={eyeColor} />
          </>
        ) : (
          <>
            <rect x="11.1" y="13.4" width="2.45" height="5.2" rx="1.225" fill={eyeColor} />
            <rect x="18.45" y="13.4" width="2.45" height="5.2" rx="1.225" fill={eyeColor} />
          </>
        )}
      </g>
    </svg>
  );
}

/* Primary Navigation Icons (Optical Facet Duotone) */

export function PrismOverviewIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="3.5" y="3.5" width="7.2" height="7.2" rx="2.2" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.6" />
      <rect x="13.3" y="3.5" width="7.2" height="4.8" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <rect x="13.3" y="10.9" width="7.2" height="9.6" rx="2.2" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.6" />
      <rect x="3.5" y="13.3" width="7.2" height="7.2" rx="2.2" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

export function PrismShieldIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12 3.2L19.4 6.2V11.8C19.4 16.4 16.2 19.6 12 21C7.8 19.6 4.6 16.4 4.6 11.8V6.2L12 3.2Z"
        fill="currentColor"
        fillOpacity="0.15"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {/* Internal prism facet line */}
      <path
        d="M12 7.2L15.4 12.6H8.6L12 7.2Z"
        fill="currentColor"
        fillOpacity="0.22"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <path d="M12 12.6V16.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.65" />
    </svg>
  );
}

export function PrismStudioIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="3.2"
        y="6.2"
        width="12.6"
        height="11.6"
        rx="2.8"
        fill="currentColor"
        fillOpacity="0.15"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        d="M15.8 10.1L20.3 7.5C20.9 7.15 21.6 7.58 21.6 8.27V15.73C21.6 16.42 20.9 16.85 20.3 16.5L15.8 13.9"
        fill="currentColor"
        fillOpacity="0.12"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="9.5" cy="12" r="2.2" stroke="currentColor" strokeWidth="1.45" />
    </svg>
  );
}

export function PrismIdentitiesIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle
        cx="9.5"
        cy="8.3"
        r="3.4"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        d="M3.6 19.2C3.6 16.1 6.1 13.8 9.5 13.8C12.9 13.8 15.4 16.1 15.4 19.2"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M16.2 6.8C17.8 7.2 18.9 8.6 18.9 10.2C18.9 11.8 17.8 13.1 16.2 13.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M17.2 14.5C19.3 15.2 20.6 16.9 20.6 19"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function PrismAuditIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="4.5"
        y="3.5"
        width="15"
        height="17"
        rx="2.8"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path d="M8.5 8.5H15.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M8.5 12.2H15.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M8.5 15.9H12.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="15.1" cy="15.9" r="1.05" fill="currentColor" />
    </svg>
  );
}

/* Action & Status Icons */

export function PrismAlertIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12 3.8L20.4 18.6C20.9 19.5 20.25 20.6 19.2 20.6H4.8C3.75 20.6 3.1 19.5 3.6 18.6L12 3.8Z"
        fill="currentColor"
        fillOpacity="0.15"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M12 9.4V13.8" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="12" cy="16.9" r="1" fill="currentColor" />
    </svg>
  );
}

export function PrismSparkIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12 3.2L14.3 9.7L20.8 12L14.3 14.3L12 20.8L9.7 14.3L3.2 12L9.7 9.7L12 3.2Z"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" fillOpacity="0.8" />
    </svg>
  );
}

export function PrismEyeIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M2.8 12C4.9 7.8 8.1 5.8 12 5.8C15.9 5.8 19.1 7.8 21.2 12C19.1 16.2 15.9 18.2 12 18.2C8.1 18.2 4.9 16.2 2.8 12Z"
        fill="currentColor"
        fillOpacity="0.13"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="2.8" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

export function PrismEyeOffIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M3.2 12C5.2 8.1 8.3 6.1 12 6.1C13.6 6.1 15.1 6.5 16.5 7.2M20.8 12C18.8 15.9 15.7 17.9 12 17.9C10.3 17.9 8.7 17.5 7.2 16.7"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M10.1 10.1C9.5 10.7 9.2 11.4 9.2 12.2C9.2 13.7 10.4 15 12 15C12.8 15 13.5 14.6 14 14.1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M4.2 4.2L19.8 19.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

export function PrismCameraOffIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M4.5 7.8C3.7 7.8 3 8.5 3 9.3V17.2C3 18 3.7 18.7 4.5 18.7H14.5C15.3 18.7 16 18 16 17.2V16"
        fill="currentColor"
        fillOpacity="0.12"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path d="M9.5 7.8H14.5C15.3 7.8 16 8.5 16 9.3V11.2L20.4 8.7C20.9 8.4 21.5 8.8 21.5 9.4V16.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3.5 3.5L20.5 20.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

export function PrismScanFaceIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M4 8.2V6C4 4.9 4.9 4 6 4H8.2M15.8 4H18C19.1 4 20 4.9 20 6V8.2M20 15.8V18C20 19.1 19.1 20 18 20H15.8M8.2 20H6C4.9 20 4 19.1 4 18V15.8" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
      {/* Mini Grokbot capsule eyes inside viewfinder */}
      <rect x="8.8" y="9.2" width="1.8" height="3.2" rx="0.9" fill="currentColor" />
      <rect x="13.4" y="9.2" width="1.8" height="3.2" rx="0.9" fill="currentColor" />
      <circle cx="8" cy="14" r="1" fill="currentColor" fillOpacity="0.28" />
      <circle cx="16" cy="14" r="1" fill="currentColor" fillOpacity="0.28" />
    </svg>
  );
}

export function PrismSwitchAppIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="3.5" y="4.5" width="12.5" height="10" rx="2.2" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.6" />
      <rect x="8" y="9.5" width="12.5" height="10" rx="2.2" fill="var(--prism-card-solid)" stroke="currentColor" strokeWidth="1.6" />
      <path d="M12.2 14.5H16.6M16.6 14.5L14.8 12.7M16.6 14.5L14.8 16.3" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PrismRefreshIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M19.2 12C19.2 15.98 15.98 19.2 12 19.2C8.9 19.2 6.26 17.24 5.25 14.5" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
      <path d="M4.8 12C4.8 8.02 8.02 4.8 12 4.8C15.1 4.8 17.74 6.76 18.75 9.5" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
      <path d="M16 9.8H19.4V6.4" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8 14.2H4.6V17.6" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PrismUploadIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M12 15.5V4.8M12 4.8L8.2 8.6M12 4.8L15.8 8.6" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4.5 14.5V17.2C4.5 18.6 5.6 19.7 7 19.7H17C18.4 19.7 19.5 18.6 19.5 17.2V14.5" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
    </svg>
  );
}

export function PrismDownloadIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M12 4.5V15.2M12 15.2L8.2 11.4M12 15.2L15.8 11.4" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4.5 15.5V17.6C4.5 18.9 5.5 19.8 6.8 19.8H17.2C18.5 19.8 19.5 18.9 19.5 17.6V15.5" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
    </svg>
  );
}

export function PrismPlusIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M12 5.2V18.8M5.2 12H18.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function PrismTrashIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M4.8 6.8H19.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M9.2 6.8V5.1C9.2 4.4 9.8 3.8 10.5 3.8H13.5C14.2 3.8 14.8 4.4 14.8 5.1V6.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M6.8 6.8L7.7 18.2C7.8 19.4 8.8 20.2 10 20.2H14C15.2 20.2 16.2 19.4 16.3 18.2L17.2 6.8H6.8Z" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M10.4 11V16.1M13.6 11V16.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function PrismFolderIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M3.5 7.2C3.5 6 4.5 5 5.7 5H9.3L11.3 7.2H18.3C19.5 7.2 20.5 8.2 20.5 9.4V16.8C20.5 18 19.5 19 18.3 19H5.7C4.5 19 3.5 18 3.5 16.8V7.2Z"
        fill="currentColor"
        fillOpacity="0.15"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PrismFlameIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12.3 3.4C14.8 6.5 18.2 9 18.2 13.8C18.2 17.5 15.5 20.2 12 20.2C8.5 20.2 5.8 17.5 5.8 13.8C5.8 11.4 7.1 9.5 8.4 8.2C8.5 9.8 9.4 10.6 10.2 10.8C9.8 8 10.9 5.3 12.3 3.4Z"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PrismUnlockIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="4.8" y="10.4" width="14.4" height="9.8" rx="2.6" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8.5 10.4V7.5C8.5 5.57 10.07 4 12 4C13.68 4 15.08 5.18 15.42 6.76" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="12" cy="15.2" r="1.4" fill="currentColor" />
    </svg>
  );
}

export function PrismUserCheckIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="9.8" cy="8.4" r="3.4" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.6" />
      <path d="M3.8 19.2C3.8 16 6.4 13.8 9.8 13.8C11.3 13.8 12.7 14.2 13.8 15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M15.4 16.6L17.4 18.6L21 14.4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PrismCheckIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M5.2 12.6L9.7 17.1L18.8 7.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PrismCheckCircleIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="8.6" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8.4 12.2L10.9 14.7L15.8 9.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PrismCloseIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M6.5 6.5L17.5 17.5M17.5 6.5L6.5 17.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function PrismCloseCircleIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="8.6" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="1.6" />
      <path d="M9.2 9.2L14.8 14.8M14.8 9.2L9.2 14.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

export function PrismInfoIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="8.6" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="1.6" />
      <path d="M12 11.2V16" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="12" cy="8.1" r="1" fill="currentColor" />
    </svg>
  );
}

export function PrismChevronDownIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M6.5 9.4L12 14.9L17.5 9.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PrismChevronUpIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M6.5 14.6L12 9.1L17.5 14.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PrismRotateIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M4.8 12C4.8 8.02 8.02 4.8 12 4.8C15.98 4.8 19.2 8.02 19.2 12C19.2 15.98 15.98 19.2 12 19.2C9.55 19.2 7.38 17.98 6.08 16.1" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
      <path d="M4.8 7.5V12.1H9.4" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PrismStopIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="6.5" y="6.5" width="11" height="11" rx="2.6" fill="currentColor" fillOpacity="0.88" />
    </svg>
  );
}

export function PrismSpinnerIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="8.2" stroke="currentColor" strokeOpacity="0.22" strokeWidth="2.1" />
      <path d="M12 3.8A8.2 8.2 0 0 1 20.2 12" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  );
}

export function PrismSettingsIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="3" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M12 3.5V5.6M12 18.4V20.5M4.9 7.9L6.7 8.95M17.3 15.05L19.1 16.1M4.9 16.1L6.7 15.05M17.3 8.95L19.1 7.9"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="12" cy="12" r="7.1" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.55" />
    </svg>
  );
}

export function PrismMiniHudIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="3.2" y="4.8" width="17.6" height="14.4" rx="3" stroke="currentColor" strokeWidth="1.55" />
      <rect
        x="10.4"
        y="7.8"
        width="7.8"
        height="3.8"
        rx="1.9"
        fill="currentColor"
        fillOpacity="0.22"
        stroke="currentColor"
        strokeWidth="1.4"
      />
    </svg>
  );
}

export function PrismCodeIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M8.8 7.5L4 12L8.8 16.5" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15.2 7.5L20 12L15.2 16.5" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M13.2 5.8L10.8 18.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.65" />
    </svg>
  );
}

export function PrismTerminalIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="3.2"
        y="4.6"
        width="17.6"
        height="14.8"
        rx="2.8"
        fill="currentColor"
        fillOpacity="0.12"
        stroke="currentColor"
        strokeWidth="1.55"
      />
      <path d="M7.6 9.5L10.6 12L7.6 14.5" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12.6 14.8H16.4" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
    </svg>
  );
}

export function PrismLockIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="5"
        y="10.2"
        width="14"
        height="10"
        rx="2.6"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path d="M8.4 10.2V7.6C8.4 5.6 10 4 12 4C14 4 15.6 5.6 15.6 7.6V10.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="12" cy="15.2" r="1.2" fill="currentColor" />
    </svg>
  );
}

export function PrismPresetOfficeIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="3.4"
        y="7.4"
        width="17.2"
        height="12"
        rx="2.6"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeWidth="1.55"
      />
      <path d="M8.6 7.4V5.8C8.6 4.8 9.4 4 10.4 4H13.6C14.6 4 15.4 4.8 15.4 5.8V7.4" stroke="currentColor" strokeWidth="1.55" />
      <path d="M3.8 12.2H20.2" stroke="currentColor" strokeWidth="1.4" opacity="0.6" />
    </svg>
  );
}

export function PrismPresetStudyIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M4.2 6.2C6.4 5.2 9.4 5.4 12 7C14.6 5.4 17.6 5.2 19.8 6.2V18.2C17.6 17.2 14.6 17.4 12 19C9.4 17.4 6.4 17.2 4.2 18.2V6.2Z"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />
      <path d="M12 7V19" stroke="currentColor" strokeWidth="1.45" />
    </svg>
  );
}

export function PrismPresetMeetingIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="3.2"
        y="5.6"
        width="17.6"
        height="11.4"
        rx="2.6"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeWidth="1.55"
      />
      <circle cx="9.6" cy="10.4" r="1.7" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6.8 14.4C7.2 13 8.3 12.4 9.6 12.4C10.9 12.4 12 13 12.4 14.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M14.6 9.8H17.6M14.6 12.6H17.2" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
      <path d="M8.5 20H15.5" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" />
    </svg>
  );
}

export function PrismPresetSleepIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M19.4 14.4A7.6 7.6 0 1 1 9.6 4.6A6 6 0 0 0 19.4 14.4Z"
        fill="currentColor"
        fillOpacity="0.15"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PrismEditIcon({ className = DEFAULT_CLS }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M4 20H8L18.4 9.6C19.2 8.8 19.2 7.5 18.4 6.7L17.3 5.6C16.5 4.8 15.2 4.8 14.4 5.6L4 16V20Z"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />
      <path d="M12.8 7.2L16.8 11.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
