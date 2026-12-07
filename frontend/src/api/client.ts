import type {
  AlertsResponse,
  AssistantChatResponse,
  AuditLogItem,
  AuthUser,
  CsvImportPreviewResponse,
  DashboardSummary,
  DemoDirectoryUser,
  ExpiryReport,
  FacilitySummary,
  ForecastTrajectoryResponse,
  MedicineItem,
  MedicineProfileResponse,
  MovementItem,
  NetworkSearchItem,
  PaginatedInventoryResponse,
  ProcurementOrderItem,
  ProcurementRecommendation,
  RedistributionPreviewResponse,
  RedistributionRecommendation,
  SimulationResponse,
  StockoutAssessment,
  TransferOrderItem,
  UserAccountItem,
  UserRole,
} from "../types";

const API_ORIGIN = (import.meta.env.VITE_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
const API_BASE = `${API_ORIGIN}/api/v1`;
const TOKEN_KEY = "medisupply_access_token";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function getStoredToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const data = (await response.json()) as { detail?: string };
      if (data.detail) detail = data.detail;
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(response.status, detail);
  }

  return (await response.json()) as T;
}

function toQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") {
      qs.set(k, String(v));
    }
  }
  const str = qs.toString();
  return str ? `?${str}` : "";
}

export const api = {
  health: () =>
    request<{
      status: string;
      service: string;
      version: string;
      persistence_mode: string;
      external_llm_enabled: boolean;
    }>("/health"),

  login: (identifier: string, password: string) =>
    request<{ access_token: string; token_type: string; user: AuthUser }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier, password }),
    }),

  me: () => request<AuthUser>("/auth/me"),
  demoDirectory: () => request<DemoDirectoryUser[]>("/auth/demo-directory"),

  dashboardSummary: (params?: { facility_id?: number; days?: number }) =>
    request<DashboardSummary>(`/dashboard/summary${toQuery(params ?? {})}`),
  facilities: () => request<FacilitySummary[]>("/facilities"),
  updateFacility: (
    facilityId: number,
    body: {
      name?: string;
      region?: string;
      storage_capacity_units?: number;
      cold_chain_capable?: boolean;
    }
  ) =>
    request(`/facilities/${facilityId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  users: () => request<UserAccountItem[]>("/users"),
  createUser: (body: {
    username: string;
    email: string;
    full_name: string;
    role: UserRole;
    facility_id: number | null;
    password: string;
  }) =>
    request("/users", { method: "POST", body: JSON.stringify(body) }),
  updateUser: (
    userId: number,
    body: { role?: UserRole; facility_id?: number | null; is_active?: boolean }
  ) =>
    request(`/users/${userId}`, { method: "PATCH", body: JSON.stringify(body) }),

  medicines: (params?: {
    category?: string;
    criticality?: string;
    include_archived?: boolean;
    search?: string;
  }) => request<MedicineItem[]>(`/medicines${toQuery(params ?? {})}`),

  medicineProfile: (medicineId: number) =>
    request<MedicineProfileResponse>(`/medicines/${medicineId}/profile`),

  networkMedicineSearch: (query: string) =>
    request<NetworkSearchItem[]>(`/medicines/network-search${toQuery({ query })}`),

  createMedicine: (body: {
    sku: string;
    name: string;
    generic_name: string;
    category: string;
    strength: string;
    dosage_form: string;
    manufacturer: string;
    description?: string;
    storage_requirements?: string;
    unit_of_measure: string;
    unit_cost: number;
    criticality: "critical" | "high" | "standard";
    requires_cold_chain: boolean;
    default_lead_time_days: number;
    min_transfer_shelf_life_days: number;
    default_supplier: string;
  }) =>
    request<{ id: number; sku: string; name: string }>("/medicines", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  updateMedicine: (
    medicineId: number,
    body: Partial<{
      name: string;
      generic_name: string;
      category: string;
      strength: string;
      dosage_form: string;
      manufacturer: string;
      description: string;
      storage_requirements: string;
      unit_of_measure: string;
      unit_cost: number;
      criticality: "critical" | "high" | "standard";
      requires_cold_chain: boolean;
      default_lead_time_days: number;
      min_transfer_shelf_life_days: number;
      default_supplier: string;
      is_archived: boolean;
    }>
  ) =>
    request<{ id: number; sku: string; name: string; is_archived: boolean }>(
      `/medicines/${medicineId}`,
      { method: "PATCH", body: JSON.stringify(body) }
    ),

  deleteMedicine: (medicineId: number, archiveOnly = false) =>
    request<{ status: string; medicine_id: number }>(
      `/medicines/${medicineId}${toQuery({ archive_only: archiveOnly })}`,
      { method: "DELETE" }
    ),

  inventory: (params?: {
    facility_id?: number;
    medicine_id?: number;
    category?: string;
    status?: string;
    expiry_status?: string;
    stock_status?: string;
    expiry_window_days?: number;
    search?: string;
    sort_by?: string;
    sort_dir?: string;
    page?: number;
    page_size?: number;
  }) => request<PaginatedInventoryResponse>(`/inventory${toQuery(params ?? {})}`),

  exportInventoryUrl: (params?: {
    facility_id?: number;
    category?: string;
    status?: string;
    search?: string;
  }) => `${API_BASE}/inventory/export${toQuery(params ?? {})}`,

  previewCsvImport: (csv_text: string) =>
    request<CsvImportPreviewResponse>("/inventory/import/preview", {
      method: "POST",
      body: JSON.stringify({ csv_text }),
    }),

  commitCsvImport: (csv_text: string) =>
    request<{ imported_count: number; batch_ids: number[] }>("/inventory/import/commit", {
      method: "POST",
      body: JSON.stringify({ csv_text }),
    }),

  createBatch: (body: {
    facility_id: number;
    medicine_id: number;
    lot_number: string;
    quantity: number;
    manufacturing_date?: string | null;
    expiry_date: string;
    supplier_name: string;
    notes: string;
  }) =>
    request<{ id: number; lot_number: string; quantity: number; status: string }>(
      "/inventory/batches",
      { method: "POST", body: JSON.stringify(body) }
    ),

  dispenseFefo: (body: {
    facility_id: number;
    medicine_id: number;
    quantity: number;
    notes?: string;
  }) =>
    request<{ dispensed_quantity: number; batches_affected: number }>(
      "/inventory/consume",
      { method: "POST", body: JSON.stringify(body) }
    ),

  adjustBatch: (
    batchId: number,
    body: {
      action: "adjust_quantity" | "quarantine" | "reactivate" | "write_off_expired";
      new_quantity?: number;
      lot_number?: string;
      expiry_date?: string;
      manufacturing_date?: string;
      supplier_name?: string;
      notes: string;
    }
  ) =>
    request<{ id: number; quantity: number; status: string }>(
      `/inventory/batches/${batchId}`,
      { method: "PATCH", body: JSON.stringify(body) }
    ),

  deleteBatch: (batchId: number) =>
    request<{ status: string; batch_id: number }>(`/inventory/batches/${batchId}`, {
      method: "DELETE",
    }),

  updatePolicy: (
    facilityId: number,
    medicineId: number,
    body: {
      baseline_daily_demand?: number;
      lead_time_days?: number;
      safety_stock_days?: number;
      minimum_stock_units?: number;
      preferred_supplier?: string;
    }
  ) =>
    request(`/policies/${facilityId}/${medicineId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  movements: (params?: { facility_id?: number; medicine_id?: number; limit?: number }) =>
    request<MovementItem[]>(`/inventory/movements${toQuery(params ?? {})}`),

  stockouts: (params?: {
    facility_id?: number;
    medicine_id?: number;
    risk_level?: string;
  }) => request<StockoutAssessment[]>(`/intelligence/stockouts${toQuery(params ?? {})}`),

  stockoutTrajectory: (facilityId: number, medicineId: number, horizonDays = 30) =>
    request<ForecastTrajectoryResponse>(
      `/intelligence/stockouts/${facilityId}/${medicineId}/forecast?horizon_days=${horizonDays}`
    ),

  expiryReport: (params?: { facility_id?: number; max_days?: number }) =>
    request<ExpiryReport>(`/intelligence/expiry${toQuery(params ?? {})}`),

  redistributionRecommendations: (params?: {
    facility_id?: number;
    medicine_id?: number;
  }) =>
    request<RedistributionRecommendation[]>(
      `/redistribution/recommendations${toQuery(params ?? {})}`
    ),

  previewRedistribution: (body: {
    source_batch_id: number;
    target_facility_id: number;
    quantity: number;
  }) =>
    request<RedistributionPreviewResponse>("/redistribution/preview", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  dismissRedistribution: (recommendation_id: string, reason: string) =>
    request<{ status: string }>("/redistribution/dismiss", {
      method: "POST",
      body: JSON.stringify({ recommendation_id, reason }),
    }),

  executeTransfer: (body: {
    source_batch_id: number;
    target_facility_id: number;
    quantity: number;
    submit_for_approval?: boolean;
    immediate_complete?: boolean;
    rationale?: unknown;
  }) =>
    request<{ id: number; reference_code: string; status: string }>(
      "/redistribution/execute",
      { method: "POST", body: JSON.stringify(body) }
    ),

  transferOrders: (status?: string) =>
    request<TransferOrderItem[]>(`/redistribution/orders${toQuery({ status })}`),

  updateTransferStatus: (
    orderId: number,
    status: "approved" | "in_transit" | "completed" | "rejected" | "cancelled"
  ) =>
    request<{ id: number; reference_code: string; status: string }>(
      `/redistribution/orders/${orderId}/status`,
      { method: "PATCH", body: JSON.stringify({ status }) }
    ),

  procurementRecommendations: (params?: {
    facility_id?: number;
    include_redistribution?: boolean;
    demand_multiplier?: number;
    lead_time_delta_days?: number;
    safety_days_override?: number;
    review_period_days?: number;
  }) =>
    request<ProcurementRecommendation[]>(
      `/procurement/recommendations${toQuery(params ?? {})}`
    ),

  procurementOrders: (status?: string) =>
    request<ProcurementOrderItem[]>(`/procurement/orders${toQuery({ status })}`),

  createProcurementOrder: (body: {
    facility_id: number;
    medicine_id: number;
    quantity: number;
    supplier_name: string;
    lead_time_days: number;
    urgency: "emergency" | "urgent" | "routine";
    rationale?: unknown;
  }) =>
    request<{ id: number; po_number: string; status: string; total_cost: number }>(
      "/procurement/orders",
      { method: "POST", body: JSON.stringify(body) }
    ),

  updateProcurementStatus: (poId: number, status: "received" | "cancelled") =>
    request<{ id: number; po_number: string; status: string }>(
      `/procurement/orders/${poId}/status`,
      { method: "PATCH", body: JSON.stringify({ status }) }
    ),

  runSimulation: (body: {
    demand_multiplier: number;
    lead_time_delta_days: number;
    disrupted_facility_id: number | null;
    stock_reduction_pct: number;
    category: string | null;
    medicine_id: number | null;
    horizon_days: number;
    enable_redistribution: boolean;
  }) =>
    request<SimulationResponse>("/simulation/run", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  alerts: (params?: { severity?: string; unread_only?: boolean }) =>
    request<AlertsResponse>(`/alerts${toQuery(params ?? {})}`),

  markAlertRead: (alertKey: string) =>
    request<{ status: string }>(`/alerts/${encodeURIComponent(alertKey)}/read`, {
      method: "POST",
    }),

  markAllAlertsRead: () =>
    request<{ acknowledged_count: number }>("/alerts/mark-all-read", {
      method: "POST",
    }),

  auditLogs: (params?: { action?: string; facility_id?: number; limit?: number }) =>
    request<AuditLogItem[]>(`/audit-logs${toQuery(params ?? {})}`),

  askAssistant: (body: {
    question: string;
    context_medicine_id?: number | null;
    context_facility_id?: number | null;
  }) =>
    request<AssistantChatResponse>("/assistant/chat", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  resetDemoDataAdmin: (adminToken: string) =>
    request<{ status: string }>("/admin/reset-demo-data", {
      method: "POST",
      headers: { "X-Admin-Token": adminToken },
    }),
};
