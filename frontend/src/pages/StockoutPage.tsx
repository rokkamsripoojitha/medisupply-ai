import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BrainCircuit, Search, TrendingDown, TrendingUp } from "lucide-react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api/client";
import type {
  ExplanationPayload,
  ForecastTrajectoryResponse,
  StockoutAssessment,
} from "../types";
import { formatDays, formatNumber } from "../utils/formatters";
import { PageIntro } from "../components/common/PageIntro";
import { RiskBadge } from "../components/common/RiskBadge";
import { EmptyState, ErrorState, LoadingState } from "../components/common/StateViews";
import { TooltipInfo } from "../components/common/TooltipInfo";
import { ExplainableAIDrawer } from "../components/intelligence/ExplainableAIDrawer";

export function StockoutPage({ refreshKey }: { refreshKey: number }) {
  const [assessments, setAssessments] = useState<StockoutAssessment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [riskFilter, setRiskFilter] = useState<string>("");
  const [search, setSearch] = useState("");
  const [horizonDays, setHorizonDays] = useState(30);

  const [selectedPair, setSelectedPair] = useState<{
    facilityId: number;
    medicineId: number;
  } | null>(null);
  const [trajectory, setTrajectory] = useState<ForecastTrajectoryResponse | null>(null);
  const [trajLoading, setTrajLoading] = useState(false);

  const [xai, setXai] = useState<{
    title: string;
    subtitle: string;
    explanation: ExplanationPayload | null;
  }>({ title: "", subtitle: "", explanation: null });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await api.stockouts({
        risk_level: riskFilter || undefined,
      });
      setAssessments(rows);
      if (rows.length > 0 && !selectedPair) {
        setSelectedPair({
          facilityId: rows[0].facility_id,
          medicineId: rows[0].medicine_id,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load stockout predictions.");
    } finally {
      setLoading(false);
    }
  }, [riskFilter, selectedPair]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (!selectedPair) return;
    let active = true;
    setTrajLoading(true);
    api
      .stockoutTrajectory(selectedPair.facilityId, selectedPair.medicineId, horizonDays)
      .then((res) => {
        if (active) setTrajectory(res);
      })
      .catch(() => {
        if (active) setTrajectory(null);
      })
      .finally(() => {
        if (active) setTrajLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedPair, horizonDays, refreshKey]);

  const filtered = assessments.filter((a) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      a.medicine_name.toLowerCase().includes(q) ||
      a.facility_name.toLowerCase().includes(q) ||
      a.category.toLowerCase().includes(q)
    );
  });

  if (loading && assessments.length === 0) return <LoadingState />;
  if (error && assessments.length === 0) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-6">
      <PageIntro
        title="Medicines That May Run Out (Stockout Intelligence)"
        purpose="Shows which medicines may run out before a supplier truck can deliver replacements, explained in plain language."
        whyItMatters="If Estimated Days Until Stock Runs Out is shorter than Supplier Delivery Time, the hospital risks running empty even if an order is placed today."
        nextStepHint="Click any medicine row to view its projected stock chart below, or click 'Explain math' to inspect the exact numbers."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search hospital, medicine, or category..."
                aria-label="Filter medicines running low"
                className="w-60 rounded-lg border border-clinical-border bg-white py-1.5 pl-8 pr-3 text-xs focus:border-brand-600 focus:outline-none"
              />
            </div>
            {(
              [
                { value: "", label: "All Levels" },
                { value: "critical", label: "Critical" },
                { value: "high", label: "High Risk" },
                { value: "moderate", label: "Medium" },
                { value: "healthy", label: "Healthy" },
              ] as const
            ).map((lvl) => (
              <button
                key={lvl.value || "all"}
                type="button"
                onClick={() => setRiskFilter(lvl.value)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  riskFilter === lvl.value
                    ? "bg-midnight text-white"
                    : "border border-clinical-border bg-white text-ink hover:bg-canvas"
                }`}
              >
                {lvl.label}
              </button>
            ))}
          </div>
        }
      />

      {/* Selected Trajectory Forecast Chart */}
      {trajectory && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <RiskBadge level={trajectory.assessment.risk_level} />
                <Link
                  to={`/medicines/${trajectory.assessment.medicine_id}`}
                  className="text-base font-bold text-teal-700 hover:underline"
                >
                  {trajectory.assessment.medicine_name}
                </Link>
                <span className="text-sm font-medium text-slate-600">
                  — {trajectory.assessment.facility_name}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-700">
                {trajectory.assessment.explanation.summary}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <label className="flex items-center gap-1.5 text-xs font-medium text-muted">
                Projection Window:
                <select
                  value={horizonDays}
                  onChange={(e) => setHorizonDays(Number(e.target.value))}
                  className="rounded-lg border border-clinical-border bg-white px-2.5 py-1.5 text-xs font-medium text-ink"
                >
                  <option value={14}>Next 14 Days</option>
                  <option value={30}>Next 30 Days</option>
                  <option value={60}>Next 60 Days</option>
                  <option value={90}>Next 90 Days</option>
                </select>
              </label>

              <button
                type="button"
                onClick={() =>
                  setXai({
                    title: `${trajectory.assessment.medicine_name} — Forecast Math`,
                    subtitle: trajectory.assessment.facility_name,
                    explanation: trajectory.assessment.explanation,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-brand-600/30 bg-brand-50 px-3.5 py-2 text-xs font-semibold text-brand-900 hover:bg-brand-100"
              >
                <BrainCircuit className="h-4 w-4 text-brand-700" aria-hidden="true" />
                Inspect calculation &amp; formula
              </button>
            </div>
          </div>

          <div className="h-72 w-full">
            {trajLoading ? (
              <LoadingState label="Calculating projected stock levels..." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={trajectory.projection}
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
                      value: `Stock (${trajectory.assessment.unit_of_measure})`,
                      angle: -90,
                      position: "insideLeft",
                      style: { fontSize: 11, fill: "#64748B" },
                    }}
                  />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="upper_band"
                    name="Upper 90% Bound"
                    stroke="none"
                    fill="#ccfbf1"
                    fillOpacity={0.55}
                  />
                  <Area
                    type="monotone"
                    dataKey="lower_band"
                    name="Lower 90% Bound"
                    stroke="none"
                    fill="#ffffff"
                    fillOpacity={1}
                  />
                  <Line
                    type="monotone"
                    dataKey="projected_stock"
                    name="Projected Stock"
                    stroke="#0d9488"
                    strokeWidth={2.5}
                    dot={false}
                  />
                  <ReferenceLine
                    y={trajectory.assessment.safety_stock_units}
                    stroke="#dc2626"
                    strokeDasharray="5 5"
                    label={{
                      value: "Safety Stock",
                      position: "insideTopRight",
                      fill: "#dc2626",
                      fontSize: 11,
                    }}
                  />
                  <ReferenceLine
                    y={trajectory.assessment.reorder_point_units}
                    stroke="#d97706"
                    strokeDasharray="3 3"
                    label={{
                      value: "Reorder Point",
                      position: "insideTopLeft",
                      fill: "#b45309",
                      fontSize: 11,
                    }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>
      )}

      {/* Assessment Table */}
      {filtered.length === 0 ? (
        <EmptyState
          title="No stockout lines match your filters"
          description="Try selecting All Tiers or clearing the search filter."
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-clinical-border bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-clinical-border bg-canvas text-xs font-semibold text-muted">
                <tr>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Medicine &amp; Facility</th>
                  <th className="px-4 py-3 text-right">Available (+On Order)</th>
                  <th className="px-4 py-3 text-right">
                    <span className="inline-flex items-center">
                      Avg Units Used / Day
                      <TooltipInfo
                        label="Average Daily Consumption"
                        text="Weighted average of recent patient usage per day, giving higher weight to the last 7 and 14 days."
                      />
                    </span>
                  </th>
                  <th className="px-4 py-3 text-right">
                    <span className="inline-flex items-center">
                      Est. Days Until Empty
                      <TooltipInfo
                        label="Estimated Days Until Stock Runs Out (Days of Supply)"
                        text="Available usable units divided by average daily usage."
                      />
                    </span>
                  </th>
                  <th className="px-4 py-3 text-right">
                    <span className="inline-flex items-center">
                      Delivery Wait / Safety Cushion
                      <TooltipInfo
                        label="Supplier Lead Time & Safety Stock"
                        text="Supplier delivery days compared with the minimum safety buffer kept for emergencies."
                      />
                    </span>
                  </th>
                  <th className="px-4 py-3">Recommended Next Step</th>
                  <th className="px-4 py-3 text-right">Explanation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-[13px]">
                {filtered.map((row) => {
                  const isSelected =
                    selectedPair?.facilityId === row.facility_id &&
                    selectedPair?.medicineId === row.medicine_id;
                  const recommendationText =
                    row.risk_level === "critical"
                      ? `Runs out in ~${row.days_of_supply.toFixed(1)}d vs ${row.lead_time_days}d lead — transfer or emergency PO needed`
                      : row.risk_level === "high"
                      ? `Below safety floor (${row.safety_stock_units} units) — place purchase order`
                      : row.risk_level === "moderate"
                      ? "Monitor closely and schedule routine reorder"
                      : "Healthy coverage — no immediate action";
                  return (
                    <tr
                      key={`${row.facility_id}-${row.medicine_id}`}
                      onClick={() =>
                        setSelectedPair({
                          facilityId: row.facility_id,
                          medicineId: row.medicine_id,
                        })
                      }
                      className={`cursor-pointer transition-colors ${
                        isSelected ? "bg-teal-50/60" : "hover:bg-slate-50"
                      }`}
                    >
                      <td className="px-4 py-3">
                        <RiskBadge level={row.risk_level} />
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          to={`/medicines/${row.medicine_id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="font-semibold text-teal-700 hover:underline"
                        >
                          {row.medicine_name}
                        </Link>
                        <div className="text-[11px] text-slate-500">
                          {row.facility_name} · {row.category}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono">
                        <span className="font-semibold text-slate-900">
                          {formatNumber(row.usable_stock)}
                        </span>
                        {row.incoming_supply > 0 && (
                          <span className="ml-1 text-teal-700">
                            (+{formatNumber(row.incoming_supply)})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono">
                        <span>{row.forecast_daily_demand.toFixed(1)}/d</span>
                        <div className="inline-flex items-center gap-0.5 pl-1.5 text-[10px]">
                          {row.trend_pct >= 0 ? (
                            <TrendingUp className="h-3 w-3 text-red-500" aria-hidden="true" />
                          ) : (
                            <TrendingDown className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                          )}
                          <span
                            className={
                              row.trend_pct > 5 ? "text-red-600" : "text-slate-500"
                            }
                          >
                            {row.trend_pct >= 0 ? "+" : ""}
                            {row.trend_pct}%
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-slate-900">
                        {formatDays(row.days_of_supply)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-600">
                        {row.lead_time_days}d / {formatNumber(row.safety_stock_units)}
                      </td>
                      <td className="max-w-xs px-4 py-3 text-[11px] text-slate-700">
                        {recommendationText}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setXai({
                              title: `${row.medicine_name} — Stockout Prediction`,
                              subtitle: row.facility_name,
                              explanation: row.explanation,
                            });
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-clinical-border bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"
                        >
                          <BrainCircuit className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                          Explain math
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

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
