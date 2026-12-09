import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import App from "../App";
import { AssistantDrawer } from "../components/assistant/AssistantDrawer";
import { LoginModal } from "../components/auth/LoginModal";
import { PageIntro } from "../components/common/PageIntro";
import { RiskBadge } from "../components/common/RiskBadge";
import { ExplainableAIDrawer } from "../components/intelligence/ExplainableAIDrawer";
import { AuthProvider, useAuth } from "../context/AuthContext";
import { MedicineDirectoryPage } from "../pages/MedicineDirectoryPage";
import { SettingsPage } from "../pages/SettingsPage";
import { SimulationPage } from "../pages/SimulationPage";
import { formatCurrency, formatDays } from "../utils/formatters";

describe("Formatters, badges, and PageIntro", () => {
  it("formats currency and coverage days accurately", () => {
    expect(formatCurrency(12500)).toBe("$12,500");
    expect(formatCurrency(42.5)).toBe("$42.50");
    expect(formatDays(4.25)).toBe("4.3d");
    expect(formatDays(240)).toBe("180+ days");
  });

  it("renders accessible risk badges and plain-language page intro", () => {
    render(
      <>
        <RiskBadge level="critical" />
        <RiskBadge level="moderate" />
        <PageIntro
          title="Test Module"
          purpose="Plain purpose."
          whyItMatters="Plain rationale."
          nextStepHint="Click review."
        />
      </>
    );
    expect(screen.getByText("Critical")).toBeInTheDocument();
    expect(screen.getByText("Medium")).toBeInTheDocument();
    expect(screen.getByText("Test Module")).toBeInTheDocument();
    expect(screen.getByText(/Plain rationale\./)).toBeInTheDocument();
  });
});

describe("ExplainableAIDrawer", () => {
  it("renders drivers, calculations, and counterfactual when open", () => {
    render(
      <ExplainableAIDrawer
        open={true}
        title="Test XAI Decision"
        subtitle="Metro Central"
        explanation={{
          summary: "Transfer 40 vials to prevent stockout.",
          confidence_score: 92,
          drivers: [
            {
              factor: "Demand Surge",
              value: "+24%",
              weight_pct: 60,
              impact: "negative",
              detail: "7-day velocity exceeded baseline.",
            },
          ],
          calculations: { days_of_supply: 3.2, net_benefit: 410.5 },
          counterfactual: "Without action, facility stocks out in 3 days.",
        }}
        onClose={() => {}}
      />
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("92%")).toBeInTheDocument();
    expect(screen.getByText("Demand Surge")).toBeInTheDocument();
    expect(screen.getByText("410.5")).toBeInTheDocument();
  });
});

describe("MediSupply AI AssistantDrawer", () => {
  it("queries grounded assistant endpoint via starter chip and separates data vs predictions", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        answer: "Ceftriaxone at Sierra Foothills has 2.0 days left.",
        engine_mode: "deterministic_grounded",
        observed_data: ["Sierra Foothills holds 8 vials of Ceftriaxone."],
        calculated_predictions: ["Projected to run out in ~2.0 days."],
        proposed_actions: [{ label: "View Stockout Alerts", route: "/stockouts" }],
        context: {
          medicine_id: 3,
          medicine_name: "Ceftriaxone 1g IV Vials",
          facility_id: null,
          facility_name: null,
        },
        disclaimer: "Computed from live SQLite inventory.",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter>
        <AssistantDrawer open={true} onClose={() => {}} />
      </MemoryRouter>
    );

    const chip = screen.getByText("Which medicines are most likely to run out this week?");
    fireEvent.click(chip);

    expect(
      await screen.findByText("Ceftriaxone at Sierra Foothills has 2.0 days left.")
    ).toBeInTheDocument();
    expect(screen.getByText("Retrieved Database Facts")).toBeInTheDocument();
    expect(screen.getByText("Calculated Predictions")).toBeInTheDocument();

    vi.unstubAllGlobals();
  });
});

describe("MedicineDirectoryPage & SettingsPage", () => {
  it("renders medicine profile cards and facility settings", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/medicines")) {
        return Promise.resolve({
          ok: true,
          json: async () => [
            {
              id: 1,
              sku: "MED-AMX-02",
              name: "Amoxicillin 500mg Capsules",
              generic_name: "Amoxicillin",
              category: "Antibiotics",
              strength: "500mg",
              dosage_form: "Oral Capsules",
              manufacturer: "NovaGen",
              description: "Broad-spectrum antibiotic.",
              unit_of_measure: "capsules",
              unit_cost: 0.85,
              criticality: "high",
              requires_cold_chain: false,
              default_lead_time_days: 5,
              min_transfer_shelf_life_days: 7,
              default_supplier: "Pacific Pharma",
              network_usable_units: 4500,
            },
          ],
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => [
          {
            id: 1,
            code: "FAC-HUB-01",
            name: "Metro Central Medical Center",
            facility_type: "hub_hospital",
            region: "Central Metro",
            latitude: 37.7,
            longitude: -122.4,
            storage_capacity_units: 50000,
            cold_chain_capable: true,
            active_units: 12000,
            utilization_pct: 24,
            inventory_value: 95000,
            avg_days_of_supply: 22,
            risk_counts: { critical: 0, high: 0, moderate: 1, healthy: 11 },
          },
        ],
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter>
        <AuthProvider>
          <MedicineDirectoryPage refreshKey={0} />
          <SettingsPage
            refreshKey={0}
            onNotify={() => {}}
            onDataChanged={() => {}}
          />
        </AuthProvider>
      </MemoryRouter>
    );

    expect(
      await screen.findByText("Amoxicillin 500mg Capsules")
    ).toBeInTheDocument();
    expect(screen.getByText("View medicine details")).toBeInTheDocument();
    expect(
      await screen.findByText("Metro Central Medical Center")
    ).toBeInTheDocument();

    vi.unstubAllGlobals();
  });
});

describe("App navigation shell", () => {
  it("renders all 12 modules in sidebar, global controls, and dashboard", async () => {
    window.localStorage.setItem("medisupply_guide_seen_v1", "1");

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/health")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            status: "ok",
            service: "MediSupply AI",
            version: "1.0.0",
            persistence_mode: "sqlite-ephemeral-demo",
            external_llm_enabled: false,
          }),
        });
      }
      if (url.includes("/alerts")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            total_count: 5,
            unread_count: 3,
            critical_unread_count: 2,
            alerts: [],
          }),
        });
      }
      if (url.includes("/facilities")) {
        return Promise.resolve({ ok: true, json: async () => [] });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          kpis: {
            total_facilities: 6,
            total_medicines_tracked: 12,
            total_active_units: 12000,
            total_usable_units: 11800,
            total_inventory_value: 240000,
            critical_stockouts: 3,
            high_stockouts: 4,
            moderate_stockouts: 5,
            healthy_lines: 40,
            expiring_30d_value_at_risk: 8500,
            expiring_30d_waste_units: 220,
            expired_units_on_hand: 18,
            recommended_transfers: 5,
            potential_redistribution_savings: 6400,
            rescuable_expiring_units: 190,
            recommended_pos: 4,
            active_transfers: 1,
            open_pos: 1,
            network_health_score: 78,
          },
          risk_distribution: [
            { tier: "Critical", count: 3, color: "#DC5555" },
            { tier: "High", count: 4, color: "#E6A23C" },
            { tier: "Medium", count: 5, color: "#5685CF" },
            { tier: "Low Risk", count: 40, color: "#159B70" },
          ],
          category_distribution: [],
          facility_matrix: [],
          trend_series: [],
          todays_recommended_actions: [
            {
              id: "act-1",
              priority_score: 96,
              severity: "critical",
              action_type: "Redistribute Surplus Medicine",
              title: "Move 40 vials of Ceftriaxone to Sierra Foothills",
              why_it_matters: "Prevents critical stockout in 2 days.",
              route: "/redistribution",
              cta_label: "Preview transfer",
            },
          ],
          top_stockout_alerts: [],
          top_redistribution_opportunities: [],
        }),
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    expect(screen.getAllByText("MediSupply AI").length).toBeGreaterThanOrEqual(1);
    expect(
      await screen.findByText("Good morning! Here's your medicine supply overview.")
    ).toBeInTheDocument();
    expect(screen.getByText("User & Facility Settings")).toBeInTheDocument();
    expect(screen.getByText("Medicine Profiles")).toBeInTheDocument();
    expect(screen.getByText("78/100")).toBeInTheDocument();
    expect(screen.getByText("What needs attention right now?")).toBeInTheDocument();
    expect(screen.getByText("Recommended next steps")).toBeInTheDocument();
    expect(
      screen.getByText("Move 40 vials of Ceftriaxone to Sierra Foothills")
    ).toBeInTheDocument();
    expect(screen.getByText("Skip to main content")).toHaveAttribute(
      "href",
      "#main-content"
    );

    vi.unstubAllGlobals();
  });
});

describe("LoginModal & What-If Simulator workflows", () => {
  it("autofills demo role preset and signs in cleanly", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: "tok-123",
        user: {
          id: 1,
          username: "admin",
          email: "admin@medisupply.demo",
          full_name: "Dr. Elena Vance",
          role: "network_admin",
          role_label: "Network Administrator",
          facility_id: null,
          facility_name: null,
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    function Trigger() {
      const { openLoginModal, user } = useAuth();
      return (
        <>
          <button type="button" onClick={openLoginModal}>
            Open Login
          </button>
          {user && <span>Signed in user: {user.username}</span>}
        </>
      );
    }

    render(
      <AuthProvider>
        <Trigger />
        <LoginModal />
      </AuthProvider>
    );

    fireEvent.click(screen.getByText("Open Login"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Network Administrator"));
    fireEvent.click(screen.getByRole("button", { name: /^Sign In$/i }));

    expect(await screen.findByText("Signed in user: admin")).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("renders What-If Simulation results and updates on preset click", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/simulation/run")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            parameters: {
              demand_multiplier: 1.75,
              lead_time_delta_days: 2,
              disrupted_facility_id: null,
              stock_reduction_pct: 0,
              category: null,
              medicine_id: null,
              horizon_days: 30,
              enable_redistribution: true,
            },
            baseline: {
              critical_stockouts: 16,
              high_stockouts: 0,
              total_usable_stock: 57000,
              daily_network_demand: 1726,
              expiry_waste_value: 8000,
              emergency_procurement_cost: 39000,
            },
            simulated: {
              critical_stockouts: 5,
              high_stockouts: 4,
              total_usable_stock: 57000,
              daily_network_demand: 3021,
              expiry_waste_value: 5200,
              emergency_procurement_cost: 28252,
              projected_horizon_deficit_units: 33218,
            },
            trajectory: [],
            facility_impacts: [],
            top_impacted_items: [],
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<SimulationPage refreshKey={0} />);

    expect(await screen.findByText("3,021/d")).toBeInTheDocument();
    expect(screen.getByText("33,218 units")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Test Flu Surge (+75%)"));
    const surgeLabels = await screen.findAllByText(/1\.75x/);
    expect(surgeLabels.length).toBeGreaterThan(0);

    vi.unstubAllGlobals();
  });
});
