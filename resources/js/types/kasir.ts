import type { CancelType, KitchenStatus, OrderStatus, PaymentStatus } from '@/types/order';

export type KasirFilter = 'waiting' | 'active' | 'in_kitchen' | 'ready' | 'served' | 'cancelled';
export type PaymentMethod = 'cash' | 'qris';

export interface KasirCounts {
    waiting: number;
    active: number;
    in_kitchen: number;
    ready: number;
    served: number;
    cancelled: number;
}

export interface KasirOrderItem {
    menu_id: number;
    menu_name: string;
    unit_price: number;
    qty: number;
    notes: string | null;
    line_total: number;
    is_currently_available: boolean;
}

export interface KasirOrderLog {
    field: 'order_status' | 'payment_status' | 'kitchen_status';
    from_value: string | null;
    to_value: string;
    actor_type: string;
    reason: string | null;
    event: string | null;
    created_at: string;
}

export interface KasirOrder {
    id: number;
    order_code: string;
    table_number: string;
    order_status: OrderStatus;
    payment_status: PaymentStatus;
    kitchen_status: KitchenStatus;
    payment_method: PaymentMethod | null;
    cash_received: number | null;
    cancel_type: CancelType | null;
    cancel_reason: string | null;
    refund_amount: number | null;
    refund_method: PaymentMethod | null;
    refunded_at: string | null;
    subtotal_amount: number;
    tax_bp: number;
    tax_amount: number;
    service_bp: number;
    service_amount: number;
    total_amount: number;
    created_at: string;
    accepted_at: string | null;
    served_at: string | null;
    age_seconds: number;
    remaining_seconds: number;
    item_count: number;
    items: KasirOrderItem[];
    logs: KasirOrderLog[];
}

export interface KasirMenu {
    id: number;
    name: string;
    category: string;
    price: number;
    is_available: boolean;
}

export interface KasirQueueSnapshot {
    filter: KasirFilter;
    counts: KasirCounts;
    orders: KasirOrder[];
    menus: KasirMenu[];
}

export interface UnavailableMenu {
    id: number;
    name: string;
}

export interface HistoryTotals {
    sales_count: number;
    sales_total: number;
    refund_count: number;
    refund_total: number;
    net_total: number;
}

export interface DailySummary {
    date: string;
    sales_count: number;
    sales_total: number;
    refund_count: number;
    refund_total: number;
    net_total: number;
}

export interface HistoryItem {
    menu_name: string;
    unit_price: number;
    qty: number;
    notes: string | null;
    line_total: number;
}

export interface HistorySale {
    id: number;
    order_code: string;
    table_number: string;
    business_date: string;
    order_status: OrderStatus;
    kitchen_status: KitchenStatus;
    payment_method: PaymentMethod | null;
    subtotal_amount: number;
    tax_bp: number;
    tax_amount: number;
    service_bp: number;
    service_amount: number;
    total_amount: number;
    paid_at: string | null;
    is_voided: boolean;
    items: HistoryItem[];
}

export interface HistoryRefund {
    id: number;
    order_code: string;
    table_number: string;
    business_date: string;
    refund_date: string;
    total_amount: number;
    refund_amount: number;
    refund_method: string;
    cancel_reason: string | null;
    refunded_at: string;
    refunded_by_name: string | null;
}

export interface HistoryReport {
    from: string;
    to: string;
    totals: HistoryTotals;
    daily_summaries: DailySummary[];
    sales: HistorySale[];
    refunds: HistoryRefund[];
}
