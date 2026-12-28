import { Head, Link } from '@inertiajs/react';
import { useEffect, useRef, useState } from 'react';

import { formatBpPercent, formatRupiah, readXsrfToken, type PublicOrderStatus } from '@/types/order';

interface Props {
    order: PublicOrderStatus;
}

const BASE_POLL_MS = 5_000;
const MAX_POLL_MS = 15_000;

function formatCountdown(seconds: number): string {
    const safe = Math.max(0, seconds);
    const minutes = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function statusPresentation(order: PublicOrderStatus): {
    badge: string;
    headline: string;
    detail: string;
    pillClass: string;
} {
    if (order.order_status === 'waiting') {
        return {
            badge: 'MENUNGGU KONFIRMASI',
            headline: 'Silakan ke kasir untuk konfirmasi dan bayar',
            detail: 'Tunjukkan kode pesanan Anda ke kasir agar pesanan segera diproses dapur.',
            pillClass: 'border-amber-200 bg-amber-50 text-amber-800',
        };
    }

    if (order.order_status === 'accepted') {
        switch (order.kitchen_status) {
            case 'pending':
                return {
                    badge: 'DITERIMA',
                    headline: 'Pembayaran diterima, pesanan masuk dapur',
                    detail: 'Pesanan Anda sedang antre untuk disiapkan.',
                    pillClass: 'border-sky-200 bg-sky-50 text-sky-800',
                };
            case 'cooking':
                return {
                    badge: 'SEDANG DIMASAK',
                    headline: 'Pesanan sedang dimasak',
                    detail: 'Dapur sedang menyiapkan pesanan Anda.',
                    pillClass: 'border-orange-200 bg-orange-50 text-orange-800',
                };
            case 'ready':
                return {
                    badge: 'PESANAN SIAP',
                    headline: 'Pesanan Anda sudah siap',
                    detail: 'Pesanan akan segera diantar ke meja Anda.',
                    pillClass: 'border-emerald-200 bg-emerald-50 text-emerald-800',
                };
            case 'served':
                return {
                    badge: 'SELESAI',
                    headline: 'Selamat menikmati!',
                    detail: 'Terima kasih telah memesan.',
                    pillClass: 'border-emerald-200 bg-emerald-50 text-emerald-800',
                };
        }
    }

    switch (order.cancel_type) {
        case 'rejected':
            return {
                badge: 'DITOLAK KASIR',
                headline: 'Pesanan ditolak oleh kasir',
                detail: order.cancel_reason ?? 'Silakan hubungi kasir untuk informasi lebih lanjut.',
                pillClass: 'border-red-200 bg-red-50 text-red-800',
            };
        case 'cashier':
            return {
                badge: 'DIBATALKAN KASIR',
                headline: 'Pesanan dibatalkan oleh kasir',
                detail: order.cancel_reason ?? 'Pengembalian dana diproses manual oleh kasir.',
                pillClass: 'border-red-200 bg-red-50 text-red-800',
            };
        case 'expired':
            return {
                badge: 'KEDALUWARSA',
                headline: 'Pesanan kedaluwarsa (melewati 15 menit)',
                detail: 'Silakan buat pesanan baru jika masih ingin memesan.',
                pillClass: 'border-slate-200 bg-slate-100 text-slate-700',
            };
        default:
            return {
                badge: 'DIBATALKAN',
                headline: 'Pesanan telah dibatalkan',
                detail: 'Anda dapat membuat pesanan baru kapan saja.',
                pillClass: 'border-slate-200 bg-slate-100 text-slate-700',
            };
    }
}

export default function OrderStatusPage({ order: initialOrder }: Props) {
    const [order, setOrder] = useState<PublicOrderStatus>(initialOrder);
    const [remainingSeconds, setRemainingSeconds] = useState<number>(initialOrder.remaining_seconds);
    const [offline, setOffline] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const [confirmingCancel, setConfirmingCancel] = useState(false);
    const [feedback, setFeedback] = useState<string | null>(null);
    const failureCountRef = useRef(0);

    useEffect(() => {
        setOrder(initialOrder);
        setRemainingSeconds(initialOrder.remaining_seconds);
    }, [initialOrder]);

    useEffect(() => {
        if (order.order_status !== 'waiting' || remainingSeconds <= 0) {
            return;
        }

        const timer = window.setInterval(() => {
            setRemainingSeconds((prev) => Math.max(0, prev - 1));
        }, 1_000);

        return () => window.clearInterval(timer);
    }, [order.order_status, remainingSeconds]);

    useEffect(() => {
        if (order.is_terminal) {
            return;
        }

        let cancelled = false;
        let timeoutId: number | undefined;

        async function fetchStatus() {
            if (cancelled || document.visibilityState === 'hidden') {
                return;
            }

            try {
                const response = await fetch(`/order/status/${encodeURIComponent(order.status_token)}`, {
                    headers: { Accept: 'application/json' },
                    cache: 'no-store',
                });

                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }

                const fresh = (await response.json()) as PublicOrderStatus;
                if (cancelled) {
                    return;
                }

                failureCountRef.current = 0;
                setOffline(false);
                setOrder(fresh);
                setRemainingSeconds(fresh.remaining_seconds);

                if (!fresh.is_terminal) {
                    timeoutId = window.setTimeout(() => void fetchStatus(), BASE_POLL_MS);
                }
            } catch {
                if (cancelled) {
                    return;
                }
                failureCountRef.current += 1;
                setOffline(true);
                const delay = Math.min(MAX_POLL_MS, BASE_POLL_MS * (failureCountRef.current + 1));
                timeoutId = window.setTimeout(() => void fetchStatus(), delay);
            }
        }

        timeoutId = window.setTimeout(() => void fetchStatus(), BASE_POLL_MS);

        function handleVisibilityChange() {
            if (document.visibilityState === 'visible') {
                if (timeoutId !== undefined) {
                    window.clearTimeout(timeoutId);
                }
                void fetchStatus();
            }
        }

        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            cancelled = true;
            if (timeoutId !== undefined) {
                window.clearTimeout(timeoutId);
            }
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [order.is_terminal, order.status_token]);

    async function handleCancel() {
        if (cancelling) {
            return;
        }

        setCancelling(true);
        setFeedback(null);

        try {
            const response = await fetch(`/order/status/${encodeURIComponent(order.status_token)}/cancel`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'X-XSRF-TOKEN': readXsrfToken(),
                },
            });

            const data = (await response.json().catch(() => ({}))) as {
                message?: string;
                order?: PublicOrderStatus;
            };

            if (data.order) {
                setOrder(data.order);
                setRemainingSeconds(data.order.remaining_seconds);
            }

            if (response.status === 409) {
                setFeedback(data.message ?? 'Status pesanan sudah berubah dan tidak dapat dibatalkan.');
            } else if (!response.ok) {
                setFeedback(data.message ?? 'Gagal membatalkan pesanan. Silakan coba lagi.');
            }
        } catch {
            setFeedback('Koneksi terputus saat membatalkan pesanan. Silakan coba lagi.');
        } finally {
            setCancelling(false);
            setConfirmingCancel(false);
        }
    }

    const presentation = statusPresentation(order);

    return (
        <>
            <Head title={`Status Pesanan ${order.order_code}`} />

            <div className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900">
                <main className="mx-auto flex max-w-md flex-col gap-4">
                    {offline && (
                        <div
                            role="status"
                            className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900"
                        >
                            Koneksi terganggu. Menampilkan status terakhir, mencoba menghubungkan ulang...
                        </div>
                    )}

                    <section className="rounded-3xl border border-slate-200/80 bg-white px-6 py-8 text-center shadow-xs">
                        <p className="text-xs font-bold tracking-widest text-slate-400 uppercase">STATUS PESANAN</p>
                        <p className="mt-2 text-5xl font-extrabold tracking-tight text-slate-900 tabular-nums">
                            {order.order_code}
                        </p>

                        <div className="mt-4 flex justify-center">
                            <span
                                className={`inline-flex items-center rounded-full border px-3.5 py-1 text-xs font-bold tracking-wide uppercase ${presentation.pillClass}`}
                            >
                                {presentation.badge}
                            </span>
                        </div>

                        <p className="mt-4 text-sm font-semibold text-slate-800">{presentation.headline}</p>
                        <p className="mt-1 text-xs leading-relaxed text-slate-500">{presentation.detail}</p>

                        <div className="mt-5 flex items-center justify-center gap-3 text-xs text-slate-500">
                            <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                                Meja #{order.table_number.replace(/^#/, '')}
                            </span>
                            {order.order_status === 'waiting' && (
                                <span className="rounded-lg bg-amber-50 px-2.5 py-1 font-mono font-semibold text-amber-800">
                                    Sisa {formatCountdown(remainingSeconds)}
                                </span>
                            )}
                        </div>
                    </section>

                    {feedback && (
                        <p
                            role="alert"
                            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                        >
                            {feedback}
                        </p>
                    )}

                    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs">
                        <h2 className="text-xs font-bold tracking-wide text-slate-500 uppercase">Rincian Pesanan</h2>

                        <ul className="mt-3 divide-y divide-slate-100">
                            {order.items.map((item, idx) => (
                                <li
                                    key={`${item.menu_name}-${idx}`}
                                    className="flex items-start justify-between gap-3 py-2.5"
                                >
                                    <div className="min-w-0">
                                        <p className="text-sm font-semibold text-slate-900">
                                            {item.qty}× {item.menu_name}
                                        </p>
                                        {item.notes && <p className="mt-0.5 text-xs text-slate-500">({item.notes})</p>}
                                    </div>
                                    <p className="shrink-0 text-sm font-semibold text-slate-800 tabular-nums">
                                        {formatRupiah(item.line_total)}
                                    </p>
                                </li>
                            ))}
                        </ul>

                        <dl className="mt-3 flex flex-col gap-1.5 border-t border-slate-200 pt-3 text-sm tabular-nums">
                            <div className="flex justify-between text-slate-600">
                                <dt>Subtotal</dt>
                                <dd>{formatRupiah(order.subtotal_amount)}</dd>
                            </div>
                            {order.tax_amount > 0 && (
                                <div className="flex justify-between text-slate-600">
                                    <dt>Pajak ({formatBpPercent(order.tax_bp)})</dt>
                                    <dd>{formatRupiah(order.tax_amount)}</dd>
                                </div>
                            )}
                            {order.service_amount > 0 && (
                                <div className="flex justify-between text-slate-600">
                                    <dt>Service ({formatBpPercent(order.service_bp)})</dt>
                                    <dd>{formatRupiah(order.service_amount)}</dd>
                                </div>
                            )}
                            <div className="mt-1 flex justify-between border-t border-slate-200 pt-2 text-base font-bold text-slate-900">
                                <dt>Total</dt>
                                <dd>{formatRupiah(order.total_amount)}</dd>
                            </div>
                        </dl>
                    </section>

                    <div className="flex flex-col gap-2.5">
                        {order.order_status === 'waiting' &&
                            (confirmingCancel ? (
                                <div className="rounded-xl border border-red-200 bg-red-50 p-4">
                                    <p className="text-sm font-medium text-red-900">
                                        Yakin ingin membatalkan pesanan {order.order_code}?
                                    </p>
                                    <div className="mt-3 flex gap-2">
                                        <button
                                            type="button"
                                            disabled={cancelling}
                                            onClick={() => void handleCancel()}
                                            className="flex-1 rounded-lg bg-red-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                                        >
                                            {cancelling ? 'Membatalkan...' : 'Ya, Batalkan'}
                                        </button>
                                        <button
                                            type="button"
                                            disabled={cancelling}
                                            onClick={() => setConfirmingCancel(false)}
                                            className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                                        >
                                            Tidak
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => setConfirmingCancel(true)}
                                    className="w-full rounded-xl border border-red-200 bg-white px-4 py-3 text-sm font-semibold text-red-600 hover:bg-red-50"
                                >
                                    Batalkan Pesanan
                                </button>
                            ))}

                        <Link
                            href={`/order/${order.qr_token}`}
                            className="w-full rounded-xl bg-amber-600 px-4 py-3 text-center text-sm font-bold text-white shadow-xs hover:bg-amber-700"
                        >
                            Pesan Lagi
                        </Link>
                    </div>
                </main>
            </div>
        </>
    );
}
