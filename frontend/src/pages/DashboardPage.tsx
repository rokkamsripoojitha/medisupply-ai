import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  BrainCircuit,
  Calendar,
  CheckCircle2,
  Clock,
  HeartPulse,
  MapPin,
  Package,
  Pill,
  ShoppingCart,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api/client";
import type { DashboardSummary, ExplanationPayload, FacilitySummary } from "../types";
import {
  formatCurrency,
  formatDays,
  formatFacilityType,
  formatNumber,
} from "../utils/formatters";
import { MetricCard } from "../components/common/MetricCard";
import { RiskBadge } from "../components/common/RiskBadge";
import { ErrorState, LoadingState } from "../components/common/StateViews";
import { TooltipInfo } from "../components/common/TooltipInfo";
import { ExplainableAIDrawer } from "../components/intelligence/ExplainableAIDrawer";

const RISK_LABEL_MAP: Record<string, string> = {
  Critical: "Urgent Shortage",
  High: "Running Low",
  Medium: "Monitor",
  "Low Risk": "Healthy Supply",
};

export function DashboardPage({
  refreshKey,
  globalFacilityId,
}: {
  refreshKey: number;
  globalFacilityId: number | "";
}) {
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [facilities, setFacilities] = useState<FacilitySummary[]>([]);
  const [daysRange, setDaysRange] = useState<7 | 14 | 30>(14);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [xaiState, setXaiState] = useState<{
    title: string;
    subtitle: string;
    explanation: ExplanationPayload | null;
  }>({ title: "", subtitle: "", explanation: null });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, facs] = await Promise.all([
        api.dashboardSummary({
          facility_id: globalFacilityId === "" ? undefined : globalFacilityId,
          days: daysRange,
        }),
        api.facilities(),
      ]);
      setData(res);
      setFacilities(facs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard.");
    } finally {
      setLoading(false);
    }
  }, [globalFacilityId, daysRange]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (loading && !data) return <LoadingState label="Loading your medicine supply overview..." />;
  if (error && !data) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  const { kpis } = data;
  const selectedFacilityName =
    globalFacilityId === ""
      ? `Entire Network (${kpis.total_facilities} Healthcare Facilities)`
      : facilities.find((f) => f.id === globalFacilityId)?.name ?? "Selected Facility";

  const lowStockTotal = kpis.critical_stockouts + kpis.high_stockouts;
  const expiringUnitsTotal = kpis.expiring_30d_waste_units + kpis.expired_units_on_hand;
  const pendingTransfersTotal = kpis.active_transfers + kpis.recommended_transfers;

  const riskChartData = (
    data.risk_distribution ?? [
      { tier: "Critical", count: kpis.critical_stockouts, color: "#DC5555" },
      { tier: "High", count: kpis.high_stockouts, color: "#E6A23C" },
      { tier: "Medium", count: kpis.moderate_stockouts, color: "#5685CF" },
      { tier: "Low Risk", count: kpis.healthy_lines, color: "#159B70" },
    ]
  ).map((d) => ({
    ...d,
    friendlyTier: RISK_LABEL_MAP[d.tier] ?? d.tier,
  }));

  const nextSteps = [
    {
      title: "Review low-stock medicines",
      status:
        lowStockTotal > 0
          ? `${lowStockTotal} medicines may run out before next delivery`
          : "All tracked medicines have safe stock",
      why: "Prevents emergency rooms and wards from running dry.",
      buttonLabel: "View medicines running low",
      route: "/stockouts",
      icon: AlertTriangle,
      tone: lowStockTotal > 0 ? "text-[#B83232] bg-[#DC5555]/10" : "text-[#0E7252] bg-[#159B70]/10",
    },
    {
      title: "Check batches nearing expiry",
      status:
        expiringUnitsTotal > 0
          ? `${formatNumber(expiringUnitsTotal)} units need action before expiry`
          : "No immediate expiry waste detected",
      why: "Helps teams use older boxes first or share them before waste.",
      buttonLabel: "Review expiry risks",
      route: "/expiry",
      icon: Clock,
      tone:
        expiringUnitsTotal > 0
          ? "text-[#9C6514] bg-[#E6A23C]/15"
          : "text-[#0E7252] bg-[#159B70]/10",
    },
    {
      title: "Review suggested medicine transfers",
      status:
        kpis.recommended_transfers > 0
          ? `${kpis.recommended_transfers} safe hospital transfers can save ${formatCurrency(
              kpis.potential_redistribution_savings
            )}`
          : `${kpis.active_transfers} active transfers currently in motion`,
      why: "Uses existing extra stock faster and cheaper than buying new boxes.",
      buttonLabel: "Review suggested transfers",
      route: "/redistribution",
      icon: ArrowLeftRight,
      tone: "text-brand-700 bg-brand-50",
    },
    {
      title: "Check procurement requirements",
      status:
        kpis.recommended_pos > 0
          ? `${kpis.recommended_pos} supplier purchase orders suggested`
          : `${kpis.open_pos} open supplier orders on track`,
      why: "Orders the exact amount needed after counting current and incoming stock.",
      buttonLabel: "Plan which medicines to purchase",
      route: "/procurement",
      icon: ShoppingCart,
      tone: "text-[#2F5CA3] bg-[#5685CF]/12",
    },
  ];

  return (
    <div className="space-y-6">
      {/* A. Welcome Section */}
      <section className="rounded-2xl border border-clinical-border bg-white p-6 shadow-sm">
        <div className="flex flex-col justify-between gap-5 xl:flex-row xl:items-center">
          <div className="max-w-3xl">
            <h1 className="text-2xl font-extrabold tracking-tight text-ink sm:text-[26px]">
              Good morning! Here&apos;s your medicine supply overview.
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">
              Monitor medicine availability, identify potential shortages and take action before
              patients are affected.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2.5 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-clinical-border bg-canvas px-3 py-1 font-medium text-ink">
                <MapPin className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                Scope: <strong>{selectedFacilityName}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-clinical-border bg-canvas px-3 py-1 font-medium text-ink">
                <Calendar className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                Date Window: <strong>Last &amp; Next {daysRange} Days</strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="Select date window"
              className="inline-flex rounded-xl border border-clinical-border bg-canvas p-1 text-xs"
            >
              {([7, 14, 30] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDaysRange(d)}
                  className={`rounded-lg px-3 py-1.5 font-semibold transition-colors ${
                    daysRange === d
                      ? "bg-white text-brand-700 shadow-sm"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {d} Days
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3 rounded-xl border border-brand-600/30 bg-brand-50 px-4 py-2.5">
              <HeartPulse className="h-5 w-5 text-brand-700" aria-hidden="true" />
              <div>
                <div className="flex items-center text-[11px] font-semibold uppercase tracking-wider text-brand-900">
                  Supply Readiness Score
                  <TooltipInfo
                    label="Supply Readiness Score (Network Health)"
                    text="A 0 to 100 summary showing how many medicines have safe buffer stock and how much inventory is safe from expiring within 30 days."
                  />
                </div>
                <p className="text-xl font-extrabold text-brand-900">
                  {kpis.network_health_score}/100
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* B. Four Large Readable Overview Cards */}
      <section aria-label="Key medicine supply numbers">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <button
            type="button"
            onClick={() => navigate("/inventory")}
            className="h-full text-left focus:outline-none"
          >
            <MetricCard
              title="Medicines Available"
              value={`${kpis.total_medicines_tracked} Medicines`}
              subtitle="Different medicines currently available in inventory."
              detail={`${formatNumber(kpis.total_usable_units)} usable units · ${formatCurrency(
                kpis.total_inventory_value
              )}`}
              icon={Pill}
              tone="teal"
              interactive
            />
          </button>

          <button
            type="button"
            onClick={() => navigate("/stockouts")}
            className="h-full text-left focus:outline-none"
          >
            <MetricCard
              title="Low Stock Medicines"
              value={`${lowStockTotal} At Risk`}
              subtitle="Medicines that may need replenishment."
              detail={`${kpis.critical_stockouts} urgent · ${kpis.high_stockouts} running low · ${kpis.healthy_lines} healthy`}
              icon={AlertTriangle}
              tone={kpis.critical_stockouts > 0 ? "red" : "amber"}
              interactive
            />
          </button>

          <button
            type="button"
            onClick={() => navigate("/expiry")}
            className="h-full text-left focus:outline-none"
          >
            <MetricCard
              title="Expiring Medicines"
              value={`${formatNumber(expiringUnitsTotal)} Units`}
              subtitle="Batches that need attention before their expiry dates."
              detail={`${formatCurrency(kpis.expiring_30d_value_at_risk)} value at risk in next 30 days`}
              icon={Clock}
              tone="amber"
              interactive
            />
          </button>

          <button
            type="button"
            onClick={() => navigate("/redistribution")}
            className="h-full text-left focus:outline-none"
          >
            <MetricCard
              title="Pending Transfers"
              value={`${pendingTransfersTotal} Movements`}
              subtitle="Medicine movements awaiting approval or completion."
              detail={`${kpis.active_transfers} active orders · ${kpis.recommended_transfers} AI transfer matches`}
              icon={ArrowLeftRight}
              tone="emerald"
              interactive
            />
          </button>
        </div>
      </section>

      {/* C. What Needs Attention? (Prioritised Plain-English Action Cards) */}
      <section className="rounded-2xl border border-clinical-border bg-white p-6 shadow-sm">
        <div className="mb-4 flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-lg font-bold text-ink">What needs attention right now?</h2>
            <p className="text-xs text-muted">
              Each card explains what happened in plain English, why it matters for patients, and
              where to go next.
            </p>
          </div>
          <Link
            to="/alerts"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 hover:text-brand-800"
          >
            View all alerts &amp; notifications
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {data.todays_recommended_actions.length === 0 ? (
          <div className="flex items-center gap-3 rounded-xl border border-[#159B70]/30 bg-[#159B70]/10 p-4 text-sm text-[#0E7252]">
            <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>
              All medicine lines look healthy across the selected scope right now. Use the
              What-If Simulator to test future demand spikes.
            </span>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {data.todays_recommended_actions.map((act) => (
              <article
                key={act.id}
                className="flex flex-col justify-between rounded-xl border border-clinical-border bg-canvas/60 p-5 transition-colors hover:border-brand-500/50"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                        act.severity === "critical"
                          ? "bg-[#DC5555]/15 text-[#B83232]"
                          : "bg-[#E6A23C]/20 text-[#9C6514]"
                      }`}
                    >
                      {act.action_type}
                    </span>
                    <span className="text-xs font-semibold text-muted">
                      Urgency {act.priority_score}/100
                    </span>
                  </div>

                  <h3 className="mt-3 text-base font-bold text-ink">{act.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                    <strong className="text-ink">Why it matters:</strong> {act.why_it_matters}
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-clinical-border/80 pt-3">
                  <span className="text-[11px] font-medium text-muted">
                    Next step on {act.route === "/" ? "Dashboard" : act.route.replace("/", "")}
                  </span>
                  <Link
                    to={act.route}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
                  >
                    {act.cta_label}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* D. Medicine Supply Trends (Readable Charts with Units, Axis Labels & Explanations) */}
      <div className="grid gap-6 xl:grid-cols-3">
        <section className="rounded-2xl border border-clinical-border bg-white p-6 shadow-sm xl:col-span-2">
          <div className="mb-4 flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-base font-bold text-ink">
                Daily Medicine Usage &amp; Upcoming Demand ({daysRange}-Day View)
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Solid teal shows actual units given to patients per day; dashed blue shows
                predicted daily need so you can plan ahead.
              </p>
            </div>
          </div>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={data.trend_series}
                margin={{ top: 10, right: 16, left: 4, bottom: 8 }}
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
                    value: "Units / day",
                    angle: -90,
                    position: "insideLeft",
                    style: { fontSize: 11, fill: "#64748B" },
                  }}
                />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area
                  type="monotone"
                  dataKey="historical_consumption"
                  name="Actual Units Used Per Day"
                  stroke="#0D9488"
                  fill="#CCFBF1"
                  strokeWidth={2.5}
                />
                <Area
                  type="monotone"
                  dataKey="forecast_consumption"
                  name="Predicted Daily Need"
                  stroke="#5685CF"
                  fill="#DBEAFE"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="rounded-2xl border border-clinical-border bg-white p-6 shadow-sm">
          <h2 className="text-base font-bold text-ink">
            How Medicine Supply Levels Look Right Now
          </h2>
          <p className="mb-4 mt-0.5 text-xs text-muted">
            Count of hospital medicine lines in each safety tier. Click any bar to inspect
            details.
          </p>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={riskChartData}
                margin={{ top: 10, right: 12, left: 0, bottom: 8 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis
                  dataKey="friendlyTier"
                  tick={{ fontSize: 10, fill: "#64748B" }}
                  interval={0}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: "#64748B" }}
                  label={{
                    value: "Medicine lines",
                    angle: -90,
                    position: "insideLeft",
                    style: { fontSize: 11, fill: "#64748B" },
                  }}
                />
                <Tooltip />
                <Bar
                  dataKey="count"
                  name="Medicine Lines"
                  radius={[6, 6, 0, 0]}
                  onClick={() => navigate("/stockouts")}
                  className="cursor-pointer"
                >
                  {riskChartData.map((entry) => (
                    <Cell key={entry.tier} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Category Valuation & E. Recommended Next Steps */}
      <div className="grid gap-6 xl:grid-cols-3">
        <section className="rounded-2xl border border-clinical-border bg-white p-6 shadow-sm">
          <h2 className="text-base font-bold text-ink">
            Stock Value by Medicine Group (USD)
          </h2>
          <p className="mb-4 mt-0.5 text-xs text-muted">
            Shows where hospital medicine budget is currently stored across treatment types.
          </p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.category_distribution}
                layout="vertical"
                margin={{ top: 4, left: 8, right: 20, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis
                  type="number"
                  tick={{ fontSize: 10, fill: "#64748B" }}
                  tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`}
                />
                <YAxis
                  dataKey="category"
                  type="category"
                  width={135}
                  tick={{ fontSize: 11, fill: "#172B3A" }}
                />
                <Tooltip formatter={(value: number) => [formatCurrency(value), "Stock Value"]} />
                <Bar dataKey="value" name="Value (USD)" fill="#0D9488" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* E. Recommended Next Steps */}
        <section className="rounded-2xl border border-clinical-border bg-white p-6 shadow-sm xl:col-span-2">
          <h2 className="text-base font-bold text-ink">Recommended next steps</h2>
          <p className="mb-4 mt-0.5 text-xs text-muted">
            Follow these simple steps to keep medicines stocked and prevent waste.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {nextSteps.map((step) => {
              const Icon = step.icon;
              return (
                <div
                  key={step.title}
                  className="flex flex-col justify-between rounded-xl border border-clinical-border bg-canvas/50 p-4"
                >
                  <div>
                    <div className="flex items-start gap-3">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${step.tone}`}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-ink">{step.title}</h3>
                        <p className="mt-0.5 text-xs font-semibold text-slate-700">
                          {step.status}
                        </p>
                        <p className="mt-1 text-xs text-muted">{step.why}</p>
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 pt-2">
                    <Link
                      to={step.route}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-clinical-border bg-white px-3 py-2 text-xs font-semibold text-ink transition-colors hover:border-brand-600 hover:text-brand-700"
                    >
                      {step.buttonLabel}
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Live Preview Queues: Low Stock & Recommended Transfers */}
      <div className="grid gap-6 xl:grid-cols-2">
        <section className="rounded-2xl border border-clinical-border bg-white p-6 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-ink">
                Medicines That May Run Out Soon
              </h2>
              <p className="text-xs text-muted">
                Click &quot;Explain math&quot; on any row to see why it was flagged.
              </p>
            </div>
            <Link
              to="/stockouts"
              className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:text-brand-800"
            >
              View medicines running low <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
          <div className="divide-y divide-slate-100">
            {data.top_stockout_alerts.map((alert) => (
              <div
                key={`${alert.facility_id}-${alert.medicine_id}`}
                className="flex items-center justify-between gap-3 py-3.5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <RiskBadge level={alert.risk_level} />
                    <Link
                      to={`/medicines/${alert.medicine_id}`}
                      className="truncate text-sm font-bold text-ink hover:text-brand-700 hover:underline"
                    >
                      {alert.medicine_name}
                    </Link>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {alert.facility_name} · {formatNumber(alert.usable_stock)}{" "}
                    {alert.unit_of_measure} on shelf (estimated{" "}
                    <strong className="text-ink">{formatDays(alert.days_of_supply)}</strong>{" "}
                    until stock runs out)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setXaiState({
                      title: `${alert.medicine_name} — Why Stock May Run Out`,
                      subtitle: alert.facility_name,
                      explanation: alert.explanation,
                    })
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-clinical-border bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"
                >
                  <BrainCircuit className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                  Explain math
                </button>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-clinical-border bg-white p-6 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-ink">
                Suggested Hospital-to-Hospital Transfers
              </h2>
              <p className="text-xs text-muted">
                Safe moves from hospitals with extra stock to clinics running low.
              </p>
            </div>
            <Link
              to="/redistribution"
              className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:text-brand-800"
            >
              Review all transfers <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
          <div className="divide-y divide-slate-100">
            {data.top_redistribution_opportunities.map((rec) => (
              <div
                key={rec.recommendation_id}
                className="flex items-center justify-between gap-3 py-3.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <ArrowLeftRight
                      className="h-4 w-4 shrink-0 text-brand-600"
                      aria-hidden="true"
                    />
                    <Link
                      to={`/medicines/${rec.medicine_id}`}
                      className="truncate text-sm font-bold text-ink hover:text-brand-700 hover:underline"
                    >
                      Move {rec.recommended_quantity} {rec.unit_of_measure} of{" "}
                      {rec.medicine_name}
                    </Link>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {rec.source_facility_name} → {rec.target_facility_name} · Saves{" "}
                    <strong className="text-[#0E7252]">
                      {formatCurrency(rec.net_benefit)}
                    </strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setXaiState({
                      title: `${rec.medicine_name} — Why This Transfer Helps`,
                      subtitle: `${rec.source_facility_name} → ${rec.target_facility_name}`,
                      explanation: rec.explanation,
                    })
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-clinical-border bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"
                >
                  <BrainCircuit className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                  Explain math
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* F. Facility Overview Comparison Table */}
      <section className="rounded-2xl border border-clinical-border bg-white p-6 shadow-sm">
        <div className="mb-4 flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-bold text-ink">
              Facility Overview: How Each Hospital Is Stocked
            </h2>
            <p className="text-xs text-muted">
              Compare available medicine units, refrigeration capability, and alerts across every
              hospital and clinic.
            </p>
          </div>
          <Link
            to="/network"
            className="inline-flex items-center gap-1.5 rounded-lg border border-clinical-border px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-canvas"
          >
            Compare all facilities
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-clinical-border bg-canvas text-xs font-semibold text-muted">
              <tr>
                <th className="px-4 py-3">Hospital or Clinic</th>
                <th className="px-4 py-3">Type &amp; Region</th>
                <th className="px-4 py-3">
                  <span className="inline-flex items-center">
                    Refrigerated Storage
                    <TooltipInfo
                      label="Cold-Chain Capability"
                      text="Hospitals with certified 2–8°C medical refrigerators can safely store temperature-sensitive medicines like Insulin and Vaccines."
                    />
                  </span>
                </th>
                <th className="px-4 py-3 text-right">Usable Medicine Units</th>
                <th className="px-4 py-3 text-right">
                  <span className="inline-flex items-center">
                    Est. Days Until Stock Runs Out
                    <TooltipInfo
                      label="Average Coverage (Days of Supply)"
                      text="Average number of days the hospital's medicines will last at current patient usage rates."
                    />
                  </span>
                </th>
                <th className="px-4 py-3 text-right">Urgent Shortages</th>
                <th className="px-4 py-3 text-right">Low Stock Warnings</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[13px]">
              {data.facility_matrix.map((f) => (
                <tr key={f.facility_id} className="hover:bg-canvas/70">
                  <td className="px-4 py-3.5 font-semibold text-ink">
                    {f.facility_name}
                    <span className="ml-2 font-mono text-xs font-normal text-muted">
                      {f.facility_code}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 text-muted">
                    {formatFacilityType(f.facility_type)} · {f.region}
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        f.cold_chain_capable
                          ? "bg-[#5685CF]/12 text-[#2F5CA3]"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {f.cold_chain_capable ? "Cold-Chain (2–8°C)" : "Room Temp Only"}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono font-semibold text-ink">
                    {formatNumber(f.usable_units)}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-slate-700">
                    {f.avg_dos.toFixed(1)} days
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        f.critical_count > 0
                          ? "bg-[#DC5555]/12 text-[#B83232]"
                          : "text-slate-400"
                      }`}
                    >
                      {f.critical_count}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        f.high_count > 0
                          ? "bg-[#E6A23C]/15 text-[#9C6514]"
                          : "text-slate-400"
                      }`}
                    >
                      {f.high_count}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom Quick Navigation Strip */}
      <section className="grid gap-3 sm:grid-cols-3">
        <Link
          to="/inventory"
          className="flex items-center justify-between rounded-xl border border-clinical-border bg-white p-4 text-xs hover:border-brand-600"
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <Package className="h-4 w-4 text-brand-600" aria-hidden="true" />
            Add a medicine or batch in Inventory
          </span>
          <ArrowRight className="h-4 w-4 text-muted" aria-hidden="true" />
        </Link>
        <Link
          to="/procurement"
          className="flex items-center justify-between rounded-xl border border-clinical-border bg-white p-4 text-xs hover:border-brand-600"
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <ShoppingCart className="h-4 w-4 text-brand-600" aria-hidden="true" />
            Plan which medicines to purchase ({kpis.recommended_pos} suggested)
          </span>
          <ArrowRight className="h-4 w-4 text-muted" aria-hidden="true" />
        </Link>
        <Link
          to="/simulation"
          className="flex items-center justify-between rounded-xl border border-clinical-border bg-white p-4 text-xs hover:border-brand-600"
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <AlertTriangle className="h-4 w-4 text-[#E6A23C]" aria-hidden="true" />
            Test a demand surge in What-If Simulator
          </span>
          <ArrowRight className="h-4 w-4 text-muted" aria-hidden="true" />
        </Link>
      </section>

      <ExplainableAIDrawer
        open={Boolean(xaiState.explanation)}
        title={xaiState.title}
        subtitle={xaiState.subtitle}
        explanation={xaiState.explanation}
        onClose={() => setXaiState({ title: "", subtitle: "", explanation: null })}
      />
    </div>
  );
}
