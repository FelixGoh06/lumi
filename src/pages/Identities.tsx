import { motion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import { AppleSwitch } from "../components/AppleSwitch";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FaceEnrollModal } from "../components/FaceEnrollModal";
import {
  PrismAlertIcon,
  PrismBotFace,
  PrismPlusIcon,
  PrismScanFaceIcon,
  PrismTrashIcon,
  PrismUserCheckIcon,
} from "../components/PrismIcons";
import { SegmentedControl } from "../components/SegmentedControl";
import { engineApi, mediaUrl } from "../services/api";
import { useAppStore } from "../stores/useAppStore";
import type { Identity, RoleType } from "../types";

const SPRING = { type: "spring" as const, stiffness: 400, damping: 32 };

type FilterTab = "whitelist" | "blacklist";

export function Identities() {
  const pushToast = useAppStore((s) => s.pushToast);
  const refreshStatus = useAppStore((s) => s.refreshStatus);
  const activeDim = useAppStore((s) => s.embeddingDim);

  const [filter, setFilter] = useState<FilterTab>("whitelist");
  const [identities, setIdentities] = useState<Identity[]>([]);
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [appendTarget, setAppendTarget] = useState<Identity | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Identity | null>(null);

  const loadIdentities = useCallback(async () => {
    try {
      const list = await engineApi.listIdentities();
      setIdentities(list);
      void refreshStatus();
    } catch {
      // Engine may still be starting
    }
  }, [refreshStatus]);

  useEffect(() => {
    void loadIdentities();
  }, [loadIdentities]);

  const filtered = identities.filter((id) =>
    filter === "whitelist" ? id.role_type !== "blacklist" : id.role_type === "blacklist",
  );

  const handleToggleEnabled = async (item: Identity, enabled: boolean) => {
    try {
      await engineApi.updateIdentity(item.id, { enabled });
      setIdentities((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, enabled } : x)),
      );
      void refreshStatus();
    } catch (err) {
      pushToast({
        type: "error",
        title: "更新状态失败",
        description: err instanceof Error ? err.message : "请重试",
      });
    }
  };

  const handleRoleToggle = async (item: Identity) => {
    const nextRole: RoleType =
      item.role_type === "blacklist" ? "trusted" : "blacklist";
    try {
      await engineApi.updateIdentity(item.id, { role_type: nextRole });
      setIdentities((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, role_type: nextRole } : x)),
      );
      pushToast({
        type: "success",
        title: `已切换为${nextRole === "blacklist" ? "高危黑名单" : "信任白名单"}`,
      });
    } catch (err) {
      pushToast({
        type: "error",
        title: "角色切换失败",
        description: err instanceof Error ? err.message : "请重试",
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await engineApi.deleteIdentity(pendingDelete.id);
      setIdentities((prev) => prev.filter((x) => x.id !== pendingDelete.id));
      pushToast({
        type: "success",
        title: `已删除 ${pendingDelete.name}`,
      });
      void refreshStatus();
    } catch (err) {
      pushToast({
        type: "error",
        title: "删除失败",
        description: err instanceof Error ? err.message : "请重试",
      });
    } finally {
      setPendingDelete(null);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING}
      className="space-y-5"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-[var(--ink-primary)]">
            身份特征库
          </h1>
          <p className="mt-1 text-[13px] text-[var(--ink-muted)]">
            录入机主与熟人后即刻生效，黑名单出现将第一时间触发拦截
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setAppendTarget(null);
            setEnrollOpen(true);
          }}
          className="prism-btn-primary px-4 py-2 text-[12.5px]"
        >
          <PrismPlusIcon className="h-4 w-4" />
          新增身份
        </button>
      </div>

      <SegmentedControl<FilterTab>
        value={filter}
        onChange={setFilter}
        options={[
          { value: "whitelist", label: "白名单（机主与信任协作者）" },
          { value: "blacklist", label: "高危黑名单（秒级最高拦截）" },
        ]}
      />

      {filtered.length === 0 ? (
        <div className="prism-card flex flex-col items-center justify-center rounded-[16px] p-14 text-center">
          <PrismBotFace
            state={filter === "blacklist" ? "warning" : "safe"}
            className="h-14 w-14 opacity-95"
          />
          <div className="mt-3 text-[14px] font-semibold text-[var(--ink-primary)]">
            {filter === "whitelist" ? "尚未录入白名单成员" : "暂无高危黑名单人员"}
          </div>
          <p className="mt-1 max-w-xs text-xs text-[var(--ink-muted)]">
            点击右上角“新增身份”，通过 Face ID 环形引导快速录入 5 帧多角度正脸。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((item) => {
            const avatar = mediaUrl(item.avatar_url);
            const isBlack = item.role_type === "blacklist";
            const isLegacyDim = (item.embedding_dim ?? activeDim) !== activeDim;
            return (
              <div
                key={item.id}
                className="prism-card flex flex-col justify-between rounded-[16px] p-5"
              >
                <div className="flex items-start gap-3.5">
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-full border border-[var(--prism-hairline-strong)] bg-[var(--prism-recessed)]">
                    {avatar ? (
                      <img
                        src={avatar}
                        alt={item.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-lg font-semibold text-[var(--ink-muted)]">
                        {item.name.slice(0, 1)}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-semibold text-[var(--ink-primary)]">
                      {item.name}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                          item.role_type === "owner"
                            ? "bg-[var(--status-ok-soft)] text-[var(--status-ok)]"
                            : item.role_type === "trusted"
                              ? "bg-[var(--prism-accent-soft)] text-[var(--prism-accent)]"
                              : "bg-[var(--status-danger-soft)] text-[var(--status-danger)]"
                        }`}
                      >
                        {isBlack ? (
                          <PrismAlertIcon className="h-3 w-3" />
                        ) : (
                          <PrismUserCheckIcon className="h-3 w-3" />
                        )}
                        {item.role_type === "owner"
                          ? "机主"
                          : item.role_type === "trusted"
                            ? "信任协作者"
                            : "高危黑名单"}
                      </span>
                      <span
                        className={`font-mono-prism rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums ${
                          isLegacyDim
                            ? "bg-[var(--status-warn-soft)] text-[var(--status-warn)]"
                            : "border border-[var(--prism-hairline)] bg-[var(--rail-active-bg)] text-[var(--ink-muted)]"
                        }`}
                      >
                        已录 {item.template_count ?? 1} 组人像
                      </span>
                    </div>
                    {isLegacyDim && (
                      <div className="mt-1 text-[10px] text-[var(--status-warn)]">
                        建议重新录入以提升识别准度
                      </div>
                    )}
                    {item.note && (
                      <div className="mt-1.5 truncate text-xs text-[var(--ink-muted)]">
                        {item.note}
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-[var(--prism-hairline)] pt-3">
                  <div className="flex items-center gap-2">
                    <AppleSwitch
                      size="sm"
                      checked={item.enabled}
                      accent={isBlack ? "red" : "green"}
                      onChange={(v) => void handleToggleEnabled(item, v)}
                    />
                    <span className="text-[11px] text-[var(--ink-muted)]">
                      {item.enabled ? "已启用" : "已暂停"}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setAppendTarget(item);
                        setEnrollOpen(true);
                      }}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-[8px] px-2 py-1 text-[11px] font-medium transition-colors ${
                        isLegacyDim
                          ? "bg-[var(--status-warn-soft)] text-[var(--status-warn)] hover:opacity-90"
                          : "text-[var(--ink-secondary)] hover:bg-[var(--prism-hover)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      <PrismScanFaceIcon className="h-3.5 w-3.5" />
                      补充/重录
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRoleToggle(item)}
                      className="prism-btn-ghost px-2 py-1 text-[11px]"
                    >
                      {isBlack ? "白名单" : "黑名单"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDelete(item)}
                      className="cursor-pointer rounded-[8px] p-1.5 text-[var(--ink-muted)] transition-colors hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)]"
                      aria-label={`删除 ${item.name}`}
                    >
                      <PrismTrashIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <FaceEnrollModal
        open={enrollOpen}
        defaultRole={filter === "blacklist" ? "blacklist" : "owner"}
        appendIdentity={appendTarget}
        onClose={() => {
          setEnrollOpen(false);
          setAppendTarget(null);
        }}
        onEnrolled={() => void loadIdentities()}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        title="删除身份特征"
        description={`确认删除“${pendingDelete?.name ?? ""}”的人脸资料？删除后无法恢复。`}
        confirmLabel="删除"
        destructive
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </motion.div>
  );
}
