import { useState, useRef, useEffect, type KeyboardEvent } from "react";
import { HelpCircle } from "lucide-react";

export function TooltipInfo({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tooltipRef = useRef<HTMLSpanElement>(null);

  const closeTooltip = () => setOpen(false);

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "Escape") {
      closeTooltip();
      buttonRef.current?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setOpen((v) => !v);
    }
  };

  const handleFocus = () => setOpen(true);
  const handleBlur = (e: React.FocusEvent<HTMLButtonElement>) => {
    // Only close if focus is leaving the button AND not entering the tooltip
    if (!tooltipRef.current?.contains(e.relatedTarget as Node)) {
      setTimeout(closeTooltip, 150);
    }
  };

  // Handle click outside to close
  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (buttonRef.current?.contains(event.target as Node)) return;
      if (tooltipRef.current?.contains(event.target as Node)) return;
      closeTooltip();
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  return (
    <span className="relative inline-flex items-center">
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onMouseEnter={handleFocus}
        onMouseLeave={() => setTimeout(closeTooltip, 150)}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        aria-label={`Explain ${label}`}
        aria-expanded={open}
        aria-describedby={open ? `tooltip-${label.replace(/\s+/g, "-")}` : undefined}
        className="ml-1.5 inline-flex items-center rounded-full p-0.5 text-muted transition-colors hover:bg-brand-50 hover:text-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2"
      >
        <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {open && (
        <span
          ref={tooltipRef}
          id={`tooltip-${label.replace(/\s+/g, "-")}`}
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
