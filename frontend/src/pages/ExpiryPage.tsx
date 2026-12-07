import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, BrainCircuit, Clock, Trash2 } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type {
  ExpiryBatchItem,
  ExpiryBucketKey,
  ExpiryReport,
  ExplanationPayload,
} from "../types";
import { formatCurrency, formatNumber } from "../utils/formatters";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { PageIntro } from "../components/common/PageIntro";
import { EmptyState, ErrorState, LoadingState } from "../components/common/StateViews";
import { TooltipInfo } from "../components/common/TooltipInfo";
import { ExplainableAIDrawer } from "../components/intelligence/ExplainableAIDrawer";

interface ExpiryPageProps {
  refreshKey: number;
  onNotify: (type: "success" | "error", message: string) => void;
  onDataChanged: () => void;
}

const BUCKET_CARDS: Array<{
  key: ExpiryBucketKey;
  label: string;
  cls: string;
}> = [
  { key: "expired", label: "Already Expired", cls: "border-red-200 bg-red-50/70 text-red-900" },
  {
    key: "critical_7d",
    label: "Expiring ≤ 7 Days",
    cls: "border-orange-200 bg-orange-50/70 text-orange-900",
  },
  {
    key: "warning_30d",
    label: "Expiring 8–30 Days",
    cls: "border-amber-200 bg-amber-50/70 text-amber-900",
  },
  {
    key: "watch_60d",
    label: "Expiring 31–60 Days",
    cls: "border-sky-200 bg-sky-50/60 text-sky-900",
  },
  {
    key: "low_risk",
    label: "Low Expiry Risk (>60d)",
    cls: "border-slate-200 bg-white text-slate-900",
  },
];

export function ExpiryPage({ refreshKey, onNotify, onDataChanged }: ExpiryPageProps) {
  const { user, openLoginModal, canMutateFacility } = useAuth();
  const [report, setReport] = useState<ExpiryReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bucketFilter, setBucketFilter] = useState<string>("all");
  const [writeOffTarget, setWriteOffTarget] = useState<ExpiryBatchItem | null>(null);
  const [busy, setBusy] = useState(false);

  const [xai, setXai] = useState<{
    title: string;
    subtitle: string;
    explanation: ExplanationPayload | null;
  }>({ title: "", subtitle: "", explanation: null });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.expiryReport({ max_days: 365 });
      setReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load expiry intelligence.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const confirmWriteOff = async () => {
    if (!writeOffTarget) return;
    setBusy(true);
    try {
      await api.adjustBatch(writeOffTarget.batch_id, {
        action: "write_off_expired",
        notes: `Expired lot ${writeOffTarget.lot_number} written off from Expiry Intelligence`,
      });
      onNotify("success", `Expired batch ${writeOffTarget.lot_number} written off.`);
      setWriteOffTarget(null);
      onDataChanged();
      void load();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Write-off failed.");
    } finally {
      setBusy(false);
    }
  };

  if (loading && !report) return <LoadingState />;
  if (error && !report) return <ErrorState message={error} onRetry={load} />;
  if (!report) return null;

  const filteredItems =
    bucketFilter === "all"
      ? report.items
      : report.items.filter((i) => i.bucket === bucketFilter);

  return (
    <div className="space-y-6">
      <PageIntro
        title="Medicines Nearing Expiry (Expiry Intelligence)"
        purpose="Groups every medicine batch by time until expiry and estimates whether the hospital will finish using it before it goes bad."
        whyItMatters="Boxes that expire soon at a slower clinic can often be moved safely to a busier hospital (FEFO: First Expiry, First Out), preventing expensive waste."
        nextStepHint="Remove any already-expired batches right away, and click 'Move to another hospital' on surplus boxes that can still be rescued."
      />

      {/* 5 Expiry Horizon Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {BUCKET_CARDS.map(({ key, label, cls }) => {
          const b = report.buckets[key];
          return (
            <button
              key={key}
              type="button"
              onClick={() => setBucketFilter(bucketFilter === key ? "all" : key)}
              className={`rounded-xl border p-4 text-left transition-all ${cls} ${
                bucketFilter === key ? "ring-2 ring-teal-600" : ""
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide">
                <span>{label}</span>
                <Clock className="h-4 w-4 opacity-70" aria-hidden="true" />
              </div>
              <p className="mt-2 text-xl font-bold">{formatCurrency(b.value_at_risk)}</p>
              <p className="mt-1 text-[11px] opacity-80">
                {b.batches} lots · {formatNumber(b.waste_units)} waste / {formatNumber(b.units)} total
              </p>
            </button>
          );
        })}
      </div>

      <section className="rounded-2xl border border-clinical-border bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center">
          <div>
            <h2 className="text-base font-bold text-ink">
              Expiring Medicine Value vs. Likely Unconsumed Waste (Next 90 Days)
            </h2>
            <p className="text-xs text-muted">
              Gray shows total value expiring within 90 days; orange shows the portion likely to
              remain unused unless transferred.
            </p>
          </div>
          <TooltipInfo
            label="FEFO (First Expiry, First Out)"
            text="Older usable batches are dispensed first. Only units left over after the expiry date count as Likely Wasted."
          />
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={report.facility_breakdown}
              margin={{ top: 10, right: 16, left: 8, bottom: 8 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="facility_name" tick={{ fontSize: 11, fill: "#475569" }} />
              <YAxis
                tick={{ fontSize: 11, fill: "#64748B" }}
                tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`}
                label={{
                  value: "Value (USD)",
                  angle: -90,
                  position: "insideLeft",
                  style: { fontSize: 11, fill: "#64748B" },
                }}
              />
              <Tooltip formatter={(value: number) => formatCurrency(value)} />
              <Legend />
              <Bar
                dataKey="total_expiring_value"
                name="Total Value Expiring (≤90d)"
                fill="#94A3B8"
                radius={[4, 4, 0, 0]}
              />
              <Bar
                dataKey="projected_waste_value"
                name="Estimated Unused Waste Value"
                fill="#E6A23C"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setBucketFilter("all")}
          className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
            bucketFilter === "all"
              ? "bg-slate-900 text-white"
              : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          All Horizons ({report.items.length})
        </button>
        {BUCKET_CARDS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setBucketFilter(tab.key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              bucketFilter === tab.key
                ? "bg-slate-900 text-white"
                : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {tab.label} ({report.buckets[tab.key].batches})
          </button>
        ))}
      </div>

      {/* Batch Table */}
      {filteredItems.length === 0 ? (
        <EmptyState
          title="No lots in this expiry horizon"
          description="Select another horizon tab to inspect other batches."
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-clinical-border bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-clinical-border bg-canvas text-xs font-semibold text-muted">
                <tr>
                  <th className="px-4 py-3">Medicine &amp; Batch Number</th>
                  <th className="px-4 py-3">Hospital or Clinic</th>
                  <th className="px-4 py-3">Expiry Date</th>
                  <th className="px-4 py-3 text-right">Available Units</th>
                  <th className="px-4 py-3 text-right">Likely Used in Time</th>
                  <th className="px-4 py-3 text-right">Estimated Waste</th>
                  <th className="px-4 py-3">Suggested Action</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-[13px]">
                {filteredItems.map((item) => (
                  <tr key={item.batch_id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link
                        to={`/medicines/${item.medicine_id}`}
                        className="font-semibold text-teal-700 hover:underline"
                      >
                        {item.medicine_name}
                      </Link>
                      <div className="font-mono text-[11px] text-slate-500">
                        {item.lot_number}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{item.facility_name}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`font-semibold ${
                          item.days_to_expiry <= 0
                            ? "text-red-700"
                            : item.days_to_expiry <= 7
                            ? "text-orange-700"
                            : "text-slate-700"
                        }`}
                      >
                        {item.expiry_date}
                      </span>
                      <div className="text-[11px] text-slate-500">
                        {item.days_to_expiry <= 0
                          ? `Expired ${Math.abs(item.days_to_expiry)}d ago`
                          : `${item.days_to_expiry}d left`}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono">
                      {formatNumber(item.unreserved_quantity)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-emerald-700">
                      {formatNumber(item.projected_consumed)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono">
                      <span
                        className={`font-bold ${
                          item.projected_waste_units > 0
                            ? "text-red-700"
                            : "text-slate-400"
                        }`}
                      >
                        {formatNumber(item.projected_waste_units)}
                      </span>
                      {item.value_at_risk > 0 && (
                        <div className="text-[10px] font-semibold text-red-600">
                          {formatCurrency(item.value_at_risk)}
                        </div>
                      )}
                    </td>
                    <td className="max-w-xs px-4 py-3 text-slate-700">
                      {item.recommended_action}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setXai({
                              title: `Lot ${item.lot_number} — FEFO Expiry Analysis`,
                              subtitle: `${item.medicine_name} · ${item.facility_name}`,
                              explanation: item.explanation,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-clinical-border px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"
                        >
                          <BrainCircuit className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                          Explain math
                        </button>
                        {item.days_to_expiry <= 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!user) {
                                openLoginModal();
                                return;
                              }
                              if (!canMutateFacility(item.facility_id)) {
                                onNotify(
                                  "error",
                                  "You are not authorized to write off batches at this facility."
                                );
                                return;
                              }
                              setWriteOffTarget(item);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#DC5555] px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Write off expired batch
                          </button>
                        )}
                        {item.can_redistribute && (
                          <Link
                            to="/redistribution"
                            className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
                          >
                            Move to another hospital
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(writeOffTarget)}
        title={`Write Off Expired Lot ${writeOffTarget?.lot_number ?? ""}?`}
        description="This sets the expired lot's active balance to 0 and records an expiry write-off in the compliance ledger. Expired stock cannot be distributed."
        confirmLabel="Confirm Write-Off"
        busy={busy}
        onConfirm={() => void confirmWriteOff()}
        onCancel={() => setWriteOffTarget(null)}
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
