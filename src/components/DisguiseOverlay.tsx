import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { useAppStore } from "../stores/useAppStore";
import type { DisguiseTemplate } from "../types";
import { PrismCodeIcon, PrismTerminalIcon, PrismUnlockIcon } from "./PrismIcons";

interface CodeToken {
  text: string;
  cls?: string;
}

const CODE_LINES: { num: number; tokens: CodeToken[] }[] = [
  { num: 1, tokens: [{ text: "import ", cls: "text-[#c586c0]" }, { text: "{ useEffect, useMemo } ", cls: "text-[#9cdcfe]" }, { text: "from ", cls: "text-[#c586c0]" }, { text: "'react'", cls: "text-[#ce9178]" }, { text: ";" }] },
  { num: 2, tokens: [{ text: "import ", cls: "text-[#c586c0]" }, { text: "{ aggregateQuarterlyMetrics } ", cls: "text-[#9cdcfe]" }, { text: "from ", cls: "text-[#c586c0]" }, { text: "'./analytics'", cls: "text-[#ce9178]" }, { text: ";" }] },
  { num: 3, tokens: [] },
  { num: 4, tokens: [{ text: "export interface ", cls: "text-[#569cd6]" }, { text: "ForecastReport ", cls: "text-[#4ec9b0]" }, { text: "{" }] },
  { num: 5, tokens: [{ text: "  quarter", cls: "text-[#9cdcfe]" }, { text: ": " }, { text: "string", cls: "text-[#4ec9b0]" }, { text: ";" }] },
  { num: 6, tokens: [{ text: "  utilizationRate", cls: "text-[#9cdcfe]" }, { text: ": " }, { text: "number", cls: "text-[#4ec9b0]" }, { text: ";" }] },
  { num: 7, tokens: [{ text: "  latencyP95Ms", cls: "text-[#9cdcfe]" }, { text: ": " }, { text: "number", cls: "text-[#4ec9b0]" }, { text: ";" }] },
  { num: 8, tokens: [{ text: "  complianceScore", cls: "text-[#9cdcfe]" }, { text: ": " }, { text: "number", cls: "text-[#4ec9b0]" }, { text: ";" }] },
  { num: 9, tokens: [{ text: "}" }] },
  { num: 10, tokens: [] },
  { num: 11, tokens: [{ text: "export function ", cls: "text-[#569cd6]" }, { text: "computeBaseline", cls: "text-[#dcdcaa]" }, { text: "(samples: " }, { text: "number[]", cls: "text-[#4ec9b0]" }, { text: "): " }, { text: "number ", cls: "text-[#4ec9b0]" }, { text: "{" }] },
  { num: 12, tokens: [{ text: "  if ", cls: "text-[#c586c0]" }, { text: "(samples.length === " }, { text: "0", cls: "text-[#b5cea8]" }, { text: ") " }, { text: "return ", cls: "text-[#c586c0]" }, { text: "0", cls: "text-[#b5cea8]" }, { text: ";" }] },
  { num: 13, tokens: [{ text: "  const ", cls: "text-[#569cd6]" }, { text: "sorted = [...samples]." }, { text: "sort", cls: "text-[#dcdcaa]" }, { text: "((a, b) => a - b);" }] },
  { num: 14, tokens: [{ text: "  const ", cls: "text-[#569cd6]" }, { text: "mid = Math." }, { text: "floor", cls: "text-[#dcdcaa]" }, { text: "(sorted.length * " }, { text: "0.95", cls: "text-[#b5cea8]" }, { text: ");" }] },
  { num: 15, tokens: [{ text: "  return ", cls: "text-[#c586c0]" }, { text: "sorted[Math." }, { text: "min", cls: "text-[#dcdcaa]" }, { text: "(mid, sorted.length - " }, { text: "1", cls: "text-[#b5cea8]" }, { text: ")];" }] },
  { num: 16, tokens: [{ text: "}" }] },
  { num: 17, tokens: [] },
  { num: 18, tokens: [{ text: "export function ", cls: "text-[#569cd6]" }, { text: "QuarterlyOverview", cls: "text-[#dcdcaa]" }, { text: "({ region }: { region: " }, { text: "string", cls: "text-[#4ec9b0]" }, { text: " }) {" }] },
  { num: 19, tokens: [{ text: "  const ", cls: "text-[#569cd6]" }, { text: "metrics = " }, { text: "useMemo", cls: "text-[#dcdcaa]" }, { text: "(() => " }, { text: "aggregateQuarterlyMetrics", cls: "text-[#dcdcaa]" }, { text: "(region), [region]);" }] },
  { num: 20, tokens: [{ text: "  useEffect", cls: "text-[#dcdcaa]" }, { text: "(() => {" }] },
  { num: 21, tokens: [{ text: "    // Synchronize local audit metrics for quarterly compliance review", cls: "text-[#6a9955]" }] },
  { num: 22, tokens: [{ text: "    console." }, { text: "info", cls: "text-[#dcdcaa]" }, { text: "(" }, { text: "'[audit] snapshot ready:'", cls: "text-[#ce9178]" }, { text: ", metrics.quarter);" }] },
  { num: 23, tokens: [{ text: "  }, [metrics.quarter]);" }] },
  { num: 24, tokens: [{ text: "  return ", cls: "text-[#c586c0]" }, { text: "<div className=" }, { text: "'report-grid'", cls: "text-[#ce9178]" }, { text: ">{metrics.complianceScore.toFixed(2)}%</div>;" }] },
  { num: 25, tokens: [{ text: "}" }] },
];

const TERMINAL_LOG_POOL = [
  { level: "info", text: "cargo build --release --locked" },
  { level: "ok", text: "   Compiling core-metrics v2.4.1 (/workspace/crates/core-metrics)" },
  { level: "ok", text: "   Compiling pipeline-runtime v1.9.0 (/workspace/crates/pipeline-runtime)" },
  { level: "ok", text: "   Compiling telemetry-codec v0.12.3 (/workspace/crates/telemetry-codec)" },
  { level: "ok", text: "   Compiling scheduler-pool v3.1.2 (/workspace/crates/scheduler-pool)" },
  { level: "dim", text: "    Finished `release` profile [optimized] target(s) in 14.28s" },
  { level: "info", text: "npm run build && npm run test:unit" },
  { level: "dim", text: "vite v6.4.6 building for production..." },
  { level: "ok", text: "✓ 482 modules transformed." },
  { level: "dim", text: "dist/assets/index-8f42a1c9.js   412.64 kB │ gzip: 128.11 kB" },
  { level: "ok", text: "✓ built in 1.36s" },
  { level: "ok", text: "PASS  tests/analytics/baseline.spec.ts (18 tests) 142ms" },
  { level: "ok", text: "PASS  tests/reports/quarterly.spec.ts (24 tests) 211ms" },
  { level: "ok", text: "PASS  tests/storage/wal-sync.spec.ts (9 tests) 88ms" },
  { level: "warn", text: "WARN  recomputing incremental cache hash for shard #04..." },
  { level: "ok", text: "✓ shard #04 verified (sha256: 9c4f21a8...e03d)" },
  { level: "ok", text: "✓ all 51 suites passed — 0 errors, 0 warnings" },
];

export function DisguiseOverlay() {
  const disguiseActive = useAppStore((s) => s.disguiseActive);
  const resumeShield = useAppStore((s) => s.resumeShield);
  const areaClearReady = useAppStore((s) => s.areaClearReady);
  const resumeShortcut = useAppStore((s) => s.settings.resume_shortcut);
  const configuredTemplate = useAppStore((s) => s.settings.disguise_template);
  const updateSettings = useAppStore((s) => s.updateSettings);

  const [localTemplate, setLocalTemplate] = useState<DisguiseTemplate>(configuredTemplate);
  const [termCount, setTermCount] = useState(5);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    setLocalTemplate(configuredTemplate);
  }, [configuredTemplate]);

  useEffect(() => {
    if (!disguiseActive || localTemplate !== "terminal") return;
    setTermCount(5);
    setElapsedSec(0);
    const timer = window.setInterval(() => {
      setTermCount((c) => (c >= TERMINAL_LOG_POOL.length ? 6 : c + 1));
      setElapsedSec((s) => s + 1);
    }, 950);
    return () => window.clearInterval(timer);
  }, [disguiseActive, localTemplate]);

  const switchTemplate = (tpl: DisguiseTemplate) => {
    setLocalTemplate(tpl);
    void updateSettings({ disguise_template: tpl });
  };

  const shortcutText = resumeShortcut.replace("CommandOrControl", "Cmd/Ctrl");

  return (
    <AnimatePresence>
      {disguiseActive && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          className="fixed inset-0 z-[100] flex flex-col select-none"
        >
          {localTemplate === "vscode" ? (
            <div className="flex h-full w-full flex-col bg-[#1e1e1e] font-mono text-[13px] text-[#d4d4d4]">
              {/* Tab Bar */}
              <div className="flex h-10 items-center justify-between border-b border-white/10 bg-[#252526] px-4">
                <div className="flex items-center gap-5 text-xs">
                  <span className="border-b-2 border-[#007acc] py-2.5 text-white">
                    quarterly_report.tsx
                  </span>
                  <span className="text-[#858585]">metrics_schema.ts</span>
                  <span className="text-[#858585]">README.md</span>
                </div>
                <div className="flex items-center gap-2 font-sans">
                  <button
                    type="button"
                    onClick={() => switchTemplate("terminal")}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-white/6 px-2 py-1 text-[11px] text-[#cccccc] hover:bg-white/12"
                    title="切换至终端编译模板"
                  >
                    <PrismTerminalIcon className="h-3.5 w-3.5" />
                    终端模板
                  </button>
                  <button
                    type="button"
                    onClick={() => void resumeShield()}
                    title={`恢复护盾 (${shortcutText})`}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      areaClearReady
                        ? "bg-[#30d158]/20 text-[#30d158] hover:bg-[#30d158]/30"
                        : "bg-white/6 text-[#a6a6a6] hover:bg-white/14 hover:text-white"
                    }`}
                  >
                    <PrismUnlockIcon className="h-3 w-3" />
                    {areaClearReady ? "安全 · 恢复" : "退出伪装"}
                  </button>
                </div>
              </div>

              <div className="flex min-h-0 flex-1">
                {/* Activity Bar */}
                <div className="hidden w-12 shrink-0 flex-col items-center gap-4 border-r border-white/8 bg-[#333333] py-3 text-[#858585] sm:flex">
                  <div className="flex h-8 w-8 items-center justify-center border-l-2 border-white text-white">
                    <PrismCodeIcon className="h-4.5 w-4.5" />
                  </div>
                  <PrismTerminalIcon className="h-4.5 w-4.5 opacity-60" />
                </div>

                {/* Explorer */}
                <div className="hidden w-56 shrink-0 border-r border-white/10 bg-[#252526] p-3 text-xs text-[#9e9e9e] md:block">
                  <div className="mb-2.5 text-[10px] font-semibold tracking-wider text-[#bbbbbb] uppercase">
                    Explorer
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-[#cccccc]">▾ src</div>
                    <div className="pl-3 text-[#cccccc]">▾ reports</div>
                    <div className="rounded bg-[#37373d] px-2 py-0.5 pl-6 text-white">
                      quarterly_report.tsx
                    </div>
                    <div className="pl-6">analytics.ts</div>
                    <div className="pl-6">export_csv.ts</div>
                    <div className="pl-3">package.json</div>
                    <div className="pl-3">tsconfig.json</div>
                  </div>
                </div>

                {/* Code Editor + Bottom Terminal */}
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="min-h-0 flex-1 overflow-auto p-5 leading-7">
                    {CODE_LINES.map((line) => (
                      <div key={line.num} className="flex">
                        <span className="w-10 shrink-0 pr-4 text-right tabular-nums text-[#5a5a5a]">
                          {line.num}
                        </span>
                        <span className="whitespace-pre">
                          {line.tokens.map((tok, i) => (
                            <span key={i} className={tok.cls}>
                              {tok.text}
                            </span>
                          ))}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="h-32 shrink-0 border-t border-white/10 bg-[#1b1b1c] px-4 py-2.5 text-[12px] text-[#a0a0a0]">
                    <div className="mb-1.5 flex items-center gap-4 text-[10.5px] tracking-wide uppercase">
                      <span className="border-b border-[#007acc] pb-0.5 text-white">Terminal</span>
                      <span>Output</span>
                      <span>Problems 0</span>
                    </div>
                    <div className="space-y-0.5 leading-5">
                      <div>
                        <span className="text-[#4ec9b0]">dev@workstation</span>
                        <span className="text-white">:</span>
                        <span className="text-[#569cd6]">~/analytics</span>
                        <span>$ npm run check</span>
                      </div>
                      <div className="text-[#30d158]">✓ tsc --noEmit passed (0 errors)</div>
                      <div className="text-[#9e9e9e]">Watching for file changes...</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Status Bar */}
              <div className="flex h-6 items-center justify-between bg-[#007acc] px-4 font-sans text-[11px] text-white">
                <span>main* · TypeScript React · UTF-8 · Prettier</span>
                <span className="tabular-nums">
                  Ln 19, Col 42 · 快捷键 {shortcutText} 恢复
                </span>
              </div>
            </div>
          ) : (
            <div className="flex h-full w-full flex-col bg-[#0c0e12] font-mono text-[13px] text-[#d1d5db]">
              {/* Terminal Window Chrome */}
              <div className="flex h-10 items-center justify-between border-b border-white/10 bg-[#151820] px-4">
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
                  <span className="ml-2 text-slate-400">zsh — build-pipeline — 128×38</span>
                </div>
                <div className="flex items-center gap-2 font-sans">
                  <button
                    type="button"
                    onClick={() => switchTemplate("vscode")}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-white/6 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/14"
                    title="切换至 VS Code 模板"
                  >
                    <PrismCodeIcon className="h-3.5 w-3.5" />
                    代码模板
                  </button>
                  <button
                    type="button"
                    onClick={() => void resumeShield()}
                    title={`恢复护盾 (${shortcutText})`}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      areaClearReady
                        ? "bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30"
                        : "bg-white/6 text-slate-400 hover:bg-white/14 hover:text-white"
                    }`}
                  >
                    <PrismUnlockIcon className="h-3 w-3" />
                    {areaClearReady ? "安全 · 恢复" : "退出伪装"}
                  </button>
                </div>
              </div>

              {/* Animated Compilation Logs */}
              <div className="flex-1 space-y-1.5 overflow-auto p-6 leading-6">
                {TERMINAL_LOG_POOL.slice(0, termCount).map((line, idx) => (
                  <div
                    key={`${idx}-${line.text}`}
                    className={
                      line.level === "info"
                        ? "text-sky-300"
                        : line.level === "ok"
                          ? "text-emerald-400"
                          : line.level === "warn"
                            ? "text-amber-300"
                            : "text-slate-400"
                    }
                  >
                    {line.level === "info" ? "$ " : ""}
                    {line.text}
                  </div>
                ))}
                <div className="flex items-center gap-1.5 pt-1 text-slate-300">
                  <span className="text-emerald-400">➜</span>
                  <span className="text-sky-300">workspace</span>
                  <span className="text-slate-500">git:(main)</span>
                  <span className="term-cursor inline-block h-4 w-2 bg-slate-200" />
                </div>
              </div>

              {/* Terminal Footer */}
              <div className="flex h-6 items-center justify-between border-t border-white/8 bg-[#12151c] px-4 font-sans text-[11px] text-slate-400">
                <span className="tabular-nums">构建任务运行中 · 已耗时 {elapsedSec}s</span>
                <span className="tabular-nums">快捷键 {shortcutText} 恢复</span>
              </div>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
