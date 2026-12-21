import { useEffect } from "react";
import { DisguiseOverlay } from "./components/DisguiseOverlay";
import { Sidebar } from "./components/Sidebar";
import { ToastContainer } from "./components/ToastContainer";
import { AuditLog } from "./pages/AuditLog";
import { Dashboard } from "./pages/Dashboard";
import { Identities } from "./pages/Identities";
import { PrivacyStudio } from "./pages/PrivacyStudio";
import { ShieldSettings } from "./pages/ShieldSettings";
import { useAppStore } from "./stores/useAppStore";

export function App() {
  const activePage = useAppStore((s) => s.activePage);
  const edgeGlowActive = useAppStore((s) => s.edgeGlowActive);
  const edgeGlowDirection = useAppStore((s) => s.edgeGlowDirection);
  const shieldState = useAppStore((s) => s.shieldState);
  const shieldLevel = useAppStore((s) => s.settings.shield_level);
  const initialize = useAppStore((s) => s.initialize);

  useEffect(() => {
    let active = true;
    let cleanup: (() => void) | undefined;
    void initialize().then((fn) => {
      if (active) {
        cleanup = fn;
      } else {
        fn();
      }
    });
    return () => {
      active = false;
      cleanup?.();
    };
  }, [initialize]);

  // Directional Edge Glow Radar: show left, right, or both soft gradients based on threat direction
  const radarActive =
    edgeGlowActive || (shieldState === "warning" && shieldLevel === "L1");
  const showLeftGlow =
    radarActive && (edgeGlowDirection === "left" || edgeGlowDirection === "both" || edgeGlowDirection === "none");
  const showRightGlow =
    radarActive && (edgeGlowDirection === "right" || edgeGlowDirection === "both" || edgeGlowDirection === "none");

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-[var(--prism-canvas)]">
      <Sidebar />

      <div className="prism-main relative flex h-full min-w-0 flex-1 flex-col">
        {/* Subtle 1px optical refraction spine */}
        <div className="prism-top-spine pointer-events-none absolute top-0 right-0 left-0 z-30" />

        {/* Thin top drag handle strip for effortless macOS overlay window dragging */}
        <div data-tauri-drag-region className="titlebar-drag h-4 w-full shrink-0" />

        <main className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-7 pt-1 pb-14">
          <div className="mx-auto max-w-5xl">
            {activePage === "dashboard" && <Dashboard />}
            {activePage === "shield" && <ShieldSettings />}
            {activePage === "studio" && <PrivacyStudio />}
            {activePage === "identities" && <Identities />}
            {activePage === "audit" && <AuditLog />}
          </div>
        </main>
      </div>

      {/* L1 Directional Edge Glow Radar Overlay */}
      {showLeftGlow && (
        <div
          className="edge-glow-active pointer-events-none fixed top-0 bottom-0 left-0 z-40 w-24"
          style={{
            background:
              "linear-gradient(90deg, rgba(249, 115, 22, 0.50) 0%, rgba(239, 68, 68, 0.24) 38%, transparent 100%)",
          }}
        />
      )}
      {showRightGlow && (
        <div
          className="edge-glow-active pointer-events-none fixed top-0 right-0 bottom-0 z-40 w-24"
          style={{
            background:
              "linear-gradient(270deg, rgba(249, 115, 22, 0.50) 0%, rgba(239, 68, 68, 0.24) 38%, transparent 100%)",
          }}
        />
      )}

      <DisguiseOverlay />
      <ToastContainer />
    </div>
  );
}

export default App;
