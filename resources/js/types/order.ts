export type OrderStatus = 'waiting' | 'accepted' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'paid';
export type KitchenStatus = 'pending' | 'cooking' | 'ready' | 'served';
export type CancelType = 'customer' | 'cashier' | 'expired' | 'rejected';

export interface PublicTable {
    table_number: string;
    qr_token: string;
}

export interface PublicMenu {
    id: number;
    name: string;
    category: string;
    price: number;
    image_url: string | null;
    is_available: boolean;
}

export interface PublicSettings {
    tax_bp: number;
    service_bp: number;
}

export interface PublicOrderItem {
    menu_name: string;
    unit_price: number;
    qty: number;
    notes: string | null;
    line_total: number;
}

export interface PublicOrderStatus {
    order_code: string;
    status_token: string;
    table_number: string;
    qr_token: string;
    order_status: OrderStatus;
    payment_status: PaymentStatus;
    kitchen_status: KitchenStatus;
    cancel_type: CancelType | null;
    cancel_reason: string | null;
    subtotal_amount: number;
    tax_bp: number;
    tax_amount: number;
    service_bp: number;
    service_amount: number;
    total_amount: number;
    created_at: string;
    remaining_seconds: number;
    is_terminal: boolean;
    items: PublicOrderItem[];
}

export interface StoredOrderLink {
    status_token: string;
    order_code: string;
}

export function formatRupiah(amount: number): string {
    return `Rp ${amount.toLocaleString('id-ID')}`;
}

export function roundHalfUpBp(amount: number, bp: number): number {
    return Math.floor((amount * bp + 5_000) / 10_000);
}

export function formatBpPercent(bp: number): string {
    const percent = bp / 100;
    return Number.isInteger(percent) ? `${percent}%` : `${percent.toFixed(2).replace(/\.?0+$/, '')}%`;
}

export function readXsrfToken(): string {
    if (typeof document === 'undefined') {
        return '';
    }

    const match = document.cookie.split('; ').find((row) => row.startsWith('XSRF-TOKEN='));
    return match ? decodeURIComponent(match.slice('XSRF-TOKEN='.length)) : '';
}

export function generateIdempotencyKey(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }

    return `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function recentOrderStorageKey(qrToken: string): string {
    return `qr_order_recent:${qrToken}`;
}
