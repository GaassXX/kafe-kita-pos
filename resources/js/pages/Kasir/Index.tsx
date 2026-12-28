import { Form, Head, Link, usePage } from '@inertiajs/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { SharedAuthProps, UserRole } from '@/types/auth';
import type {
    KasirFilter,
    KasirMenu,
    KasirOrder,
    KasirQueueSnapshot,
    PaymentMethod,
    UnavailableMenu,
} from '@/types/kasir';
import { formatBpPercent, formatRupiah, readXsrfToken } from '@/types/order';

interface Props {
    initialQueue: KasirQueueSnapshot;
}

const BASE_POLL_MS = 3_000;
const MAX_POLL_MS = 15_000;

const ROLE_LABELS: Record<UserRole, string> = {
    cashier: 'Kasir',
    kitchen: 'Dapur',
    admin: 'Admin',
};

const FILTER_TABS: { key: KasirFilter; label: string }[] = [
    { key: 'waiting', label: 'Menunggu' },
    { key: 'active', label: 'Semua Aktif' },
    { key: 'in_kitchen', label: 'Dimasak' },
    { key: 'ready', label: 'Siap' },
    { key: 'served', label: 'Selesai' },
    { key: 'cancelled', label: 'Dibatalkan' },
];

function formatDuration(seconds: number): string {
    const safe = Math.max(0, Math.floor(seconds));
    const minutes = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatNumberInput(raw: string): string {
    const digits = raw.replace(/[^\d]/g, '');
    if (!digits) {
        return '';
    }
    return Number.parseInt(digits, 10).toLocaleString('id-ID');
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

function formatTableTag(tableNumber: string): string {
    return tableNumber.startsWith('#') ? tableNumber : `#${tableNumber}`;
}

function formatOrderTime(iso: string): string {
    try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) {
            return '';
        }
        return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false });
    } catch {
        return '';
    }
}

function orderStatusLabel(order: KasirOrder): { text: string; tone: string } {
    if (order.order_status === 'waiting') {
        return { text: 'MENUNGGU', tone: 'bg-amber-500 text-white' };
    }

    if (order.order_status === 'accepted') {
        switch (order.kitchen_status) {
            case 'pending':
                return { text: 'BARU', tone: 'bg-sky-600 text-white' };
            case 'cooking':
                return { text: 'DIMASAK', tone: 'bg-orange-500 text-white' };
            case 'ready':
                return { text: 'SIAP', tone: 'bg-emerald-600 text-white' };
            case 'served':
                return { text: 'SELESAI', tone: 'bg-slate-200 text-slate-700' };
        }
    }

    switch (order.cancel_type) {
        case 'rejected':
            return { text: 'DITOLAK', tone: 'bg-red-600 text-white' };
        case 'expired':
            return { text: 'HANGUS', tone: 'bg-slate-200 text-slate-700' };
        case 'cashier':
            return { text: 'VOID', tone: 'bg-red-600 text-white' };
        default:
            return { text: 'BATAL', tone: 'bg-slate-200 text-slate-700' };
    }
}

function playNotificationBeep() {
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
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(880, ctx.currentTime);
        gain.gain.setValueAtTime(0.08, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
        oscillator.connect(gain);
        gain.connect(ctx.destination);
        oscillator.start();
        oscillator.stop(ctx.currentTime + 0.25);
    } catch {
        // Browser may block audio until user interaction.
    }
}

export default function KasirIndex({ initialQueue }: Props) {
    const { auth } = usePage<SharedAuthProps>().props;
    const user = auth.user;

    const [queue, setQueue] = useState<KasirQueueSnapshot>(initialQueue);
    const [filter, setFilter] = useState<KasirFilter>(initialQueue.filter);
    const [selectedOrderId, setSelectedOrderId] = useState<number | null>(initialQueue.orders[0]?.id ?? null);
    const [elapsedSinceFetch, setElapsedSinceFetch] = useState(0);
    const [localClock, setLocalClock] = useState('');
    const [offline, setOffline] = useState(false);
    const [newWaitingFlash, setNewWaitingFlash] = useState(false);

    // Accept / payment form state
    const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
    const [cashReceivedText, setCashReceivedText] = useState('');
    const [qrisConfirmed, setQrisConfirmed] = useState(false);
    const [rejectReason, setRejectReason] = useState('');
    const [showRejectBox, setShowRejectBox] = useState(false);
    const [voidOpen, setVoidOpen] = useState(false);
    const [voidStep, setVoidStep] = useState<1 | 2>(1);
    const [voidReason, setVoidReason] = useState('');
    const [voidMethod, setVoidMethod] = useState<PaymentMethod>('cash');
    const [voidAmountText, setVoidAmountText] = useState('');
    const [unavailableWarning, setUnavailableWarning] = useState<UnavailableMenu[] | null>(null);
    const [busyAction, setBusyAction] = useState<string | null>(null);
    const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

    // Menu availability drawer
    const [menuDrawerOpen, setMenuDrawerOpen] = useState(false);
    const [menuSearch, setMenuSearch] = useState('');
    const [togglingMenuId, setTogglingMenuId] = useState<number | null>(null);

    const failureCountRef = useRef(0);
    const knownWaitingIdsRef = useRef<Set<number>>(
        new Set(initialQueue.orders.filter((order) => order.order_status === 'waiting').map((order) => order.id)),
    );
    const prevWaitingCountRef = useRef<number>(initialQueue.counts.waiting);

    const selectedOrder = useMemo(() => {
        if (queue.orders.length === 0) {
            return null;
        }
        return queue.orders.find((order) => order.id === selectedOrderId) ?? queue.orders[0];
    }, [queue.orders, selectedOrderId]);

    useEffect(() => {
        setPaymentMethod('cash');
        setCashReceivedText('');
        setQrisConfirmed(false);
        setRejectReason('');
        setShowRejectBox(false);
        setVoidOpen(false);
        setVoidStep(1);
        setVoidReason('');
        setVoidMethod(selectedOrder?.payment_method ?? 'cash');
        setVoidAmountText(selectedOrder ? selectedOrder.total_amount.toLocaleString('id-ID') : '');
        setUnavailableWarning(null);
    }, [selectedOrder?.id, selectedOrder?.payment_method, selectedOrder?.total_amount]);

    useEffect(() => {
        setLocalClock(formatLocalClock(new Date()));
        const timer = window.setInterval(() => {
            setElapsedSinceFetch((prev) => prev + 1);
            setLocalClock(formatLocalClock(new Date()));
        }, 1_000);
        return () => window.clearInterval(timer);
    }, []);

    const fetchQueue = useCallback(async (targetFilter: KasirFilter) => {
        const response = await fetch(`/kasir?status=${encodeURIComponent(targetFilter)}`, {
            headers: { Accept: 'application/json' },
            cache: 'no-store',
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const fresh = (await response.json()) as KasirQueueSnapshot;

        const hasNewWaiting =
            fresh.counts.waiting > prevWaitingCountRef.current ||
            fresh.orders.some((order) => order.order_status === 'waiting' && !knownWaitingIdsRef.current.has(order.id));

        if (hasNewWaiting) {
            playNotificationBeep();
            setNewWaitingFlash(true);
            window.setTimeout(() => setNewWaitingFlash(false), 3_000);
        }

        prevWaitingCountRef.current = fresh.counts.waiting;
        if (targetFilter === 'waiting' || targetFilter === 'active') {
            knownWaitingIdsRef.current = new Set(
                fresh.orders.filter((order) => order.order_status === 'waiting').map((order) => order.id),
            );
        }

        setQueue(fresh);
        setElapsedSinceFetch(0);
        setSelectedOrderId((current) => {
            if (current && fresh.orders.some((order) => order.id === current)) {
                return current;
            }
            return fresh.orders[0]?.id ?? null;
        });

        return fresh;
    }, []);

    useEffect(() => {
        let cancelled = false;
        let timeoutId: number | undefined;

        async function tick() {
            if (cancelled || document.visibilityState === 'hidden') {
                return;
            }

            try {
                await fetchQueue(filter);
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
    }, [fetchQueue, filter]);

    async function switchFilter(nextFilter: KasirFilter) {
        setFilter(nextFilter);
        setFeedback(null);
        try {
            await fetchQueue(nextFilter);
            setOffline(false);
        } catch {
            setOffline(true);
        }
    }

    async function handleAccept(confirmUnavailable: boolean) {
        if (!selectedOrder || busyAction) {
            return;
        }

        const parsedCash =
            paymentMethod === 'cash' && cashReceivedText.trim() !== ''
                ? Number.parseInt(cashReceivedText.replace(/[^\d]/g, ''), 10)
                : null;

        if (paymentMethod === 'cash' && parsedCash !== null && parsedCash < selectedOrder.total_amount) {
            setFeedback({
                kind: 'error',
                text: 'Uang diterima tidak boleh kurang dari total pesanan.',
            });
            return;
        }

        if (paymentMethod === 'qris' && !qrisConfirmed) {
            setFeedback({
                kind: 'error',
                text: 'Centang konfirmasi dana QRIS masuk terlebih dahulu.',
            });
            return;
        }

        setBusyAction('accept');
        setFeedback(null);

        try {
            const response = await fetch(`/kasir/orders/${selectedOrder.id}/accept`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'X-XSRF-TOKEN': readXsrfToken(),
                },
                body: JSON.stringify({
                    payment_method: paymentMethod,
                    cash_received: parsedCash,
                    qris_confirmed: paymentMethod === 'qris' ? qrisConfirmed : false,
                    confirm_unavailable: confirmUnavailable,
                }),
            });

            const data = (await response.json().catch(() => ({}))) as {
                code?: string;
                message?: string;
                unavailable_menus?: UnavailableMenu[];
                errors?: Record<string, string[]>;
            };

            if (response.status === 409 && data.code === 'unavailable_menus' && data.unavailable_menus) {
                setUnavailableWarning(data.unavailable_menus);
                return;
            }

            if (!response.ok) {
                const firstError = data.errors ? Object.values(data.errors).flat()[0] : undefined;
                setFeedback({
                    kind: 'error',
                    text: firstError ?? data.message ?? 'Gagal menerima pesanan.',
                });
                if (response.status === 409) {
                    setUnavailableWarning(null);
                    await fetchQueue(filter).catch(() => {});
                }
                return;
            }

            setUnavailableWarning(null);
            setFeedback({
                kind: 'success',
                text: `Pesanan ${selectedOrder.order_code} diterima dan diteruskan ke dapur.`,
            });
            await fetchQueue(filter).catch(() => {});
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setBusyAction(null);
        }
    }

    async function handleReject() {
        if (!selectedOrder || busyAction) {
            return;
        }

        const trimmed = rejectReason.trim();
        if (!trimmed) {
            setFeedback({ kind: 'error', text: 'Alasan penolakan wajib diisi.' });
            return;
        }

        setBusyAction('reject');
        setFeedback(null);

        try {
            const response = await fetch(`/kasir/orders/${selectedOrder.id}/reject`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'X-XSRF-TOKEN': readXsrfToken(),
                },
                body: JSON.stringify({ reason: trimmed }),
            });

            const data = (await response.json().catch(() => ({}))) as {
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!response.ok) {
                const firstError = data.errors ? Object.values(data.errors).flat()[0] : undefined;
                setFeedback({
                    kind: 'error',
                    text: firstError ?? data.message ?? 'Gagal menolak pesanan.',
                });
                if (response.status === 409) {
                    await fetchQueue(filter).catch(() => {});
                }
                return;
            }

            setUnavailableWarning(null);
            setShowRejectBox(false);
            setRejectReason('');
            setFeedback({
                kind: 'success',
                text: `Pesanan ${selectedOrder.order_code} ditolak.`,
            });
            await fetchQueue(filter).catch(() => {});
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setBusyAction(null);
        }
    }

    async function handleServe(order: KasirOrder) {
        if (busyAction) {
            return;
        }

        setBusyAction(`serve-${order.id}`);
        setFeedback(null);

        try {
            const response = await fetch(`/kasir/orders/${order.id}/serve`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'X-XSRF-TOKEN': readXsrfToken(),
                },
            });

            const data = (await response.json().catch(() => ({}))) as { message?: string };

            if (!response.ok) {
                setFeedback({
                    kind: 'error',
                    text: data.message ?? 'Gagal menandai sudah diantar.',
                });
                await fetchQueue(filter).catch(() => {});
                return;
            }

            setFeedback({
                kind: 'success',
                text: `Pesanan ${order.order_code} ditandai sudah diantar.`,
            });
            await fetchQueue(filter).catch(() => {});
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setBusyAction(null);
        }
    }

    async function handleVoid() {
        if (!selectedOrder || busyAction) {
            return;
        }

        const trimmed = voidReason.trim();
        if (!trimmed) {
            setFeedback({ kind: 'error', text: 'Alasan pembatalan wajib diisi.' });
            setVoidStep(1);
            return;
        }

        const parsedAmount =
            voidAmountText.trim() !== ''
                ? Number.parseInt(voidAmountText.replace(/[^\d]/g, ''), 10)
                : selectedOrder.total_amount;

        if (Number.isNaN(parsedAmount) || parsedAmount < 1 || parsedAmount > selectedOrder.total_amount) {
            setFeedback({
                kind: 'error',
                text: `Jumlah refund harus antara 1 sampai ${formatRupiah(selectedOrder.total_amount)}.`,
            });
            setVoidStep(1);
            return;
        }

        setBusyAction('void');
        setFeedback(null);

        try {
            const response = await fetch(`/kasir/orders/${selectedOrder.id}/void`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'X-XSRF-TOKEN': readXsrfToken(),
                },
                body: JSON.stringify({
                    reason: trimmed,
                    refund_method: voidMethod,
                    refund_amount: parsedAmount,
                }),
            });

            const data = (await response.json().catch(() => ({}))) as {
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!response.ok) {
                const firstError = data.errors ? Object.values(data.errors).flat()[0] : undefined;
                setFeedback({
                    kind: 'error',
                    text: firstError ?? data.message ?? 'Gagal membatalkan pesanan.',
                });
                setVoidOpen(false);
                setVoidStep(1);
                await fetchQueue(filter).catch(() => {});
                return;
            }

            setVoidOpen(false);
            setVoidStep(1);
            setVoidReason('');
            setFeedback({
                kind: 'success',
                text: `Pesanan ${selectedOrder.order_code} dibatalkan dan refund ${formatRupiah(parsedAmount)} (${voidMethod.toUpperCase()}) tercatat.`,
            });
            await fetchQueue(filter).catch(() => {});
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setBusyAction(null);
        }
    }

    async function toggleMenuAvailability(menu: KasirMenu) {
        if (togglingMenuId !== null) {
            return;
        }

        setTogglingMenuId(menu.id);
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

            if (response.ok) {
                const data = (await response.json()) as { menu: KasirMenu };
                setQueue((prev) => ({
                    ...prev,
                    menus: prev.menus.map((item) => (item.id === data.menu.id ? data.menu : item)),
                }));
            }
        } finally {
            setTogglingMenuId(null);
        }
    }

    const unavailableCount = useMemo(() => queue.menus.filter((menu) => !menu.is_available).length, [queue.menus]);

    const filteredMenus = useMemo(() => {
        const needle = menuSearch.trim().toLowerCase();
        if (!needle) {
            return queue.menus;
        }
        return queue.menus.filter(
            (menu) => menu.name.toLowerCase().includes(needle) || menu.category.toLowerCase().includes(needle),
        );
    }, [queue.menus, menuSearch]);

    const parsedCashValue =
        cashReceivedText.trim() !== '' ? Number.parseInt(cashReceivedText.replace(/[^\d]/g, ''), 10) : null;
    const cashChange =
        selectedOrder && parsedCashValue !== null && !Number.isNaN(parsedCashValue)
            ? parsedCashValue - selectedOrder.total_amount
            : null;

    return (
        <>
            <Head title="KASIR POS" />

            <div className="flex min-h-screen flex-col bg-slate-100 text-slate-900">
                <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
                    <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
                        <div className="flex flex-wrap items-center gap-3">
                            <h1 className="text-lg font-extrabold tracking-tight text-slate-900 uppercase">
                                KASIR POS
                            </h1>

                            <span
                                className={
                                    offline
                                        ? 'inline-flex items-center gap-1.5 rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-800'
                                        : 'inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800'
                                }
                            >
                                <span
                                    className={
                                        offline
                                            ? 'h-2 w-2 rounded-full bg-red-600'
                                            : 'h-2 w-2 rounded-full bg-emerald-600'
                                    }
                                />
                                {offline ? 'Terputus' : 'Terhubung'}
                            </span>

                            <nav className="flex items-center gap-1.5 text-xs">
                                <Link
                                    href="/kasir/riwayat"
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-700 transition hover:bg-slate-100 hover:text-slate-900"
                                >
                                    <svg
                                        className="h-3.5 w-3.5 text-slate-500"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="2"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                    >
                                        <path d="M3 3v5h5" />
                                        <path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" />
                                        <path d="M12 7v5l4 2" />
                                    </svg>
                                    <span>Riwayat</span>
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

                            <button
                                type="button"
                                onClick={() => setMenuDrawerOpen(true)}
                                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                            >
                                <span>Menu Habis</span>
                                {unavailableCount > 0 && (
                                    <span className="rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
                                        {unavailableCount}
                                    </span>
                                )}
                            </button>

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

                    <div className="mx-auto flex max-w-7xl gap-2 overflow-x-auto border-t border-slate-100 px-4 py-2">
                        {FILTER_TABS.map((tab) => {
                            const active = filter === tab.key;
                            const count = queue.counts[tab.key];
                            const pulse = tab.key === 'waiting' && newWaitingFlash;
                            return (
                                <button
                                    key={tab.key}
                                    type="button"
                                    onClick={() => void switchFilter(tab.key)}
                                    className={
                                        active
                                            ? `inline-flex shrink-0 items-center gap-2 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white ${pulse ? 'ring-2 ring-amber-400' : ''}`
                                            : `inline-flex shrink-0 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 ${pulse ? 'border-amber-400 bg-amber-50' : ''}`
                                    }
                                >
                                    <span>{tab.label}</span>
                                    <span
                                        className={
                                            tab.key === 'waiting' && count > 0
                                                ? 'rounded-full bg-amber-500 px-1.5 py-0.5 text-[11px] font-bold text-white'
                                                : active
                                                  ? 'rounded-full bg-white/20 px-1.5 py-0.5 text-[11px] font-semibold text-white'
                                                  : 'rounded-full bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600'
                                        }
                                    >
                                        {count}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </header>

                {feedback && (
                    <div className="mx-auto w-full max-w-7xl px-4 pt-3">
                        <div
                            role="status"
                            className={
                                feedback.kind === 'error'
                                    ? 'flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800'
                                    : 'flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800'
                            }
                        >
                            <span>{feedback.text}</span>
                            <button
                                type="button"
                                onClick={() => setFeedback(null)}
                                className="ml-4 text-xs font-semibold underline"
                            >
                                Tutup
                            </button>
                        </div>
                    </div>
                )}

                <main className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-12">
                    {/* Left Panel: Order Queue */}
                    <section className="flex flex-col gap-2.5 lg:col-span-5">
                        {queue.orders.length === 0 ? (
                            <div className="flex min-h-48 items-center justify-center rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                                Tidak ada pesanan pada status ini.
                            </div>
                        ) : (
                            queue.orders.map((order) => {
                                const selected = selectedOrder?.id === order.id;
                                const statusInfo = orderStatusLabel(order);
                                const liveAge = order.age_seconds + elapsedSinceFetch;
                                const liveRemaining = Math.max(0, order.remaining_seconds - elapsedSinceFetch);
                                const expiringSoon = order.order_status === 'waiting' && liveRemaining <= 180;
                                const createdTime = formatOrderTime(order.created_at);

                                return (
                                    <div
                                        key={order.id}
                                        className={
                                            selected
                                                ? 'rounded-xl border-2 border-amber-400 bg-amber-50/75 p-4 shadow-xs transition'
                                                : expiringSoon
                                                  ? 'rounded-xl border border-amber-300 bg-white p-4 transition hover:border-amber-400'
                                                  : 'rounded-xl border border-slate-200 bg-white p-4 transition hover:border-slate-300'
                                        }
                                    >
                                        <button
                                            type="button"
                                            onClick={() => setSelectedOrderId(order.id)}
                                            className="w-full text-left"
                                        >
                                            <div className="flex items-start justify-between gap-2">
                                                <div>
                                                    <div className="text-lg font-extrabold tracking-tight text-slate-900">
                                                        {order.order_code}
                                                    </div>
                                                    <p className="mt-0.5 text-xs text-slate-500">
                                                        Meja {formatTableTag(order.table_number)}
                                                        {createdTime ? ` • ${createdTime}` : ''} • Umur{' '}
                                                        {formatDuration(liveAge)}
                                                    </p>
                                                    <p className="mt-1.5 text-sm font-bold text-slate-900 tabular-nums">
                                                        {formatRupiah(order.total_amount)}
                                                    </p>
                                                </div>

                                                <div className="flex flex-col items-end gap-1.5">
                                                    <span
                                                        className={`inline-block rounded-md px-2.5 py-0.5 text-[11px] font-bold tracking-wide uppercase ${statusInfo.tone}`}
                                                    >
                                                        {statusInfo.text}
                                                    </span>
                                                    {order.order_status === 'waiting' && (
                                                        <span
                                                            className={
                                                                expiringSoon
                                                                    ? 'font-mono text-[11px] font-bold text-red-600'
                                                                    : 'font-mono text-[11px] text-amber-700'
                                                            }
                                                        >
                                                            Sisa {formatDuration(liveRemaining)}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </button>

                                        {order.order_status === 'accepted' && order.kitchen_status === 'ready' && (
                                            <div className="mt-3 border-t border-slate-200/80 pt-3">
                                                <button
                                                    type="button"
                                                    disabled={busyAction !== null}
                                                    onClick={() => void handleServe(order)}
                                                    className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold tracking-wide text-white uppercase hover:bg-emerald-700 disabled:opacity-50"
                                                >
                                                    {busyAction === `serve-${order.id}`
                                                        ? 'Memproses...'
                                                        : 'Sudah Diantar'}
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </section>

                    {/* Right Panel: Selected Order Detail & Payment */}
                    <section className="lg:col-span-7">
                        {!selectedOrder ? (
                            <div className="flex min-h-48 items-center justify-center rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                                Pilih pesanan di sebelah kiri untuk melihat detail dan memprosesnya.
                            </div>
                        ) : (
                            <div className="flex flex-col gap-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
                                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                                    <div>
                                        <h2 className="text-base font-extrabold tracking-tight text-slate-900 uppercase">
                                            DETAIL PESANAN: {selectedOrder.order_code} - MEJA{' '}
                                            {formatTableTag(selectedOrder.table_number)}
                                        </h2>
                                        {selectedOrder.payment_method && (
                                            <p className="mt-1 text-xs text-slate-600">
                                                Pembayaran:{' '}
                                                <span className="font-semibold uppercase">
                                                    {selectedOrder.payment_method}
                                                </span>
                                                {selectedOrder.cash_received !== null && (
                                                    <>
                                                        {' '}
                                                        · Diterima {formatRupiah(selectedOrder.cash_received)} ·
                                                        Kembalian{' '}
                                                        {formatRupiah(
                                                            selectedOrder.cash_received - selectedOrder.total_amount,
                                                        )}
                                                    </>
                                                )}
                                            </p>
                                        )}
                                        {selectedOrder.cancel_reason && (
                                            <p className="mt-1 text-xs font-medium text-red-700">
                                                Alasan: {selectedOrder.cancel_reason}
                                            </p>
                                        )}
                                        {selectedOrder.refund_amount !== null && (
                                            <p className="mt-1 text-xs font-semibold text-red-800">
                                                Refund: {formatRupiah(selectedOrder.refund_amount)} (
                                                {(selectedOrder.refund_method ?? '').toUpperCase()})
                                            </p>
                                        )}
                                    </div>

                                    <span
                                        className={`rounded-md px-2.5 py-1 text-xs font-bold tracking-wide uppercase ${orderStatusLabel(selectedOrder).tone}`}
                                    >
                                        {orderStatusLabel(selectedOrder).text}
                                    </span>
                                </div>

                                {/* Line items */}
                                <div>
                                    <ul className="divide-y divide-slate-100">
                                        {selectedOrder.items.map((item, idx) => (
                                            <li
                                                key={`${item.menu_id}-${idx}`}
                                                className="flex items-start justify-between gap-3 py-2.5"
                                            >
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-sm font-bold text-slate-900">
                                                            {item.qty}x {item.menu_name}
                                                        </span>
                                                        {!item.is_currently_available && (
                                                            <span className="rounded-md bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">
                                                                Menu Habis
                                                            </span>
                                                        )}
                                                    </div>
                                                    {item.notes && (
                                                        <p className="mt-0.5 pl-4 text-xs text-slate-500">
                                                            ({item.notes})
                                                        </p>
                                                    )}
                                                </div>
                                                <span className="shrink-0 text-sm font-semibold text-slate-900 tabular-nums">
                                                    {formatRupiah(item.line_total)}
                                                </span>
                                            </li>
                                        ))}
                                    </ul>

                                    <dl className="mt-3 flex flex-col gap-1.5 border-t border-slate-200 pt-3 text-sm tabular-nums">
                                        <div className="flex justify-between text-slate-600">
                                            <dt>Subtotal</dt>
                                            <dd className="font-medium text-slate-800">
                                                {formatRupiah(selectedOrder.subtotal_amount)}
                                            </dd>
                                        </div>
                                        {selectedOrder.tax_amount > 0 && (
                                            <div className="flex justify-between text-slate-600">
                                                <dt>Pajak ({formatBpPercent(selectedOrder.tax_bp)})</dt>
                                                <dd className="font-medium text-slate-800">
                                                    {formatRupiah(selectedOrder.tax_amount)}
                                                </dd>
                                            </div>
                                        )}
                                        {selectedOrder.service_amount > 0 && (
                                            <div className="flex justify-between text-slate-600">
                                                <dt>Service ({formatBpPercent(selectedOrder.service_bp)})</dt>
                                                <dd className="font-medium text-slate-800">
                                                    {formatRupiah(selectedOrder.service_amount)}
                                                </dd>
                                            </div>
                                        )}
                                        <div className="mt-1 flex justify-between border-t border-slate-200 pt-2.5 text-lg font-extrabold text-slate-900">
                                            <dt>Total:</dt>
                                            <dd>{formatRupiah(selectedOrder.total_amount)}</dd>
                                        </div>
                                    </dl>
                                </div>

                                {/* Payment & Actions for waiting orders */}
                                {selectedOrder.order_status === 'waiting' && (
                                    <div className="flex flex-col gap-4 border-t border-slate-200 pt-4">
                                        <div>
                                            <h3 className="mb-2 text-xs font-bold tracking-wide text-slate-600 uppercase">
                                                Pembayaran
                                            </h3>

                                            <div className="grid grid-cols-2 gap-2.5">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setPaymentMethod('cash');
                                                        setFeedback(null);
                                                    }}
                                                    className={
                                                        paymentMethod === 'cash'
                                                            ? 'flex items-center justify-center gap-2 rounded-xl border-2 border-emerald-600 bg-emerald-50/70 px-4 py-3 text-sm font-bold text-emerald-900'
                                                            : 'flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50'
                                                    }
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
                                                        <rect width="20" height="12" x="2" y="6" rx="2" />
                                                        <circle cx="12" cy="12" r="2" />
                                                        <path d="M6 12h.01M18 12h.01" />
                                                    </svg>
                                                    Tunai
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setPaymentMethod('qris');
                                                        setFeedback(null);
                                                    }}
                                                    className={
                                                        paymentMethod === 'qris'
                                                            ? 'flex items-center justify-center gap-2 rounded-xl border-2 border-emerald-600 bg-emerald-50/70 px-4 py-3 text-sm font-bold text-emerald-900'
                                                            : 'flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50'
                                                    }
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
                                                        <rect width="5" height="5" x="3" y="3" rx="1" />
                                                        <rect width="5" height="5" x="16" y="3" rx="1" />
                                                        <rect width="5" height="5" x="3" y="16" rx="1" />
                                                        <path d="M21 16h-3a2 2 0 0 0-2 2v3" />
                                                        <path d="M21 21v.01" />
                                                        <path d="M12 7v3a2 2 0 0 1-2 2H7" />
                                                        <path d="M3 12h.01" />
                                                        <path d="M12 3h.01" />
                                                        <path d="M12 16v.01" />
                                                        <path d="M16 12h1" />
                                                        <path d="M21 12v.01" />
                                                        <path d="M12 21v-1" />
                                                    </svg>
                                                    QRIS Manual
                                                </button>
                                            </div>
                                        </div>

                                        {paymentMethod === 'cash' ? (
                                            <div className="flex flex-col gap-1.5">
                                                <label
                                                    htmlFor="cash-received"
                                                    className="text-xs font-semibold text-slate-600"
                                                >
                                                    Uang Diterima (opsional)
                                                </label>
                                                <div className="relative">
                                                    <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-sm font-semibold text-slate-400">
                                                        Rp
                                                    </span>
                                                    <input
                                                        id="cash-received"
                                                        type="text"
                                                        inputMode="numeric"
                                                        value={cashReceivedText}
                                                        onChange={(event) =>
                                                            setCashReceivedText(formatNumberInput(event.target.value))
                                                        }
                                                        placeholder={`Minimal ${selectedOrder.total_amount.toLocaleString('id-ID')}`}
                                                        className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-3.5 pl-10 text-sm font-semibold tabular-nums outline-none focus:border-emerald-600"
                                                    />
                                                </div>
                                                {cashChange !== null && (
                                                    <p
                                                        className={
                                                            cashChange < 0
                                                                ? 'text-xs font-semibold text-red-600'
                                                                : 'text-xs font-semibold text-emerald-700'
                                                        }
                                                    >
                                                        {cashChange < 0
                                                            ? `Kurang ${formatRupiah(Math.abs(cashChange))}`
                                                            : `Kembalian: ${formatRupiah(cashChange)}`}
                                                    </p>
                                                )}
                                            </div>
                                        ) : (
                                            <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm font-medium text-slate-800">
                                                <input
                                                    type="checkbox"
                                                    checked={qrisConfirmed}
                                                    onChange={(event) => setQrisConfirmed(event.target.checked)}
                                                    className="h-4 w-4 rounded border-slate-300 accent-emerald-600"
                                                />
                                                <span>Saya sudah cek dana QRIS masuk</span>
                                            </label>
                                        )}

                                        <div className="flex flex-col gap-2.5 pt-1">
                                            <button
                                                type="button"
                                                disabled={
                                                    busyAction !== null || (paymentMethod === 'qris' && !qrisConfirmed)
                                                }
                                                onClick={() => void handleAccept(false)}
                                                className="w-full rounded-xl bg-emerald-600 px-4 py-3.5 text-sm font-extrabold tracking-wide text-white uppercase shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
                                            >
                                                {busyAction === 'accept' ? 'MEMPROSES...' : 'TERIMA & BAYAR'}
                                            </button>

                                            <button
                                                type="button"
                                                disabled={busyAction !== null}
                                                onClick={() => setShowRejectBox((prev) => !prev)}
                                                className="w-full rounded-xl bg-red-600 px-4 py-3.5 text-sm font-extrabold tracking-wide text-white uppercase shadow-xs transition hover:bg-red-700 disabled:opacity-50"
                                            >
                                                TOLAK PESANAN
                                            </button>
                                        </div>

                                        {showRejectBox && (
                                            <div className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5">
                                                <label
                                                    htmlFor="reject-reason"
                                                    className="text-xs font-bold text-red-900"
                                                >
                                                    Alasan Penolakan (wajib)
                                                </label>
                                                <textarea
                                                    id="reject-reason"
                                                    rows={2}
                                                    maxLength={500}
                                                    value={rejectReason}
                                                    onChange={(event) => setRejectReason(event.target.value)}
                                                    placeholder="Contoh: Menu habis atau pesanan tidak valid"
                                                    className="rounded-lg border border-red-300 bg-white px-3 py-2 text-sm outline-none focus:border-red-600"
                                                />
                                                <div className="flex gap-2">
                                                    <button
                                                        type="button"
                                                        disabled={busyAction !== null}
                                                        onClick={() => void handleReject()}
                                                        className="rounded-lg bg-red-600 px-4 py-2 text-xs font-bold text-white uppercase hover:bg-red-700 disabled:opacity-50"
                                                    >
                                                        {busyAction === 'reject' ? 'Menolak...' : 'Konfirmasi Tolak'}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setShowRejectBox(false)}
                                                        className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
                                                    >
                                                        Batal
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Serve action only when accepted + ready */}
                                {selectedOrder.order_status === 'accepted' &&
                                    selectedOrder.kitchen_status === 'ready' && (
                                        <button
                                            type="button"
                                            disabled={busyAction !== null}
                                            onClick={() => void handleServe(selectedOrder)}
                                            className="w-full rounded-xl bg-emerald-600 px-4 py-3.5 text-sm font-extrabold tracking-wide text-white uppercase hover:bg-emerald-700 disabled:opacity-50"
                                        >
                                            {busyAction === `serve-${selectedOrder.id}`
                                                ? 'MEMPROSES...'
                                                : 'SUDAH DIANTAR'}
                                        </button>
                                    )}

                                {/* Void & Refund */}
                                {selectedOrder.order_status === 'accepted' &&
                                    (selectedOrder.kitchen_status !== 'served' || user?.role === 'admin') && (
                                        <div className="border-t border-slate-200 pt-3">
                                            <button
                                                type="button"
                                                disabled={busyAction !== null}
                                                onClick={() => {
                                                    setVoidStep(1);
                                                    setVoidReason('');
                                                    setVoidMethod(selectedOrder.payment_method ?? 'cash');
                                                    setVoidAmountText(
                                                        selectedOrder.total_amount.toLocaleString('id-ID'),
                                                    );
                                                    setVoidOpen(true);
                                                }}
                                                className="w-full rounded-xl border border-red-200 bg-red-50/50 px-4 py-2.5 text-xs font-bold tracking-wide text-red-700 uppercase hover:bg-red-100/70 disabled:opacity-50"
                                            >
                                                Batalkan & Refund
                                            </button>
                                        </div>
                                    )}

                                {/* Short status history */}
                                {selectedOrder.logs.length > 0 && (
                                    <div className="border-t border-slate-200 pt-3">
                                        <h3 className="text-xs font-bold tracking-wide text-slate-400 uppercase">
                                            Riwayat Status
                                        </h3>
                                        <ul className="mt-2 flex flex-col gap-1.5 text-xs text-slate-600">
                                            {selectedOrder.logs.map((log, idx) => (
                                                <li
                                                    key={`${log.field}-${log.to_value}-${idx}`}
                                                    className="flex flex-wrap items-center justify-between gap-2"
                                                >
                                                    <span>
                                                        <span className="font-semibold text-slate-800">
                                                            {log.field}
                                                        </span>
                                                        : {log.from_value ?? 'awal'} →{' '}
                                                        <span className="font-semibold text-slate-900">
                                                            {log.to_value}
                                                        </span>
                                                        {log.event && (
                                                            <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900">
                                                                {log.event}
                                                            </span>
                                                        )}
                                                        {log.reason && ` (${log.reason})`}
                                                    </span>
                                                    <span className="text-slate-400">{log.actor_type}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                )}
                            </div>
                        )}
                    </section>
                </main>
            </div>

            {/* Dialog: Two-Step Void & Manual Refund */}
            {voidOpen && selectedOrder && (
                <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4">
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label="Batalkan Pesanan dan Refund Manual"
                        className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl"
                    >
                        <h2 className="text-base font-bold text-red-800">
                            Batalkan & Refund ({selectedOrder.order_code})
                        </h2>

                        {voidStep === 1 ? (
                            <div className="mt-4 flex flex-col gap-3">
                                <p className="text-xs text-slate-600">
                                    Pesanan yang sudah dibayar akan ditandai dibatalkan dan refund manual dicatat pada
                                    tanggal hari ini.
                                </p>

                                <div className="flex flex-col gap-1">
                                    <label htmlFor="void-reason" className="text-xs font-bold text-slate-700">
                                        Alasan Pembatalan (wajib)
                                    </label>
                                    <textarea
                                        id="void-reason"
                                        rows={2}
                                        maxLength={500}
                                        value={voidReason}
                                        onChange={(event) => setVoidReason(event.target.value)}
                                        placeholder="Contoh: Bahan habis saat mulai dimasak"
                                        className="rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-red-600"
                                    />
                                </div>

                                <div className="flex flex-col gap-1">
                                    <span className="text-xs font-bold text-slate-700">Metode Refund</span>
                                    <div className="grid grid-cols-2 gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setVoidMethod('cash')}
                                            className={
                                                voidMethod === 'cash'
                                                    ? 'rounded-lg border-2 border-slate-900 bg-slate-900 px-3 py-2 text-sm font-semibold text-white'
                                                    : 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700'
                                            }
                                        >
                                            Tunai
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setVoidMethod('qris')}
                                            className={
                                                voidMethod === 'qris'
                                                    ? 'rounded-lg border-2 border-slate-900 bg-slate-900 px-3 py-2 text-sm font-semibold text-white'
                                                    : 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700'
                                            }
                                        >
                                            QRIS
                                        </button>
                                    </div>
                                </div>

                                <div className="flex flex-col gap-1">
                                    <label htmlFor="void-amount" className="text-xs font-bold text-slate-700">
                                        Jumlah Refund (maks. {formatRupiah(selectedOrder.total_amount)})
                                    </label>
                                    <input
                                        id="void-amount"
                                        type="text"
                                        inputMode="numeric"
                                        value={voidAmountText}
                                        onChange={(event) => setVoidAmountText(formatNumberInput(event.target.value))}
                                        className="rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums outline-none focus:border-slate-900"
                                    />
                                </div>

                                <div className="mt-2 flex gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setVoidOpen(false)}
                                        className="flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700"
                                    >
                                        Batal
                                    </button>
                                    <button
                                        type="button"
                                        disabled={!voidReason.trim()}
                                        onClick={() => setVoidStep(2)}
                                        className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                                    >
                                        Lanjut Konfirmasi
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div className="mt-4 flex flex-col gap-3">
                                <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-950">
                                    <p className="font-bold">Konfirmasi Langkah Terakhir</p>
                                    <p className="mt-1">
                                        Pesanan <strong>{selectedOrder.order_code}</strong> (Meja{' '}
                                        {selectedOrder.table_number}) akan dibatalkan dan dihilangkan dari KDS.
                                    </p>
                                    <p className="mt-2">
                                        Refund:{' '}
                                        <strong>
                                            {formatRupiah(
                                                Number.parseInt(voidAmountText.replace(/[^\d]/g, ''), 10) ||
                                                    selectedOrder.total_amount,
                                            )}
                                        </strong>{' '}
                                        via <strong className="uppercase">{voidMethod}</strong>
                                    </p>
                                    <p className="mt-1">Alasan: {voidReason.trim()}</p>
                                </div>

                                <div className="flex gap-2">
                                    <button
                                        type="button"
                                        disabled={busyAction !== null}
                                        onClick={() => setVoidStep(1)}
                                        className="flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700"
                                    >
                                        Kembali
                                    </button>
                                    <button
                                        type="button"
                                        disabled={busyAction !== null}
                                        onClick={() => void handleVoid()}
                                        className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50"
                                    >
                                        {busyAction === 'void' ? 'Memproses...' : 'Ya, Batalkan & Refund'}
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Dialog: Unavailable Menu Warning on Accept */}
            {unavailableWarning && selectedOrder && (
                <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4">
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label="Peringatan Menu Habis"
                        className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl"
                    >
                        <h2 className="text-base font-bold text-red-800">Peringatan: Ada Menu Habis</h2>
                        <p className="mt-1.5 text-sm text-slate-600">
                            Menu berikut pada pesanan <strong>{selectedOrder.order_code}</strong> sedang berstatus
                            habis:
                        </p>
                        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm font-semibold text-slate-900">
                            {unavailableWarning.map((menu) => (
                                <li key={menu.id}>{menu.name}</li>
                            ))}
                        </ul>
                        <p className="mt-3 text-xs text-slate-500">
                            Jika tetap menerima, harga tetap memakai snapshot saat pesan dan pilihan ini akan dicatat di
                            log audit.
                        </p>

                        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
                            <button
                                type="button"
                                onClick={() => {
                                    setUnavailableWarning(null);
                                    setShowRejectBox(true);
                                    setRejectReason(`Menu habis: ${unavailableWarning.map((m) => m.name).join(', ')}`);
                                }}
                                className="flex-1 rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-100"
                            >
                                Tolak Pesanan
                            </button>
                            <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() => void handleAccept(true)}
                                className="flex-1 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                            >
                                Lanjut Terima
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Drawer: Quick Menu Availability Toggle */}
            {menuDrawerOpen && (
                <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/50">
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label="Kelola Menu Habis"
                        className="flex h-full w-full max-w-md flex-col bg-white shadow-xl"
                    >
                        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5">
                            <div>
                                <h2 className="text-base font-bold text-slate-900">Ketersediaan Menu</h2>
                                <p className="text-xs text-slate-500">Perubahan langsung memblokir checkout baru.</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setMenuDrawerOpen(false)}
                                className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100"
                            >
                                Tutup
                            </button>
                        </div>

                        <div className="border-b border-slate-100 p-3">
                            <input
                                type="search"
                                value={menuSearch}
                                onChange={(event) => setMenuSearch(event.target.value)}
                                placeholder="Cari menu atau kategori..."
                                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-900"
                            />
                        </div>

                        <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto p-3">
                            {filteredMenus.map((menu) => (
                                <li key={menu.id} className="flex items-center justify-between gap-3 py-2.5">
                                    <div className="min-w-0">
                                        <p className="truncate text-sm font-semibold text-slate-900">{menu.name}</p>
                                        <p className="text-xs text-slate-500">
                                            {menu.category} · {formatRupiah(menu.price)}
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={togglingMenuId === menu.id}
                                        onClick={() => void toggleMenuAvailability(menu)}
                                        className={
                                            menu.is_available
                                                ? 'shrink-0 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-200 disabled:opacity-50'
                                                : 'shrink-0 rounded-full bg-red-100 px-3 py-1 text-xs font-bold text-red-800 hover:bg-red-200 disabled:opacity-50'
                                        }
                                    >
                                        {menu.is_available ? 'Tersedia' : 'Habis'}
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </div>
                </div>
            )}
        </>
    );
}
