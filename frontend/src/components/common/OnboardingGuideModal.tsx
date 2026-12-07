import {
  AlertTriangle,
  ArrowLeftRight,
  Bot,
  Clock,
  Package,
  ShieldCheck,
  ShoppingCart,
  X,
} from "lucide-react";

export function OnboardingGuideModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;

  const steps = [
    {
      icon: Package,
      title: "1. Manage Facility Inventory",
      desc: "Track medicine lots across 6 facilities, add new medicines or batches, record dispensing, or bulk import via CSV.",
    },
    {
      icon: AlertTriangle,
      title: "2. Spot Stockouts & Expiry Early",
      desc: "See in plain language which medicines may run out before supplier delivery and which expiring batches won't be used in time.",
    },
    {
      icon: ArrowLeftRight,
      title: "3. Move Surplus Before Buying More",
      desc: "Preview and approve safe transfers from hospitals with extra stock to clinics running low—respecting cold-chain & safety buffers.",
    },
    {
      icon: ShoppingCart,
      title: "4. Plan Orders & Ask MediSupply AI",
      desc: "Generate purchase orders net of transfers, stress-test demand surges in the Simulator, or ask the AI Assistant any question.",
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Welcome to MediSupply AI
            </span>
            <h2 id="onboarding-title" className="mt-2 text-lg font-bold text-slate-900">
              Quick Guide for Hospital &amp; Pharmacy Teams
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              No supply-chain background required. Every page explains what the numbers mean
              and suggests your next best step.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {steps.map((s) => {
            const Icon = s.icon;
            return (
              <div
                key={s.title}
                className="rounded-xl border border-slate-200 bg-slate-50/60 p-4"
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Icon className="h-4 w-4 text-teal-600" aria-hidden="true" />
                  {s.title}
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{s.desc}</p>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-col justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50/70 p-3.5 text-xs text-sky-900 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
            <span>
              <strong>Tip:</strong> Sign in with a role account (top-right) to add medicines,
              approve transfers, or receive purchase orders. Viewing analytics is always open.
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-sky-800">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            Simulated Demo Mode
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-teal-600 px-5 py-2 text-xs font-semibold text-white hover:bg-teal-700"
          >
            Start Exploring
          </button>
        </div>
      </div>
    </div>
  );
}
