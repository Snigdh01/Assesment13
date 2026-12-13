export type Role = 'owner' | 'broker' | 'prospective_tenant' | 'active_tenant' | 'facility_manager' | 'admin';
export interface User { id: string; email: string; name: string; role: Role }
export interface Meta { page: number; pageSize: number; total: number; totalPages: number }
export interface Listing {
  id: string; title: string; description: string | null; asking_rent: number; available_from: string; unit_id: string; unit_number: string;
  bedrooms: number; bathrooms: number; area_sqft: number | null; property_id: string; property_name: string; address_line: string; city: string;
  latitude: number | null; longitude: number | null; distance_km?: number; is_available?: boolean;
}
export interface Property { id: string; name: string; address_line: string; city: string; unit_count?: number; access_level?: string }
export interface Unit { id: string; property_id: string; unit_number: string; bedrooms: number; bathrooms: number; monthly_rent: number; status: string }
export interface Lease {
  id: string; unit_id: string; unit_number: string; property_name: string; tenant_name: string; start_date: string; end_date: string;
  monthly_rent: number; deposit_amount: number; status: 'draft' | 'pending_signature' | 'active' | 'terminated' | 'expired'; overdue_count: number; signed_at: string | null;
}
export interface RentRow { id: string; due_date: string; amount_due: number; paid_amount: number; status: string }
export interface Application { id: string; listing_id: string; unit_id: string; unit_number: string; applicant_name: string; desired_start: string; term_months: number; status: string; created_at: string }
export interface Inquiry { id: string; listing_title: string; unit_number: string; message: string; status: string; created_at: string }
export interface Visit { id: string; listing_title: string; unit_number: string; scheduled_at: string; status: string }
export interface Maintenance { id: string; unit_id: string; unit_number: string; title: string; description: string; priority: string; status: string; cost: number | null; created_at: string }
export interface Analytics {
  occupancy_rate: number; units_total: number; units_occupied: number; occupied_monthly_rent: number; arrears_total: number;
  net_operating_income: number; estimated_valuation: number; maintenance_cost_total: number; assumptions: string[];
}
