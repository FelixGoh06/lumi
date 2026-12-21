import { useEffect, useState } from "react";
import { PrismBotFace, PrismEyeIcon, PrismRefreshIcon } from "./PrismIcons";

interface CameraStageProps {
  streamSrc: string;
  ready: boolean;
  available: boolean;
  stealth?: boolean;
  error?: string | null;
  heightClass?: string;
  onEnablePreview?: () => void;
  onOpenCameraSettings?: () => void;
  onRetry?: () => void;
}

/**
 * Deep slate-blue radial lens stage that eliminates harsh black boxes and broken image icons.
 */
export function CameraStage({
  streamSrc,
  ready,
  available,
  stealth = false,
  error,
  heightClass = "h-64",
  onEnablePreview,
  onOpenCameraSettings,
  onRetry,
}: CameraStageProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    setImgFailed(false);
  }, [streamSrc, ready, available, stealth]);

  const showLiveStream = ready && available && !stealth && !imgFailed;

  const handleReconnect = () => {
    setImgFailed(false);
    setNonce((n) => n + 1);
    onRetry?.();
  };

  const srcWithNonce = nonce > 0 ? `${streamSrc}${streamSrc.includes("?") ? "&" : "?"}t=${nonce}` : streamSrc;

  return (
    <div
      className={`relative flex ${heightClass} w-full items-center justify-center overflow-hidden rounded-[12px] border border-[var(--border-crisp)]`}
      style={{
        background:
          "radial-gradient(circle at 50% 42%, #1d263b 0%, #111827 58%, #0b101b 100%)",
      }}
    >
      {/* Subtle lens reticle corners */}
      <div className="pointer-events-none absolute inset-4 rounded-[10px] border border-white/[0.05]" />

      {showLiveStream ? (
        <>
          <img
            src={srcWithNonce}
            alt=""
            onError={() => setImgFailed(true)}
            className="h-full w-full object-contain"
          />
          {error && (
            <div className="absolute bottom-3 rounded-full border border-white/12 bg-black/65 px-3 py-1 text-[11px] font-medium text-white/85 backdrop-blur-md">
              {error}
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col items-center gap-3 px-6 text-center">
          <div className="relative flex h-20 w-20 items-center justify-center">
            <span className="lens-breath-ring absolute inset-0 rounded-full border border-sky-300/25 bg-sky-400/[0.04]" />
            <span className="lens-breath-ring absolute inset-2.5 rounded-full border border-white/15" style={{ animationDelay: "0.4s" }} />
            <PrismBotFace
              state={stealth ? "sleep" : !ready ? "warning" : available ? "safe" : "warning"}
              className="relative z-10 h-11 w-11 opacity-95"
            />
          </div>

          <div className="space-y-1">
            <div className="text-[13.5px] font-medium text-slate-100">
              {stealth
                ? "隐蔽模式已开启"
                : !ready
                  ? "正在连接本地视觉引擎"
                  : !available
                    ? "摄像头暂未就绪"
                    : "预览画面等待连接"}
            </div>
            <div className="max-w-sm text-[12px] leading-relaxed text-slate-400">
              {stealth
                ? "后台仍在低功耗值守，点击下方按钮可随时恢复实时画面"
                : !ready
                  ? "首次启动正在加载本地人脸检测模型，请稍候片刻"
                  : error || "未检测到可用视频流，请确认系统相机权限与设备连接"}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
            {stealth && onEnablePreview ? (
              <button
                type="button"
                onClick={onEnablePreview}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/18 bg-white/12 px-3.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-white/20"
              >
                <PrismEyeIcon className="h-3.5 w-3.5" />
                开启预览
              </button>
            ) : (
              <>
                {ready && onRetry && (
                  <button
                    type="button"
                    onClick={handleReconnect}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/18 bg-white/12 px-3.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-white/20"
                  >
                    <PrismRefreshIcon className="h-3.5 w-3.5" />
                    开启预览
                  </button>
                )}
                {!available && onOpenCameraSettings && (
                  <button
                    type="button"
                    onClick={onOpenCameraSettings}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/12 bg-white/6 px-3.5 py-1.5 text-[12px] font-medium text-slate-200 transition-colors hover:bg-white/14"
                  >
                    打开相机设置
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
