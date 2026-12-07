import type { LucideIcon } from "lucide-react";
import { ArrowUpRight } from "lucide-react";

interface MetricCardProps {
  title: string;
  value: string;
  subtitle: string;
  detail?: string;
  icon: LucideIcon;
  tone?: "teal" | "red" | "amber" | "emerald" | "slate";
  interactive?: boolean;
}

const TONE_MAP = {
  teal: "bg-brand-50 text-brand-700 border-brand-100",
  red: "bg-[#DC5555]/10 text-[#B83232] border-[#DC5555]/25",
  amber: "bg-[#E6A23C]/12 text-[#9C6514] border-[#E6A23C]/30",
  emerald: "bg-[#159B70]/12 text-[#0E7252] border-[#159B70]/30",
  slate: "bg-slate-100 text-slate-700 border-clinical-border",
};

export function MetricCard({
  title,
  value,
  subtitle,
  detail,
  icon: Icon,
  tone = "teal",
  interactive = false,
}: MetricCardProps) {
  return (
    <div
      className={`flex h-full flex-col justify-between rounded-2xl border border-clinical-border bg-white p-6 shadow-sm transition-all ${
        interactive ? "hover:border-brand-500/60 hover:shadow-md" : ""
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-muted">{title}</p>
          <p className="mt-2.5 text-3xl font-extrabold tracking-tight text-ink">
            {value}
          </p>
        </div>
        <div
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${TONE_MAP[tone]}`}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
      </div>

      <div className="mt-4 space-y-1 border-t border-slate-100 pt-3">
        <p className="text-xs font-medium text-ink">{subtitle}</p>
        {detail && (
          <p className="flex items-center justify-between text-xs text-muted">
            <span>{detail}</span>
            {interactive && (
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-brand-600" aria-hidden="true" />
            )}
          </p>
        )}
      </div>
    </div>
  );
}
