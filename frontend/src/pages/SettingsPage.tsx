import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Building2,
  Lock,
  RotateCcw,
  ShieldCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { FacilitySummary, UserAccountItem, UserRole } from "../types";
import { formatFacilityType, formatNumber } from "../utils/formatters";
import { PageIntro } from "../components/common/PageIntro";
import { ErrorState, LoadingState } from "../components/common/StateViews";

interface SettingsPageProps {
  refreshKey: number;
  onNotify: (type: "success" | "error", message: string) => void;
  onDataChanged: () => void;
}

const ROLE_CAPABILITIES = [
  {
    role: "Network Administrator",
    scope: "All 6 Facilities",
    permissions:
      "Full medicine & batch CRUD, safe archival, approve/complete transfers, create/receive POs, manage users & facilities, token-gated demo reset.",
  },
  {
    role: "Hospital Administrator",
    scope: "Assigned Facility Only",
    permissions:
      "Manage catalog medicines, receive/edit batches, approve or reject pending facility transfers, place/receive POs for assigned facility.",
  },
  {
    role: "Inventory Manager",
    scope: "Assigned Facility Only",
    permissions:
      "Receive batches, record FEFO dispensing, bulk CSV import, adjust stock counts, and submit transfer requests for administrator approval.",
  },
  {
    role: "Read-Only Viewer",
    scope: "Network Analytics",
    permissions:
      "View dashboards, forecasts, expiry reports, network search, AI assistant, and audit logs. All data mutations blocked server-side (403).",
  },
];

export function SettingsPage({
  refreshKey,
  onNotify,
  onDataChanged,
}: SettingsPageProps) {
  const { user, isNetworkAdmin, openLoginModal } = useAuth();
  const [facilities, setFacilities] = useState<FacilitySummary[]>([]);
  const [users, setUsers] = useState<UserAccountItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // New user form (Network Admin only)
  const [newUsername, setNewUsername] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newFullName, setNewFullName] = useState("");
  const [newRole, setNewRole] = useState<UserRole>("inventory_manager");
  const [newFacilityId, setNewFacilityId] = useState<number>(1);
  const [newPassword, setNewPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Admin demo reset
  const [adminToken, setAdminToken] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const facs = await api.facilities();
      setFacilities(facs);
      if (facs.length > 0) setNewFacilityId(facs[0].id);
      if (isNetworkAdmin) {
        const uList = await api.users();
        setUsers(uList);
      } else {
        setUsers([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load settings.");
    } finally {
      setLoading(false);
    }
  }, [isNetworkAdmin]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api.createUser({
        username: newUsername,
        email: newEmail,
        full_name: newFullName,
        role: newRole,
        facility_id:
          newRole === "network_admin" || newRole === "viewer" ? null : newFacilityId,
        password: newPassword,
      });
      onNotify("success", `User '${newUsername}' created with PBKDF2 password hash.`);
      setNewUsername("");
      setNewEmail("");
      setNewFullName("");
      setNewPassword("");
      void load();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Failed to create user.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleUser = async (u: UserAccountItem) => {
    try {
      await api.updateUser(u.id, { is_active: !u.is_active });
      onNotify("success", `User '${u.username}' ${!u.is_active ? "activated" : "deactivated"}.`);
      void load();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Failed to update user.");
    }
  };

  const handleToggleColdChain = async (f: FacilitySummary) => {
    if (!isNetworkAdmin) {
      onNotify("error", "Only Network Administrators can edit facility settings.");
      return;
    }
    try {
      await api.updateFacility(f.id, {
        cold_chain_capable: !f.cold_chain_capable,
      });
      onNotify(
        "success",
        `${f.name} cold-chain capability set to ${!f.cold_chain_capable ? "Enabled" : "Disabled"}.`
      );
      onDataChanged();
      void load();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Failed to update facility.");
    }
  };

  const handleDemoReset = async () => {
    if (!adminToken.trim()) {
      onNotify("error", "Enter the deployment ADMIN_API_TOKEN.");
      return;
    }
    setSubmitting(true);
    try {
      await api.resetDemoDataAdmin(adminToken.trim());
      onNotify("success", "Demo dataset restored cleanly.");
      setAdminToken("");
      onDataChanged();
      void load();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Demo reset failed.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && facilities.length === 0) return <LoadingState />;
  if (error && facilities.length === 0) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-6">
      <PageIntro
        title="User &amp; Facility Settings"
        purpose="See your active role permissions, check hospital refrigeration capabilities, and configure user accounts or demo data settings."
        whyItMatters="Makes sure staff can only edit stock at their assigned hospital while Network Administrators manage network-wide settings."
        nextStepHint={
          user
            ? "Check your access level below. Network Administrators can create accounts and toggle hospital cold-chain fridge support."
            : "Click 'Sign in to manage settings' to switch between Hospital Admin, Pharmacy Manager, or Network Director demo roles."
        }
        actions={
          !user ? (
            <button
              type="button"
              onClick={openLoginModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-midnight px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Sign in to manage settings
            </button>
          ) : null
        }
      />

      {/* Current Session Card */}
      <section className="rounded-xl border border-clinical-border bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-ink">
                {user ? `${user.full_name} (${user.role_label})` : "Guest Read-Only Session"}
              </h2>
              <p className="text-xs text-muted">
                {user
                  ? `Signed in as ${user.email} · Scope: ${user.facility_name ?? "All Network Facilities"}`
                  : "Sign in with a role account to enable authorized inventory, transfer, and procurement actions."}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {ROLE_CAPABILITIES.map((rc) => (
            <div
              key={rc.role}
              className="rounded-lg border border-clinical-border bg-canvas p-3 text-xs"
            >
              <p className="font-bold text-ink">{rc.role}</p>
              <p className="text-[11px] font-semibold text-brand-700">{rc.scope}</p>
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{rc.permissions}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Facility Configuration */}
      <section className="overflow-hidden rounded-xl border border-clinical-border bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-clinical-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-brand-600" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">
              Healthcare Facilities Configuration
            </h2>
          </div>
          {!isNetworkAdmin && (
            <span className="text-[11px] text-muted">
              Sign in as Network Administrator to edit facility settings
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-canvas text-[11px] uppercase text-muted">
              <tr>
                <th className="px-4 py-3">Facility &amp; Code</th>
                <th className="px-4 py-3">Type &amp; Region</th>
                <th className="px-4 py-3 text-right">Storage Capacity</th>
                <th className="px-4 py-3">Cold-Chain Status</th>
                {isNetworkAdmin && <th className="px-4 py-3 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {facilities.map((f) => (
                <tr key={f.id}>
                  <td className="px-4 py-3 font-semibold text-ink">
                    {f.name}{" "}
                    <span className="ml-1 font-mono text-[11px] font-normal text-muted">
                      {f.code}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-muted">
                    {formatFacilityType(f.facility_type)} · {f.region}
                  </td>
                  <td className="px-4 py-3 text-right font-mono">
                    {formatNumber(f.storage_capacity_units)} units ({f.utilization_pct}% used)
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        f.cold_chain_capable
                          ? "bg-[#5685CF]/12 text-[#2F5CA3]"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {f.cold_chain_capable ? "2–8°C Certified" : "Ambient Only"}
                    </span>
                  </td>
                  {isNetworkAdmin && (
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void handleToggleColdChain(f)}
                        className="rounded-lg border border-clinical-border px-2.5 py-1 text-xs font-semibold text-ink hover:bg-canvas"
                      >
                        Toggle Cold-Chain
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Network Admin User Management & Demo Reset */}
      {isNetworkAdmin && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-clinical-border bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-brand-600" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ink">Create RBAC User Account</h2>
            </div>
            <form onSubmit={handleCreateUser} className="space-y-3 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="font-semibold text-ink">Username</span>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-clinical-border p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-ink">Email</span>
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-clinical-border p-2"
                  />
                </label>
                <label className="block sm:col-span-2">
                  <span className="font-semibold text-ink">Full Name</span>
                  <input
                    type="text"
                    required
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-clinical-border p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-ink">Role</span>
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as UserRole)}
                    className="mt-1 w-full rounded-lg border border-clinical-border p-2"
                  >
                    <option value="network_admin">Network Administrator</option>
                    <option value="hospital_admin">Hospital Administrator</option>
                    <option value="inventory_manager">Inventory Manager</option>
                    <option value="viewer">Read-Only Viewer</option>
                  </select>
                </label>
                <label className="block">
                  <span className="font-semibold text-ink">Assigned Facility</span>
                  <select
                    disabled={newRole === "network_admin" || newRole === "viewer"}
                    value={newFacilityId}
                    onChange={(e) => setNewFacilityId(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-clinical-border p-2 disabled:bg-slate-100"
                  >
                    {facilities.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block sm:col-span-2">
                  <span className="font-semibold text-ink">Password (min 8 chars)</span>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-clinical-border p-2"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                Create new user account
              </button>
            </form>
          </section>

          <section className="space-y-4">
            <div className="overflow-hidden rounded-xl border border-clinical-border bg-white shadow-sm">
              <div className="flex items-center gap-2 border-b border-clinical-border px-5 py-3.5">
                <Users className="h-4 w-4 text-brand-600" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-ink">
                  Active User Accounts ({users.length})
                </h2>
              </div>
              <div className="max-h-60 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <tbody className="divide-y divide-slate-100">
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td className="px-4 py-2.5">
                          <p className="font-semibold text-ink">{u.full_name}</p>
                          <p className="text-[11px] text-muted">
                            {u.role_label} · {u.facility_name}
                          </p>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => void handleToggleUser(u)}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                              u.is_active
                                ? "border-[#159B70]/30 bg-[#159B70]/10 text-[#0E7252]"
                                : "border-slate-200 bg-slate-100 text-slate-600"
                            }`}
                          >
                            {u.is_active ? "Active" : "Disabled"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-clinical-border bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-ink">Protected Demo Dataset Reset</h2>
              <p className="mt-1 text-xs text-muted">
                Requires deployment <code>ADMIN_API_TOKEN</code> (disabled when unset).
              </p>
              <div className="mt-3 flex gap-2">
                <input
                  type="password"
                  value={adminToken}
                  onChange={(e) => setAdminToken(e.target.value)}
                  placeholder="Enter ADMIN_API_TOKEN"
                  aria-label="Admin API Token"
                  className="flex-1 rounded-lg border border-clinical-border px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleDemoReset()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#DC5555] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Reset Demo
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
