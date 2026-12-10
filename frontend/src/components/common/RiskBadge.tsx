import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  XCircle,
} from "lucide-react";
import type { RiskLevel, UrgencyLevel } from "../../types";
import { RISK_META, URGENCY_META } from "../../utils/formatters";

export function RiskBadge({ level }: { level: RiskLevel }) {
  const meta = RISK_META[level] ?? RISK_META.healthy;
  const Icon =
    level === "critical"
      ? AlertOctagon
      : level === "high"
      ? AlertTriangle
      : level === "moderate"
      ? Clock
      : CheckCircle2;

  return (
    <span
      role="status"
      aria-label={`Risk level: ${meta.label}`}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

export function UrgencyBadge({ urgency }: { urgency: UrgencyLevel }) {
  const meta = URGENCY_META[urgency] ?? URGENCY_META.routine;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
    >
      {meta.label}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, { cls: string; label: string; icon: typeof Info }> = {
    active: { cls: "bg-[#159B70]/12 text-[#0E7252] border-[#159B70]/35", label: "Active", icon: CheckCircle2 },
    pending_approval: { cls: "bg-[#E6A23C]/15 text-[#9C6514] border-[#E6A23C]/40", label: "Pending Approval", icon: Clock },
    approved: { cls: "bg-[#5685CF]/12 text-[#2F5CA3] border-[#5685CF]/35", label: "Approved", icon: Info },
    in_transit: { cls: "bg-indigo-50 text-indigo-700 border-indigo-200", label: "In Transit", icon: Clock },
    completed: { cls: "bg-[#159B70]/12 text-[#0E7252] border-[#159B70]/35", label: "Completed", icon: CheckCircle2 },
    rejected: { cls: "bg-[#DC5555]/10 text-[#B83232] border-[#DC5555]/30", label: "Rejected", icon: XCircle },
    ordered: { cls: "bg-[#E6A23C]/15 text-[#9C6514] border-[#E6A23C]/40", label: "Ordered", icon: Clock },
    received: { cls: "bg-[#159B70]/12 text-[#0E7252] border-[#159B70]/35", label: "Received", icon: CheckCircle2 },
    quarantined: { cls: "bg-[#E6A23C]/15 text-[#9C6514] border-[#E6A23C]/40", label: "Quarantined", icon: AlertTriangle },
    expired: { cls: "bg-[#DC5555]/10 text-[#B83232] border-[#DC5555]/30", label: "Expired", icon: XCircle },
    depleted: { cls: "bg-slate-100 text-slate-600 border-slate-200", label: "Depleted", icon: Info },
    cancelled: { cls: "bg-slate-100 text-slate-600 border-slate-200", label: "Cancelled", icon: XCircle },
  };
  const cfg = styles[status] ?? {
    cls: "bg-slate-100 text-slate-700 border-slate-200",
    label: status,
    icon: Info,
  };
  const Icon = cfg.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${cfg.cls}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {cfg.label}
    </span>
  );
}
