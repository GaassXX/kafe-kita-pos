import { Link } from '@inertiajs/react';
import { useState } from 'react';

import { AdminLayout } from '@/components/AdminLayout';
import { QrCodeSvg } from '@/components/QrCodeSvg';
import type { AdminDashboard, AdminMenu, AdminTable } from '@/types/admin';
import { formatBpPercent, formatRupiah, readXsrfToken } from '@/types/order';

interface Props {
    summary: AdminDashboard;
    tables: AdminTable[];
    menus: AdminMenu[];
}

function formatTableTag(tableNumber: string): string {
    return tableNumber.startsWith('#') ? tableNumber : `#${tableNumber}`;
}

export default function AdminIndex({ summary, tables: initialTables, menus: initialMenus }: Props) {
    const [tables, setTables] = useState<AdminTable[]>(initialTables);
    const [menus, setMenus] = useState<AdminMenu[]>(initialMenus);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [printTarget, setPrintTarget] = useState<AdminTable | null>(null);
    const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

    async function handleRegenerateQr(table: AdminTable) {
        if (busyId) return;
        if (
            !window.confirm(
                `Buat ulang QR untuk Meja ${formatTableTag(table.table_number)}? QR lama akan langsung tidak berlaku.`,
            )
        ) {
            return;
        }

        setBusyId(`qr-${table.id}`);
        setFeedback(null);

        try {
            const response = await fetch(`/admin/tables/${table.id}/regenerate-qr`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'X-XSRF-TOKEN': readXsrfToken(),
                },
            });

            const data = (await response.json().catch(() => ({}))) as {
                table?: AdminTable;
                message?: string;
            };

            if (!response.ok || !data.table) {
                setFeedback({ kind: 'error', text: data.message ?? 'Gagal membuat ulang QR.' });
                return;
            }

            const updated = data.table;
            setTables((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
            setFeedback({
                kind: 'success',
                text: `QR Meja ${formatTableTag(updated.table_number)} berhasil dibuat ulang.`,
            });
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setBusyId(null);
        }
    }

    async function handleToggleMenu(menu: AdminMenu) {
        if (busyId) return;
        setBusyId(`menu-${menu.id}`);
        setFeedback(null);

        try {
            const response = await fetch(`/kasir/menus/${menu.id}/availability`, {
                method: 'PATCH',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'X-XSRF-TOKEN': readXsrfToken(),
                },
                body: JSON.stringify({ is_available: !menu.is_available }),
            });

            if (!response.ok) {
                setFeedback({ kind: 'error', text: 'Gagal mengubah ketersediaan menu.' });
                return;
            }

            setMenus((prev) =>
                prev.map((item) => (item.id === menu.id ? { ...item, is_available: !menu.is_available } : item)),
            );
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setBusyId(null);
        }
    }

    function openPrint(table: AdminTable) {
        setPrintTarget(table);
        window.setTimeout(() => window.print(), 150);
    }

    return (
        <AdminLayout title="Dashboard" active="index">
            {printTarget && (
                <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-6 print:mb-0 print:border-none print:p-0">
                    <div className="mb-4 flex items-center justify-between print:hidden">
                        <h2 className="text-sm font-bold text-slate-900">
                            Pratinjau Cetak QR — Meja {formatTableTag(printTarget.table_number)}
                        </h2>
                        <div className="flex gap-2">
                            <button
                                type="button"
                                onClick={() => window.print()}
                                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white"
                            >
                                Cetak Sekarang
                            </button>
                            <button
                                type="button"
                                onClick={() => setPrintTarget(null)}
                                className="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-medium text-slate-700"
                            >
                                Tutup
                            </button>
                        </div>
                    </div>
                    <div className="mx-auto flex max-w-xs flex-col items-center rounded-2xl border-2 border-slate-900 bg-white p-6 text-center">
                        <p className="text-xs font-bold tracking-widest text-slate-500 uppercase">Scan untuk Memesan</p>
                        <p className="mt-1 text-3xl font-black text-slate-900">
                            Meja {formatTableTag(printTarget.table_number)}
                        </p>
                        <div className="my-4">
                            <QrCodeSvg
                                value={printTarget.order_url}
                                size={200}
                                label={`QR Meja ${printTarget.table_number}`}
                            />
                        </div>
                        <p className="text-xs font-medium text-slate-600">
                            Pindai QR dengan kamera HP tanpa perlu login
                        </p>
                    </div>
                </div>
            )}

            <div className="flex flex-col gap-6 print:hidden">
                {feedback && (
                    <div
                        role="status"
                        className={
                            feedback.kind === 'error'
                                ? 'rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800'
                                : 'rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800'
                        }
                    >
                        {feedback.text}
                    </div>
                )}

                {/* Hero Sales Card */}
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
                    <div className="flex flex-wrap items-end justify-between gap-4">
                        <div>
                            <p className="text-xs font-semibold text-slate-500">Total Penjualan Hari Ini</p>
                            <p className="mt-1.5 text-3xl font-extrabold tracking-tight text-slate-900 tabular-nums sm:text-4xl">
                                {formatRupiah(summary.today_sales_total)}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                                {summary.today_sales_count} transaksi dibayar hari ini
                            </p>
                        </div>

                        <div className="flex flex-wrap gap-2 text-xs">
                            <Link
                                href="/admin/menus"
                                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100"
                            >
                                Menu: <span className="text-slate-900">{summary.menus_total}</span>
                                {summary.menus_unavailable > 0 && (
                                    <span className="ml-1 text-red-600">({summary.menus_unavailable} habis)</span>
                                )}
                            </Link>
                            <Link
                                href="/admin/tables"
                                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100"
                            >
                                Meja Aktif:{' '}
                                <span className="text-slate-900">
                                    {summary.tables_active}/{summary.tables_total}
                                </span>
                            </Link>
                            <Link
                                href="/admin/settings"
                                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100"
                            >
                                Pajak: <span className="text-slate-900">{formatBpPercent(summary.tax_bp)}</span>
                            </Link>
                        </div>
                    </div>
                </section>

                {/* Kelola & QR Code */}
                <section className="flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                        <h2 className="text-sm font-bold text-slate-900">Kelola & QR Code</h2>
                        <Link
                            href="/admin/tables"
                            className="text-xs font-semibold text-amber-700 hover:text-amber-800 hover:underline"
                        >
                            Kelola Semua Meja →
                        </Link>
                    </div>

                    {tables.length === 0 ? (
                        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
                            Belum ada meja terdaftar.
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {tables.slice(0, 6).map((table) => (
                                <article
                                    key={table.id}
                                    className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <h3 className="text-sm font-bold text-slate-900">
                                            Meja {formatTableTag(table.table_number)}
                                        </h3>
                                        <span
                                            className={
                                                table.is_active
                                                    ? 'rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700'
                                                    : 'rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500'
                                            }
                                        >
                                            {table.is_active ? 'Aktif' : 'Nonaktif'}
                                        </span>
                                    </div>

                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => openPrint(table)}
                                            className="flex-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                                        >
                                            Cetak QR
                                        </button>
                                        <button
                                            type="button"
                                            disabled={busyId !== null}
                                            onClick={() => void handleRegenerateQr(table)}
                                            className="flex-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-100 disabled:opacity-50"
                                        >
                                            {busyId === `qr-${table.id}` ? '...' : 'Regenerate'}
                                        </button>
                                    </div>
                                </article>
                            ))}
                        </div>
                    )}
                </section>

                {/* Kelola Menu */}
                <section className="flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                        <h2 className="text-sm font-bold text-slate-900">Kelola Menu</h2>
                        <Link
                            href="/admin/menus"
                            className="text-xs font-semibold text-amber-700 hover:text-amber-800 hover:underline"
                        >
                            Kelola Semua Menu →
                        </Link>
                    </div>

                    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
                        {menus.length === 0 ? (
                            <p className="p-6 text-center text-sm text-slate-500">Belum ada menu.</p>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-semibold text-slate-500">
                                        <tr>
                                            <th className="px-4 py-3">Menu</th>
                                            <th className="px-4 py-3">Harga</th>
                                            <th className="px-4 py-3 text-right">Tersedia</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {menus.slice(0, 8).map((menu) => (
                                            <tr key={menu.id} className="hover:bg-slate-50/60">
                                                <td className="px-4 py-3">
                                                    <div className="flex items-center gap-3">
                                                        {menu.image_url ? (
                                                            <img
                                                                src={menu.image_url}
                                                                alt={menu.name}
                                                                className="h-9 w-9 shrink-0 rounded-lg object-cover"
                                                            />
                                                        ) : (
                                                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-xs font-bold text-amber-700">
                                                                {menu.name.slice(0, 1).toUpperCase()}
                                                            </div>
                                                        )}
                                                        <div className="min-w-0">
                                                            <p className="truncate font-semibold text-slate-900">
                                                                {menu.name}
                                                            </p>
                                                            <p className="text-xs text-slate-400">{menu.category}</p>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="px-4 py-3 font-medium text-slate-700 tabular-nums">
                                                    {formatRupiah(menu.price)}
                                                </td>
                                                <td className="px-4 py-3 text-right">
                                                    <div className="inline-flex items-center gap-3">
                                                        <button
                                                            type="button"
                                                            role="switch"
                                                            aria-checked={menu.is_available}
                                                            aria-label={`Ubah ketersediaan ${menu.name}`}
                                                            disabled={busyId === `menu-${menu.id}`}
                                                            onClick={() => void handleToggleMenu(menu)}
                                                            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
                                                                menu.is_available ? 'bg-emerald-500' : 'bg-slate-300'
                                                            }`}
                                                        >
                                                            <span
                                                                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow-xs transition-transform ${
                                                                    menu.is_available
                                                                        ? 'translate-x-5.5'
                                                                        : 'translate-x-1'
                                                                }`}
                                                            />
                                                        </button>
                                                        <span
                                                            className={`w-14 text-left text-xs font-semibold ${
                                                                menu.is_available
                                                                    ? 'text-emerald-700'
                                                                    : 'text-slate-400'
                                                            }`}
                                                        >
                                                            {menu.is_available ? 'Tersedia' : 'Habis'}
                                                        </span>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                </section>
            </div>
        </AdminLayout>
    );
}
