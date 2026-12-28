export type UserRole = 'cashier' | 'kitchen' | 'admin';

export interface AuthUser {
    id: number;
    name: string;
    email: string;
    role: UserRole;
}

export interface SharedAuthProps {
    [key: string]: unknown;
    auth: {
        user: AuthUser | null;
    };
}
