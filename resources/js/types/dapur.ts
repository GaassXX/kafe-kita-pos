import type { KitchenStatus } from '@/types/order';

export interface KdsOrderItem {
    menu_name: string;
    qty: number;
    notes: string | null;
}

export interface KdsOrder {
    id: number;
    order_code: string;
    table_number: string;
    kitchen_status: KitchenStatus;
    accepted_at: string;
    age_seconds: number;
    items: KdsOrderItem[];
}

export interface KdsCancelledNotice {
    id: number;
    order_code: string;
    table_number: string;
    cancel_reason: string | null;
    cancelled_at: string | null;
}

export interface KdsSnapshot {
    orders: KdsOrder[];
    recently_cancelled: KdsCancelledNotice[];
}
