import type { RiskLevel, UrgencyLevel } from "../types";

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value >= 1000 ? 0 : 2,
  }).format(value);
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US").format(Math.round(value));
}

export function formatDays(days: number): string {
  if (days >= 180) return "180+ days";
  return `${days.toFixed(1)}d`;
}

export function formatFacilityType(value: string): string {
  return value
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export const RISK_META: Record<
  RiskLevel,
  { label: string; badgeClass: string; dotClass: string }
> = {
  critical: {
    label: "Critical",
    badgeClass: "bg-[#DC5555]/10 text-[#B83232] border-[#DC5555]/30",
    dotClass: "bg-[#DC5555]",
  },
  high: {
    label: "High Risk",
    badgeClass: "bg-[#E6A23C]/15 text-[#9C6514] border-[#E6A23C]/40",
    dotClass: "bg-[#E6A23C]",
  },
  moderate: {
    label: "Medium",
    badgeClass: "bg-[#5685CF]/12 text-[#2F5CA3] border-[#5685CF]/35",
    dotClass: "bg-[#5685CF]",
  },
  healthy: {
    label: "Low Risk",
    badgeClass: "bg-[#159B70]/12 text-[#0E7252] border-[#159B70]/35",
    dotClass: "bg-[#159B70]",
  },
};

export const URGENCY_META: Record<
  UrgencyLevel,
  { label: string; badgeClass: string }
> = {
  emergency: {
    label: "Emergency",
    badgeClass: "bg-[#DC5555]/10 text-[#B83232] border-[#DC5555]/30",
  },
  urgent: {
    label: "Urgent",
    badgeClass: "bg-[#E6A23C]/15 text-[#9C6514] border-[#E6A23C]/40",
  },
  routine: {
    label: "Routine",
    badgeClass: "bg-[#0D9488]/10 text-[#0F766E] border-[#0D9488]/30",
  },
};
