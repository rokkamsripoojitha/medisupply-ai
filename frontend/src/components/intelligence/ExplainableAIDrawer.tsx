import { useEffect } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  BrainCircuit,
  Minus,
  Scale,
  ShieldCheck,
  X,
} from "lucide-react";
import type { ExplanationPayload } from "../../types";

interface ExplainableAIDrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  explanation: ExplanationPayload | null;
  onClose: () => void;
}

export function ExplainableAIDrawer({
  open,
  title,
  subtitle,
  explanation,
  onClose,
}: ExplainableAIDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !explanation) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="xai-drawer-title"
    >
      <div className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
              <BrainCircuit className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="xai-drawer-title" className="text-base font-semibold text-slate-900">
                {title}
              </h2>
              {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Explainable AI panel"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Confidence Score */}
          <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-teal-900">
                <ShieldCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
                Model Confidence Score
              </span>
              <span className="text-lg font-bold text-teal-800">
                {explanation.confidence_score}%
              </span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-teal-100">
              <div
                className="h-full rounded-full bg-teal-600"
                style={{ width: `${explanation.confidence_score}%` }}
              />
            </div>
            <p className="mt-3 text-sm leading-relaxed text-slate-800">
              {explanation.summary}
            </p>
          </div>

          {/* Decision Drivers */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Weighted Decision Drivers
            </h3>
            <div className="mt-2.5 space-y-3">
              {explanation.drivers.map((d) => {
                const ImpactIcon =
                  d.impact === "positive"
                    ? ArrowUpRight
                    : d.impact === "negative"
                    ? ArrowDownRight
                    : Minus;
                const impactColor =
                  d.impact === "positive"
                    ? "text-emerald-700 bg-emerald-50"
                    : d.impact === "negative"
                    ? "text-red-700 bg-red-50"
                    : "text-slate-700 bg-slate-100";
                return (
                  <div
                    key={d.factor}
                    className="rounded-lg border border-slate-200 bg-white p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {d.factor}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${impactColor}`}
                      >
                        <ImpactIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        {d.weight_pct}% weight
                      </span>
                    </div>
                    <p className="mt-1 text-xs font-semibold text-teal-700">{d.value}</p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      {d.detail}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Transparent Calculations */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Transparent Formula Inputs
            </h3>
            <div className="mt-2 overflow-hidden rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <tbody className="divide-y divide-slate-200">
                  {Object.entries(explanation.calculations).map(([k, v]) => (
                    <tr key={k} className="bg-white">
                      <td className="px-3.5 py-2 font-medium text-slate-600">
                        {k.replace(/_/g, " ")}
                      </td>
                      <td className="px-3.5 py-2 text-right font-mono font-semibold text-slate-900">
                        {typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Counterfactual */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-700">
              <Scale className="h-4 w-4 text-teal-600" aria-hidden="true" />
              Counterfactual Impact (Action vs. Inaction)
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
              {explanation.counterfactual}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
