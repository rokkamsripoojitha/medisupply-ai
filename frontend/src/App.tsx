import { useCallback, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Bot } from "lucide-react";
import { api } from "./api/client";
import { AuthProvider } from "./context/AuthContext";
import type { FacilitySummary } from "./types";
import { AppShell } from "./components/layout/AppShell";
import { LoginModal } from "./components/auth/LoginModal";
import { AssistantDrawer } from "./components/assistant/AssistantDrawer";
import { OnboardingGuideModal } from "./components/common/OnboardingGuideModal";
import {
  NotificationBanner,
  type ToastNotice,
} from "./components/common/NotificationBanner";
import { DashboardPage } from "./pages/DashboardPage";
import { InventoryPage } from "./pages/InventoryPage";
import { StockoutPage } from "./pages/StockoutPage";
import { ExpiryPage } from "./pages/ExpiryPage";
import { RedistributionPage } from "./pages/RedistributionPage";
import { ProcurementPage } from "./pages/ProcurementPage";
import { SimulationPage } from "./pages/SimulationPage";
import { MedicineDirectoryPage } from "./pages/MedicineDirectoryPage";
import { MedicineProfilePage } from "./pages/MedicineProfilePage";
import { NetworkComparisonPage } from "./pages/NetworkComparisonPage";
import { AlertsAndAuditPage } from "./pages/AlertsAndAuditPage";
import { AssistantPage } from "./pages/AssistantPage";
import { SettingsPage } from "./pages/SettingsPage";

const GUIDE_SEEN_KEY = "medisupply_guide_seen_v1";

function AppContent() {
  const [refreshKey, setRefreshKey] = useState(0);
  const [apiHealthy, setApiHealthy] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const [facilities, setFacilities] = useState<FacilitySummary[]>([]);
  const [globalFacilityId, setGlobalFacilityId] = useState<number | "">("");
  const [notices, setNotices] = useState<ToastNotice[]>([]);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(() => {
    try {
      return !window.localStorage.getItem(GUIDE_SEEN_KEY);
    } catch {
      return false;
    }
  });

  const checkHealthAndAlerts = useCallback(async () => {
    try {
      await api.health();
      setApiHealthy(true);
      const [alertSummary, facs] = await Promise.all([
        api.alerts({ unread_only: true }),
        api.facilities(),
      ]);
      setUnreadAlerts(alertSummary.unread_count);
      setFacilities(facs);
    } catch {
      setApiHealthy(false);
    }
  }, []);

  useEffect(() => {
    void checkHealthAndAlerts();
  }, [checkHealthAndAlerts, refreshKey]);

  const notify = useCallback((type: "success" | "error", message: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setNotices((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setNotices((prev) => prev.filter((n) => n.id !== id));
    }, 5000);
  }, []);

  const triggerRefresh = useCallback(() => {
    setRefreshing(true);
    setRefreshKey((k) => k + 1);
    void checkHealthAndAlerts().finally(() => {
      setTimeout(() => setRefreshing(false), 300);
    });
  }, [checkHealthAndAlerts]);

  const handleDataChanged = useCallback(() => {
    setRefreshKey((k) => k + 1);
  }, []);

  const closeGuide = () => {
    setGuideOpen(false);
    try {
      window.localStorage.setItem(GUIDE_SEEN_KEY, "1");
    } catch {
      // ignore storage failure
    }
  };

  return (
    <>
      <AppShell
        facilities={facilities}
        globalFacilityId={globalFacilityId}
        onGlobalFacilityChange={setGlobalFacilityId}
        apiHealthy={apiHealthy}
        unreadAlerts={unreadAlerts}
        onRefresh={triggerRefresh}
        refreshing={refreshing}
        onOpenAssistant={() => setAssistantOpen(true)}
        onOpenGuide={() => setGuideOpen(true)}
      >
        <Routes>
          <Route
            path="/"
            element={
              <DashboardPage
                refreshKey={refreshKey}
                globalFacilityId={globalFacilityId}
              />
            }
          />
          <Route
            path="/inventory"
            element={
              <InventoryPage
                refreshKey={refreshKey}
                onNotify={notify}
                onDataChanged={handleDataChanged}
              />
            }
          />
          <Route
            path="/medicines"
            element={<MedicineDirectoryPage refreshKey={refreshKey} />}
          />
          <Route
            path="/medicines/:id"
            element={<MedicineProfilePage refreshKey={refreshKey} />}
          />
          <Route path="/stockouts" element={<StockoutPage refreshKey={refreshKey} />} />
          <Route
            path="/expiry"
            element={
              <ExpiryPage
                refreshKey={refreshKey}
                onNotify={notify}
                onDataChanged={handleDataChanged}
              />
            }
          />
          <Route
            path="/redistribution"
            element={
              <RedistributionPage
                refreshKey={refreshKey}
                onNotify={notify}
                onDataChanged={handleDataChanged}
              />
            }
          />
          <Route
            path="/procurement"
            element={
              <ProcurementPage
                refreshKey={refreshKey}
                onNotify={notify}
                onDataChanged={handleDataChanged}
              />
            }
          />
          <Route path="/simulation" element={<SimulationPage refreshKey={refreshKey} />} />
          <Route path="/network" element={<NetworkComparisonPage refreshKey={refreshKey} />} />
          <Route
            path="/alerts"
            element={
              <AlertsAndAuditPage
                refreshKey={refreshKey}
                onNotify={notify}
                onDataChanged={handleDataChanged}
              />
            }
          />
          <Route path="/assistant" element={<AssistantPage />} />
          <Route
            path="/settings"
            element={
              <SettingsPage
                refreshKey={refreshKey}
                onNotify={notify}
                onDataChanged={handleDataChanged}
              />
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>

      <button
        type="button"
        onClick={() => setAssistantOpen(true)}
        aria-label="Open MediSupply AI Assistant"
        className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full bg-midnight px-4 py-3 text-xs font-semibold text-white shadow-lg transition-transform hover:scale-105 hover:bg-brand-700"
      >
        <Bot className="h-4 w-4 text-brand-500" aria-hidden="true" />
        <span className="hidden sm:inline">MediSupply AI Assistant</span>
      </button>

      <AssistantDrawer
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
      />
      <OnboardingGuideModal open={guideOpen} onClose={closeGuide} />
      <LoginModal onSuccess={(msg) => notify("success", msg)} />
      <NotificationBanner
        notices={notices}
        onDismiss={(id) => setNotices((prev) => prev.filter((n) => n.id !== id))}
      />
    </>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
