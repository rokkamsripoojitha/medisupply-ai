import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Building2, Search, Snowflake } from "lucide-react";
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
import type { FacilitySummary, NetworkSearchItem } from "../types";
import { formatCurrency, formatFacilityType, formatNumber } from "../utils/formatters";
import { PageIntro } from "../components/common/PageIntro";
import { RiskBadge } from "../components/common/RiskBadge";
import { EmptyState, ErrorState, LoadingState } from "../components/common/StateViews";

export function NetworkComparisonPage({ refreshKey }: { refreshKey: number }) {
  const [searchParams] = useSearchParams();
  const [facilities, setFacilities] = useState<FacilitySummary[]>([]);
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get("query") ?? "");
  const [searchResults, setSearchResults] = useState<NetworkSearchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = searchParams.get("query");
    if (q !== null) setSearchQuery(q);
  }, [searchParams]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [facs, net] = await Promise.all([
        api.facilities(),
        api.networkMedicineSearch(searchQuery),
      ]);
      setFacilities(facs);
      setSearchResults(net);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load network view.");
    } finally {
      setLoading(false);
    }
  }, [searchQuery]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (loading && facilities.length === 0) return <LoadingState />;
  if (error && facilities.length === 0) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-6">
      <PageIntro
        title="Network &amp; Facilities: Search Medicines Across Hospitals"
        purpose="Look up any medicine across all 6 connected hospitals and clinics, spot extra stock available to share, and compare facility readiness."
        whyItMatters="When one clinic runs low, another hospital nearby often holds extra boxes safely above its minimum buffer."
        nextStepHint="Type any medicine name below to inspect every hospital's stock level, or scroll down to compare hospital storage and alerts."
      />

      {/* Network Medicine Search */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Search Medicine Availability Across All Facilities
            </h2>
            <p className="text-xs text-slate-500">
              Shows live usable quantities, days of supply, and whether surplus is eligible for transfer
            </p>
          </div>
          <div className="relative w-full sm:w-80">
            <Search
              className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, generic, SKU, category..."
              aria-label="Search medicine across network"
              className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-xs focus:border-teal-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-4 space-y-4">
          {searchResults.length === 0 ? (
            <EmptyState
              title="No matching medicines in network catalog"
              description="Try another generic or brand name, or add the medicine from Facility Inventory."
            />
          ) : (
            searchResults.map((med) => (
              <div
                key={med.medicine_id}
                className="rounded-xl border border-slate-200 bg-slate-50/40 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Link
                        to={`/medicines/${med.medicine_id}`}
                        className="text-sm font-bold text-teal-700 hover:underline"
                      >
                        {med.name}
                      </Link>
                      <span className="font-mono text-[11px] text-slate-500">{med.sku}</span>
                      {med.requires_cold_chain && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700">
                          <Snowflake className="h-3 w-3" aria-hidden="true" />
                          Cold Chain
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600">
                      {med.generic_name} · {med.strength} · {med.dosage_form} · Network total:{" "}
                      <strong>
                        {formatNumber(med.total_network_usable)} {med.unit_of_measure}
                      </strong>
                    </p>
                  </div>
                  <Link
                    to={`/medicines/${med.medicine_id}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:text-brand-800"
                  >
                    View medicine details <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>

                <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {med.facilities.map((f) => (
                    <div
                      key={f.facility_id}
                      className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 pr-2">
                        <p className="truncate font-semibold text-slate-900">
                          {f.facility_name}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {formatNumber(f.usable_stock)} {med.unit_of_measure} ·{" "}
                          {f.days_of_supply.toFixed(1)}d
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <RiskBadge level={f.risk_level} />
                        {f.eligible_for_redistribution && (
                          <span className="text-[10px] font-semibold text-emerald-700">
                            +{formatNumber(f.transferable_surplus_units)} transferable
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Facility Comparison Chart + Table */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Building2 className="h-4 w-4 text-teal-600" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900">
            Facility Coverage &amp; Shortage Risk Comparison
          </h2>
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={facilities}
              margin={{ top: 10, right: 16, left: 6, bottom: 8 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="code" tick={{ fontSize: 11, fill: "#475569" }} />
              <YAxis
                tick={{ fontSize: 11, fill: "#64748B" }}
                label={{
                  value: "Days / %",
                  angle: -90,
                  position: "insideLeft",
                  style: { fontSize: 11, fill: "#64748B" },
                }}
              />
              <Tooltip />
              <Legend />
              <Bar
                dataKey="avg_days_of_supply"
                name="Estimated Days Until Empty (Avg)"
                fill="#0D9488"
                radius={[4, 4, 0, 0]}
              />
              <Bar
                dataKey="utilization_pct"
                name="Warehouse Space Used (%)"
                fill="#64748B"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-clinical-border bg-canvas text-xs font-semibold text-muted">
              <tr>
                <th className="px-4 py-3">Hospital or Clinic</th>
                <th className="px-4 py-3">Facility Type &amp; Region</th>
                <th className="px-4 py-3 text-right">Units Stored (% Capacity)</th>
                <th className="px-4 py-3 text-right">Total Stock Value</th>
                <th className="px-4 py-3 text-right">Est. Days Until Empty</th>
                <th className="px-4 py-3 text-right">Urgent / Low Alerts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[13px]">
              {facilities.map((f) => (
                <tr key={f.id}>
                  <td className="px-4 py-3 font-semibold text-slate-900">{f.name}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {formatFacilityType(f.facility_type)} · {f.region}
                  </td>
                  <td className="px-4 py-3 text-right font-mono">
                    {formatNumber(f.active_units)} ({f.utilization_pct}%)
                  </td>
                  <td className="px-4 py-3 text-right font-mono">
                    {formatCurrency(f.inventory_value)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-semibold">
                    {f.avg_days_of_supply.toFixed(1)}d
                  </td>
                  <td className="px-4 py-3 text-right font-mono">
                    <span className="font-bold text-red-600">{f.risk_counts.critical}</span> /{" "}
                    <span className="font-semibold text-orange-600">{f.risk_counts.high}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
