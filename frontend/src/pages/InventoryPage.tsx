import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  Archive,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  History,
  MinusCircle,
  PackagePlus,
  Pill,
  Search,
  Snowflake,
  Trash2,
  Upload,
  Wrench,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type {
  CsvImportPreviewResponse,
  FacilitySummary,
  InventoryBatchItem,
  MedicineItem,
  MovementItem,
  PaginatedInventoryResponse,
} from "../types";
import { formatCurrency, formatNumber } from "../utils/formatters";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { PageIntro } from "../components/common/PageIntro";
import { RiskBadge, StatusBadge } from "../components/common/RiskBadge";
import { EmptyState, ErrorState, LoadingState } from "../components/common/StateViews";

interface InventoryPageProps {
  refreshKey: number;
  onNotify: (type: "success" | "error", message: string) => void;
  onDataChanged: () => void;
}

const SAMPLE_CSV = `facility_code,medicine_sku,lot_number,quantity,manufacturing_date,expiry_date,supplier_name
FAC-HUB-01,MED-AMX-02,LOT-DEMO-901,250,2026-06-01,2027-08-15,Pacific Pharma Logistics`;

export function InventoryPage({
  refreshKey,
  onNotify,
  onDataChanged,
}: InventoryPageProps) {
  const { user, openLoginModal, canMutateFacility, canManageCatalog, isNetworkAdmin } =
    useAuth();

  const [facilities, setFacilities] = useState<FacilitySummary[]>([]);
  const [medicines, setMedicines] = useState<MedicineItem[]>([]);
  const [invPage, setInvPage] = useState<PaginatedInventoryResponse>({
    items: [],
    total: 0,
    page: 1,
    page_size: 15,
    total_pages: 1,
  });
  const [movements, setMovements] = useState<MovementItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters, sorting & pagination
  const [selectedFacility, setSelectedFacility] = useState<number | "">("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [expiryStatus, setExpiryStatus] = useState("");
  const [stockStatus, setStockStatus] = useState("");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("expiry_date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [activeTab, setActiveTab] = useState<"batches" | "catalog" | "ledger">("batches");

  // Modals
  const [showReceiveModal, setShowReceiveModal] = useState(false);
  const [showDispenseModal, setShowDispenseModal] = useState(false);
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [showMedicineModal, setShowMedicineModal] = useState(false);
  const [editingMedicine, setEditingMedicine] = useState<MedicineItem | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<InventoryBatchItem | null>(null);
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  }>({
    open: false,
    title: "",
    description: "",
    confirmLabel: "Confirm",
    onConfirm: async () => {},
  });

  // Receive batch form
  const [rxFacilityId, setRxFacilityId] = useState(1);
  const [rxMedicineId, setRxMedicineId] = useState(1);
  const [rxLot, setRxLot] = useState("LOT-NEW-2026");
  const [rxQty, setRxQty] = useState(100);
  const [rxMfgDate, setRxMfgDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [rxExpiry, setRxExpiry] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 180);
    return d.toISOString().slice(0, 10);
  });
  const [rxSupplier, setRxSupplier] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Dispense form
  const [dispFacilityId, setDispFacilityId] = useState(1);
  const [dispMedicineId, setDispMedicineId] = useState(1);
  const [dispQty, setDispQty] = useState(10);

  // Batch & Policy adjustment form
  const [adjAction, setAdjAction] = useState<
    "adjust_quantity" | "quarantine" | "reactivate" | "write_off_expired"
  >("adjust_quantity");
  const [adjQty, setAdjQty] = useState(0);
  const [adjLot, setAdjLot] = useState("");
  const [adjExpiry, setAdjExpiry] = useState("");
  const [adjSupplier, setAdjSupplier] = useState("");
  const [adjNotes, setAdjNotes] = useState("Cycle count verification");
  const [polDemand, setPolDemand] = useState(5);
  const [polLead, setPolLead] = useState(5);
  const [polSafetyDays, setPolSafetyDays] = useState(5);
  const [polMinUnits, setPolMinUnits] = useState(20);

  // Medicine CRUD form
  const [medSku, setMedSku] = useState("");
  const [medName, setMedName] = useState("");
  const [medGeneric, setMedGeneric] = useState("");
  const [medCategory, setMedCategory] = useState("Antibiotics");
  const [medStrength, setMedStrength] = useState("500mg");
  const [medForm, setMedForm] = useState("Tablet");
  const [medManufacturer, setMedManufacturer] = useState("NovaGen Pharmaceuticals");
  const [medDescription, setMedDescription] = useState("");
  const [medStorageReq, setMedStorageReq] = useState("Controlled room temperature (15-25C)");
  const [medUnit, setMedUnit] = useState("tablets");
  const [medCost, setMedCost] = useState(1.5);
  const [medCriticality, setMedCriticality] = useState<"critical" | "high" | "standard">("high");
  const [medColdChain, setMedColdChain] = useState(false);
  const [medLeadTime, setMedLeadTime] = useState(5);
  const [medShelfLife, setMedShelfLife] = useState(14);
  const [medSupplier, setMedSupplier] = useState("Pacific Pharma Logistics");

  // CSV Import state
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [csvPreview, setCsvPreview] = useState<CsvImportPreviewResponse | null>(null);

  const requireSignedIn = (facilityId?: number | null): boolean => {
    if (!user) {
      openLoginModal();
      return false;
    }
    if (!canMutateFacility(facilityId)) {
      onNotify(
        "error",
        "Access denied: your account is restricted to a different facility or is read-only."
      );
      return false;
    }
    return true;
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [facs, meds, inv, mvs] = await Promise.all([
        api.facilities(),
        api.medicines({ include_archived: false }),
        api.inventory({
          facility_id: selectedFacility === "" ? undefined : selectedFacility,
          category: selectedCategory || undefined,
          expiry_status: expiryStatus || undefined,
          stock_status: stockStatus || undefined,
          search: search.trim() || undefined,
          sort_by: sortBy,
          sort_dir: sortDir,
          page,
          page_size: 15,
        }),
        api.movements({
          facility_id: selectedFacility === "" ? undefined : selectedFacility,
          limit: 60,
        }),
      ]);
      setFacilities(facs);
      setMedicines(meds);
      setInvPage(inv);
      setMovements(mvs);
      if (facs.length > 0 && !facs.some((f) => f.id === rxFacilityId)) {
        const preferred = user?.facility_id ?? facs[0].id;
        setRxFacilityId(preferred);
        setDispFacilityId(preferred);
      }
      if (meds.length > 0 && !meds.some((m) => m.id === rxMedicineId)) {
        setRxMedicineId(meds[0].id);
        setDispMedicineId(meds[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load inventory.");
    } finally {
      setLoading(false);
    }
  }, [
    selectedFacility,
    selectedCategory,
    expiryStatus,
    stockStatus,
    search,
    sortBy,
    sortDir,
    page,
    rxFacilityId,
    rxMedicineId,
    user?.facility_id,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshKey]);

  const categories = Array.from(new Set(medicines.map((m) => m.category))).sort();

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(col);
      setSortDir("asc");
    }
    setPage(1);
  };

  const openNewMedicineModal = () => {
    if (!user) {
      openLoginModal();
      return;
    }
    if (!canManageCatalog) {
      onNotify("error", "Only Network or Hospital Administrators can add medicines.");
      return;
    }
    setEditingMedicine(null);
    setMedSku("");
    setMedName("");
    setMedGeneric("");
    setMedCategory("Antibiotics");
    setMedStrength("500mg");
    setMedForm("Tablet");
    setMedManufacturer("NovaGen Pharmaceuticals");
    setMedDescription("");
    setMedStorageReq("Controlled room temperature (15-25C)");
    setMedUnit("tablets");
    setMedCost(1.5);
    setMedCriticality("high");
    setMedColdChain(false);
    setMedLeadTime(5);
    setMedShelfLife(14);
    setMedSupplier("Pacific Pharma Logistics");
    setShowMedicineModal(true);
  };

  const openEditMedicineModal = (m: MedicineItem) => {
    if (!user) {
      openLoginModal();
      return;
    }
    if (!canManageCatalog) {
      onNotify("error", "Only Network or Hospital Administrators can edit medicines.");
      return;
    }
    setEditingMedicine(m);
    setMedSku(m.sku);
    setMedName(m.name);
    setMedGeneric(m.generic_name);
    setMedCategory(m.category);
    setMedStrength(m.strength);
    setMedForm(m.dosage_form);
    setMedManufacturer(m.manufacturer);
    setMedDescription(m.description ?? "");
    setMedStorageReq(m.storage_requirements ?? "Controlled room temperature (15-25C)");
    setMedUnit(m.unit_of_measure);
    setMedCost(m.unit_cost);
    setMedCriticality(m.criticality);
    setMedColdChain(m.requires_cold_chain);
    setMedLeadTime(m.default_lead_time_days);
    setMedShelfLife(m.min_transfer_shelf_life_days);
    setMedSupplier(m.default_supplier);
    setShowMedicineModal(true);
  };

  const handleSaveMedicine = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingMedicine) {
        await api.updateMedicine(editingMedicine.id, {
          name: medName,
          generic_name: medGeneric,
          category: medCategory,
          strength: medStrength,
          dosage_form: medForm,
          manufacturer: medManufacturer,
          description: medDescription,
          storage_requirements: medStorageReq,
          unit_of_measure: medUnit,
          unit_cost: medCost,
          criticality: medCriticality,
          requires_cold_chain: medColdChain,
          default_lead_time_days: medLeadTime,
          min_transfer_shelf_life_days: medShelfLife,
          default_supplier: medSupplier,
        });
        onNotify("success", `Updated medicine ${medName}.`);
      } else {
        await api.createMedicine({
          sku: medSku,
          name: medName,
          generic_name: medGeneric,
          category: medCategory,
          strength: medStrength,
          dosage_form: medForm,
          manufacturer: medManufacturer,
          description: medDescription,
          storage_requirements: medStorageReq,
          unit_of_measure: medUnit,
          unit_cost: medCost,
          criticality: medCriticality,
          requires_cold_chain: medColdChain,
          default_lead_time_days: medLeadTime,
          min_transfer_shelf_life_days: medShelfLife,
          default_supplier: medSupplier,
        });
        onNotify("success", `Added new medicine ${medName} (${medSku.toUpperCase()}).`);
      }
      setShowMedicineModal(false);
      onDataChanged();
      void loadData();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Failed to save medicine.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteOrArchiveMedicine = (m: MedicineItem) => {
    if (!user) {
      openLoginModal();
      return;
    }
    if (!isNetworkAdmin) {
      onNotify("error", "Only Network Administrators can archive or delete catalog medicines.");
      return;
    }
    setConfirmState({
      open: true,
      title: `Remove or Archive ${m.name}?`,
      description:
        "If this medicine has transfer or purchase history, MediSupply AI will safely archive it to preserve compliance records. Unreferenced medicines will be permanently deleted.",
      confirmLabel: "Archive / Remove",
      onConfirm: async () => {
        try {
          const res = await api.deleteMedicine(m.id, true);
          onNotify("success", `${m.name} ${res.status}.`);
          setConfirmState((s) => ({ ...s, open: false }));
          onDataChanged();
          void loadData();
        } catch (err) {
          onNotify("error", err instanceof Error ? err.message : "Operation failed.");
        }
      },
    });
  };

  const handleReceive = async (e: FormEvent) => {
    e.preventDefault();
    if (!requireSignedIn(rxFacilityId)) return;
    setSubmitting(true);
    try {
      await api.createBatch({
        facility_id: rxFacilityId,
        medicine_id: rxMedicineId,
        lot_number: rxLot,
        quantity: rxQty,
        manufacturing_date: rxMfgDate || null,
        expiry_date: rxExpiry,
        supplier_name: rxSupplier,
        notes: "Manual pharmacy batch receipt",
      });
      onNotify("success", `Batch ${rxLot} received (${rxQty} units).`);
      setShowReceiveModal(false);
      onDataChanged();
      void loadData();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Batch receipt failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDispense = async (e: FormEvent) => {
    e.preventDefault();
    if (!requireSignedIn(dispFacilityId)) return;
    setSubmitting(true);
    try {
      const res = await api.dispenseFefo({
        facility_id: dispFacilityId,
        medicine_id: dispMedicineId,
        quantity: dispQty,
      });
      onNotify(
        "success",
        `Dispensed ${res.dispensed_quantity} units via FEFO across ${res.batches_affected} batch(es).`
      );
      setShowDispenseModal(false);
      onDataChanged();
      void loadData();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Dispense failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdjust = async (e: FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    if (!requireSignedIn(adjustTarget.facility_id)) return;
    setSubmitting(true);
    try {
      await api.adjustBatch(adjustTarget.id, {
        action: adjAction,
        new_quantity: adjAction === "adjust_quantity" ? adjQty : undefined,
        lot_number: adjAction === "adjust_quantity" ? adjLot : undefined,
        expiry_date: adjAction === "adjust_quantity" ? adjExpiry : undefined,
        supplier_name: adjAction === "adjust_quantity" ? adjSupplier : undefined,
        notes: adjNotes,
      });
      await api.updatePolicy(adjustTarget.facility_id, adjustTarget.medicine_id, {
        baseline_daily_demand: polDemand,
        lead_time_days: polLead,
        safety_stock_days: polSafetyDays,
        minimum_stock_units: polMinUnits,
      });
      onNotify("success", `Batch ${adjustTarget.lot_number} & stocking policy updated.`);
      setAdjustTarget(null);
      onDataChanged();
      void loadData();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Batch update failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteBatch = (b: InventoryBatchItem) => {
    if (!requireSignedIn(b.facility_id)) return;
    setConfirmState({
      open: true,
      title: `Delete Batch ${b.lot_number}?`,
      description:
        "Batches referenced by transfer orders cannot be deleted to preserve audit integrity. Unreferenced batches will be permanently removed.",
      confirmLabel: "Delete Batch",
      onConfirm: async () => {
        try {
          await api.deleteBatch(b.id);
          onNotify("success", `Batch ${b.lot_number} deleted.`);
          setConfirmState((s) => ({ ...s, open: false }));
          onDataChanged();
          void loadData();
        } catch (err) {
          onNotify("error", err instanceof Error ? err.message : "Cannot delete batch.");
          setConfirmState((s) => ({ ...s, open: false }));
        }
      },
    });
  };

  const handlePreviewCsv = async () => {
    if (!requireSignedIn(user?.facility_id)) return;
    setSubmitting(true);
    try {
      const res = await api.previewCsvImport(csvText);
      setCsvPreview(res);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "CSV validation failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCommitCsv = async () => {
    setSubmitting(true);
    try {
      const res = await api.commitCsvImport(csvText);
      onNotify("success", `Imported ${res.imported_count} validated batch(es) into inventory.`);
      setShowCsvModal(false);
      setCsvPreview(null);
      onDataChanged();
      void loadData();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "CSV import failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageIntro
        title="Facility Inventory &amp; Medicine Catalog"
        purpose="View every medicine batch across hospitals, add new medicines, log incoming deliveries, record daily patient dispensing, or import spreadsheets."
        whyItMatters="Every shortage alert, expiry warning, and transfer suggestion relies on having accurate batch counts and expiry dates here."
        nextStepHint="Filter by hospital below, click any medicine name for its 360-degree profile, or use the buttons on the right to add stock."
        actions={
          <>
            <a
              href={api.exportInventoryUrl({
                facility_id: selectedFacility === "" ? undefined : selectedFacility,
                category: selectedCategory || undefined,
                search: search.trim() || undefined,
              })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-clinical-border bg-white px-3 py-2 text-xs font-semibold text-ink hover:bg-canvas"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export inventory report
            </a>
            <button
              type="button"
              onClick={() => {
                if (!requireSignedIn(user?.facility_id)) return;
                setCsvPreview(null);
                setShowCsvModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-clinical-border bg-white px-3 py-2 text-xs font-semibold text-ink hover:bg-canvas"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Import batch spreadsheet
            </button>
            <button
              type="button"
              onClick={() => {
                if (!requireSignedIn(dispFacilityId)) return;
                setShowDispenseModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-clinical-border bg-white px-3 py-2 text-xs font-semibold text-ink hover:bg-canvas"
            >
              <MinusCircle className="h-3.5 w-3.5 text-[#E6A23C]" aria-hidden="true" />
              Record medicine dispensed (FEFO)
            </button>
            <button
              type="button"
              onClick={openNewMedicineModal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-brand-600 bg-white px-3 py-2 text-xs font-semibold text-brand-700 hover:bg-brand-50"
            >
              <Pill className="h-3.5 w-3.5" aria-hidden="true" />
              Add a medicine
            </button>
            <button
              type="button"
              onClick={() => {
                if (!requireSignedIn(rxFacilityId)) return;
                setShowReceiveModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
            >
              <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
              Add a new medicine batch
            </button>
          </>
        }
      />

      {/* Facility Quick Switcher */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {facilities.map((f) => {
          const isSelected = selectedFacility === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setSelectedFacility(isSelected ? "" : f.id);
                setPage(1);
              }}
              className={`rounded-xl border p-3.5 text-left transition-all ${
                isSelected
                  ? "border-teal-600 bg-teal-50/70 ring-1 ring-teal-600"
                  : "border-slate-200 bg-white hover:border-slate-300"
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-[10px] font-semibold text-slate-500">
                  {f.code}
                </span>
                {f.cold_chain_capable && (
                  <span title="2–8°C Cold-chain certified">
                    <Snowflake className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                  </span>
                )}
              </div>
              <p className="mt-1 truncate text-xs font-semibold text-slate-900">{f.name}</p>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-600">
                <span>{formatNumber(f.active_units)} units</span>
                <span>{f.utilization_pct}% cap</span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-teal-600"
                  style={{ width: `${Math.min(100, f.utilization_pct)}%` }}
                />
              </div>
            </button>
          );
        })}
      </div>

      {/* Tabs + Filters */}
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 xl:flex-row xl:items-center">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("batches")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              activeTab === "batches"
                ? "bg-slate-900 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            Batch Inventory ({invPage.total})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("catalog")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              activeTab === "catalog"
                ? "bg-slate-900 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            Medicine Catalog ({medicines.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("ledger")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              activeTab === "ledger"
                ? "bg-slate-900 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            Stock Movements ({movements.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Name, generic, SKU, lot..."
              aria-label="Search inventory"
              className="rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-teal-600 focus:outline-none"
            />
          </div>

          <select
            value={selectedCategory}
            onChange={(e) => {
              setSelectedCategory(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by category"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">All Categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            value={expiryStatus}
            onChange={(e) => {
              setExpiryStatus(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by expiry status"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">All Expiry Windows</option>
            <option value="expired">Expired</option>
            <option value="expiring_7d">Expiring ≤ 7 Days</option>
            <option value="expiring_30d">Expiring ≤ 30 Days</option>
            <option value="expiring_60d">Expiring ≤ 60 Days</option>
            <option value="healthy">Low Risk (&gt;60d)</option>
          </select>

          <select
            value={stockStatus}
            onChange={(e) => {
              setStockStatus(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by stock status"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">All Stock Tiers</option>
            <option value="critical">Critical</option>
            <option value="high">High Risk</option>
            <option value="moderate">Moderate</option>
            <option value="healthy">Healthy</option>
          </select>
        </div>
      </div>

      {loading && invPage.items.length === 0 ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={loadData} />
      ) : activeTab === "batches" ? (
        invPage.items.length === 0 ? (
          <EmptyState
            title="No matching batches found"
            description="Try clearing your facility, category, expiry, or search filters—or receive a new batch."
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort("medicine_name")}
                        aria-sort={sortBy === "medicine_name" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                        className="inline-flex items-center gap-1 hover:text-ink focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 rounded"
                      >
                        Medicine &amp; Batch Number <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </th>
                    <th className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort("facility_name")}
                        aria-sort={sortBy === "facility_name" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                        className="inline-flex items-center gap-1 hover:text-ink focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 rounded"
                      >
                        Hospital or Clinic <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort("unreserved_quantity")}
                        aria-sort={sortBy === "unreserved_quantity" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                        className="inline-flex items-center gap-1 hover:text-ink focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 rounded"
                      >
                        Usable Units (Total) <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </th>
                    <th className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort("expiry_date")}
                        aria-sort={sortBy === "expiry_date" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                        className="inline-flex items-center gap-1 hover:text-ink focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 rounded"
                      >
                        Expiry Date <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </th>
                    <th className="px-4 py-3">Supply Health</th>
                    <th className="px-4 py-3">Batch Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {invPage.items.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                          <Link
                            to={`/medicines/${b.medicine_id}`}
                            className="text-teal-700 hover:underline"
                          >
                            {b.medicine_name}
                          </Link>
                          {b.requires_cold_chain && (
                            <Snowflake
                              className="h-3.5 w-3.5 text-sky-600"
                              aria-label="Cold-chain required"
                            />
                          )}
                        </div>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                          {b.lot_number} · {b.generic_name} · {b.supplier_name}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-slate-700">{b.facility_name}</td>
                      <td className="px-4 py-3 text-right font-mono">
                        <span className="font-bold text-slate-900">
                          {formatNumber(b.unreserved_quantity)}
                        </span>
                        <span className="text-slate-400"> ({formatNumber(b.quantity)})</span>
                        <div className="text-[10px] text-slate-500">
                          {formatCurrency(b.batch_value)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-medium ${
                            b.days_to_expiry <= 0
                              ? "text-red-700"
                              : b.days_to_expiry <= 30
                              ? "text-orange-700"
                              : "text-slate-700"
                          }`}
                        >
                          {b.expiry_date}
                        </span>
                        <div className="text-[11px] text-slate-500">
                          {b.days_to_expiry <= 0
                            ? `Expired ${Math.abs(b.days_to_expiry)}d ago`
                            : `${b.days_to_expiry}d left`}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <RiskBadge level={b.facility_risk_level} />
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={b.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              if (!requireSignedIn(b.facility_id)) return;
                              setAdjustTarget(b);
                              setAdjAction(
                                b.days_to_expiry <= 0 ? "write_off_expired" : "adjust_quantity"
                              );
                              setAdjQty(b.quantity);
                              setAdjLot(b.lot_number);
                              setAdjExpiry(b.expiry_date);
                              setAdjSupplier(b.supplier_name);
                              setAdjNotes("Verified pharmacy stock update");
                              setPolDemand(b.baseline_daily_demand);
                              setPolLead(b.lead_time_days);
                              setPolSafetyDays(b.safety_stock_days);
                              setPolMinUnits(b.minimum_stock_units);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-clinical-border px-2.5 py-1 text-xs font-semibold text-ink hover:bg-canvas"
                          >
                            <Wrench className="h-3 w-3" aria-hidden="true" />
                            Edit stock
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteBatch(b)}
                            aria-label={`Delete batch ${b.lot_number}`}
                            className="rounded-lg border border-slate-200 p-1 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
              <span>
                Page {invPage.page} of {invPage.total_pages} ({invPage.total} total batches)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={invPage.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Prev
                </button>
                <button
                  type="button"
                  disabled={invPage.page >= invPage.total_pages}
                  onClick={() => setPage((p) => Math.min(invPage.total_pages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )
      ) : activeTab === "catalog" ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Medicine &amp; Generic</th>
                  <th className="px-4 py-3">Strength &amp; Form</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Manufacturer &amp; Supplier</th>
                  <th className="px-4 py-3 text-right">Network Stock</th>
                  <th className="px-4 py-3 text-right">Unit Cost</th>
                  <th className="px-4 py-3 text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {medicines.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link
                        to={`/medicines/${m.id}`}
                        className="font-semibold text-teal-700 hover:underline"
                      >
                        {m.name}
                      </Link>
                      <div className="font-mono text-[11px] text-slate-500">
                        {m.sku} · {m.generic_name}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {m.strength} · {m.dosage_form}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{m.category}</td>
                    <td className="px-4 py-3 text-slate-600">
                      <div>{m.manufacturer}</div>
                      <div className="text-[11px] text-slate-400">
                        {m.default_supplier} ({m.default_lead_time_days}d lead)
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold">
                      {formatNumber(m.network_usable_units)} {m.unit_of_measure}
                    </td>
                    <td className="px-4 py-3 text-right font-mono">
                      {formatCurrency(m.unit_cost)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditMedicineModal(m)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          <Edit3 className="h-3 w-3" aria-hidden="true" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteOrArchiveMedicine(m)}
                          aria-label={`Archive or remove ${m.name}`}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                        >
                          <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Facility</th>
                  <th className="px-4 py-3">Medicine</th>
                  <th className="px-4 py-3 text-right">Delta</th>
                  <th className="px-4 py-3 text-right">Balance After</th>
                  <th className="px-4 py-3">Reference &amp; Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono font-semibold uppercase text-slate-700">
                      {m.movement_type}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{m.facility_name}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {m.medicine_name}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono font-semibold ${
                        m.quantity_delta >= 0 ? "text-emerald-700" : "text-red-700"
                      }`}
                    >
                      {m.quantity_delta >= 0 ? `+${m.quantity_delta}` : m.quantity_delta}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-700">
                      {formatNumber(m.balance_after)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {m.reference_code && (
                        <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px]">
                          {m.reference_code}
                        </span>
                      )}
                      {m.notes}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Medicine Add/Edit Modal (Grouped into logical sections) */}
      {showMedicineModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="med-modal-title"
        >
          <form
            onSubmit={handleSaveMedicine}
            className="max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-xl bg-white p-6 shadow-2xl"
          >
            <h2 id="med-modal-title" className="text-base font-bold text-slate-900">
              {editingMedicine ? `Edit Medicine — ${editingMedicine.name}` : "Add New Medicine to Catalog"}
            </h2>

            {/* Section 1: Clinical Identity */}
            <fieldset className="space-y-3 rounded-lg border border-slate-200 p-4 text-xs">
              <legend className="px-1 font-semibold text-teal-800">
                1. Clinical Identity
              </legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="font-semibold text-slate-700">SKU Code</span>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingMedicine)}
                    value={medSku}
                    onChange={(e) => setMedSku(e.target.value)}
                    placeholder="MED-PARA-500"
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2 disabled:bg-slate-100"
                  />
                </label>
                <label className="block sm:col-span-2">
                  <span className="font-semibold text-slate-700">Medicine Name</span>
                  <input
                    type="text"
                    required
                    value={medName}
                    onChange={(e) => setMedName(e.target.value)}
                    placeholder="Paracetamol 500mg Tablets"
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Generic Name</span>
                  <input
                    type="text"
                    required
                    value={medGeneric}
                    onChange={(e) => setMedGeneric(e.target.value)}
                    placeholder="Acetaminophen"
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Strength</span>
                  <input
                    type="text"
                    required
                    value={medStrength}
                    onChange={(e) => setMedStrength(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Dosage Form</span>
                  <input
                    type="text"
                    required
                    value={medForm}
                    onChange={(e) => setMedForm(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
              </div>
            </fieldset>

            {/* Section 2: Supply & Costing */}
            <fieldset className="space-y-3 rounded-lg border border-slate-200 p-4 text-xs">
              <legend className="px-1 font-semibold text-teal-800">
                2. Supply, Manufacturer &amp; Storage Rules
              </legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="font-semibold text-slate-700">Category</span>
                  <input
                    type="text"
                    required
                    value={medCategory}
                    onChange={(e) => setMedCategory(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Manufacturer</span>
                  <input
                    type="text"
                    required
                    value={medManufacturer}
                    onChange={(e) => setMedManufacturer(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Default Supplier</span>
                  <input
                    type="text"
                    required
                    value={medSupplier}
                    onChange={(e) => setMedSupplier(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Unit of Measure</span>
                  <input
                    type="text"
                    required
                    value={medUnit}
                    onChange={(e) => setMedUnit(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Unit Cost (USD)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={medCost}
                    onChange={(e) => setMedCost(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Criticality</span>
                  <select
                    value={medCriticality}
                    onChange={(e) =>
                      setMedCriticality(e.target.value as "critical" | "high" | "standard")
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="standard">Standard</option>
                  </select>
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Lead Time (Days)</span>
                  <input
                    type="number"
                    min={1}
                    required
                    value={medLeadTime}
                    onChange={(e) => setMedLeadTime(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Min Transfer Shelf Life</span>
                  <input
                    type="number"
                    min={1}
                    required
                    value={medShelfLife}
                    onChange={(e) => setMedShelfLife(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="flex items-center gap-2 pt-5 font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={medColdChain}
                    onChange={(e) => setMedColdChain(e.target.checked)}
                    className="h-4 w-4 accent-teal-600"
                  />
                  Requires 2–8°C Cold Chain
                </label>
                <label className="block sm:col-span-3">
                  <span className="font-semibold text-slate-700">Storage Requirements</span>
                  <input
                    type="text"
                    value={medStorageReq}
                    onChange={(e) => setMedStorageReq(e.target.value)}
                    placeholder="e.g., Refrigerate at 2–8°C; protect from light"
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block sm:col-span-3">
                  <span className="font-semibold text-slate-700">Clinical Description (Optional)</span>
                  <textarea
                    rows={2}
                    value={medDescription}
                    onChange={(e) => setMedDescription(e.target.value)}
                    placeholder="Indications, handling notes, or therapeutic summary..."
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
              </div>
            </fieldset>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowMedicineModal(false)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {submitting ? "Saving..." : editingMedicine ? "Save Changes" : "Create Medicine"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Receive Batch Modal */}
      {showReceiveModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="receive-modal-title"
        >
          <form
            onSubmit={handleReceive}
            className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl"
          >
            <h2 id="receive-modal-title" className="text-base font-bold text-slate-900">
              Receive New Medicine Batch
            </h2>
            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="font-semibold text-slate-700">Facility</span>
                <select
                  value={rxFacilityId}
                  onChange={(e) => setRxFacilityId(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                >
                  {facilities.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.cold_chain_capable ? "Cold-Chain" : "Ambient Only"})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="font-semibold text-slate-700">Medicine</span>
                <select
                  value={rxMedicineId}
                  onChange={(e) => setRxMedicineId(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                >
                  {medicines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} {m.requires_cold_chain ? "❄" : ""}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="font-semibold text-slate-700">Lot / Batch Number</span>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={rxLot}
                    onChange={(e) => setRxLot(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Quantity</span>
                  <input
                    type="number"
                    required
                    min={1}
                    value={rxQty}
                    onChange={(e) => setRxQty(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="font-semibold text-slate-700">Manufacturing Date</span>
                  <input
                    type="date"
                    value={rxMfgDate}
                    onChange={(e) => setRxMfgDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Expiry Date</span>
                  <input
                    type="date"
                    required
                    value={rxExpiry}
                    onChange={(e) => setRxExpiry(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
              </div>

              <label className="block">
                <span className="font-semibold text-slate-700">Supplier</span>
                <input
                  type="text"
                  placeholder="Uses default supplier if blank"
                  value={rxSupplier}
                  onChange={(e) => setRxSupplier(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowReceiveModal(false)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {submitting ? "Saving..." : "Confirm Receipt"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Dispense FEFO Modal */}
      {showDispenseModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dispense-modal-title"
        >
          <form
            onSubmit={handleDispense}
            className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl"
          >
            <h2 id="dispense-modal-title" className="text-base font-bold text-slate-900">
              Record Clinical Dispensing (FEFO)
            </h2>
            <p className="text-xs text-slate-600">
              Automatically deducts from the earliest-expiring active unreserved batches and
              updates daily consumption history.
            </p>
            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="font-semibold text-slate-700">Facility</span>
                <select
                  value={dispFacilityId}
                  onChange={(e) => setDispFacilityId(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                >
                  {facilities.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="font-semibold text-slate-700">Medicine</span>
                <select
                  value={dispMedicineId}
                  onChange={(e) => setDispMedicineId(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                >
                  {medicines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="font-semibold text-slate-700">Quantity Dispensed</span>
                <input
                  type="number"
                  required
                  min={1}
                  value={dispQty}
                  onChange={(e) => setDispQty(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowDispenseModal(false)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {submitting ? "Dispensing..." : "Dispense Stock"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Batch & Facility Policy Modal */}
      {adjustTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="adjust-modal-title"
        >
          <form
            onSubmit={handleAdjust}
            className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-xl bg-white p-6 shadow-xl"
          >
            <div>
              <h2 id="adjust-modal-title" className="text-base font-bold text-slate-900">
                Edit Batch {adjustTarget.lot_number} &amp; Facility Policy
              </h2>
              <p className="text-xs text-slate-600">
                {adjustTarget.medicine_name} at {adjustTarget.facility_name} (Reserved:{" "}
                {adjustTarget.reserved_quantity})
              </p>
            </div>

            <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3.5 text-xs">
              <legend className="px-1 font-semibold text-teal-800">
                Batch Details &amp; Status
              </legend>
              <label className="block">
                <span className="font-semibold text-slate-700">Action</span>
                <select
                  value={adjAction}
                  onChange={(e) =>
                    setAdjAction(
                      e.target.value as
                        | "adjust_quantity"
                        | "quarantine"
                        | "reactivate"
                        | "write_off_expired"
                    )
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                >
                  <option value="adjust_quantity">Update Quantity / Lot Details</option>
                  <option value="quarantine">Quarantine Batch</option>
                  <option value="reactivate">Reactivate Batch</option>
                  <option value="write_off_expired">Write Off Expired Stock</option>
                </select>
              </label>

              {adjAction === "adjust_quantity" && (
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="font-semibold text-slate-700">Quantity</span>
                    <input
                      type="number"
                      min={adjustTarget.reserved_quantity}
                      required
                      value={adjQty}
                      onChange={(e) => setAdjQty(Number(e.target.value))}
                      className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                    />
                  </label>
                  <label className="block">
                    <span className="font-semibold text-slate-700">Lot Number</span>
                    <input
                      type="text"
                      required
                      value={adjLot}
                      onChange={(e) => setAdjLot(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                    />
                  </label>
                  <label className="block">
                    <span className="font-semibold text-slate-700">Expiry Date</span>
                    <input
                      type="date"
                      required
                      value={adjExpiry}
                      onChange={(e) => setAdjExpiry(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                    />
                  </label>
                  <label className="block">
                    <span className="font-semibold text-slate-700">Supplier</span>
                    <input
                      type="text"
                      value={adjSupplier}
                      onChange={(e) => setAdjSupplier(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                    />
                  </label>
                </div>
              )}

              <label className="block">
                <span className="font-semibold text-slate-700">Audit Reason</span>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={adjNotes}
                  onChange={(e) => setAdjNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                />
              </label>
            </fieldset>

            <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3.5 text-xs">
              <legend className="px-1 font-semibold text-teal-800">
                Facility Stocking &amp; Safety Policy
              </legend>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="font-semibold text-slate-700">Baseline Daily Use</span>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={polDemand}
                    onChange={(e) => setPolDemand(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Supplier Lead Time (d)</span>
                  <input
                    type="number"
                    min={1}
                    value={polLead}
                    onChange={(e) => setPolLead(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Safety Stock (Days)</span>
                  <input
                    type="number"
                    min={1}
                    value={polSafetyDays}
                    onChange={(e) => setPolSafetyDays(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-700">Minimum Stock (Units)</span>
                  <input
                    type="number"
                    min={0}
                    value={polMinUnits}
                    onChange={(e) => setPolMinUnits(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2"
                  />
                </label>
              </div>
            </fieldset>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {submitting ? "Updating..." : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CSV Bulk Import Modal */}
      {showCsvModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="csv-modal-title"
        >
          <div className="max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-xl bg-white p-6 shadow-2xl">
            <h2 id="csv-modal-title" className="text-base font-bold text-slate-900">
              Bulk Import Medicine Batches (CSV with Validation Preview)
            </h2>
            <p className="text-xs text-slate-600">
              Required columns: <code>facility_code, medicine_sku, lot_number, quantity, expiry_date</code>.
              Optional: <code>manufacturing_date, supplier_name</code>. Checks duplicates, invalid quantities, expired dates, and cold-chain compatibility before saving.
            </p>

            <div className="flex items-center gap-2 text-xs">
              <label className="cursor-pointer rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100">
                Upload .CSV File
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    file.text().then((txt) => {
                      setCsvText(txt);
                      setCsvPreview(null);
                    });
                  }}
                />
              </label>
              <span className="text-slate-400">or edit CSV text directly below:</span>
            </div>

            <textarea
              rows={5}
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setCsvPreview(null);
              }}
              aria-label="CSV import content"
              className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-[11px]"
            />

            {csvPreview && (
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="flex items-center justify-between font-semibold">
                  <span>
                    Preview Summary: {csvPreview.valid_rows} valid ·{" "}
                    <span className={csvPreview.error_rows > 0 ? "text-red-700" : "text-emerald-700"}>
                      {csvPreview.error_rows} errors
                    </span>
                  </span>
                </div>
                <div className="max-h-44 overflow-y-auto rounded border border-slate-200 bg-white">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-100 text-slate-600">
                      <tr>
                        <th className="px-2.5 py-1.5">Row</th>
                        <th className="px-2.5 py-1.5">Facility / SKU / Lot</th>
                        <th className="px-2.5 py-1.5">Qty &amp; Expiry</th>
                        <th className="px-2.5 py-1.5">Validation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {csvPreview.rows.map((r) => (
                        <tr key={r.row_number}>
                          <td className="px-2.5 py-1.5 font-mono">#{r.row_number}</td>
                          <td className="px-2.5 py-1.5">
                            {r.facility_code} · {r.medicine_sku} · {r.lot_number}
                          </td>
                          <td className="px-2.5 py-1.5">
                            {r.quantity} · {r.expiry_date}
                          </td>
                          <td className="px-2.5 py-1.5">
                            {r.valid ? (
                              <span className="font-semibold text-emerald-700">Valid</span>
                            ) : (
                              <span className="font-semibold text-red-700">
                                {r.errors.join("; ")}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCsvModal(false)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handlePreviewCsv}
                className="rounded-lg border border-teal-600 px-3.5 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-50"
              >
                Validate &amp; Preview
              </button>
              <button
                type="button"
                disabled={
                  submitting ||
                  !csvPreview ||
                  csvPreview.error_rows > 0 ||
                  csvPreview.valid_rows === 0
                }
                onClick={handleCommitCsv}
                className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-40"
              >
                Commit Import
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmState.open}
        title={confirmState.title}
        description={confirmState.description}
        confirmLabel={confirmState.confirmLabel}
        busy={submitting}
        onConfirm={() => void confirmState.onConfirm()}
        onCancel={() => setConfirmState((s) => ({ ...s, open: false }))}
      />
    </div>
  );
}
