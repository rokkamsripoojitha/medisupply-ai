import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  BrainCircuit,
  Check,
  Eye,
  ShieldAlert,
  Snowflake,
  ThumbsDown,
  Truck,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type {
  ExplanationPayload,
  RedistributionPreviewResponse,
  RedistributionRecommendation,
  TransferOrderItem,
} from "../types";
import { formatCurrency, formatNumber } from "../utils/formatters";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { PageIntro } from "../components/common/PageIntro";
import { RiskBadge, StatusBadge } from "../components/common/RiskBadge";
import { EmptyState, ErrorState, LoadingState } from "../components/common/StateViews";
import { ExplainableAIDrawer } from "../components/intelligence/ExplainableAIDrawer";

interface RedistributionPageProps {
  refreshKey: number;
  onNotify: (type: "success" | "error", message: string) => void;
  onDataChanged: () => void;
}

export function RedistributionPage({
  refreshKey,
  onNotify,
  onDataChanged,
}: RedistributionPageProps) {
  const { user, openLoginModal, canMutateFacility } = useAuth();
  const [recs, setRecs] = useState<RedistributionRecommendation[]>([]);
  const [orders, setOrders] = useState<TransferOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | number | null>(null);
  const [tab, setTab] = useState<"recommended" | "orders">("recommended");

  // Preview Simulator state
  const [previewRec, setPreviewRec] = useState<RedistributionRecommendation | null>(null);
  const [previewQty, setPreviewQty] = useState(1);
  const [previewData, setPreviewData] = useState<RedistributionPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Confirmations (Reject or Cancel)
  const [cancelOrderTarget, setCancelOrderTarget] = useState<TransferOrderItem | null>(null);

  const [xai, setXai] = useState<{
    title: string;
    subtitle: string;
    explanation: ExplanationPayload | null;
  }>({ title: "", subtitle: "", explanation: null });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [recList, orderList] = await Promise.all([
        api.redistributionRecommendations(),
        api.transferOrders(),
      ]);
      setRecs(recList);
      setOrders(orderList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load redistribution plans.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const openPreview = async (rec: RedistributionRecommendation) => {
    setPreviewRec(rec);
    setPreviewQty(rec.recommended_quantity);
    setPreviewLoading(true);
    try {
      const data = await api.previewRedistribution({
        source_batch_id: rec.source_batch_id,
        target_facility_id: rec.target_facility_id,
        quantity: rec.recommended_quantity,
      });
      setPreviewData(data);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Preview failed.");
    } finally {
      setPreviewLoading(false);
    }
  };

  const updatePreviewQty = async (qty: number) => {
    if (!previewRec || qty <= 0) return;
    setPreviewQty(qty);
    setPreviewLoading(true);
    try {
      const data = await api.previewRedistribution({
        source_batch_id: previewRec.source_batch_id,
        target_facility_id: previewRec.target_facility_id,
        quantity: qty,
      });
      setPreviewData(data);
    } catch {
      // keep previous preview
    } finally {
      setPreviewLoading(false);
    }
  };

  const ensureAuth = (facilityId?: number): boolean => {
    if (!user) {
      openLoginModal();
      return false;
    }
    if (facilityId !== undefined && user.role !== "network_admin" && !canMutateFacility(facilityId)) {
      onNotify("error", "Access denied: you can only approve transfers for your assigned facility.");
      return false;
    }
    return true;
  };

  const handleExecute = async (
    rec: RedistributionRecommendation,
    quantity: number,
    immediateComplete: boolean,
    submitForApproval = false
  ) => {
    if (!ensureAuth(rec.source_facility_id)) return;
    setBusyId(rec.recommendation_id);
    try {
      const res = await api.executeTransfer({
        source_batch_id: rec.source_batch_id,
        target_facility_id: rec.target_facility_id,
        quantity,
        submit_for_approval: submitForApproval,
        immediate_complete: immediateComplete,
        rationale: rec.explanation,
      });
      onNotify(
        "success",
        res.status === "pending_approval"
          ? `Transfer ${res.reference_code} submitted for administrator approval (${quantity} units reserved).`
          : immediateComplete
          ? `Transfer ${res.reference_code} delivered (${quantity} units credited to ${rec.target_facility_name}).`
          : `Transfer ${res.reference_code} approved and source stock reserved.`
      );
      setPreviewRec(null);
      onDataChanged();
      void load();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Transfer failed.");
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (rec: RedistributionRecommendation) => {
    if (!ensureAuth(rec.source_facility_id)) return;
    setBusyId(rec.recommendation_id);
    try {
      await api.dismissRedistribution(
        rec.recommendation_id,
        "Rejected during pharmacy review"
      );
      onNotify("success", `Recommendation dismissed for ${rec.medicine_name}.`);
      onDataChanged();
      void load();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Dismiss failed.");
    } finally {
      setBusyId(null);
    }
  };

  const handleStatusTransition = async (
    order: TransferOrderItem,
    status: "approved" | "in_transit" | "completed" | "rejected" | "cancelled"
  ) => {
    if (!ensureAuth(order.source_facility_id)) return;
    setBusyId(order.id);
    try {
      await api.updateTransferStatus(order.id, status);
      onNotify("success", `Transfer ${order.reference_code} updated to ${status}.`);
      setCancelOrderTarget(null);
      onDataChanged();
      void load();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Status update failed.");
    } finally {
      setBusyId(null);
    }
  };

  if (loading && recs.length === 0 && orders.length === 0) return <LoadingState />;
  if (error && recs.length === 0) return <ErrorState message={error} onRetry={load} />;

  const totalNetSavings = recs.reduce((acc, r) => acc + Math.max(0, r.net_benefit), 0);
  const totalRescued = recs.reduce((acc, r) => acc + r.rescued_expiring_units, 0);

  return (
    <div className="space-y-6">
      <PageIntro
        title="Move Extra Stock (Smart Redistribution)"
        purpose="Matches hospitals holding safe extra or soon-to-expire medicine with clinics running low—while protecting emergency buffers and refrigeration rules."
        whyItMatters="Moving existing medicine across town saves money and reaches patients days faster than waiting for a new supplier order."
        nextStepHint="Click 'Preview medicine transfer' to adjust quantities safely, then submit for approval or approve & complete the transfer."
        actions={
          <div className="rounded-xl border border-[#159B70]/30 bg-[#159B70]/10 px-4 py-2.5 text-xs">
            <p className="font-semibold uppercase tracking-wide text-[#0E7252]">
              Estimated Network Savings
            </p>
            <p className="text-sm font-bold text-[#0E7252]">
              {formatCurrency(totalNetSavings)} · {formatNumber(totalRescued)} expiring units rescued
            </p>
          </div>
        }
      />

      {/* Tabs */}
      <div className="flex gap-2 border-b border-clinical-border pb-3">
        <button
          type="button"
          onClick={() => setTab("recommended")}
          className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
            tab === "recommended"
              ? "bg-midnight text-white"
              : "border border-clinical-border bg-white text-ink hover:bg-canvas"
          }`}
        >
          Recommended Medicine Transfers ({recs.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("orders")}
          className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
            tab === "orders"
              ? "bg-midnight text-white"
              : "border border-clinical-border bg-white text-ink hover:bg-canvas"
          }`}
        >
          Active &amp; Past Transfer Orders ({orders.length})
        </button>
      </div>

      {tab === "recommended" ? (
        recs.length === 0 ? (
          <EmptyState
            title="Network inventory is balanced"
            description="No beneficial inter-facility redistributions are currently required."
          />
        ) : (
          <div className="space-y-3">
            {recs.map((rec) => {
              const isBusy = busyId === rec.recommendation_id;
              return (
                <article
                  key={rec.recommendation_id}
                  className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <RiskBadge level={rec.target_risk_level} />
                        <Link
                          to={`/medicines/${rec.medicine_id}`}
                          className="text-base font-bold text-teal-700 hover:underline"
                        >
                          {rec.recommended_quantity} {rec.unit_of_measure} · {rec.medicine_name}
                        </Link>
                        {rec.requires_cold_chain && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-700">
                            <Snowflake className="h-3.5 w-3.5" aria-hidden="true" />
                            Cold-Chain Verified
                          </span>
                        )}
                        {rec.rescued_expiring_units > 0 && (
                          <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                            Rescues {rec.rescued_expiring_units} expiring units
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                        <span className="font-semibold text-slate-900">
                          {rec.source_facility_name}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 text-teal-600" aria-hidden="true" />
                        <span className="font-semibold text-slate-900">
                          {rec.target_facility_name}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono text-slate-600">
                          Lot {rec.lot_number} (exp {rec.batch_expiry_date}, {rec.days_to_expiry}d)
                        </span>
                        <span className="text-slate-400">·</span>
                        <span>
                          {rec.distance_km} km ({rec.transit_days}d transit)
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-4 text-xs text-slate-600">
                        <span>
                          Source safety floor:{" "}
                          <strong className="text-slate-900">
                            {formatNumber(rec.source_safety_stock_units)} units
                          </strong>{" "}
                          (retains {rec.source_dos_after.toFixed(1)}d)
                        </span>
                        <span>
                          Target coverage:{" "}
                          <strong className="text-slate-900">
                            {rec.target_dos_before.toFixed(1)}d → {rec.target_dos_after.toFixed(1)}d
                          </strong>
                        </span>
                        <span>
                          Wastage/value saved:{" "}
                          <strong className="text-emerald-700">
                            {formatCurrency(rec.estimated_value_saved)}
                          </strong>{" "}
                          (net {formatCurrency(rec.net_benefit)})
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void openPreview(rec)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-clinical-border px-3 py-2 text-xs font-semibold text-ink hover:bg-canvas"
                      >
                        <Eye className="h-4 w-4 text-muted" aria-hidden="true" />
                        Preview medicine transfer
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setXai({
                            title: `${rec.medicine_name} — Why This Transfer Helps`,
                            subtitle: `${rec.source_facility_name} → ${rec.target_facility_name}`,
                            explanation: rec.explanation,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-clinical-border px-3 py-2 text-xs font-semibold text-ink hover:bg-canvas"
                      >
                        <BrainCircuit className="h-4 w-4 text-brand-600" aria-hidden="true" />
                        Explain math
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleReject(rec)}
                        aria-label={`Dismiss transfer recommendation for ${rec.medicine_name}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-clinical-border px-3 py-2 text-xs font-semibold text-muted hover:bg-[#DC5555]/10 hover:text-[#B83232]"
                      >
                        <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />
                        Dismiss suggestion
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleExecute(rec, rec.recommended_quantity, false, true)}
                        className="inline-flex items-center gap-1 rounded-lg border border-brand-600 px-3 py-2 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50"
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                        Submit transfer for approval
                      </button>

                      {user?.role !== "inventory_manager" && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleExecute(rec, rec.recommended_quantity, true)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                        >
                          <Truck className="h-4 w-4" aria-hidden="true" />
                          {isBusy ? "Completing transfer..." : "Approve & complete transfer"}
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : orders.length === 0 ? (
        <EmptyState
          title="No transfer orders yet"
          description="Approve or execute a recommended redistribution to create transfer records."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Reference</th>
                  <th className="px-4 py-3">Medicine &amp; Lot</th>
                  <th className="px-4 py-3">Route</th>
                  <th className="px-4 py-3 text-right">Qty</th>
                  <th className="px-4 py-3 text-right">Value / Cost</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Workflow Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.map((o) => {
                  const isBusy = busyId === o.id;
                  return (
                    <tr key={o.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                        {o.reference_code}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{o.medicine_name}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          Lot {o.lot_number}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {o.source_facility_name} → {o.target_facility_name}
                        <div className="text-[11px] text-slate-500">{o.distance_km} km</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold">
                        {formatNumber(o.quantity)} {o.unit_of_measure}
                      </td>
                      <td className="px-4 py-3 text-right font-mono">
                        <div className="text-emerald-700">
                          {formatCurrency(o.estimated_value_saved)}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Cost {formatCurrency(o.estimated_transport_cost)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={o.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {o.status === "pending_approval" && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleStatusTransition(o, "approved")}
                                className="rounded-lg bg-teal-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-700"
                              >
                                Approve transfer
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleStatusTransition(o, "rejected")}
                                className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {o.status === "approved" && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleStatusTransition(o, "in_transit")}
                              className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                            >
                              Mark in transit
                            </button>
                          )}
                          {(o.status === "approved" || o.status === "in_transit") && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleStatusTransition(o, "completed")}
                                className="rounded-lg bg-[#159B70] px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                              >
                                Confirm delivery receipt
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  if (!ensureAuth(o.source_facility_id)) return;
                                  setCancelOrderTarget(o);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                              >
                                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                Cancel
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Redistribution Impact Preview Simulator Modal */}
      {previewRec && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="preview-modal-title"
        >
          <div className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-2xl">
            <div>
              <h2 id="preview-modal-title" className="text-base font-bold text-slate-900">
                Transfer Impact Preview — {previewRec.medicine_name}
              </h2>
              <p className="text-xs text-slate-600">
                {previewRec.source_facility_name} → {previewRec.target_facility_name} (Lot{" "}
                {previewRec.lot_number})
              </p>
            </div>

            <label className="block text-xs">
              <div className="flex justify-between font-semibold text-slate-700">
                <span>Adjust Transfer Quantity ({previewRec.unit_of_measure})</span>
                <span className="font-mono text-teal-700">{previewQty}</span>
              </div>
              <input
                type="range"
                min={1}
                max={Math.max(previewRec.recommended_quantity, previewRec.max_transferable_quantity)}
                value={previewQty}
                onChange={(e) => void updatePreviewQty(Number(e.target.value))}
                className="mt-2 w-full accent-teal-600"
              />
            </label>

            {previewLoading ? (
              <LoadingState label="Recalculating safety buffers..." />
            ) : (
              previewData && (
                <div className="space-y-3 text-xs">
                  {!previewData.feasible && (
                    <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                        Constraint Violation Detected
                      </div>
                      <ul className="mt-1 list-disc pl-4">
                        {previewData.violations.map((v, i) => (
                          <li key={i}>{v}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <p className="font-semibold text-slate-700">Source Facility</p>
                      <p className="mt-1 font-mono text-slate-900">
                        {previewData.source_before} → {previewData.source_after}{" "}
                        {previewData.unit_of_measure}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Safety floor: {previewData.source_safety_stock} · Coverage:{" "}
                        {previewData.source_dos_before}d → {previewData.source_dos_after}d
                      </p>
                    </div>
                    <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-3">
                      <p className="font-semibold text-teal-900">Destination Facility</p>
                      <p className="mt-1 font-mono text-teal-900">
                        {previewData.target_before} → {previewData.target_after}{" "}
                        {previewData.unit_of_measure}
                      </p>
                      <p className="mt-0.5 text-[11px] text-teal-700">
                        Coverage: {previewData.target_dos_before}d → {previewData.target_dos_after}d
                      </p>
                    </div>
                  </div>
                </div>
              )
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPreviewRec(null)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700"
              >
                Close
              </button>
              <button
                type="button"
                disabled={!previewData?.feasible || previewLoading}
                onClick={() => void handleExecute(previewRec, previewQty, true)}
                className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-40"
              >
                Approve &amp; Execute ({previewQty})
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelOrderTarget)}
        title={`Cancel Transfer ${cancelOrderTarget?.reference_code ?? ""}?`}
        description="Cancelling releases all reserved units back to the source facility's usable inventory."
        confirmLabel="Cancel Transfer"
        busy={busyId !== null}
        onConfirm={() => {
          if (cancelOrderTarget) {
            void handleStatusTransition(cancelOrderTarget, "cancelled");
          }
        }}
        onCancel={() => setCancelOrderTarget(null)}
      />

      <ExplainableAIDrawer
        open={Boolean(xai.explanation)}
        title={xai.title}
        subtitle={xai.subtitle}
        explanation={xai.explanation}
        onClose={() => setXai({ title: "", subtitle: "", explanation: null })}
      />
    </div>
  );
}
