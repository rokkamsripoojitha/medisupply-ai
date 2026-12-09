import { useState, type FormEvent, type ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  Bell,
  Bot,
  Building2,
  ChevronRight,
  Clock,
  FlaskConical,
  HelpCircle,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Pill,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  UserCheck,
  X,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import type { FacilitySummary } from "../../types";

interface AppShellProps {
  children: ReactNode;
  facilities: FacilitySummary[];
  globalFacilityId: number | "";
  onGlobalFacilityChange: (id: number | "") => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  apiHealthy: boolean;
  unreadAlerts: number;
  onOpenAssistant: () => void;
  onOpenGuide: () => void;
}

const NAV_GROUPS = [
  {
    heading: "Overview",
    items: [
      {
        to: "/",
        label: "Executive Dashboard",
        tip: "Daily supply summary, urgent alerts, and recommended next actions",
        icon: LayoutDashboard,
      },
    ],
  },
  {
    heading: "Inventory & Network",
    items: [
      {
        to: "/inventory",
        label: "Facility Inventory",
        tip: "View batches, add medicines, record dispensing, and import spreadsheets",
        icon: Package,
      },
      {
        to: "/medicines",
        label: "Medicine Profiles",
        tip: "Detailed 360-degree view for each medicine across hospitals",
        icon: Pill,
      },
      {
        to: "/network",
        label: "Network & Facilities",
        tip: "Search stock across all 6 hospitals and compare readiness",
        icon: Building2,
      },
    ],
  },
  {
    heading: "Supply Intelligence",
    items: [
      {
        to: "/stockouts",
        label: "Stockout Intelligence",
        tip: "See medicines that may run out soon before delivery arrives",
        icon: AlertTriangle,
      },
      {
        to: "/expiry",
        label: "Expiry Intelligence",
        tip: "Track batches nearing expiry and rescue surplus stock",
        icon: Clock,
      },
      {
        to: "/redistribution",
        label: "Smart Redistribution",
        tip: "Move extra medicines safely to facilities running low",
        icon: ArrowLeftRight,
      },
      {
        to: "/procurement",
        label: "Procurement Planner",
        tip: "Plan which medicines to purchase and track open orders",
        icon: ShoppingCart,
      },
    ],
  },
  {
    heading: "Simulation & System",
    items: [
      {
        to: "/simulation",
        label: "What-If Simulator",
        tip: "Safely test how demand surges or delays affect supply",
        icon: FlaskConical,
      },
      {
        to: "/alerts",
        label: "Alerts & Audit Log",
        tip: "Review urgent notifications and track who changed inventory",
        icon: Bell,
      },
      {
        to: "/assistant",
        label: "AI Assistant",
        tip: "Ask supply-chain questions in plain English",
        icon: Bot,
      },
      {
        to: "/settings",
        label: "User & Facility Settings",
        tip: "Manage permissions, cold-chain settings, and demo data",
        icon: Settings,
      },
    ],
  },
];

const ROUTE_TITLES: Record<string, string> = {
  "/": "Executive Dashboard",
  "/inventory": "Facility Inventory",
  "/stockouts": "Stockout Intelligence",
  "/expiry": "Expiry Intelligence",
  "/redistribution": "Smart Redistribution",
  "/procurement": "Procurement Planner",
  "/simulation": "What-If Simulator",
  "/network": "Network & Facilities",
  "/medicines": "Medicine Profiles",
  "/alerts": "Alerts & Audit Log",
  "/assistant": "AI Assistant",
  "/settings": "User & Facility Settings",
};

export function AppShell({
  children,
  facilities,
  globalFacilityId,
  onGlobalFacilityChange,
  onRefresh,
  refreshing = false,
  apiHealthy,
  unreadAlerts,
  onOpenAssistant,
  onOpenGuide,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [globalSearch, setGlobalSearch] = useState("");
  const { user, openLoginModal, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const currentBreadcrumb = location.pathname.startsWith("/medicines/")
    ? "Medicine Intelligence Profile"
    : ROUTE_TITLES[location.pathname] ?? "Workspace";

  const handleGlobalSearch = (e: FormEvent) => {
    e.preventDefault();
    const q = globalSearch.trim();
    navigate(q ? `/network?query=${encodeURIComponent(q)}` : "/network");
  };

  const renderNav = (isCollapsed: boolean) => (
    <div className="flex h-full flex-col bg-midnight text-slate-100">
      {/* Brand Header */}
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-4">
        <NavLink to="/" className="flex items-center gap-3 overflow-hidden">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
            <Activity className="h-5 w-5" aria-hidden="true" />
          </div>
          {!isCollapsed && (
            <div className="min-w-0">
              <p className="truncate text-sm font-bold tracking-tight text-white">
                MediSupply AI
              </p>
              <p className="truncate text-[11px] text-slate-300">
                Hospital Supply Platform
              </p>
            </div>
          )}
        </NavLink>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation menu"
          className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white lg:hidden"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Grouped Navigation */}
      <nav
        aria-label="Primary navigation"
        className="flex-1 space-y-4 overflow-y-auto px-3 py-4"
      >
        {NAV_GROUPS.map((group) => (
          <div key={group.heading}>
            {!isCollapsed && (
              <p className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {group.heading}
              </p>
            )}
            <div className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === "/"}
                    title={item.tip}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition-colors ${
                        isActive
                          ? "bg-brand-600 text-white shadow-sm"
                          : "text-slate-300 hover:bg-white/10 hover:text-white"
                      }`
                    }
                  >
                    <span className="flex items-center gap-3 overflow-hidden">
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {!isCollapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {!isCollapsed && item.to === "/alerts" && unreadAlerts > 0 && (
                      <span className="rounded-full bg-[#DC5555] px-2 py-0.5 text-[10px] font-bold text-white">
                        {unreadAlerts}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Sidebar Footer: Collapse + Live Status + Demo Note */}
      <div className="space-y-2.5 border-t border-white/10 p-3">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="hidden w-full items-center justify-center gap-2 rounded-xl border border-white/15 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 lg:flex"
        >
          {isCollapsed ? (
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          ) : (
            <>
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              <span>Collapse Menu</span>
            </>
          )}
        </button>

        {!isCollapsed && (
          <div className="rounded-xl bg-white/5 p-3 text-xs text-slate-300">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-white">
                <ShieldCheck className="h-3.5 w-3.5 text-brand-500" aria-hidden="true" />
                Demo Data Mode
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  apiHealthy
                    ? "bg-[#159B70]/20 text-emerald-300"
                    : "bg-[#DC5555]/25 text-red-200"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    apiHealthy ? "bg-[#159B70]" : "bg-[#DC5555]"
                  }`}
                />
                {apiHealthy ? "Online" : "Offline"}
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
              Simulated hospital data only. Zero real patient records.
            </p>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full bg-canvas text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-brand-600 focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>
      {/* Desktop Sticky Sidebar (~252px expanded) */}
      <aside
        className={`hidden shrink-0 transition-all duration-200 lg:sticky lg:top-0 lg:block lg:h-screen ${
          collapsed ? "w-[72px]" : "w-[252px]"
        }`}
      >
        {renderNav(collapsed)}
      </aside>

      {/* Tablet / Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-midnight/60 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-[260px] shadow-2xl">
            {renderNav(false)}
          </aside>
        </div>
      )}

      {/* Main Content Area — Full Remaining Desktop Width */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-clinical-border bg-white/95 px-4 py-3 backdrop-blur sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-2.5 xl:flex-nowrap">
            {/* Left: Menu trigger + Breadcrumb + Facility Filter */}
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                className="shrink-0 rounded-lg border border-clinical-border p-2 text-ink hover:bg-canvas lg:hidden"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </button>

              <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs">
                <NavLink to="/" className="shrink-0 font-medium text-muted hover:text-brand-600">
                  MediSupply AI
                </NavLink>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                <span className="truncate font-semibold text-ink">{currentBreadcrumb}</span>
              </nav>

              <select
                value={globalFacilityId}
                onChange={(e) =>
                  onGlobalFacilityChange(e.target.value ? Number(e.target.value) : "")
                }
                aria-label="Filter dashboard by facility"
                className="hidden max-w-[190px] truncate rounded-lg border border-clinical-border bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-brand-500 focus:bg-white sm:block"
              >
                <option value="">All 6 Network Facilities</option>
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Right: Search + Alerts + Help + AI + Account */}
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <form onSubmit={handleGlobalSearch} className="relative hidden md:block">
                <Search
                  className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder="Find medicine across hospitals..."
                  aria-label="Global medicine search"
                  className="w-44 rounded-lg border border-clinical-border bg-canvas py-1.5 pl-8 pr-2.5 text-xs text-ink placeholder:text-muted focus:border-brand-600 focus:bg-white focus:outline-none 2xl:w-60"
                />
              </form>

              <button
                type="button"
                onClick={onOpenGuide}
                aria-label="Open quick guide"
                className="inline-flex items-center gap-1.5 rounded-lg border border-clinical-border bg-white px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"
              >
                <HelpCircle className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                <span className="hidden sm:inline">Quick Guide</span>
              </button>

              <button
                type="button"
                onClick={() => navigate("/alerts")}
                aria-label={`Open Alert Centre (${unreadAlerts} unread)`}
                className="relative inline-flex items-center gap-1.5 rounded-lg border border-clinical-border bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"
              >
                <Bell className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                {unreadAlerts > 0 && (
                  <span className="rounded-full bg-[#DC5555] px-1.5 py-0.2 text-[10px] font-bold text-white">
                    {unreadAlerts}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={onOpenAssistant}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-brand-700"
              >
                <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ask AI</span>
              </button>

              {onRefresh && (
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={refreshing}
                  title="Refresh live data"
                  aria-label="Refresh supply data"
                  className="inline-flex items-center justify-center rounded-lg border border-clinical-border bg-white p-2 text-ink hover:bg-canvas disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                </button>
              )}

              {user ? (
                <div className="inline-flex items-center gap-2 rounded-lg border border-brand-600/30 bg-brand-50 px-3 py-1 text-xs">
                  <UserCheck className="h-3.5 w-3.5 text-brand-700" aria-hidden="true" />
                  <div className="hidden text-left leading-tight md:block">
                    <p className="font-semibold text-ink">{user.role_label}</p>
                    <p className="text-[10px] text-muted">
                      {user.facility_name ?? "All Facilities"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={logout}
                    aria-label="Sign out"
                    className="rounded p-1 text-muted hover:bg-white hover:text-ink"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={openLoginModal}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-midnight px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign In
                </button>
              )}
            </div>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="w-full flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
