import { useEffect, useState } from "react";
import { getEngineWsUrl, osApi, resolveEnginePort } from "../services/api";
import type { EngineWsMessage, ShieldState } from "../types";
import { PrismBotFace, PrismCloseIcon } from "./PrismIcons";

function applySavedTheme(): void {
  try {
    const saved = localStorage.getItem("prism-shield-theme") || "crystal";
    const resolved =
      saved === "system"
        ? window.matchMedia?.("(prefers-color-scheme: dark)").matches
          ? "obsidian"
          : "crystal"
        : saved;
    document.documentElement.setAttribute("data-prism-theme", resolved);
    const accent = localStorage.getItem("prism-shield-accent") || "cobalt";
    document.documentElement.setAttribute("data-prism-accent", accent);
  } catch {
    // ignore
  }
}

/**
 * Floating Desktop Mini HUD ("灵动小胶囊").
 * Displays live guard state + face count; double-click toggles the main Lumi window.
 */
export function MiniHudApp() {
  const [connected, setConnected] = useState(false);
  const [shieldState, setShieldState] = useState<ShieldState>("safe");
  const [shieldEnabled, setShieldEnabled] = useState(true);
  const [faceCount, setFaceCount] = useState(0);

  useEffect(() => {
    applySavedTheme();
    const onStorage = () => applySavedTheme();
    window.addEventListener("storage", onStorage);

    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnect: number | null = null;

    const connect = async () => {
      await resolveEnginePort();
      if (disposed) return;

      const openWs = () => {
        if (disposed) return;
        ws = new WebSocket(getEngineWsUrl());
        ws.onopen = () => {
          if (!disposed) setConnected(true);
        };
        ws.onclose = () => {
          if (disposed) return;
          setConnected(false);
          reconnect = window.setTimeout(openWs, 1500);
        };
        ws.onerror = () => ws?.close();
        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(String(evt.data)) as EngineWsMessage;
            if (msg.type === "telemetry") {
              setShieldState(msg.shield_state);
              setShieldEnabled(msg.shield_enabled);
              setFaceCount(msg.detected_faces.length);
            } else if (msg.type === "shield_trigger") {
              setShieldState("triggered");
            } else if (msg.type === "area_clear") {
              setShieldState("safe");
            }
          } catch {
            // ignore
          }
        };
      };

      openWs();
    };

    void connect();
    return () => {
      disposed = true;
      window.removeEventListener("storage", onStorage);
      if (reconnect !== null) window.clearTimeout(reconnect);
      ws?.close();
    };
  }, []);

  const dotClass = !connected
    ? "bg-[var(--status-warn)]"
    : !shieldEnabled
      ? "bg-[var(--ink-placeholder)]"
      : shieldState === "triggered"
        ? "bg-[var(--status-danger)]"
        : shieldState === "warning"
          ? "bg-[var(--status-warn)]"
          : "bg-[var(--status-ok)]";

  const label = !connected
    ? "连接中"
    : !shieldEnabled
      ? "已暂停"
      : shieldState === "triggered"
        ? "已拦截"
        : shieldState === "warning"
          ? "预警中"
          : "守护中";

  const botState =
    !connected
      ? "warning"
      : !shieldEnabled
        ? "sleep"
        : shieldState === "triggered"
          ? "triggered"
          : shieldState === "warning"
            ? "warning"
            : "safe";

  return (
    <div
      data-tauri-drag-region
      onDoubleClick={() => void osApi.toggleMainWindow()}
      title="双击显隐 Lumi 主窗口 · 拖动调整位置"
      className="titlebar-drag flex h-screen w-screen items-center justify-between gap-2 rounded-full border border-[var(--prism-hairline-strong)] bg-[var(--prism-popover)] px-3.5 shadow-[0_6px_22px_rgba(0,0,0,0.22)] backdrop-blur-xl select-none"
    >
      <div className="pointer-events-none flex min-w-0 items-center gap-2">
        <PrismBotFace state={botState} className="h-5 w-5 shrink-0" />
        <span className="relative flex h-2 w-2 shrink-0">
          <span
            className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-45 ${dotClass}`}
          />
          <span className={`relative inline-flex h-2 w-2 rounded-full ${dotClass}`} />
        </span>
        <span className="truncate text-[12px] font-medium text-[var(--ink-primary)]">
          {label}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <span className="pointer-events-none text-[11.5px] font-medium tabular-nums text-[var(--ink-muted)]">
          {faceCount} 人在镜
        </span>
        <button
          type="button"
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={() => void osApi.toggleMiniHud(false)}
          aria-label="收起灵动小胶囊"
          className="titlebar-no-drag flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-[var(--ink-muted)] transition-colors hover:bg-[var(--prism-hover)] hover:text-[var(--ink-primary)]"
        >
          <PrismCloseIcon className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
