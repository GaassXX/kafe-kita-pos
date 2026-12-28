import { Form, Head, Link, router, usePage } from '@inertiajs/react';
import { useEffect, useState } from 'react';

import type { SharedAuthProps, UserRole } from '@/types/auth';
import type { HistoryReport } from '@/types/kasir';
import { formatBpPercent, formatRupiah } from '@/types/order';

interface Props {
    report: HistoryReport;
}

const ROLE_LABELS: Record<UserRole, string> = {
    cashier: 'Kasir',
    kitchen: 'Dapur',
    admin: 'Admin',
};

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

export default function KasirRiwayat({ report }: Props) {
    const { auth } = usePage<SharedAuthProps>().props;
    const user = auth.user;

    const [from, setFrom] = useState(report.from);
    const [to, setTo] = useState(report.to);
    const [expandedSaleId, setExpandedSaleId] = useState<number | null>(null);
    const [localClock, setLocalClock] = useState('');

    useEffect(() => {
        setLocalClock(formatLocalClock(new Date()));
        const timer = window.setInterval(() => {
            setLocalClock(formatLocalClock(new Date()));
        }, 1_000);
        return () => window.clearInterval(timer);
    }, []);

    function applyFilter(event: React.FormEvent) {
        event.preventDefault();
        router.get('/kasir/riwayat', { from, to }, { preserveState: true, replace: true });
    }

    return (
        <>
            <Head title="Riwayat Transaksi" />

            <div className="min-h-screen bg-slate-100 text-slate-900">
                <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
                    <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
                        <div className="flex flex-wrap items-center gap-3">
                            <h1 className="text-lg font-extrabold tracking-tight text-slate-900 uppercase">
                                RIWAYAT TRANSAKSI
                            </h1>

                            <nav className="flex items-center gap-1.5 text-xs">
                                <Link
                                    href="/kasir"
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-700 transition hover:bg-slate-100 hover:text-slate-900"
                                >
                                    <span aria-hidden="true">←</span>
                                    <span>Antrean Kasir</span>
                                </Link>
                                {user?.role === 'admin' && (
                                    <>
                                        <Link
                                            href="/dapur"
                                            className="hidden rounded-lg px-2.5 py-1.5 font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 md:inline-flex"
                                        >
                                            Dapur
                                        </Link>
                                        <Link
                                            href="/admin"
                                            className="hidden rounded-lg px-2.5 py-1.5 font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 md:inline-flex"
                                        >
                                            Admin
                                        </Link>
                                    </>
                                )}
                            </nav>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                            {localClock && (
                                <div
                                    aria-label="Waktu setempat"
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs font-bold tracking-wide text-slate-700 tabular-nums"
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

                            {user && (
                                <div className="hidden items-center gap-2 border-l border-slate-200 pl-2.5 sm:flex">
                                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-100 text-xs font-bold text-amber-800">
                                        {user.name.slice(0, 1).toUpperCase()}
                                    </span>
                                    <div className="text-left text-xs leading-tight">
                                        <div className="font-semibold text-slate-900">{user.name}</div>
                                        {user.name.toLowerCase() !== ROLE_LABELS[user.role].toLowerCase() && (
                                            <div className="text-[11px] text-slate-500">{ROLE_LABELS[user.role]}</div>
                                        )}
                                    </div>
                                </div>
                            )}

                            <Form action="/logout" method="post">
                                {({ processing }) => (
                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-red-700 active:bg-red-800 disabled:opacity-50"
                                    >
                                        Keluar
                                    </button>
                                )}
                            </Form>
                        </div>
                    </div>
                </header>

                <main className="mx-auto flex max-w-6xl flex-col gap-5 p-4">
                    {/* Date range filter */}
                    <form
                        onSubmit={applyFilter}
                        className="flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
                    >
                        <div className="flex flex-wrap items-end gap-3">
                            <div className="flex flex-col gap-1">
                                <label htmlFor="from-date" className="text-xs font-semibold text-slate-600">
                                    Dari Tanggal (WIB)
                                </label>
                                <input
                                    id="from-date"
                                    type="date"
                                    value={from}
                                    onChange={(event) => setFrom(event.target.value)}
                                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-amber-600"
                                />
                            </div>

                            <div className="flex flex-col gap-1">
                                <label htmlFor="to-date" className="text-xs font-semibold text-slate-600">
                                    Sampai Tanggal (WIB)
                                </label>
                                <input
                                    id="to-date"
                                    type="date"
                                    value={to}
                                    onChange={(event) => setTo(event.target.value)}
                                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-amber-600"
                                />
                            </div>

                            <button
                                type="submit"
                                className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-bold text-white shadow-xs transition hover:bg-amber-700"
                            >
                                Terapkan Filter
                            </button>
                        </div>

                        <p className="text-xs text-slate-400">
                            Mode baca saja • Penjualan per tanggal pesanan, refund per tanggal refund.
                        </p>
                    </form>

                    {/* Totals summary */}
                    <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                            <p className="text-xs font-bold tracking-wide text-slate-400 uppercase">Total Penjualan</p>
                            <p className="mt-1.5 text-2xl font-extrabold text-slate-900 tabular-nums">
                                {formatRupiah(report.totals.sales_total)}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">{report.totals.sales_count} transaksi dibayar</p>
                        </div>

                        <div className="rounded-2xl border border-red-200/80 bg-white p-5 shadow-2xs">
                            <p className="text-xs font-bold tracking-wide text-red-500 uppercase">Total Refund</p>
                            <p className="mt-1.5 text-2xl font-extrabold text-red-600 tabular-nums">
                                {report.totals.refund_total > 0
                                    ? `− ${formatRupiah(report.totals.refund_total)}`
                                    : formatRupiah(0)}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                                {report.totals.refund_count} refund pada rentang tanggal
                            </p>
                        </div>

                        <div className="rounded-2xl border border-emerald-200/80 bg-white p-5 shadow-2xs">
                            <p className="text-xs font-bold tracking-wide text-emerald-600 uppercase">
                                Total Bersih (Net)
                            </p>
                            <p className="mt-1.5 text-2xl font-extrabold text-emerald-700 tabular-nums">
                                {formatRupiah(report.totals.net_total)}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                                {report.from} s.d. {report.to}
                            </p>
                        </div>
                    </section>

                    {/* Daily summaries */}
                    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
                        <div className="border-b border-slate-100 px-5 py-3.5">
                            <h2 className="text-sm font-bold text-slate-900">Ringkasan Harian</h2>
                        </div>
                        {report.daily_summaries.length === 0 ? (
                            <p className="p-8 text-center text-sm text-slate-500">
                                Tidak ada transaksi atau refund pada rentang tanggal ini.
                            </p>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead className="border-b border-slate-100 bg-slate-50/80 text-xs font-semibold text-slate-500 uppercase">
                                        <tr>
                                            <th className="px-5 py-2.5">Tanggal</th>
                                            <th className="px-5 py-2.5 text-right">Penjualan</th>
                                            <th className="px-5 py-2.5 text-right">Refund</th>
                                            <th className="px-5 py-2.5 text-right">Net Harian</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {report.daily_summaries.map((day) => (
                                            <tr key={day.date} className="hover:bg-slate-50/60">
                                                <td className="px-5 py-3 font-mono font-semibold text-slate-800">
                                                    {day.date}
                                                </td>
                                                <td className="px-5 py-3 text-right tabular-nums">
                                                    <span className="font-semibold text-slate-900">
                                                        {formatRupiah(day.sales_total)}
                                                    </span>{' '}
                                                    <span className="text-xs text-slate-400">({day.sales_count})</span>
                                                </td>
                                                <td className="px-5 py-3 text-right tabular-nums">
                                                    {day.refund_total > 0 ? (
                                                        <span className="font-semibold text-red-600">
                                                            − {formatRupiah(day.refund_total)}{' '}
                                                            <span className="text-xs font-normal">
                                                                ({day.refund_count})
                                                            </span>
                                                        </span>
                                                    ) : (
                                                        <span className="text-slate-400">Rp 0</span>
                                                    )}
                                                </td>
                                                <td className="px-5 py-3 text-right font-bold text-emerald-700 tabular-nums">
                                                    {formatRupiah(day.net_total)}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </section>

                    {/* Sales list */}
                    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
                        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
                            <h2 className="text-sm font-bold text-slate-900">
                                Daftar Transaksi Penjualan ({report.sales.length})
                            </h2>
                        </div>
                        {report.sales.length === 0 ? (
                            <p className="p-8 text-center text-sm text-slate-500">Belum ada penjualan.</p>
                        ) : (
                            <ul className="divide-y divide-slate-100">
                                {report.sales.map((sale) => {
                                    const expanded = expandedSaleId === sale.id;
                                    return (
                                        <li key={sale.id} className="px-5 py-3.5 transition hover:bg-slate-50/60">
                                            <button
                                                type="button"
                                                onClick={() => setExpandedSaleId(expanded ? null : sale.id)}
                                                className="flex w-full flex-wrap items-center justify-between gap-3 text-left"
                                            >
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="text-sm font-extrabold text-slate-900">
                                                        {sale.order_code}
                                                    </span>
                                                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                                                        Meja #{sale.table_number.replace(/^#/, '')}
                                                    </span>
                                                    <span className="font-mono text-xs text-slate-400">
                                                        {sale.business_date}
                                                    </span>
                                                    {sale.payment_method && (
                                                        <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-bold text-sky-700 uppercase">
                                                            {sale.payment_method === 'cash' ? 'Tunai' : 'QRIS'}
                                                        </span>
                                                    )}
                                                    {sale.is_voided && (
                                                        <span className="rounded-md bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">
                                                            Void
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="flex items-center gap-3">
                                                    <span className="text-sm font-bold text-slate-900 tabular-nums">
                                                        {formatRupiah(sale.total_amount)}
                                                    </span>
                                                    <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600">
                                                        {expanded ? 'Tutup' : 'Detail'}
                                                    </span>
                                                </div>
                                            </button>

                                            {expanded && (
                                                <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-xs">
                                                    <ul className="divide-y divide-slate-200/80">
                                                        {sale.items.map((item, idx) => (
                                                            <li
                                                                key={`${item.menu_name}-${idx}`}
                                                                className="flex justify-between py-1.5"
                                                            >
                                                                <span className="text-slate-800">
                                                                    <span className="font-semibold">{item.qty}×</span>{' '}
                                                                    {item.menu_name}
                                                                    {item.notes ? (
                                                                        <span className="ml-1 text-slate-500">
                                                                            ({item.notes})
                                                                        </span>
                                                                    ) : null}
                                                                </span>
                                                                <span className="font-semibold text-slate-900 tabular-nums">
                                                                    {formatRupiah(item.line_total)}
                                                                </span>
                                                            </li>
                                                        ))}
                                                    </ul>
                                                    <div className="mt-2 flex flex-col gap-1 border-t border-slate-200 pt-2 text-slate-600 tabular-nums">
                                                        <div className="flex justify-between">
                                                            <span>Subtotal</span>
                                                            <span>{formatRupiah(sale.subtotal_amount)}</span>
                                                        </div>
                                                        {sale.tax_amount > 0 && (
                                                            <div className="flex justify-between">
                                                                <span>Pajak ({formatBpPercent(sale.tax_bp)})</span>
                                                                <span>{formatRupiah(sale.tax_amount)}</span>
                                                            </div>
                                                        )}
                                                        {sale.service_amount > 0 && (
                                                            <div className="flex justify-between">
                                                                <span>
                                                                    Service ({formatBpPercent(sale.service_bp)})
                                                                </span>
                                                                <span>{formatRupiah(sale.service_amount)}</span>
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </section>

                    {/* Separate Refunds list */}
                    <section className="overflow-hidden rounded-2xl border border-red-200/80 bg-white shadow-2xs">
                        <div className="border-b border-red-100 bg-red-50/60 px-5 py-3.5">
                            <h2 className="text-sm font-bold text-red-800">Daftar Refund ({report.refunds.length})</h2>
                        </div>
                        {report.refunds.length === 0 ? (
                            <p className="p-8 text-center text-sm text-slate-500">
                                Tidak ada refund pada rentang tanggal ini.
                            </p>
                        ) : (
                            <ul className="divide-y divide-slate-100">
                                {report.refunds.map((refund) => (
                                    <li
                                        key={refund.id}
                                        className="flex flex-wrap items-start justify-between gap-3 px-5 py-4 text-sm"
                                    >
                                        <div>
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="font-bold text-slate-900">{refund.order_code}</span>
                                                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                                                    Meja #{refund.table_number.replace(/^#/, '')}
                                                </span>
                                                <span className="rounded-md bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700 uppercase">
                                                    {refund.refund_method}
                                                </span>
                                            </div>
                                            <p className="mt-1 text-xs text-slate-600">
                                                Tanggal refund: <span className="font-mono">{refund.refund_date}</span>{' '}
                                                (pesanan asal: <span className="font-mono">{refund.business_date}</span>
                                                ){refund.refunded_by_name && ` · Petugas: ${refund.refunded_by_name}`}
                                            </p>
                                            {refund.cancel_reason && (
                                                <p className="mt-0.5 text-xs text-red-700">
                                                    Alasan: {refund.cancel_reason}
                                                </p>
                                            )}
                                        </div>

                                        <div className="text-right tabular-nums">
                                            <p className="font-bold text-red-600">
                                                − {formatRupiah(refund.refund_amount)}
                                            </p>
                                            <p className="text-xs text-slate-500">
                                                dari {formatRupiah(refund.total_amount)}
                                            </p>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                </main>
            </div>
        </>
    );
}
