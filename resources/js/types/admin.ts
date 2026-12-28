import type { UserRole } from '@/types/auth';

export interface AdminDashboard {
    menus_total: number;
    menus_unavailable: number;
    tables_total: number;
    tables_active: number;
    users_total: number;
    users_active: number;
    tax_bp: number;
    service_bp: number;
    today_sales_total: number;
    today_sales_count: number;
}

export interface AdminMenu {
    id: number;
    name: string;
    category: string;
    price: number;
    image_url: string | null;
    is_available: boolean;
    has_orders: boolean;
}

export interface AdminTable {
    id: number;
    table_number: string;
    qr_token: string;
    order_url: string;
    is_active: boolean;
    created_at: string;
}

export interface AdminSettings {
    tax_bp: number;
    service_bp: number;
    updated_at: string | null;
    updated_by_name: string | null;
}

export interface AdminUser {
    id: number;
    name: string;
    email: string;
    role: UserRole;
    is_active: boolean;
    created_at: string;
}
