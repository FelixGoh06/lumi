import { useEffect } from "react";
import { DisguiseOverlay } from "./components/DisguiseOverlay";
import { Sidebar } from "./components/Sidebar";
import { StatusPill } from "./components/StatusPill";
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
  const initialize = useAppStore((s) => s.initialize);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void initialize().then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
    };
  }, [initialize]);

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-[var(--prism-canvas)]">
      <Sidebar />

      <div className="prism-main relative flex h-full min-w-0 flex-1 flex-col">
        {/* Subtle 1px Obsidian Prism top optical refraction spine */}
        <div className="prism-top-spine pointer-events-none absolute top-0 right-0 left-0 z-30" />

        {/* Top drag bar + centered Optical Telemetry Capsule */}
        <header className="titlebar-drag sticky top-0 z-20 flex h-14 shrink-0 items-center justify-center px-6">
          <StatusPill />
        </header>

        <main className="flex-1 overflow-y-auto px-7 pt-2 pb-10">
          <div className="mx-auto max-w-5xl">
            {activePage === "dashboard" && <Dashboard />}
            {activePage === "shield" && <ShieldSettings />}
            {activePage === "studio" && <PrivacyStudio />}
            {activePage === "identities" && <Identities />}
            {activePage === "audit" && <AuditLog />}
          </div>
        </main>
      </div>

      {/* L1 Edge Alert Overlay */}
      {edgeGlowActive && (
        <div
          className="edge-glow-active pointer-events-none fixed inset-0 z-40 rounded-none"
          style={{
            boxShadow:
              "inset 0 0 0 3px rgba(248, 113, 113, 0.78), inset 0 0 36px rgba(248, 113, 113, 0.36)",
          }}
        />
      )}

      <DisguiseOverlay />
      <ToastContainer />
    </div>
  );
}

export default App;
