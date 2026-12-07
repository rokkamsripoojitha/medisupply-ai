import { useCallback, useEffect, useState } from "react";
import { FlaskConical, Info, Play, RotateCcw } from "lucide-react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api/client";
import type { FacilitySummary, MedicineItem, SimulationResponse } from "../types";
import { formatCurrency, formatNumber } from "../utils/formatters";
import { PageIntro } from "../components/common/PageIntro";
import { RiskBadge } from "../components/common/RiskBadge";
import { ErrorState, LoadingState } from "../components/common/StateViews";

export function SimulationPage({ refreshKey }: { refreshKey: number }) {
  const [facilities, setFacilities] = useState<FacilitySummary[]>([]);
  const [medicines, setMedicines] = useState<MedicineItem[]>([]);

  const [demandMultiplier, setDemandMultiplier] = useState(1.5);
  const [leadTimeDelta, setLeadTimeDelta] = useState(4);
  const [disruptedFacilityId, setDisruptedFacilityId] = useState<number | null>(null);
  const [stockReductionPct, setStockReductionPct] = useState(0);
  const [category, setCategory] = useState<string>("");
  const [horizonDays, setHorizonDays] = useState(30);
  const [enableRedistribution, setEnableRedistribution] = useState(true);

  const [result, setResult] = useState<SimulationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const runSim = useCallback(
    async (overrides?: {
      demand_multiplier?: number;
      lead_time_delta_days?: number;
      disrupted_facility_id?: number | null;
      stock_reduction_pct?: number;
      category?: string | null;
      horizon_days?: number;
      enable_redistribution?: boolean;
    }) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.runSimulation({
          demand_multiplier: overrides?.demand_multiplier ?? demandMultiplier,
          lead_time_delta_days: overrides?.lead_time_delta_days ?? leadTimeDelta,
          disrupted_facility_id:
            overrides?.disrupted_facility_id !== undefined
              ? overrides.disrupted_facility_id
              : disruptedFacilityId,
          stock_reduction_pct: overrides?.stock_reduction_pct ?? stockReductionPct,
          category:
            overrides?.category !== undefined
              ? overrides.category
              : category || null,
          medicine_id: null,
          horizon_days: overrides?.horizon_days ?? horizonDays,
          enable_redistribution:
            overrides?.enable_redistribution ?? enableRedistribution,
        });
        setResult(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Simulation failed.");
      } finally {
        setLoading(false);
      }
    },
    [
      demandMultiplier,
      leadTimeDelta,
      disruptedFacilityId,
      stockReductionPct,
      category,
      horizonDays,
      enableRedistribution,
    ]
  );

  useEffect(() => {
    Promise.all([api.facilities(), api.medicines()])
      .then(([facs, meds]) => {
        setFacilities(facs);
        setMedicines(meds);
      })
      .catch(() => {});
    void runSim();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const categories = Array.from(new Set(medicines.map((m) => m.category))).sort();

  const applyPreset = (preset: "flu" | "drop" | "supplier" | "hub_outage" | "baseline") => {
    if (preset === "flu") {
      setDemandMultiplier(1.75);
      setLeadTimeDelta(2);
      setDisruptedFacilityId(null);
      setStockReductionPct(0);
      setCategory("");
      setEnableRedistribution(true);
      void runSim({
        demand_multiplier: 1.75,
        lead_time_delta_days: 2,
        disrupted_facility_id: null,
        stock_reduction_pct: 0,
        category: null,
        enable_redistribution: true,
      });
    } else if (preset === "drop") {
      setDemandMultiplier(0.65);
      setLeadTimeDelta(0);
      setDisruptedFacilityId(null);
      setStockReductionPct(0);
      setCategory("");
      setEnableRedistribution(false);
      void runSim({
        demand_multiplier: 0.65,
        lead_time_delta_days: 0,
        disrupted_facility_id: null,
        stock_reduction_pct: 0,
        category: null,
        enable_redistribution: false,
      });
    } else if (preset === "supplier") {
      setDemandMultiplier(1.1);
      setLeadTimeDelta(8);
      setDisruptedFacilityId(null);
      setStockReductionPct(0);
      setCategory("");
      setEnableRedistribution(true);
      void runSim({
        demand_multiplier: 1.1,
        lead_time_delta_days: 8,
        disrupted_facility_id: null,
        stock_reduction_pct: 0,
        category: null,
        enable_redistribution: true,
      });
    } else if (preset === "hub_outage") {
      const hub = facilities[0]?.id ?? 1;
      setDemandMultiplier(1.25);
      setLeadTimeDelta(3);
      setDisruptedFacilityId(hub);
      setStockReductionPct(60);
      setCategory("");
      setEnableRedistribution(true);
      void runSim({
        demand_multiplier: 1.25,
        lead_time_delta_days: 3,
        disrupted_facility_id: hub,
        stock_reduction_pct: 60,
        category: null,
        enable_redistribution: true,
      });
    } else {
      setDemandMultiplier(1.0);
      setLeadTimeDelta(0);
      setDisruptedFacilityId(null);
      setStockReductionPct(0);
      setCategory("");
      setEnableRedistribution(false);
      void runSim({
        demand_multiplier: 1.0,
        lead_time_delta_days: 0,
        disrupted_facility_id: null,
        stock_reduction_pct: 0,
        category: null,
        enable_redistribution: false,
      });
    }
  };

  return (
    <div className="space-y-6">
      <PageIntro
        title="Test &apos;What-If&apos; Scenarios (Demand &amp; Supply Simulator)"
        purpose="Safely test how sudden patient waves, falling demand, delivery delays, or hospital stock losses affect medicine availability."
        whyItMatters="Simulations never change real hospital inventory—letting teams test emergency plans safely before taking real action."
        nextStepHint="Click one of the quick scenario presets or move the sliders, then click 'Run demand simulation' to compare Before vs. Simulated results."
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => applyPreset("flu")}
              className="rounded-lg border border-clinical-border bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"
            >
              Test Flu Surge (+75%)
            </button>
            <button
              type="button"
              onClick={() => applyPreset("drop")}
              className="rounded-lg border border-clinical-border bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"
            >
              Test Demand Drop (-35%)
            </button>
            <button
              type="button"
              onClick={() => applyPreset("supplier")}
              className="rounded-lg border border-clinical-border bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"
            >
              Test Delivery Delay (+8d)
            </button>
            <button
              type="button"
              onClick={() => applyPreset("hub_outage")}
              className="rounded-lg border border-clinical-border bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"
            >
              Test Hub Stock Loss (-60%)
            </button>
            <button
              type="button"
              onClick={() => applyPreset("baseline")}
              className="inline-flex items-center gap-1 rounded-lg border border-clinical-border bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset to normal
            </button>
          </div>
        }
      />

      {/* Controls Panel */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          <label className="block text-xs">
            <div className="flex justify-between font-semibold text-slate-700">
              <span>Demand Multiplier</span>
              <span className="font-mono text-teal-700">{demandMultiplier.toFixed(2)}x</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={3.0}
              step={0.05}
              value={demandMultiplier}
              onChange={(e) => setDemandMultiplier(Number(e.target.value))}
              className="mt-2 w-full accent-teal-600"
            />
            <span className="text-[11px] text-slate-400">0.5x (decrease) to 3.0x (surge)</span>
          </label>

          <label className="block text-xs">
            <div className="flex justify-between font-semibold text-slate-700">
              <span>Supplier Lead-Time Shift</span>
              <span className="font-mono text-teal-700">
                {leadTimeDelta >= 0 ? `+${leadTimeDelta}d` : `${leadTimeDelta}d`}
              </span>
            </div>
            <input
              type="range"
              min={-3}
              max={21}
              step={1}
              value={leadTimeDelta}
              onChange={(e) => setLeadTimeDelta(Number(e.target.value))}
              className="mt-2 w-full accent-teal-600"
            />
            <span className="text-[11px] text-slate-400">-3d expedited to +21d delay</span>
          </label>

          <label className="block text-xs">
            <span className="font-semibold text-slate-700">Disrupted Facility</span>
            <select
              value={disruptedFacilityId ?? ""}
              onChange={(e) =>
                setDisruptedFacilityId(e.target.value ? Number(e.target.value) : null)
              }
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white p-2"
            >
              <option value="">None</option>
              {facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs">
            <div className="flex justify-between font-semibold text-slate-700">
              <span>Facility Stock Loss</span>
              <span className="font-mono text-red-600">{stockReductionPct}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              disabled={!disruptedFacilityId}
              value={stockReductionPct}
              onChange={(e) => setStockReductionPct(Number(e.target.value))}
              className="mt-2 w-full accent-red-600 disabled:opacity-40"
            />
            <span className="text-[11px] text-slate-400">
              {disruptedFacilityId ? "Active on selected facility" : "Select facility to apply"}
            </span>
          </label>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-4 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2">
              <span className="font-semibold text-slate-700">Category:</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
              >
                <option value="">All Categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-2">
              <span className="font-semibold text-slate-700">Horizon:</span>
              <select
                value={horizonDays}
                onChange={(e) => setHorizonDays(Number(e.target.value))}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
              >
                <option value={14}>14 Days</option>
                <option value={30}>30 Days</option>
                <option value={60}>60 Days</option>
                <option value={90}>90 Days</option>
              </select>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={enableRedistribution}
                onChange={(e) => setEnableRedistribution(e.target.checked)}
                className="h-4 w-4 rounded accent-teal-600"
              />
              Enable Smart Redistribution Mitigation
            </label>
          </div>

          <button
            type="button"
            onClick={() => void runSim()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            {loading ? "Simulating..." : "Run demand simulation"}
          </button>
        </div>
      </section>

      {error && <ErrorState message={error} onRetry={() => void runSim()} />}
      {loading && !result && <LoadingState label="Running scenario model..." />}

      {result && (
        <>
          {/* Baseline vs Simulated Cards */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[11px] font-medium uppercase text-slate-500">
                Critical Stockouts
              </p>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900">
                  {result.simulated.critical_stockouts}
                </span>
                <span className="text-xs text-slate-500">
                  vs {result.baseline.critical_stockouts} base
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[11px] font-medium uppercase text-slate-500">
                Network Daily Demand
              </p>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900">
                  {formatNumber(result.simulated.daily_network_demand)}/d
                </span>
                <span className="text-xs text-slate-500">
                  vs {formatNumber(result.baseline.daily_network_demand)}/d
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[11px] font-medium uppercase text-slate-500">
                Expiry Waste Exposure
              </p>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-amber-700">
                  {formatCurrency(result.simulated.expiry_waste_value)}
                </span>
                <span className="text-xs text-slate-500">
                  vs {formatCurrency(result.baseline.expiry_waste_value)}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[11px] font-medium uppercase text-slate-500">
                {horizonDays}-Day Deficit
              </p>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-red-700">
                  {formatNumber(result.simulated.projected_horizon_deficit_units)} units
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[11px] font-medium uppercase text-slate-500">
                Emergency PO Cost
              </p>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900">
                  {formatCurrency(result.simulated.emergency_procurement_cost)}
                </span>
                <span className="text-xs text-slate-500">
                  vs {formatCurrency(result.baseline.emergency_procurement_cost)}
                </span>
              </div>
            </div>
          </div>

          {/* Transparent Calculation Explanation */}
          <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4 text-xs text-sky-950">
            <div className="flex items-center gap-2 font-semibold">
              <Info className="h-4 w-4 text-sky-700" aria-hidden="true" />
              How These Simulation Results Were Calculated
            </div>
            <p className="mt-1 leading-relaxed text-sky-900">
              Each facility-medicine line scales its 30-day forecasted daily demand by{" "}
              <strong>{result.parameters.demand_multiplier}x</strong>, shifts supplier lead time by{" "}
              <strong>{result.parameters.lead_time_delta_days >= 0 ? `+${result.parameters.lead_time_delta_days}` : result.parameters.lead_time_delta_days} days</strong>
              {result.parameters.disrupted_facility_id
                ? `, reduces stock at the disrupted facility by ${result.parameters.stock_reduction_pct}%`
                : ""}
              , and{" "}
              <strong>
                {result.parameters.enable_redistribution
                  ? "applies feasible inter-facility transfers before evaluating stockouts"
                  : "evaluates raw local stock without redistribution"}
              </strong>
              . Live database balances remain untouched.
            </p>
          </div>

          {/* Trajectory Comparison Chart */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-teal-600" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-900">
                Aggregate Network Inventory Trajectory: Baseline vs. Simulated
              </h2>
            </div>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={result.trajectory}
                  margin={{ top: 10, right: 16, left: 10, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="day" tick={{ fontSize: 11, fill: "#64748B" }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: "#64748B" }}
                    label={{
                      value: "Total Units",
                      angle: -90,
                      position: "insideLeft",
                      style: { fontSize: 11, fill: "#64748B" },
                    }}
                  />
                  <Tooltip />
                  <Legend />
                  <Line
                    type="monotone"
                    dataKey="baseline_network_stock"
                    name="Baseline Inventory"
                    stroke="#64748b"
                    strokeWidth={2}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="simulated_network_stock"
                    name="Simulated Scenario"
                    stroke="#0d9488"
                    strokeWidth={2.5}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Facility & Item Impact Tables */}
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-slate-900">
                  Facility Stress Impact
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Facility</th>
                      <th className="px-4 py-2.5 text-right">At-Risk Lines</th>
                      <th className="px-4 py-2.5 text-right">Avg DoS</th>
                      <th className="px-4 py-2.5 text-right">Horizon Deficit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.facility_impacts.map((f) => (
                      <tr key={f.facility_id}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {f.facility_name}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {f.baseline_at_risk} →{" "}
                          <span className="font-bold text-red-700">
                            {f.simulated_at_risk}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {f.baseline_avg_dos}d → {f.simulated_avg_dos}d
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {formatNumber(f.projected_deficit_units)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-slate-900">
                  Most Impacted Medicine Lines
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Medicine &amp; Facility</th>
                      <th className="px-4 py-2.5 text-right">DoS Shift</th>
                      <th className="px-4 py-2.5">Simulated Risk</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.top_impacted_items.slice(0, 8).map((item, idx) => (
                      <tr key={`${item.facility_name}-${item.medicine_name}-${idx}`}>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900">
                            {item.medicine_name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {item.facility_name}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {item.baseline_dos.toFixed(1)}d →{" "}
                          <span className="font-bold">{item.simulated_dos.toFixed(1)}d</span>
                        </td>
                        <td className="px-4 py-2.5">
                          <RiskBadge level={item.simulated_risk} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
