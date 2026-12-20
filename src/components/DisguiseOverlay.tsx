import { AnimatePresence, motion } from "framer-motion";
import { useAppStore } from "../stores/useAppStore";
import { PrismUnlockIcon } from "./PrismIcons";

const CODE_LINES = [
  { num: 1, text: "import { useEffect, useMemo } from 'react';" },
  { num: 2, text: "import { aggregateQuarterlyMetrics } from './analytics';" },
  { num: 3, text: "" },
  { num: 4, text: "export interface ForecastReport {" },
  { num: 5, text: "  quarter: string;" },
  { num: 6, text: "  utilizationRate: number;" },
  { num: 7, text: "  latencyP95Ms: number;" },
  { num: 8, text: "  complianceScore: number;" },
  { num: 9, text: "}" },
  { num: 10, text: "" },
  { num: 11, text: "export function computeBaseline(samples: number[]): number {" },
  { num: 12, text: "  if (samples.length === 0) return 0;" },
  { num: 13, text: "  const sorted = [...samples].sort((a, b) => a - b);" },
  { num: 14, text: "  const mid = Math.floor(sorted.length * 0.95);" },
  { num: 15, text: "  return sorted[Math.min(mid, sorted.length - 1)];" },
  { num: 16, text: "}" },
  { num: 17, text: "" },
  { num: 18, text: "export function QuarterlyOverview({ region }: { region: string }) {" },
  { num: 19, text: "  const metrics = useMemo(() => aggregateQuarterlyMetrics(region), [region]);" },
  { num: 20, text: "  useEffect(() => {" },
  { num: 21, text: "    console.info('[audit] synchronized report snapshot:', metrics.quarter);" },
  { num: 22, text: "  }, [metrics.quarter]);" },
  { num: 23, text: "  return <div className='report-grid'>{metrics.complianceScore.toFixed(2)}%</div>;" },
  { num: 24, text: "}" },
];

export function DisguiseOverlay() {
  const disguiseActive = useAppStore((s) => s.disguiseActive);
  const resumeShield = useAppStore((s) => s.resumeShield);
  const areaClearReady = useAppStore((s) => s.areaClearReady);
  const resumeShortcut = useAppStore((s) => s.settings.resume_shortcut);

  return (
    <AnimatePresence>
      {disguiseActive && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
          className="fixed inset-0 z-[100] flex flex-col bg-[#1e1e1e] font-mono text-[13px] text-[#d4d4d4]"
        >
          {/* Simulated IDE tab bar */}
          <div className="flex h-10 items-center justify-between border-b border-white/10 bg-[#252526] px-4">
            <div className="flex items-center gap-4 text-xs">
              <span className="border-b-2 border-[#007acc] py-2.5 text-white">
                quarterly_report.tsx
              </span>
              <span className="text-[#858585]">metrics_schema.ts</span>
              <span className="text-[#858585]">README.md</span>
            </div>
            <button
              type="button"
              onClick={() => void resumeShield()}
              title={`恢复护盾 (${resumeShortcut})`}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 font-sans text-[11px] font-medium transition-colors ${
                areaClearReady
                  ? "bg-[#30d158]/20 text-[#30d158] hover:bg-[#30d158]/30"
                  : "bg-white/5 text-[#858585] hover:bg-white/10 hover:text-white"
              }`}
            >
              <PrismUnlockIcon className="h-3 w-3" />
              {areaClearReady ? "安全 · 恢复" : "退出伪装"}
            </button>
          </div>

          <div className="flex flex-1 overflow-hidden">
            {/* Simulated explorer */}
            <div className="hidden w-52 shrink-0 border-r border-white/10 bg-[#252526] p-3 text-xs text-[#9e9e9e] md:block">
              <div className="mb-2 text-[10px] font-semibold tracking-wider text-[#bbbbbb] uppercase">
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

            {/* Simulated code canvas */}
            <div className="flex-1 overflow-auto p-5 leading-7">
              {CODE_LINES.map((line) => (
                <div key={line.num} className="flex">
                  <span className="w-10 shrink-0 pr-4 text-right tabular-nums text-[#5a5a5a] select-none">
                    {line.num}
                  </span>
                  <span className="whitespace-pre">{line.text}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Simulated status bar */}
          <div className="flex h-6 items-center justify-between bg-[#007acc] px-4 font-sans text-[11px] text-white">
            <span>main* · TypeScript React · UTF-8</span>
            <span className="tabular-nums">
              Ln 19, Col 42 · 快捷键 {resumeShortcut.replace("CommandOrControl", "Cmd/Ctrl")} 恢复
            </span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
