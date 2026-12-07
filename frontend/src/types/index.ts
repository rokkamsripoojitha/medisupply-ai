export type RiskLevel = "critical" | "high" | "moderate" | "healthy";
export type UrgencyLevel = "emergency" | "urgent" | "routine";
export type UserRole = "network_admin" | "hospital_admin" | "inventory_manager" | "viewer";

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  full_name: string;
  role: UserRole;
  role_label: string;
  facility_id: number | null;
  facility_name: string | null;
}

export interface DemoDirectoryUser {
  username: string;
  email: string;
  full_name: string;
  role: UserRole;
  role_label: string;
  facility_id: number | null;
  facility_name: string;
}

export interface ExplanationDriver {
  factor: string;
  value: string;
  weight_pct: number;
  impact: "positive" | "negative" | "neutral";
  detail: string;
}

export interface ExplanationPayload {
  summary: string;
  confidence_score: number;
  drivers: ExplanationDriver[];
  calculations: Record<string, string | number | boolean>;
  counterfactual: string;
}

export interface FacilitySummary {
  id: number;
  code: string;
  name: string;
  facility_type: string;
  region: string;
  latitude: number;
  longitude: number;
  storage_capacity_units: number;
  cold_chain_capable: boolean;
  active_units: number;
  utilization_pct: number;
  inventory_value: number;
  avg_days_of_supply: number;
  risk_counts: Record<RiskLevel, number>;
}

export interface MedicineItem {
  id: number;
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
  is_archived?: boolean;
  network_usable_units: number;
}

export interface InventoryBatchItem {
  id: number;
  facility_id: number;
  facility_code: string;
  facility_name: string;
  medicine_id: number;
  medicine_sku: string;
  medicine_name: string;
  generic_name: string;
  strength: string;
  dosage_form: string;
  manufacturer: string;
  category: string;
  unit_of_measure: string;
  unit_cost: number;
  criticality: string;
  requires_cold_chain: boolean;
  lot_number: string;
  quantity: number;
  reserved_quantity: number;
  unreserved_quantity: number;
  batch_value: number;
  manufacturing_date: string | null;
  expiry_date: string;
  received_date: string;
  days_to_expiry: number;
  supplier_name: string;
  status: string;
  facility_days_of_supply: number | null;
  facility_risk_level: RiskLevel;
  baseline_daily_demand: number;
  lead_time_days: number;
  safety_stock_days: number;
  minimum_stock_units: number;
}

export interface PaginatedInventoryResponse {
  items: InventoryBatchItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface CsvPreviewRow {
  row_number: number;
  valid: boolean;
  errors: string[];
  facility_id: number | null;
  facility_code: string;
  facility_name: string;
  medicine_id: number | null;
  medicine_sku: string;
  medicine_name: string;
  lot_number: string;
  quantity: number;
  manufacturing_date: string | null;
  expiry_date: string;
  supplier_name: string;
}

export interface CsvImportPreviewResponse {
  total_rows: number;
  valid_rows: number;
  error_rows: number;
  rows: CsvPreviewRow[];
}

export interface MovementItem {
  id: number;
  facility_id: number;
  facility_name: string;
  medicine_id: number;
  medicine_name: string;
  unit_of_measure: string;
  batch_id: number | null;
  movement_type: string;
  quantity_delta: number;
  balance_after: number;
  reference_code: string | null;
  notes: string;
  created_at: string;
}

export interface StockoutAssessment {
  facility_id: number;
  facility_code: string;
  facility_name: string;
  facility_type: string;
  cold_chain_capable: boolean;
  medicine_id: number;
  medicine_sku: string;
  medicine_name: string;
  category: string;
  unit_of_measure: string;
  unit_cost: number;
  criticality: string;
  requires_cold_chain: boolean;
  usable_stock: number;
  total_on_hand: number;
  reserved_stock: number;
  incoming_supply: number;
  forecast_daily_demand: number;
  trend_pct: number;
  lead_time_days: number;
  safety_stock_days: number;
  safety_stock_units: number;
  reorder_point_units: number;
  days_of_supply: number;
  effective_days_of_supply: number;
  predicted_stockout_date: string | null;
  risk_level: RiskLevel;
  explanation: ExplanationPayload;
}

export interface ForecastTrajectoryResponse {
  assessment: StockoutAssessment;
  historical_consumption: Array<{
    date: string;
    units_consumed: number;
  }>;
  projection: Array<{
    day_offset: number;
    date: string;
    projected_stock: number;
    upper_band: number;
    lower_band: number;
    safety_stock: number;
    reorder_point: number;
    incoming_units: number;
  }>;
}

export type ExpiryBucketKey =
  | "expired"
  | "critical_7d"
  | "warning_30d"
  | "watch_60d"
  | "low_risk";

export interface ExpiryBatchItem {
  batch_id: number;
  lot_number: string;
  facility_id: number;
  facility_code: string;
  facility_name: string;
  medicine_id: number;
  medicine_sku: string;
  medicine_name: string;
  category: string;
  unit_of_measure: string;
  unit_cost: number;
  requires_cold_chain: boolean;
  quantity: number;
  reserved_quantity: number;
  unreserved_quantity: number;
  expiry_date: string;
  days_to_expiry: number;
  bucket: ExpiryBucketKey;
  status: string;
  forecast_daily_demand: number;
  projected_consumed: number;
  projected_waste_units: number;
  total_batch_value: number;
  value_at_risk: number;
  can_redistribute: boolean;
  recommended_action: string;
  ai_suggestions: string[];
  explanation: ExplanationPayload;
}

export interface ExpiryReport {
  buckets: Record<
    ExpiryBucketKey,
    {
      batches: number;
      units: number;
      waste_units: number;
      value_at_risk: number;
    }
  >;
  facility_breakdown: Array<{
    facility_id: number;
    facility_name: string;
    total_expiring_value: number;
    projected_waste_value: number;
    at_risk_batches: number;
  }>;
  items: ExpiryBatchItem[];
}

export interface RedistributionRecommendation {
  recommendation_id: string;
  source_facility_id: number;
  source_facility_name: string;
  target_facility_id: number;
  target_facility_name: string;
  medicine_id: number;
  medicine_sku: string;
  medicine_name: string;
  unit_of_measure: string;
  requires_cold_chain: boolean;
  source_batch_id: number;
  lot_number: string;
  batch_expiry_date: string;
  days_to_expiry: number;
  recommended_quantity: number;
  max_transferable_quantity: number;
  source_usable_before: number;
  source_safety_stock_units: number;
  target_usable_before: number;
  target_demand_daily: number;
  rescued_expiring_units: number;
  target_risk_level: RiskLevel;
  target_dos_before: number;
  target_dos_after: number;
  source_dos_after: number;
  distance_km: number;
  transit_days: number;
  estimated_transport_cost: number;
  estimated_value_saved: number;
  net_benefit: number;
  priority_score: number;
  explanation: ExplanationPayload;
}

export interface RedistributionPreviewResponse {
  feasible: boolean;
  violations: string[];
  source_facility_name: string;
  target_facility_name: string;
  medicine_name: string;
  unit_of_measure: string;
  lot_number: string;
  days_to_expiry: number;
  quantity: number;
  distance_km: number;
  transit_days: number;
  estimated_transport_cost: number;
  estimated_value_saved: number;
  source_before: number;
  source_after: number;
  source_safety_stock: number;
  source_dos_before: number;
  source_dos_after: number;
  target_before: number;
  target_after: number;
  target_dos_before: number;
  target_dos_after: number;
}

export interface TransferOrderItem {
  id: number;
  reference_code: string;
  source_facility_id: number;
  source_facility_name: string;
  target_facility_id: number;
  target_facility_name: string;
  medicine_id: number;
  medicine_name: string;
  unit_of_measure: string;
  source_batch_id: number;
  lot_number: string;
  quantity: number;
  status:
    | "pending_approval"
    | "approved"
    | "in_transit"
    | "completed"
    | "rejected"
    | "cancelled";
  distance_km: number;
  estimated_transport_cost: number;
  estimated_value_saved: number;
  rationale: Partial<ExplanationPayload> & { summary?: string };
  created_at: string;
  completed_at: string | null;
}

export interface ProcurementRecommendation {
  facility_id: number;
  facility_name: string;
  medicine_id: number;
  medicine_sku: string;
  medicine_name: string;
  category: string;
  unit_of_measure: string;
  criticality: string;
  requires_cold_chain: boolean;
  usable_stock: number;
  forecast_daily_demand: number;
  safety_stock_units: number;
  incoming_supply: number;
  redistribution_offset: number;
  net_position: number;
  reorder_point_units: number;
  target_stock_units: number;
  recommended_quantity: number;
  unit_cost: number;
  estimated_total_cost: number;
  supplier_name: string;
  lead_time_days: number;
  expected_delivery_date: string;
  urgency: UrgencyLevel;
  explanation: ExplanationPayload;
}

export interface ProcurementOrderItem {
  id: number;
  po_number: string;
  facility_id: number;
  facility_name: string;
  medicine_id: number;
  medicine_name: string;
  unit_of_measure: string;
  quantity: number;
  unit_cost: number;
  total_cost: number;
  supplier_name: string;
  lead_time_days: number;
  expected_delivery_date: string;
  urgency: UrgencyLevel;
  status: "ordered" | "received" | "cancelled";
  rationale: Partial<ExplanationPayload> & { summary?: string };
  created_at: string;
  received_at: string | null;
}

export interface RecommendedActionItem {
  id: string;
  priority_score: number;
  severity: "critical" | "warning" | "info";
  action_type: string;
  medicine_name?: string;
  facility_name?: string;
  title: string;
  why_it_matters: string;
  route: string;
  cta_label: string;
}

export interface DashboardSummary {
  kpis: {
    total_facilities: number;
    total_medicines_tracked: number;
    total_active_units: number;
    total_usable_units: number;
    total_inventory_value: number;
    critical_stockouts: number;
    high_stockouts: number;
    moderate_stockouts: number;
    healthy_lines: number;
    expiring_30d_value_at_risk: number;
    expiring_30d_waste_units: number;
    expired_units_on_hand: number;
    recommended_transfers: number;
    potential_redistribution_savings: number;
    rescuable_expiring_units: number;
    recommended_pos: number;
    active_transfers: number;
    open_pos: number;
    network_health_score: number;
  };
  risk_distribution?: Array<{
    tier: string;
    count: number;
    color: string;
  }>;
  category_distribution: Array<{
    category: string;
    units: number;
    value: number;
  }>;
  facility_matrix: Array<{
    facility_id: number;
    facility_code: string;
    facility_name: string;
    facility_type: string;
    region: string;
    cold_chain_capable: boolean;
    critical_count: number;
    high_count: number;
    usable_units: number;
    avg_dos: number;
  }>;
  trend_series: Array<{
    date: string;
    historical_consumption: number | null;
    forecast_consumption: number | null;
    projected_network_stock: number | null;
  }>;
  todays_recommended_actions: RecommendedActionItem[];
  top_stockout_alerts: StockoutAssessment[];
  top_redistribution_opportunities: RedistributionRecommendation[];
}

export interface SimulationResponse {
  parameters: {
    demand_multiplier: number;
    lead_time_delta_days: number;
    disrupted_facility_id: number | null;
    stock_reduction_pct: number;
    category: string | null;
    medicine_id: number | null;
    horizon_days: number;
    enable_redistribution: boolean;
  };
  baseline: {
    critical_stockouts: number;
    high_stockouts: number;
    total_usable_stock: number;
    daily_network_demand: number;
    expiry_waste_value: number;
    emergency_procurement_cost: number;
  };
  simulated: {
    critical_stockouts: number;
    high_stockouts: number;
    total_usable_stock: number;
    daily_network_demand: number;
    expiry_waste_value: number;
    emergency_procurement_cost: number;
    projected_horizon_deficit_units: number;
  };
  trajectory: Array<{
    day: string;
    date: string;
    baseline_network_stock: number;
    simulated_network_stock: number;
  }>;
  facility_impacts: Array<{
    facility_id: number;
    facility_name: string;
    baseline_at_risk: number;
    simulated_at_risk: number;
    baseline_avg_dos: number;
    simulated_avg_dos: number;
    projected_deficit_units: number;
  }>;
  top_impacted_items: Array<{
    facility_name: string;
    medicine_name: string;
    unit_of_measure: string;
    baseline_dos: number;
    simulated_dos: number;
    baseline_risk: RiskLevel;
    simulated_risk: RiskLevel;
    horizon_shortfall_units: number;
  }>;
}

export interface AlertItem {
  alert_key: string;
  category: "stockout" | "expiry" | "transfer" | "procurement";
  severity: "critical" | "warning" | "info";
  title: string;
  message: string;
  facility_id: number;
  medicine_id: number;
  action_label: string;
  action_route: string;
  is_read: boolean;
  acknowledged_at: string | null;
}

export interface AlertsResponse {
  total_count: number;
  unread_count: number;
  critical_unread_count: number;
  alerts: AlertItem[];
}

export interface AuditLogItem {
  id: number;
  actor_username: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  facility_id: number | null;
  facility_name: string;
  summary: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface AssistantChatResponse {
  answer: string;
  engine_mode: "deterministic_grounded" | "external_llm_grounded";
  observed_data: string[];
  calculated_predictions: string[];
  proposed_actions: Array<{ label: string; route: string }>;
  context: {
    medicine_id: number | null;
    medicine_name: string | null;
    facility_id: number | null;
    facility_name: string | null;
  };
  disclaimer: string;
}

export interface NetworkSearchItem {
  medicine_id: number;
  sku: string;
  name: string;
  generic_name: string;
  category: string;
  strength: string;
  dosage_form: string;
  unit_of_measure: string;
  requires_cold_chain: boolean;
  total_network_usable: number;
  facilities: Array<{
    facility_id: number;
    facility_name: string;
    facility_code: string;
    usable_stock: number;
    days_of_supply: number;
    risk_level: RiskLevel;
    eligible_for_redistribution: boolean;
    transferable_surplus_units: number;
    active_recommended_outbound: number;
  }>;
}

export interface UserAccountItem {
  id: number;
  username: string;
  email: string;
  full_name: string;
  role: UserRole;
  role_label: string;
  facility_id: number | null;
  facility_name: string;
  is_active: boolean;
  created_at: string;
}
export interface MedicineProfileResponse {
  medicine: MedicineItem;
  facility_stock: Array<StockoutAssessment & { minimum_stock_units: number }>;
  batches: Array<{
    id: number;
    facility_id: number;
    facility_name: string;
    lot_number: string;
    quantity: number;
    reserved_quantity: number;
    manufacturing_date: string | null;
    expiry_date: string;
    days_to_expiry: number;
    supplier_name: string;
    status: string;
  }>;
  consumption_trend: Array<{ date: string; units_consumed: number }>;
  expiry_risks: ExpiryBatchItem[];
  transfer_history: Array<{
    id: number;
    reference_code: string;
    source_facility_name: string;
    target_facility_name: string;
    quantity: number;
    status: string;
    created_at: string;
  }>;
  procurement_history: Array<{
    id: number;
    po_number: string;
    facility_name: string;
    quantity: number;
    total_cost: number;
    supplier_name: string;
    urgency: string;
    status: string;
    expected_delivery_date: string;
  }>;
  ai_recommendations: {
    redistribution: RedistributionRecommendation[];
    procurement: ProcurementRecommendation[];
  };
}
