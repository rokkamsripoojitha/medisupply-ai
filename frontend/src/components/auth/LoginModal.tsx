import { useState, type FormEvent } from "react";
import { Lock, Shield, X } from "lucide-react";
import { useAuth } from "../../context/AuthContext";

const DEMO_PRESETS = [
  {
    label: "Network Administrator",
    scope: "All 6 facilities · Full CRUD, archive, transfers, POs",
    identifier: "admin",
    password: "DemoAdmin!2026",
  },
  {
    label: "Hospital Administrator",
    scope: "North Valley General Hospital only",
    identifier: "north_admin",
    password: "DemoNorth!2026",
  },
  {
    label: "Inventory Manager",
    scope: "Metro Central Medical Center only",
    identifier: "hub_manager",
    password: "DemoHub!2026",
  },
  {
    label: "Read-Only Viewer",
    scope: "View analytics & AI insights (mutations blocked)",
    identifier: "viewer",
    password: "DemoViewer!2026",
  },
];

export function LoginModal({
  onSuccess,
}: {
  onSuccess?: (msg: string) => void;
}) {
  const { loginModalOpen, closeLoginModal, login } = useAuth();
  const [identifier, setIdentifier] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!loginModalOpen) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await login(identifier, password);
      onSuccess?.(`Signed in as ${user.full_name} (${user.role_label}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="login-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="login-modal-title" className="text-base font-bold text-slate-900">
                Role-Based Sign In
              </h2>
              <p className="text-xs text-slate-500">
                Server-enforced permissions protect facility inventory and approvals
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeLoginModal}
            aria-label="Close sign in dialog"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-xs">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800"
            >
              {error}
            </div>
          )}

          <label className="block">
            <span className="font-semibold text-slate-700">Username or Email</span>
            <input
              type="text"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>

          <label className="block">
            <span className="font-semibold text-slate-700">Password</span>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password or pick a demo role below"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="mb-2 flex items-center gap-1.5 font-semibold text-slate-700">
              <Shield className="h-3.5 w-3.5 text-teal-600" aria-hidden="true" />
              Simulated Demo Role Accounts (Click to Autofill)
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {DEMO_PRESETS.map((p) => (
                <button
                  key={p.identifier}
                  type="button"
                  onClick={() => {
                    setIdentifier(p.identifier);
                    setPassword(p.password);
                  }}
                  className="rounded-lg border border-slate-200 bg-white p-2 text-left hover:border-teal-500 hover:bg-teal-50/40"
                >
                  <p className="font-semibold text-slate-900">{p.label}</p>
                  <p className="mt-0.5 text-[10px] text-slate-500">{p.scope}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={closeLoginModal}
              className="rounded-lg border border-slate-300 px-3.5 py-2 font-semibold text-slate-700"
            >
              Continue as Guest
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-teal-600 px-4 py-2 font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {submitting ? "Signing in..." : "Sign In"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
