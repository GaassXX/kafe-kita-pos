import { Form, Head } from '@inertiajs/react';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { KdsCancelledNotice, KdsOrder, KdsSnapshot } from '@/types/dapur';
import { readXsrfToken } from '@/types/order';

interface Props {
    initialKds: KdsSnapshot;
}

const BASE_POLL_MS = 3_000;
const MAX_POLL_MS = 15_000;
const WARNING_AGE_SECONDS = 10 * 60;
const DANGER_AGE_SECONDS = 15 * 60;
const CANCEL_BANNER_TTL_MS = 30_000;

interface ActiveCancelBanner extends KdsCancelledNotice {
    expiresAt: number;
}

function formatDuration(seconds: number): string {
    const safe = Math.max(0, Math.floor(seconds));
    const minutes = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatTableTag(tableNumber: string): string {
    return tableNumber.startsWith('#') ? tableNumber : `#${tableNumber}`;
}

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

function playTone(frequency: number, duration: number) {
    if (typeof window === 'undefined') {
        return;
    }

    const AudioCtx =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
        return;
    }

    try {
        const ctx = new AudioCtx();
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.type = 'triangle';
        oscillator.frequency.setValueAtTime(frequency, ctx.currentTime);
        gain.gain.setValueAtTime(0.1, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
        oscillator.connect(gain);
        gain.connect(ctx.destination);
        oscillator.start();
        oscillator.stop(ctx.currentTime + duration);
    } catch {
        // Audio playback may require a prior user gesture.
    }
}

function cardStyle(order: KdsOrder): {
    border: string;
    badge: string;
    statusLabel: string;
    buttonLabel: string;
    buttonClass: string;
} {
    switch (order.kitchen_status) {
        case 'pending':
            return {
                border: 'border-slate-600/80 ring-1 ring-amber-500/20',
                badge: 'bg-amber-500 text-white',
                statusLabel: 'BARU',
                buttonLabel: 'MULAI MASAK',
                buttonClass: 'bg-white text-slate-900 hover:bg-slate-100 active:bg-slate-200',
            };
        case 'cooking':
            return {
                border: 'border-slate-700/80 ring-1 ring-orange-500/20',
                badge: 'bg-orange-500 text-white',
                statusLabel: 'DIMASAK',
                buttonLabel: 'SELESAI / SIAP',
                buttonClass: 'bg-white text-slate-900 hover:bg-slate-100 active:bg-slate-200',
            };
        case 'ready':
            return {
                border: 'border-slate-700/70 ring-1 ring-emerald-500/20',
                badge: 'bg-emerald-500 text-white',
                statusLabel: 'SIAP',
                buttonLabel: 'SUDAH DIANTAR',
                buttonClass:
                    'border border-slate-600/80 bg-slate-800/70 text-slate-200 hover:bg-slate-700/80 active:bg-slate-700',
            };
        default:
            return {
                border: 'border-slate-700',
                badge: 'bg-slate-600 text-white',
                statusLabel: 'SELESAI',
                buttonLabel: 'SELESAI',
                buttonClass: 'bg-slate-700 text-white',
            };
    }
}

export default function DapurIndex({ initialKds }: Props) {
    const [orders, setOrders] = useState<KdsOrder[]>(initialKds.orders);
    const [elapsedSinceFetch, setElapsedSinceFetch] = useState(0);
    const [localClock, setLocalClock] = useState<string>('');
    const [offline, setOffline] = useState(false);
    const [advancingId, setAdvancingId] = useState<number | null>(null);
    const [banners, setBanners] = useState<ActiveCancelBanner[]>([]);
    const [notice, setNotice] = useState<string | null>(null);
    const [wakeLockActive, setWakeLockActive] = useState(false);

    const failureCountRef = useRef(0);
    const knownOrderIdsRef = useRef<Set<number>>(new Set(initialKds.orders.map((order) => order.id)));
    const seenCancelIdsRef = useRef<Set<number>>(new Set(initialKds.recently_cancelled.map((item) => item.id)));
    const wakeLockRef = useRef<WakeLockSentinel | null>(null);

    useEffect(() => {
        setLocalClock(formatLocalClock(new Date()));
        const timer = window.setInterval(() => {
            setElapsedSinceFetch((prev) => prev + 1);
            const now = Date.now();
            setLocalClock(formatLocalClock(new Date(now)));
            setBanners((prev) => prev.filter((banner) => banner.expiresAt > now));
        }, 1_000);
        return () => window.clearInterval(timer);
    }, []);

    const requestWakeLock = useCallback(async () => {
        if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
            return;
        }
        try {
            const sentinel = await navigator.wakeLock.request('screen');
            wakeLockRef.current = sentinel;
            setWakeLockActive(true);
            sentinel.addEventListener('release', () => {
                setWakeLockActive(false);
            });
        } catch {
            setWakeLockActive(false);
        }
    }, []);

    useEffect(() => {
        void requestWakeLock();

        function handleVisibility() {
            if (document.visibilityState === 'visible') {
                void requestWakeLock();
            }
        }

        document.addEventListener('visibilitychange', handleVisibility);
        return () => {
            document.removeEventListener('visibilitychange', handleVisibility);
            void wakeLockRef.current?.release().catch(() => {});
        };
    }, [requestWakeLock]);

    const fetchKds = useCallback(async () => {
        const response = await fetch('/dapur', {
            headers: { Accept: 'application/json' },
            cache: 'no-store',
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const fresh = (await response.json()) as KdsSnapshot;

        const hasNewOrder = fresh.orders.some((order) => !knownOrderIdsRef.current.has(order.id));
        if (hasNewOrder) {
            playTone(784, 0.25);
        }

        const freshCancels = fresh.recently_cancelled.filter((item) => !seenCancelIdsRef.current.has(item.id));
        if (freshCancels.length > 0) {
            playTone(330, 0.45);
            const expiresAt = Date.now() + CANCEL_BANNER_TTL_MS;
            for (const item of freshCancels) {
                seenCancelIdsRef.current.add(item.id);
            }
            setBanners((prev) => [...freshCancels.map((item) => ({ ...item, expiresAt })), ...prev]);
        }

        knownOrderIdsRef.current = new Set(fresh.orders.map((order) => order.id));
        setOrders(fresh.orders);
        setElapsedSinceFetch(0);
    }, []);

    useEffect(() => {
        let cancelled = false;
        let timeoutId: number | undefined;

        async function tick() {
            if (cancelled || document.visibilityState === 'hidden') {
                return;
            }

            try {
                await fetchKds();
                if (cancelled) {
                    return;
                }
                failureCountRef.current = 0;
                setOffline(false);
                timeoutId = window.setTimeout(() => void tick(), BASE_POLL_MS);
            } catch {
                if (cancelled) {
                    return;
                }
                failureCountRef.current += 1;
                setOffline(true);
                const delay = Math.min(MAX_POLL_MS, BASE_POLL_MS * (failureCountRef.current + 1));
                timeoutId = window.setTimeout(() => void tick(), delay);
            }
        }

        timeoutId = window.setTimeout(() => void tick(), BASE_POLL_MS);

        function handleVisibilityChange() {
            if (document.visibilityState === 'visible') {
                if (timeoutId !== undefined) {
                    window.clearTimeout(timeoutId);
                }
                void tick();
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
    }, [fetchKds]);

    async function handleAdvance(order: KdsOrder) {
        if (advancingId !== null) {
            return;
        }

        setAdvancingId(order.id);
        setNotice(null);

        try {
            const response = await fetch(`/dapur/orders/${order.id}/advance`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'X-XSRF-TOKEN': readXsrfToken(),
                },
                body: JSON.stringify({ from_status: order.kitchen_status }),
            });

            if (response.status === 409) {
                const data = (await response.json().catch(() => ({}))) as { message?: string };
                setNotice(data.message ?? 'Status pesanan sudah berubah. Memuat ulang layar...');
            } else if (!response.ok) {
                setNotice('Gagal memperbarui status pesanan. Coba lagi.');
            }

            await fetchKds().catch(() => setOffline(true));
        } catch {
            setOffline(true);
            setNotice('Koneksi terputus saat memperbarui status.');
        } finally {
            setAdvancingId(null);
        }
    }

    return (
        <>
            <Head title="DAPUR (KDS)" />

            <div className="flex min-h-screen flex-col bg-[#0B1324] text-slate-50">
                <header className="sticky top-0 z-20 border-b border-slate-800/90 bg-[#141E33]">
                    <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                        <div className="flex flex-wrap items-center gap-3">
                            <h1 className="text-base font-extrabold tracking-wide text-white sm:text-lg">
                                DAPUR (KDS) <span className="text-slate-400">•</span>{' '}
                                <span className="font-semibold text-slate-200">
                                    {orders.length} Pesanan Aktif - FIFO
                                </span>
                            </h1>

                            <span
                                className={
                                    offline
                                        ? 'inline-flex items-center gap-1.5 rounded-full bg-red-600/20 px-2.5 py-0.5 text-xs font-bold text-red-300 ring-1 ring-red-500/40'
                                        : 'inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-bold text-emerald-300 ring-1 ring-emerald-500/30'
                                }
                            >
                                <span
                                    className={
                                        offline
                                            ? 'h-2 w-2 rounded-full bg-red-400'
                                            : 'h-2 w-2 rounded-full bg-emerald-400'
                                    }
                                />
                                {offline ? 'TERPUTUS' : 'LIVE'}
                            </span>
                        </div>

                        <div className="flex items-center gap-2.5">
                            {localClock && (
                                <div
                                    aria-label="Waktu setempat"
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/80 px-3 py-2 font-mono text-xs font-bold tracking-wide text-slate-100 tabular-nums"
                                >
                                    <svg
                                        className="h-3.5 w-3.5 text-amber-400"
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

                            <button
                                type="button"
                                onClick={() => void requestWakeLock()}
                                title={
                                    wakeLockActive
                                        ? 'Layar dijaga tetap menyala'
                                        : 'Klik untuk mencegah layar tidur otomatis'
                                }
                                className={
                                    wakeLockActive
                                        ? 'inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25'
                                        : 'inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700'
                                }
                            >
                                <svg
                                    className="h-3.5 w-3.5"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                >
                                    <circle cx="12" cy="12" r="4" />
                                    <path d="M12 2v2" />
                                    <path d="M12 20v2" />
                                    <path d="m4.93 4.93 1.41 1.41" />
                                    <path d="m17.66 17.66 1.41 1.41" />
                                    <path d="M2 12h2" />
                                    <path d="M20 12h2" />
                                    <path d="m6.34 17.66-1.41 1.41" />
                                    <path d="m19.07 4.93-1.41 1.41" />
                                </svg>
                                <span>{wakeLockActive ? 'Always On' : 'Layar Auto'}</span>
                            </button>

                            <Form action="/logout" method="post">
                                {({ processing }) => (
                                    <button
                                        type="submit"
                                        disabled={processing}
                                        className="rounded-lg bg-red-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-red-700 active:bg-red-800 disabled:opacity-50"
                                    >
                                        Keluar
                                    </button>
                                )}
                            </Form>
                        </div>
                    </div>
                </header>

                {/* Red cancellation banners (±30 seconds) */}
                {banners.length > 0 && (
                    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-2 px-5 pt-4">
                        {banners.map((banner) => (
                            <div
                                key={banner.id}
                                role="alert"
                                className="flex items-center justify-between gap-4 rounded-xl border-2 border-red-400 bg-red-600 px-5 py-4 text-white shadow-lg"
                            >
                                <div>
                                    <p className="text-lg font-black tracking-wide">
                                        Pesanan {banner.order_code} (Meja {banner.table_number}) DIBATALKAN, jangan
                                        dimasak!
                                    </p>
                                    {banner.cancel_reason && (
                                        <p className="mt-0.5 text-sm font-semibold text-red-100">
                                            Alasan: {banner.cancel_reason}
                                        </p>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setBanners((prev) => prev.filter((item) => item.id !== banner.id))}
                                    className="shrink-0 rounded-lg bg-red-900/70 px-4 py-2 text-xs font-bold text-white hover:bg-red-900"
                                >
                                    Tutup
                                </button>
                            </div>
                        ))}
                    </div>
                )}

                {notice && (
                    <div className="mx-auto w-full max-w-[1600px] px-5 pt-3">
                        <div
                            role="status"
                            className="flex items-center justify-between rounded-xl border border-amber-500/50 bg-amber-950/60 px-4 py-3 text-sm font-semibold text-amber-200"
                        >
                            <span>{notice}</span>
                            <button type="button" onClick={() => setNotice(null)} className="ml-4 underline">
                                Tutup
                            </button>
                        </div>
                    </div>
                )}

                <main className="mx-auto w-full max-w-[1600px] flex-1 p-5">
                    {orders.length === 0 ? (
                        <div className="flex min-h-[60vh] items-center justify-center rounded-2xl border border-slate-800 bg-[#152036]/60 p-8 text-center">
                            <div>
                                <p className="text-xl font-bold text-slate-200">Belum ada pesanan masuk dapur</p>
                                <p className="mt-2 text-sm text-slate-400">
                                    Pesanan yang sudah dibayar di kasir akan muncul otomatis secara FIFO di sini.
                                </p>
                            </div>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                            {orders.map((order) => {
                                const style = cardStyle(order);
                                const liveAge = order.age_seconds + elapsedSinceFetch;
                                const timerClass =
                                    liveAge > DANGER_AGE_SECONDS
                                        ? 'text-red-400 font-bold'
                                        : liveAge > WARNING_AGE_SECONDS
                                          ? 'text-amber-300 font-bold'
                                          : 'text-slate-400';

                                return (
                                    <article
                                        key={order.id}
                                        className={`flex flex-col justify-between overflow-hidden rounded-xl border bg-[#152036] shadow-md ${style.border}`}
                                    >
                                        <div>
                                            <div className="flex items-start justify-between gap-3 border-b border-slate-700/70 px-5 py-4">
                                                <div>
                                                    <h2 className="text-base font-extrabold tracking-wide text-white uppercase">
                                                        MEJA {formatTableTag(order.table_number)} | {order.order_code}
                                                    </h2>
                                                    <p className={`mt-1 font-mono text-sm tabular-nums ${timerClass}`}>
                                                        {formatDuration(liveAge)}
                                                    </p>
                                                </div>

                                                <span
                                                    className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] font-extrabold tracking-wide uppercase ${style.badge}`}
                                                >
                                                    {style.statusLabel}
                                                </span>
                                            </div>

                                            <ul className="space-y-2.5 px-5 py-4">
                                                {order.items.map((item, idx) => (
                                                    <li
                                                        key={`${item.menu_name}-${idx}`}
                                                        className="text-sm sm:text-base"
                                                    >
                                                        <p className="font-semibold text-slate-100">
                                                            <span className="mr-2 text-slate-400">•</span>
                                                            {item.qty}x {item.menu_name}
                                                        </p>
                                                        {item.notes && (
                                                            <p className="mt-0.5 pl-4 text-xs font-medium text-amber-300/90 sm:text-sm">
                                                                ({item.notes})
                                                            </p>
                                                        )}
                                                    </li>
                                                ))}
                                            </ul>
                                        </div>

                                        <div className="px-5 pt-2 pb-5">
                                            <button
                                                type="button"
                                                disabled={advancingId !== null}
                                                onClick={() => void handleAdvance(order)}
                                                className={`min-h-12 w-full rounded-lg px-4 py-3 text-sm font-extrabold tracking-wide uppercase transition disabled:opacity-50 ${style.buttonClass}`}
                                            >
                                                {advancingId === order.id ? 'MEMPERBARUI...' : style.buttonLabel}
                                            </button>
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    )}
                </main>
            </div>
        </>
    );
}
