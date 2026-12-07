import type { ReactNode } from "react";
import { Lightbulb } from "lucide-react";

interface PageIntroProps {
  title: string;
  purpose: string;
  whyItMatters: string;
  nextStepHint: string;
  actions?: ReactNode;
}

export function PageIntro({
  title,
  purpose,
  whyItMatters,
  nextStepHint,
  actions,
}: PageIntroProps) {
  return (
    <section className="rounded-2xl border border-clinical-border bg-white p-6 shadow-sm">
      <div className="flex flex-col justify-between gap-5 xl:flex-row xl:items-center">
        <div className="max-w-3xl space-y-1.5">
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">{title}</h1>
          <p className="text-sm leading-relaxed text-slate-700">{purpose}</p>
          <p className="text-xs leading-relaxed text-muted">
            <strong className="font-semibold text-ink">Why this matters:</strong>{" "}
            {whyItMatters}
          </p>
        </div>
        {actions && (
          <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div>
        )}
      </div>

      <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-brand-100 bg-brand-50/80 px-4 py-2.5 text-xs leading-relaxed text-brand-900 sm:items-center">
        <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-brand-600 sm:mt-0" aria-hidden="true" />
        <span>
          <strong className="font-semibold">What to do next:</strong> {nextStepHint}
        </span>
      </div>
    </section>
  );
}
