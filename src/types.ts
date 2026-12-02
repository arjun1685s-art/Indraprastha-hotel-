export type StaffRole = 'admin' | 'waiter' | 'kitchen' | 'billing';

export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
  role: StaffRole;
  permissions: string[];
}

export interface Category {
  id: number;
  name: string;
  sort_order: number;
  is_active: number;
}

export interface Dish {
  id: number;
  category_id: number;
  category_name: string;
  name: string;
  description: string;
  image_url: string;
  original_price: number;
  discount_price: number | null;
  prep_time_mins: number;
  is_available: number;
  is_veg: number;
  is_special: number;
}

export interface RestaurantTable {
  id: number;
  table_number: string;
  capacity: number;
  status: 'vacant' | 'occupied' | 'billing';
  assigned_waiter_id?: number | null;
  waiter_name: string | null;
  qr_token: string;
}

export interface OrderItem {
  id: number;
  order_id: number;
  dish_id: number;
  dish_name: string;
  unit_price: number;
  quantity: number;
  special_instructions: string;
  kot_id: number | null;
}

export interface KotRecord {
  id: number;
  kot_number: string;
  order_id: number;
  table_id: number;
  table_number?: string;
  order_number?: string;
  order_notes?: string;
  waiter_name: string;
  status: 'New Order' | 'Accepted' | 'Preparing' | 'Ready' | 'Completed' | 'Cancelled';
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  created_at: string;
  items?: OrderItem[];
}

export interface BillRecord {
  id: number;
  bill_number: string;
  external_bill_id: string | null;
  order_id: number;
  order_number?: string;
  table_id: number;
  table_number?: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  cgst: number;
  sgst: number;
  total_amount: number;
  billing_provider: string;
  sync_status: 'synced' | 'pending_sync' | 'bridge_export' | 'sync_failed';
  invoice_url: string;
  split_group: string;
  payment_status?: string;
  last_payment_method?: string;
  created_at: string;
  syncMessage?: string;
}

export interface OrderRecord {
  id: number;
  order_number: string;
  table_id: number;
  table_number: string;
  waiter_id: number | null;
  waiter_name: string | null;
  source: 'qr' | 'waiter' | 'pos';
  status: 'New Order' | 'Accepted' | 'Preparing' | 'Ready' | 'Served' | 'Completed' | 'Cancelled';
  cancel_reason: string | null;
  special_instructions: string;
  customer_phone: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  total_amount: number;
  payment_status: 'Unpaid' | 'Partially Paid' | 'Paid' | 'Refunded';
  created_at: string;
  updated_at: string;
  items: OrderItem[];
  kots: KotRecord[];
  bills: BillRecord[];
}

export interface ServiceRequest {
  id: number;
  table_id: number;
  table_number?: string;
  request_type: string;
  notes: string;
  status: 'Pending' | 'Acknowledged' | 'Completed';
  acknowledged_by: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface StaffAlert {
  id?: number;
  alertId: number;
  eventType: string;
  tableNumber: string;
  orderNumber?: string;
  kotNumber?: string;
  title: string;
  message: string;
  items?: Array<{ name: string; quantity: number }>;
  createdAt: string;
}

export interface SirenConfig {
  enabled: boolean;
  soundStyle: 'classic_siren' | 'kitchen_bell' | 'urgent_chime' | string;
  repeatSeconds: number;
}
