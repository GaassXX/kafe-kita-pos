import { Form, Head, Link, usePage } from '@inertiajs/react';
import { useEffect, useState, type ReactNode } from 'react';

import type { SharedAuthProps } from '@/types/auth';

function formatLocalClock(date: Date): string {
    try {
        return date
            .toLocaleTimeString('id-ID', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
                timeZoneName: 'short',
            })
            .replaceAll('.', ':');
    } catch {
        return date.toTimeString().slice(0, 8);
    }
}

interface AdminLayoutProps {
    title: string;
    active: 'index' | 'menus' | 'tables' | 'settings' | 'users';
    children: ReactNode;
}

const ADMIN_NAV: {
    key: AdminLayoutProps['active'] | 'riwayat';
    label: string;
    href: string;
    icon: ReactNode;
}[] = [
    {
        key: 'index',
        label: 'Dashboard',
        href: '/admin',
        icon: (
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect width="7" height="9" x="3" y="3" rx="1" />
                <rect width="7" height="5" x="14" y="3" rx="1" />
                <rect width="7" height="9" x="14" y="12" rx="1" />
                <rect width="7" height="5" x="3" y="16" rx="1" />
            </svg>
        ),
    },
    {
        key: 'menus',
        label: 'Kelola Menu',
        href: '/admin/menus',
        icon: (
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2" />
                <path d="M7 2v20" />
                <path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7" />
            </svg>
        ),
    },
    {
        key: 'tables',
        label: 'Meja & QR Code',
        href: '/admin/tables',
        icon: (
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect width="5" height="5" x="3" y="3" rx="1" />
                <rect width="5" height="5" x="16" y="3" rx="1" />
                <rect width="5" height="5" x="3" y="16" rx="1" />
                <path d="M21 16h-3a2 2 0 0 0-2 2v3" />
                <path d="M12 7v3a2 2 0 0 1-2 2H7" />
                <path d="M16 12h1" />
            </svg>
        ),
    },
    {
        key: 'settings',
        label: 'Pengaturan',
        href: '/admin/settings',
        icon: (
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
            </svg>
        ),
    },
    {
        key: 'users',
        label: 'Staf',
        href: '/admin/users',
        icon: (
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
        ),
    },
    {
        key: 'riwayat',
        label: 'Riwayat Transaksi',
        href: '/kasir/riwayat',
        icon: (
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 3v5h5" />
                <path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" />
                <path d="M12 7v5l4 2" />
            </svg>
        ),
    },
];

export function AdminLayout({ title, active, children }: AdminLayoutProps) {
    const pageProps = usePage<SharedAuthProps & { name?: string }>().props;
    const user = pageProps.auth.user;
    const brandName = (pageProps.name && pageProps.name !== 'Laravel' ? pageProps.name : 'KAFE KITA').toUpperCase();
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
    const [localClock, setLocalClock] = useState('');

    useEffect(() => {
        setLocalClock(formatLocalClock(new Date()));
        const timer = window.setInterval(() => {
            setLocalClock(formatLocalClock(new Date()));
        }, 1_000);
        return () => window.clearInterval(timer);
    }, []);

    const initials = (user?.name ?? 'A')
        .split(' ')
        .map((part) => part[0])
        .join('')
        .slice(0, 2)
        .toUpperCase();

    return (
        <>
            <Head title={`${title} - ${brandName}`} />

            <div className="flex min-h-screen bg-slate-50 text-slate-900 print:block print:min-h-0 print:bg-white">
                {/* Desktop Sidebar */}
                <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col overflow-y-auto border-r border-slate-200 bg-white lg:flex print:hidden">
                    <div className="flex h-15 items-center gap-2.5 border-b border-slate-100 px-5">
                        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                            <svg
                                className="h-4.5 w-4.5"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            >
                                <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                                <polyline points="9 22 9 12 15 12 15 22" />
                            </svg>
                        </span>
                        <span className="text-sm font-extrabold tracking-tight text-slate-900">{brandName}</span>
                    </div>

                    <nav className="flex flex-1 flex-col gap-1 p-3">
                        {ADMIN_NAV.map((item) => {
                            const isActive = active === item.key;
                            return (
                                <Link
                                    key={item.key}
                                    href={item.href}
                                    className={
                                        isActive
                                            ? 'flex items-center gap-3 rounded-xl bg-slate-100 px-3 py-2.5 text-sm font-bold text-slate-900'
                                            : 'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900'
                                    }
                                >
                                    <span className={isActive ? 'text-amber-600' : 'text-slate-400'}>{item.icon}</span>
                                    <span>{item.label}</span>
                                </Link>
                            );
                        })}

                        <div className="mt-6 border-t border-slate-100 pt-4">
                            <p className="px-3 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                                Operasional
                            </p>
                            <div className="mt-1.5 flex flex-col gap-1">
                                <Link
                                    href="/kasir"
                                    className="flex items-center justify-between rounded-xl px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                                >
                                    <span>Kasir POS</span>
                                    <span className="text-xs text-slate-400">→</span>
                                </Link>
                                <Link
                                    href="/dapur"
                                    className="flex items-center justify-between rounded-xl px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                                >
                                    <span>Dapur (KDS)</span>
                                    <span className="text-xs text-slate-400">→</span>
                                </Link>
                            </div>
                        </div>
                    </nav>

                    <div className="border-t border-slate-100 p-3">
                        <Form action="/logout" method="post">
                            {({ processing }) => (
                                <button
                                    type="submit"
                                    disabled={processing}
                                    className="w-full rounded-xl bg-red-600 px-3 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-red-700 disabled:opacity-50"
                                >
                                    Keluar
                                </button>
                            )}
                        </Form>
                    </div>
                </aside>

                {/* Main Column */}
                <div className="flex min-w-0 flex-1 flex-col print:block">
                    <header className="sticky top-0 z-20 flex h-15 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 lg:px-6 print:hidden">
                        <div className="flex items-center gap-3">
                            <button
                                type="button"
                                onClick={() => setMobileMenuOpen((prev) => !prev)}
                                aria-label="Menu navigasi"
                                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 lg:hidden"
                            >
                                <svg
                                    className="h-5 w-5"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                >
                                    <line x1="3" x2="21" y1="6" y2="6" />
                                    <line x1="3" x2="21" y1="12" y2="12" />
                                    <line x1="3" x2="21" y1="18" y2="18" />
                                </svg>
                            </button>
                            <h1 className="text-base font-bold text-slate-900">{title}</h1>
                        </div>

                        <div className="flex items-center gap-3">
                            {localClock && (
                                <div
                                    aria-label="Waktu setempat"
                                    className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs font-bold tracking-wide text-slate-700 tabular-nums sm:inline-flex"
                                >
                                    <svg
                                        className="h-3.5 w-3.5 text-amber-600"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="2"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                    >
                                        <circle cx="12" cy="12" r="10" />
                                        <polyline points="12 6 12 12 16 14" />
                                    </svg>
                                    <span>{localClock}</span>
                                </div>
                            )}

                            <Link
                                href="/kasir"
                                title="Buka Kasir POS"
                                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                            >
                                <svg
                                    className="h-4.5 w-4.5"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                >
                                    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                                    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                                </svg>
                            </Link>

                            {user && (
                                <div className="flex items-center gap-2.5">
                                    <span className="hidden text-right text-xs sm:block">
                                        <span className="block font-semibold text-slate-900">{user.name}</span>
                                        <span className="block text-[11px] text-slate-500">Admin</span>
                                    </span>
                                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-600 text-xs font-bold text-white">
                                        {initials}
                                    </span>
                                </div>
                            )}
                        </div>
                    </header>

                    {/* Mobile Nav Drawer */}
                    {mobileMenuOpen && (
                        <div className="border-b border-slate-200 bg-white p-3 lg:hidden print:hidden">
                            <nav className="flex flex-col gap-1">
                                {ADMIN_NAV.map((item) => (
                                    <Link
                                        key={item.key}
                                        href={item.href}
                                        onClick={() => setMobileMenuOpen(false)}
                                        className={
                                            active === item.key
                                                ? 'flex items-center gap-2.5 rounded-lg bg-slate-100 px-3 py-2 text-sm font-bold text-slate-900'
                                                : 'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-600'
                                        }
                                    >
                                        {item.icon}
                                        <span>{item.label}</span>
                                    </Link>
                                ))}
                                <div className="mt-2 flex gap-2 border-t border-slate-100 pt-2">
                                    <Link
                                        href="/kasir"
                                        className="flex-1 rounded-lg bg-slate-100 px-3 py-2 text-center text-xs font-semibold text-slate-700"
                                    >
                                        Kasir POS
                                    </Link>
                                    <Link
                                        href="/dapur"
                                        className="flex-1 rounded-lg bg-slate-100 px-3 py-2 text-center text-xs font-semibold text-slate-700"
                                    >
                                        Dapur (KDS)
                                    </Link>
                                    <Form action="/logout" method="post">
                                        {({ processing }) => (
                                            <button
                                                type="submit"
                                                disabled={processing}
                                                className="rounded-lg bg-red-600 px-3 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                                            >
                                                Keluar
                                            </button>
                                        )}
                                    </Form>
                                </div>
                            </nav>
                        </div>
                    )}

                    <main className="mx-auto w-full max-w-6xl flex-1 p-4 lg:p-6 print:max-w-none print:p-0">
                        {children}
                    </main>
                </div>
            </div>
        </>
    );
}
