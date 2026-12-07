import { useState } from "react";
import { HelpCircle } from "lucide-react";

export function TooltipInfo({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);

  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        aria-label={`Explain ${label}`}
        className="ml-1.5 inline-flex items-center rounded-full p-0.5 text-muted transition-colors hover:bg-brand-50 hover:text-brand-700"
      >
        <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute bottom-full left-1/2 z-50 mb-2 w-72 -translate-x-1/2 rounded-xl border border-slate-700 bg-midnight p-3 text-left text-xs font-normal leading-relaxed text-slate-100 shadow-xl"
        >
          <strong className="mb-1 block text-brand-400">{label}</strong>
          {text}
        </span>
      )}
    </span>
  );
}
