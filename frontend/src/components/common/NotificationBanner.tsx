import { AlertCircle, CheckCircle2, X } from "lucide-react";

export interface ToastNotice {
  id: number;
  type: "success" | "error";
  message: string;
}

export function NotificationBanner({
  notices,
  onDismiss,
}: {
  notices: ToastNotice[];
  onDismiss: (id: number) => void;
}) {
  if (notices.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-50 flex max-w-md flex-col gap-2"
      aria-live="polite"
    >
      {notices.map((n) => (
        <div
          key={n.id}
          role={n.type === "error" ? "alert" : "status"}
          className={`flex items-start gap-3 rounded-lg border px-4 py-3 text-sm shadow-lg ${
            n.type === "error"
              ? "border-red-200 bg-red-50 text-red-900"
              : "border-emerald-200 bg-emerald-50 text-emerald-900"
          }`}
        >
          {n.type === "error" ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          )}
          <span className="flex-1 font-medium">{n.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(n.id)}
            aria-label="Dismiss notification"
            className="rounded p-0.5 text-slate-500 hover:bg-white/60 hover:text-slate-800"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
