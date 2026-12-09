import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, BrainCircuit, Snowflake } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api/client";
import type { ExplanationPayload, MedicineProfileResponse } from "../types";
import { formatCurrency, formatDays, formatNumber } from "../utils/formatters";
import { PageIntro } from "../components/common/PageIntro";
import { RiskBadge, StatusBadge } from "../components/common/RiskBadge";
import { ErrorState, LoadingState } from "../components/common/StateViews";
import { ExplainableAIDrawer } from "../components/intelligence/ExplainableAIDrawer";

export function MedicineProfilePage({ refreshKey }: { refreshKey: number }) {
  const { id } = useParams<{ id: string }>();
  const [profile, setProfile] = useState<MedicineProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [xai, setXai] = useState<{
    title: string;
    subtitle: string;
    explanation: ExplanationPayload | null;
  }>({ title: "", subtitle: "", explanation: null });

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.medicineProfile(Number(id));
      setProfile(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load medicine profile.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (loading && !profile) return <LoadingState label="Loading medicine intelligence profile..." />;
  if (error && !profile) return <ErrorState message={error} onRetry={load} />;
  if (!profile) return null;

  const { medicine } = profile;

  return (
    <div className="space-y-6">
      <PageIntro
        title={`${medicine.name} (${medicine.sku})`}
        purpose={`${medicine.generic_name} · ${medicine.strength} · ${medicine.dosage_form} · Manufactured by ${medicine.manufacturer}`}
        whyItMatters="View complete facility-by-facility availability, lot expiry dates, historical demand trends, and AI recommendations for this medicine in one place."
        nextStepHint="Check which facilities are running low below, then follow AI redistribution or procurement suggestions."
        actions={
          <Link
            to="/inventory"
            className="inline-flex items-center gap-1.5 rounded-lg border border-clinical-border bg-white px-3.5 py-2 text-xs font-semibold text-ink hover:bg-canvas"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Facility Inventory
          </Link>
        }
      />

      {/* General Info Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
          <span className="text-slate-500">Category</span>
          <p className="mt-1 font-semibold text-slate-900">{medicine.category}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
          <span className="text-slate-500">Unit Cost</span>
          <p className="mt-1 font-semibold text-slate-900">
            {formatCurrency(medicine.unit_cost)} / {medicine.unit_of_measure}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
          <span className="text-slate-500">Clinical Criticality</span>
          <p className="mt-1 font-semibold capitalize text-slate-900">{medicine.criticality}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
          <span className="block text-slate-500">Storage Requirement</span>
          <div className="mt-1.5 flex items-center gap-1.5 font-semibold text-slate-900">
            {medicine.requires_cold_chain ? (
              <>
                <Snowflake className="h-3.5 w-3.5 shrink-0 text-sky-600" aria-hidden="true" />
                <span>2–8°C Cold Chain</span>
              </>
            ) : (
              <span>Controlled Ambient</span>
            )}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
          <span className="text-slate-500">Default Supplier</span>
          <p className="mt-1 font-semibold text-slate-900">
            {medicine.default_supplier} ({medicine.default_lead_time_days}d lead)
          </p>
        </div>
      </div>

      {/* Charts: Facility Stock & 30-day Consumption Trend */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">
            Available Stock Across Facilities ({medicine.unit_of_measure})
          </h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={profile.facility_stock}
                margin={{ top: 10, right: 16, left: 6, bottom: 8 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="facility_code" tick={{ fontSize: 11, fill: "#475569" }} />
                <YAxis
                  tick={{ fontSize: 11, fill: "#64748B" }}
                  label={{
                    value: medicine.unit_of_measure,
                    angle: -90,
                    position: "insideLeft",
                    style: { fontSize: 11, fill: "#64748B" },
                  }}
                />
                <Tooltip />
                <Bar dataKey="usable_stock" name="Available Units" fill="#0D9488" radius={[4, 4, 0, 0]} />
                <Bar dataKey="safety_stock_units" name="Minimum Safety Cushion" fill="#94A3B8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">
            30-Day Daily Usage Trend Across Hospitals
          </h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={profile.consumption_trend}
                margin={{ top: 10, right: 16, left: 6, bottom: 8 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: "#64748B" }}
                  tickFormatter={(v: string) => v.slice(5)}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: "#64748B" }}
                  label={{
                    value: `${medicine.unit_of_measure} / day`,
                    angle: -90,
                    position: "insideLeft",
                    style: { fontSize: 11, fill: "#64748B" },
                  }}
                />
                <Tooltip />
                <Line
                  type="monotone"
                  dataKey="units_consumed"
                  name="Units Used Per Day"
                  stroke="#5685CF"
                  strokeWidth={2.5}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Facility-Wise Forecast Table */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">
            Facility Stockout Forecast &amp; Policy Status
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Hospital or Clinic</th>
                <th className="px-4 py-3">Supply Health</th>
                <th className="px-4 py-3 text-right">Available Units</th>
                <th className="px-4 py-3 text-right">Avg Units Used / Day</th>
                <th className="px-4 py-3 text-right">Est. Days Until Empty</th>
                <th className="px-4 py-3 text-right">Minimum Cushion</th>
                <th className="px-4 py-3 text-right">Explain</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {profile.facility_stock.map((fs) => (
                <tr key={fs.facility_id}>
                  <td className="px-4 py-3 font-semibold text-slate-900">{fs.facility_name}</td>
                  <td className="px-4 py-3">
                    <RiskBadge level={fs.risk_level} />
                  </td>
                  <td className="px-4 py-3 text-right font-mono">{formatNumber(fs.usable_stock)}</td>
                  <td className="px-4 py-3 text-right font-mono">
                    {fs.forecast_daily_demand.toFixed(1)}/d
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-bold">
                    {formatDays(fs.days_of_supply)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono">
                    {formatNumber(fs.safety_stock_units)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() =>
                        setXai({
                          title: `${medicine.name} at ${fs.facility_name}`,
                          subtitle: "Stockout Prediction",
                          explanation: fs.explanation,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <BrainCircuit className="h-3.5 w-3.5 text-teal-600" aria-hidden="true" />
                      Why?
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Batches & AI Recommendations */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-900">
              Active &amp; Historical Batches ({profile.batches.length})
            </h2>
          </div>
          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Lot</th>
                  <th className="px-4 py-2.5">Facility</th>
                  <th className="px-4 py-2.5 text-right">Qty</th>
                  <th className="px-4 py-2.5">Expiry</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {profile.batches.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-2.5 font-mono font-semibold">{b.lot_number}</td>
                    <td className="px-4 py-2.5">{b.facility_name}</td>
                    <td className="px-4 py-2.5 text-right font-mono">{formatNumber(b.quantity)}</td>
                    <td className="px-4 py-2.5">{b.expiry_date}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={b.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900">
            AI Recommendations &amp; History
          </h2>
          <div className="mt-3 space-y-2.5 text-xs">
            {profile.ai_recommendations.redistribution.slice(0, 3).map((r) => (
              <div
                key={r.recommendation_id}
                className="rounded-lg border border-teal-200 bg-teal-50/50 p-3"
              >
                <p className="font-semibold text-teal-900">
                  Redistribute {r.recommended_quantity} {medicine.unit_of_measure}:{" "}
                  {r.source_facility_name} → {r.target_facility_name}
                </p>
                <p className="mt-0.5 text-teal-800">{r.explanation.summary}</p>
              </div>
            ))}
            {profile.ai_recommendations.procurement.slice(0, 2).map((p) => (
              <div
                key={`${p.facility_id}-${p.medicine_id}`}
                className="rounded-lg border border-amber-200 bg-amber-50/60 p-3"
              >
                <p className="font-semibold text-amber-900">
                  Procure {p.recommended_quantity} {medicine.unit_of_measure} for {p.facility_name} (
                  {formatCurrency(p.estimated_total_cost)})
                </p>
                <p className="mt-0.5 text-amber-800">{p.explanation.summary}</p>
              </div>
            ))}
            <div className="pt-2 text-[11px] text-slate-500">
              Historical transfers: {profile.transfer_history.length} · Purchase orders:{" "}
              {profile.procurement_history.length}
            </div>
          </div>
        </section>
      </div>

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
