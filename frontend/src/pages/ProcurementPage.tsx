import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  BrainCircuit,
  CheckCircle2,
  PackageCheck,
  ShoppingCart,
  SlidersHorizontal,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type {
  ExplanationPayload,
  ProcurementOrderItem,
  ProcurementRecommendation,
} from "../types";
import { formatCurrency, formatNumber } from "../utils/formatters";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { PageIntro } from "../components/common/PageIntro";
import { StatusBadge, UrgencyBadge } from "../components/common/RiskBadge";
import { EmptyState, ErrorState, LoadingState } from "../components/common/StateViews";
import { ExplainableAIDrawer } from "../components/intelligence/ExplainableAIDrawer";

interface ProcurementPageProps {
  refreshKey: number;
  onNotify: (type: "success" | "error", message: string) => void;
  onDataChanged: () => void;
}

export function ProcurementPage({
  refreshKey,
  onNotify,
  onDataChanged,
}: ProcurementPageProps) {
  const { user, openLoginModal, canMutateFacility } = useAuth();
  const [recs, setRecs] = useState<ProcurementRecommendation[]>([]);
  const [orders, setOrders] = useState<ProcurementOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [tab, setTab] = useState<"recommended" | "orders">("recommended");
  const [cancelPoTarget, setCancelPoTarget] = useState<ProcurementOrderItem | null>(null);

  // Adjustable assumptions
  const [demandMultiplier, setDemandMultiplier] = useState(1.0);
  const [leadDelta, setLeadDelta] = useState(0);
  const [includeRedist, setIncludeRedist] = useState(true);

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
        api.procurementRecommendations({
          demand_multiplier: demandMultiplier,
          lead_time_delta_days: leadDelta,
          include_redistribution: includeRedist,
        }),
        api.procurementOrders(),
      ]);
      setRecs(recList);
      setOrders(orderList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load procurement data.");
    } finally {
      setLoading(false);
    }
  }, [demandMultiplier, leadDelta, includeRedist]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const ensureAuth = (facilityId: number): boolean => {
    if (!user) {
      openLoginModal();
      return false;
    }
    if (!canMutateFacility(facilityId)) {
      onNotify("error", "Access denied: you are only authorized to order for your assigned facility.");
      return false;
    }
    return true;
  };

  const handleCreatePO = async (rec: ProcurementRecommendation) => {
    if (!ensureAuth(rec.facility_id)) return;
    const key = `${rec.facility_id}-${rec.medicine_id}`;
    setBusyKey(key);
    try {
      const po = await api.createProcurementOrder({
        facility_id: rec.facility_id,
        medicine_id: rec.medicine_id,
        quantity: rec.recommended_quantity,
        supplier_name: rec.supplier_name,
        lead_time_days: rec.lead_time_days,
        urgency: rec.urgency,
        rationale: rec.explanation,
      });
      onNotify(
        "success",
        `Purchase Order ${po.po_number} placed (${formatCurrency(po.total_cost)}).`
      );
      onDataChanged();
      void load();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Failed to create PO.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleOrderStatus = async (
    po: ProcurementOrderItem,
    status: "received" | "cancelled"
  ) => {
    if (!ensureAuth(po.facility_id)) return;
    setBusyKey(`po-${po.id}`);
    try {
      await api.updateProcurementStatus(po.id, status);
      onNotify(
        "success",
        status === "received"
          ? `${po.po_number} received — new inventory batch added to ${po.facility_name}.`
          : `${po.po_number} cancelled.`
      );
      setCancelPoTarget(null);
      onDataChanged();
      void load();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Failed to update PO.");
    } finally {
      setBusyKey(null);
    }
  };

  if (loading && recs.length === 0 && orders.length === 0) return <LoadingState />;
  if (error && recs.length === 0) return <ErrorState message={error} onRetry={load} />;

  const totalSuggestedSpend = recs.reduce((s, r) => s + r.estimated_total_cost, 0);
  const emergencyCount = recs.filter((r) => r.urgency === "emergency").length;

  return (
    <div className="space-y-6">
      <PageIntro
        title="Plan Which Medicines to Purchase (Procurement Planner)"
        purpose="Calculates exact supplier order quantities after counting what is already on the shelf, already ordered, or transferable from sister hospitals."
        whyItMatters="Stops hospitals from buying extra boxes they don't need while prioritizing emergency medicines before patients run out."
        nextStepHint="Test changes in demand or delivery delays below to recalculate your procurement plan, then create or receive purchase orders."
        actions={
          <div className="rounded-xl border border-clinical-border bg-canvas px-4 py-2.5 text-xs">
            <p className="font-semibold uppercase tracking-wide text-muted">
              Suggested Purchase Spend
            </p>
            <p className="text-sm font-bold text-ink">
              {formatCurrency(totalSuggestedSpend)} ·{" "}
              <span className="text-[#B83232]">{emergencyCount} emergency</span>
            </p>
          </div>
        }
      />

      {/* Adjustable Procurement Assumptions Bar */}
      <section className="rounded-2xl border border-clinical-border bg-white p-5 shadow-sm">
        <div className="mb-3 flex items-center gap-2 text-sm font-bold text-ink">
          <SlidersHorizontal className="h-4 w-4 text-brand-600" aria-hidden="true" />
          Generate Custom Procurement Plan (Live Recalculation)
        </div>
        <div className="grid gap-5 sm:grid-cols-3 text-xs">
          <label className="block">
            <div className="flex justify-between font-semibold text-ink">
              <span>Expected Patient Demand Change</span>
              <span className="font-mono font-bold text-brand-700">
                {demandMultiplier.toFixed(2)}x
              </span>
            </div>
            <input
              type="range"
              min={0.5}
              max={2.5}
              step={0.1}
              value={demandMultiplier}
              onChange={(e) => setDemandMultiplier(Number(e.target.value))}
              className="mt-2 w-full accent-brand-600"
            />
            <span className="text-[11px] text-muted">
              1.00x = normal patient demand; 1.50x = 50% more demand
            </span>
          </label>

          <label className="block">
            <div className="flex justify-between font-semibold text-ink">
              <span>Extra Supplier Delivery Delay</span>
              <span className="font-mono font-bold text-brand-700">
                {leadDelta >= 0 ? `+${leadDelta} days` : `${leadDelta} days`}
              </span>
            </div>
            <input
              type="range"
              min={-2}
              max={14}
              step={1}
              value={leadDelta}
              onChange={(e) => setLeadDelta(Number(e.target.value))}
              className="mt-2 w-full accent-brand-600"
            />
            <span className="text-[11px] text-muted">
              Add buffer days if supplier trucks are running late
            </span>
          </label>

          <label className="flex cursor-pointer items-center gap-2.5 pt-3 font-semibold text-ink">
            <input
              type="checkbox"
              checked={includeRedist}
              onChange={(e) => setIncludeRedist(e.target.checked)}
              className="h-4 w-4 accent-brand-600"
            />
            Count Extra Stock From Sister Hospitals First
          </label>
        </div>
      </section>

      {/* Tabs clearly separating AI Suggestions vs Approved POs */}
      <div className="flex gap-2 border-b border-clinical-border pb-3">
        <button
          type="button"
          onClick={() => setTab("recommended")}
          className={`rounded-xl px-4 py-2 text-xs font-semibold ${
            tab === "recommended"
              ? "bg-midnight text-white"
              : "border border-clinical-border bg-white text-ink hover:bg-canvas"
          }`}
        >
          Recommended Supplier Orders ({recs.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("orders")}
          className={`rounded-xl px-4 py-2 text-xs font-semibold ${
            tab === "orders"
              ? "bg-midnight text-white"
              : "border border-clinical-border bg-white text-ink hover:bg-canvas"
          }`}
        >
          Placed Purchase Orders ({orders.length})
        </button>
      </div>

      {tab === "recommended" ? (
        recs.length === 0 ? (
          <EmptyState
            title="No procurement orders required"
            description="All facilities meet reorder targets under your current assumptions."
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Priority</th>
                    <th className="px-4 py-3">Medicine &amp; Hospital</th>
                    <th className="px-4 py-3 text-right">Current Stock (+Incoming)</th>
                    <th className="px-4 py-3 text-right">Daily Use · Cushion</th>
                    <th className="px-4 py-3 text-right">Order Quantity</th>
                    <th className="px-4 py-3">Supplier &amp; Delivery Time</th>
                    <th className="px-4 py-3 text-right">Estimated Cost</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recs.map((rec) => {
                    const key = `${rec.facility_id}-${rec.medicine_id}`;
                    const isBusy = busyKey === key;
                    return (
                      <tr key={key} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <UrgencyBadge urgency={rec.urgency} />
                        </td>
                        <td className="px-4 py-3">
                          <Link
                            to={`/medicines/${rec.medicine_id}`}
                            className="font-semibold text-teal-700 hover:underline"
                          >
                            {rec.medicine_name}
                          </Link>
                          <div className="text-[11px] text-slate-500">
                            {rec.facility_name}
                            {rec.redistribution_offset > 0 && (
                              <span className="ml-2 font-semibold text-emerald-700">
                                (+{rec.redistribution_offset} offset by transfer)
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono">
                          {formatNumber(rec.usable_stock)}
                          {rec.incoming_supply > 0 && (
                            <span className="text-teal-700"> (+{rec.incoming_supply})</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-600">
                          {rec.forecast_daily_demand.toFixed(1)}/d ·{" "}
                          {formatNumber(rec.safety_stock_units)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-slate-900">
                          {formatNumber(rec.recommended_quantity)} {rec.unit_of_measure}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-800">{rec.supplier_name}</div>
                          <div className="text-[11px] text-slate-500">
                            {rec.lead_time_days}d lead · ETA {rec.expected_delivery_date}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900">
                          {formatCurrency(rec.estimated_total_cost)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setXai({
                                  title: `${rec.medicine_name} — Procurement Plan`,
                                  subtitle: rec.facility_name,
                                  explanation: rec.explanation,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              <BrainCircuit className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                              Explain math
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleCreatePO(rec)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                            >
                              <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                              {isBusy ? "Creating order..." : "Create purchase order"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : orders.length === 0 ? (
        <EmptyState
          title="No purchase orders recorded"
          description="Approve an AI procurement suggestion to track supplier delivery and receiving."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">PO Number</th>
                  <th className="px-4 py-3">Facility &amp; Medicine</th>
                  <th className="px-4 py-3">Supplier &amp; ETA</th>
                  <th className="px-4 py-3 text-right">Qty</th>
                  <th className="px-4 py-3 text-right">Total Cost</th>
                  <th className="px-4 py-3">Urgency</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.map((po) => {
                  const isBusy = busyKey === `po-${po.id}`;
                  return (
                    <tr key={po.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                        {po.po_number}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{po.medicine_name}</div>
                        <div className="text-[11px] text-slate-500">{po.facility_name}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div>{po.supplier_name}</div>
                        <div className="text-[11px] text-slate-500">
                          ETA {po.expected_delivery_date}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold">
                        {formatNumber(po.quantity)} {po.unit_of_measure}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold">
                        {formatCurrency(po.total_cost)}
                      </td>
                      <td className="px-4 py-3">
                        <UrgencyBadge urgency={po.urgency} />
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={po.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        {po.status === "ordered" ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleOrderStatus(po, "received")}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#159B70] px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                            >
                              <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              Receive order into stock
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                if (!ensureAuth(po.facility_id)) return;
                                setCancelPoTarget(po);
                              }}
                              className="rounded-lg border border-clinical-border px-2.5 py-1.5 text-xs font-semibold text-muted hover:bg-canvas"
                            >
                              Cancel order
                            </button>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Closed
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelPoTarget)}
        title={`Cancel Purchase Order ${cancelPoTarget?.po_number ?? ""}?`}
        description="This cancels the open supplier order and removes it from incoming pipeline stock."
        confirmLabel="Cancel PO"
        busy={busyKey !== null}
        onConfirm={() => {
          if (cancelPoTarget) {
            void handleOrderStatus(cancelPoTarget, "cancelled");
          }
        }}
        onCancel={() => setCancelPoTarget(null)}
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
