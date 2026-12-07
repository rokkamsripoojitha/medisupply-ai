import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Pill, Search, Snowflake } from "lucide-react";
import { api } from "../api/client";
import type { MedicineItem } from "../types";
import { formatCurrency, formatNumber } from "../utils/formatters";
import { PageIntro } from "../components/common/PageIntro";
import { EmptyState, ErrorState, LoadingState } from "../components/common/StateViews";

export function MedicineDirectoryPage({ refreshKey }: { refreshKey: number }) {
  const [medicines, setMedicines] = useState<MedicineItem[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.medicines({
        search: search.trim() || undefined,
        category: category || undefined,
      });
      setMedicines(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load medicines.");
    } finally {
      setLoading(false);
    }
  }, [search, category]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const categories = Array.from(new Set(medicines.map((m) => m.category))).sort();

  if (loading && medicines.length === 0) return <LoadingState />;
  if (error && medicines.length === 0) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-6">
      <PageIntro
        title="Medicine Intelligence Profiles"
        purpose="Browse every medicine tracked in the network and open a full 360-degree view showing stock across all 6 hospitals, usage trends, and expiring batches."
        whyItMatters="Helps pharmacy staff understand everything about one critical medicine on a single screen."
        nextStepHint="Click 'View medicine details' on any medicine below, or search by name or category."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search medicine or SKU..."
                aria-label="Search medicine profiles"
                className="rounded-lg border border-clinical-border bg-white py-1.5 pl-8 pr-3 text-xs"
              />
            </div>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="Filter medicines by category"
              className="rounded-lg border border-clinical-border bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        }
      />

      {medicines.length === 0 ? (
        <EmptyState
          title="No matching medicine profiles"
          description="Clear your search filter or add a new medicine in Facility Inventory."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {medicines.map((m) => (
            <article
              key={m.id}
              className="flex flex-col justify-between rounded-xl border border-clinical-border bg-white p-5 shadow-sm transition-shadow hover:shadow-md"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-semibold text-brand-700">
                    <Pill className="h-3 w-3" aria-hidden="true" />
                    {m.category}
                  </span>
                  {m.requires_cold_chain && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#5685CF]/12 px-2 py-0.5 text-[10px] font-semibold text-[#2F5CA3]">
                      <Snowflake className="h-3 w-3" aria-hidden="true" />
                      Cold Chain
                    </span>
                  )}
                </div>

                <h2 className="mt-3 text-base font-bold text-ink">{m.name}</h2>
                <p className="mt-0.5 text-xs text-muted">
                  {m.generic_name} · {m.strength} · {m.dosage_form}
                </p>
                {m.description && (
                  <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-600">
                    {m.description}
                  </p>
                )}
              </div>

              <div className="mt-4 border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between text-xs text-muted">
                  <span>
                    Network usable:{" "}
                    <strong className="text-ink">
                      {formatNumber(m.network_usable_units)} {m.unit_of_measure}
                    </strong>
                  </span>
                  <span className="font-mono font-semibold text-ink">
                    {formatCurrency(m.unit_cost)}
                  </span>
                </div>
                <Link
                  to={`/medicines/${m.id}`}
                  className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-midnight px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  View medicine details
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
