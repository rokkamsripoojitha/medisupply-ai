import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCheck,
  History,
  Info,
  RotateCcw,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { AlertsResponse, AuditLogItem } from "../types";
import { PageIntro } from "../components/common/PageIntro";
import { EmptyState, ErrorState, LoadingState } from "../components/common/StateViews";

interface AlertsAndAuditPageProps {
  refreshKey: number;
  onNotify: (type: "success" | "error", message: string) => void;
  onDataChanged: () => void;
}

export function AlertsAndAuditPage({
  refreshKey,
  onNotify,
  onDataChanged,
}: AlertsAndAuditPageProps) {
  const { user, isNetworkAdmin, openLoginModal } = useAuth();
  const [alertsData, setAlertsData] = useState<AlertsResponse | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"alerts" | "audit">("alerts");
  const [severityFilter, setSeverityFilter] = useState<string>("");
  const [adminTokenInput, setAdminTokenInput] = useState("");
  const [resetting, setResetting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [al, logs] = await Promise.all([
        api.alerts({ severity: severityFilter || undefined }),
        api.auditLogs({ limit: 100 }),
      ]);
      setAlertsData(al);
      setAuditLogs(logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load alerts & audit logs.");
    } finally {
      setLoading(false);
    }
  }, [severityFilter]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const handleMarkRead = async (alertKey: string) => {
    if (!user) {
      openLoginModal();
      return;
    }
    try {
      await api.markAlertRead(alertKey);
      onDataChanged();
      void load();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Failed to acknowledge alert.");
    }
  };

  const handleMarkAllRead = async () => {
    if (!user) {
      openLoginModal();
      return;
    }
    try {
      const res = await api.markAllAlertsRead();
      onNotify("success", `Marked ${res.acknowledged_count} alert(s) as read.`);
      onDataChanged();
      void load();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Failed to mark alerts read.");
    }
  };

  const handleDemoReset = async () => {
    if (!adminTokenInput.trim()) {
      onNotify("error", "Enter the deployment ADMIN_API_TOKEN to confirm demo reset.");
      return;
    }
    setResetting(true);
    try {
      await api.resetDemoDataAdmin(adminTokenInput.trim());
      onNotify("success", "Demo supply-chain dataset restored cleanly.");
      setAdminTokenInput("");
      onDataChanged();
      void load();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Demo reset failed.");
    } finally {
      setResetting(false);
    }
  };

  if (loading && !alertsData) return <LoadingState />;
  if (error && !alertsData) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-6">
      <PageIntro
        title="Alerts &amp; Governance Audit Log"
        purpose="Shows active supply warnings (low stock, expiring lots, pending transfers, purchase needs) alongside a permanent log of staff actions."
        whyItMatters="Keeps critical alarms organized without repeats and lets healthcare auditors verify exactly who approved or changed any stock record."
        nextStepHint="Review unread warnings below, click an action button to resolve an issue, or switch to the Activity History tab."
        actions={
          alertsData && alertsData.unread_count > 0 ? (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1.5 rounded-lg border border-clinical-border bg-white px-3.5 py-2 text-xs font-semibold text-ink hover:bg-canvas"
            >
              <CheckCheck className="h-4 w-4 text-brand-600" aria-hidden="true" />
              Mark all alerts as read ({alertsData.unread_count})
            </button>
          ) : null
        }
      />

      {/* Tabs + Severity Filters */}
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab("alerts")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold ${
              tab === "alerts"
                ? "bg-slate-900 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            Alert Centre ({alertsData?.total_count ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setTab("audit")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold ${
              tab === "audit"
                ? "bg-slate-900 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            Governance Audit Log ({auditLogs.length})
          </button>
        </div>

        {tab === "alerts" && (
          <div className="flex flex-wrap gap-1.5">
            {(["", "critical", "warning", "info"] as const).map((sev) => (
              <button
                key={sev || "all"}
                type="button"
                onClick={() => setSeverityFilter(sev)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize ${
                  severityFilter === sev
                    ? "bg-teal-600 text-white"
                    : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {sev || "All Severities"}
              </button>
            ))}
          </div>
        )}
      </div>

      {tab === "alerts" ? (
        !alertsData || alertsData.alerts.length === 0 ? (
          <EmptyState
            title="No active alerts in this severity filter"
            description="Your supply network has no matching unread or active alerts."
          />
        ) : (
          <div className="space-y-2.5">
            {alertsData.alerts.map((a) => {
              const Icon =
                a.severity === "critical"
                  ? AlertOctagon
                  : a.severity === "warning"
                  ? AlertTriangle
                  : Info;
              const badgeCls =
                a.severity === "critical"
                  ? "border-red-200 bg-red-50/70"
                  : a.severity === "warning"
                  ? "border-amber-200 bg-amber-50/60"
                  : "border-slate-200 bg-white";

              return (
                <div
                  key={a.alert_key}
                  className={`flex flex-col justify-between gap-3 rounded-xl border p-4 sm:flex-row sm:items-center ${badgeCls} ${
                    a.is_read ? "opacity-65" : ""
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <Icon
                      className={`mt-0.5 h-5 w-5 shrink-0 ${
                        a.severity === "critical"
                          ? "text-red-600"
                          : a.severity === "warning"
                          ? "text-amber-600"
                          : "text-sky-600"
                      }`}
                      aria-hidden="true"
                    />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">{a.title}</span>
                        <span className="rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                          {a.category}
                        </span>
                        {a.is_read && (
                          <span className="text-[10px] font-medium text-slate-500">
                            Acknowledged
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-700">{a.message}</p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {!a.is_read && (
                      <button
                        type="button"
                        onClick={() => handleMarkRead(a.alert_key)}
                        className="rounded-lg border border-clinical-border bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"
                      >
                        Mark as read
                      </button>
                    )}
                    <Link
                      to={a.action_route}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      {a.action_label}
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-clinical-border bg-canvas text-xs font-semibold text-muted">
                <tr>
                  <th className="px-4 py-3">Date &amp; Time</th>
                  <th className="px-4 py-3">User &amp; Role</th>
                  <th className="px-4 py-3">Action Recorded</th>
                  <th className="px-4 py-3">Hospital or Clinic</th>
                  <th className="px-4 py-3">What Happened</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-[13px]">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                      {log.created_at.replace("T", " ").slice(0, 19)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-slate-900">
                        {log.actor_username}
                      </span>
                      <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                        {log.actor_role}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-teal-700">
                      {log.action}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{log.facility_name}</td>
                    <td className="px-4 py-3 text-slate-700">{log.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Protected Demo Reset (Visible only to authenticated Network Admin) */}
      {isNetworkAdmin && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Authorized Demo Data Reset
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Protected by server-side <code>ADMIN_API_TOKEN</code>. In deployments where{" "}
                <code>ADMIN_API_TOKEN</code> is unset, demo reset remains disabled for security.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="password"
                value={adminTokenInput}
                onChange={(e) => setAdminTokenInput(e.target.value)}
                placeholder="Enter ADMIN_API_TOKEN"
                aria-label="Admin API Token"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                disabled={resetting}
                onClick={handleDemoReset}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                {resetting ? "Resetting..." : "Reset Demo Data"}
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
