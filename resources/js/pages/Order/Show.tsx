import { Head, Link, router, usePage } from '@inertiajs/react';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
    formatBpPercent,
    formatRupiah,
    generateIdempotencyKey,
    readXsrfToken,
    recentOrderStorageKey,
    roundHalfUpBp,
    type PublicMenu,
    type PublicSettings,
    type PublicTable,
    type StoredOrderLink,
} from '@/types/order';

interface Props {
    table: PublicTable;
    menus: PublicMenu[];
    settings: PublicSettings;
}

interface CartEntry {
    menuId: number;
    qty: number;
    notes: string;
}

function formatTableLabel(tableNumber: string): string {
    return tableNumber.startsWith('#') ? tableNumber : `#${tableNumber}`;
}

export default function OrderShow({ table, menus, settings }: Props) {
    const pageProps = usePage<{ name?: string }>().props;
    const brandName = (pageProps.name && pageProps.name !== 'Laravel' ? pageProps.name : 'KAFE KITA').toUpperCase();

    const [selectedCategory, setSelectedCategory] = useState<string>('Semua');
    const [cart, setCart] = useState<Record<number, CartEntry>>({});
    const [cartOpen, setCartOpen] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [recentOrders, setRecentOrders] = useState<StoredOrderLink[]>([]);
    const idempotencyKeyRef = useRef<string | null>(null);

    useEffect(() => {
        try {
            const raw = window.localStorage.getItem(recentOrderStorageKey(table.qr_token));
            if (!raw) {
                return;
            }
            const parsed = JSON.parse(raw) as StoredOrderLink[];
            if (Array.isArray(parsed)) {
                setRecentOrders(parsed.slice(0, 5));
            }
        } catch {
            // Ignore malformed local storage data.
        }
    }, [table.qr_token]);

    const categories = useMemo(() => {
        const unique = Array.from(new Set(menus.map((menu) => menu.category)));
        return ['Semua', ...unique];
    }, [menus]);

    const visibleMenus = useMemo(() => {
        if (selectedCategory === 'Semua') {
            return menus;
        }
        return menus.filter((menu) => menu.category === selectedCategory);
    }, [menus, selectedCategory]);

    const menuById = useMemo(() => {
        const map = new Map<number, PublicMenu>();
        for (const menu of menus) {
            map.set(menu.id, menu);
        }
        return map;
    }, [menus]);

    const cartItems = useMemo(() => {
        return Object.values(cart)
            .map((entry) => {
                const menu = menuById.get(entry.menuId);
                return menu ? { entry, menu } : null;
            })
            .filter((item): item is { entry: CartEntry; menu: PublicMenu } => item !== null);
    }, [cart, menuById]);

    const totalQty = useMemo(() => cartItems.reduce((sum, item) => sum + item.entry.qty, 0), [cartItems]);
    const subtotal = useMemo(
        () => cartItems.reduce((sum, item) => sum + item.menu.price * item.entry.qty, 0),
        [cartItems],
    );
    const taxAmount = roundHalfUpBp(subtotal, settings.tax_bp);
    const serviceAmount = roundHalfUpBp(subtotal, settings.service_bp);
    const estimatedTotal = subtotal + taxAmount + serviceAmount;

    function resetAttemptKey() {
        idempotencyKeyRef.current = null;
    }

    function increment(menu: PublicMenu) {
        if (!menu.is_available) {
            return;
        }
        resetAttemptKey();
        setErrorMessage(null);
        setCart((prev) => {
            const current = prev[menu.id];
            const nextQty = Math.min(99, (current?.qty ?? 0) + 1);
            return {
                ...prev,
                [menu.id]: {
                    menuId: menu.id,
                    qty: nextQty,
                    notes: current?.notes ?? '',
                },
            };
        });
    }

    function decrement(menuId: number) {
        resetAttemptKey();
        setErrorMessage(null);
        setCart((prev) => {
            const current = prev[menuId];
            if (!current) {
                return prev;
            }
            if (current.qty <= 1) {
                const next = { ...prev };
                delete next[menuId];
                return next;
            }
            return {
                ...prev,
                [menuId]: { ...current, qty: current.qty - 1 },
            };
        });
    }

    function removeItem(menuId: number) {
        resetAttemptKey();
        setErrorMessage(null);
        setCart((prev) => {
            const next = { ...prev };
            delete next[menuId];
            return next;
        });
    }

    function updateNotes(menuId: number, notes: string) {
        resetAttemptKey();
        setCart((prev) => {
            const current = prev[menuId];
            if (!current) {
                return prev;
            }
            return {
                ...prev,
                [menuId]: { ...current, notes: notes.slice(0, 255) },
            };
        });
    }

    async function submitOrder() {
        if (submitting || cartItems.length === 0) {
            return;
        }

        setSubmitting(true);
        setErrorMessage(null);

        if (!idempotencyKeyRef.current) {
            idempotencyKeyRef.current = generateIdempotencyKey();
        }

        const payload = {
            qr_token: table.qr_token,
            items: cartItems.map(({ entry }) => ({
                menu_id: entry.menuId,
                qty: entry.qty,
                notes: entry.notes.trim() || null,
            })),
        };

        try {
            const response = await fetch(`/order/${encodeURIComponent(table.qr_token)}/checkout`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'X-XSRF-TOKEN': readXsrfToken(),
                    'Idempotency-Key': idempotencyKeyRef.current,
                },
                body: JSON.stringify(payload),
            });

            const data = (await response.json().catch(() => ({}))) as {
                status_token?: string;
                status_url?: string;
                order_code?: string;
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!response.ok || !data.status_token || !data.status_url) {
                const firstError = data.errors ? Object.values(data.errors).flat()[0] : undefined;
                if (response.status === 429) {
                    setErrorMessage(
                        data.message ?? 'Terlalu banyak permintaan. Silakan tunggu sebentar lalu coba lagi.',
                    );
                } else {
                    setErrorMessage(firstError ?? data.message ?? 'Gagal mengirim pesanan. Silakan coba lagi.');
                }
                if (response.status === 422) {
                    resetAttemptKey();
                }
                setSubmitting(false);
                return;
            }

            try {
                const nextRecent: StoredOrderLink[] = [
                    { status_token: data.status_token, order_code: data.order_code ?? '' },
                    ...recentOrders.filter((item) => item.status_token !== data.status_token),
                ].slice(0, 5);
                window.localStorage.setItem(recentOrderStorageKey(table.qr_token), JSON.stringify(nextRecent));
            } catch {
                // Ignore storage quota issues.
            }

            router.visit(data.status_url);
        } catch {
            setErrorMessage('Koneksi terputus. Periksa jaringan Anda lalu coba lagi.');
            setSubmitting(false);
        }
    }

    return (
        <>
            <Head title={`${brandName} - Meja ${formatTableLabel(table.table_number)}`} />

            <div className="min-h-screen bg-slate-50 pb-28 text-slate-900">
                <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/95 backdrop-blur-xs">
                    <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3.5">
                        <div className="flex min-w-0 items-center gap-2">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                                <svg
                                    className="h-4.5 w-4.5"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                >
                                    <path d="M17 8h1a4 4 0 1 1 0 8h-1" />
                                    <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z" />
                                    <line x1="6" x2="6" y1="2" y2="4" />
                                    <line x1="10" x2="10" y1="2" y2="4" />
                                    <line x1="14" x2="14" y1="2" y2="4" />
                                </svg>
                            </span>
                            <h1 className="truncate text-base font-bold tracking-tight text-slate-900">
                                {brandName} <span className="font-medium text-slate-400">•</span>{' '}
                                <span className="font-semibold text-slate-700">
                                    Meja {formatTableLabel(table.table_number)}
                                </span>
                            </h1>
                        </div>

                        {recentOrders.length > 0 && (
                            <Link
                                href={`/order/status/${recentOrders[0].status_token}`}
                                className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                            >
                                Status {recentOrders[0].order_code || 'Pesanan'}
                            </Link>
                        )}
                    </div>

                    <div className="mx-auto flex max-w-2xl gap-2 overflow-x-auto px-4 pb-3">
                        {categories.map((category) => {
                            const active = category === selectedCategory;
                            return (
                                <button
                                    key={category}
                                    type="button"
                                    onClick={() => setSelectedCategory(category)}
                                    className={
                                        active
                                            ? 'shrink-0 rounded-full bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white shadow-2xs transition'
                                            : 'shrink-0 rounded-full bg-slate-100 px-4 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-200/80 hover:text-slate-900'
                                    }
                                >
                                    {category}
                                </button>
                            );
                        })}
                    </div>
                </header>

                <main className="mx-auto max-w-2xl px-4 py-4">
                    {visibleMenus.length === 0 ? (
                        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                            Belum ada menu pada kategori ini.
                        </div>
                    ) : (
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                            {visibleMenus.map((menu) => {
                                const entry = cart[menu.id];
                                const qty = entry?.qty ?? 0;
                                const unavailable = !menu.is_available;

                                return (
                                    <article
                                        key={menu.id}
                                        className={`flex flex-col overflow-hidden rounded-2xl border bg-white shadow-2xs transition ${
                                            unavailable
                                                ? 'border-slate-200/80 opacity-85'
                                                : qty > 0
                                                  ? 'border-amber-300 ring-1 ring-amber-200'
                                                  : 'border-slate-200/80 hover:border-slate-300'
                                        }`}
                                    >
                                        <div className="relative aspect-[4/3] w-full overflow-hidden bg-amber-50/70">
                                            {menu.image_url ? (
                                                <img
                                                    src={menu.image_url}
                                                    alt={menu.name}
                                                    loading="lazy"
                                                    className={`h-full w-full object-cover ${unavailable ? 'grayscale-[45%] brightness-75' : ''}`}
                                                />
                                            ) : (
                                                <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-amber-700/40">
                                                    <svg
                                                        className="h-9 w-9"
                                                        viewBox="0 0 24 24"
                                                        fill="none"
                                                        stroke="currentColor"
                                                        strokeWidth="1.5"
                                                        strokeLinecap="round"
                                                        strokeLinejoin="round"
                                                    >
                                                        <path d="M17 8h1a4 4 0 1 1 0 8h-1" />
                                                        <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z" />
                                                        <line x1="6" x2="6" y1="2" y2="4" />
                                                        <line x1="10" x2="10" y1="2" y2="4" />
                                                        <line x1="14" x2="14" y1="2" y2="4" />
                                                    </svg>
                                                    <span className="text-[11px] font-medium text-amber-900/40">
                                                        {menu.category}
                                                    </span>
                                                </div>
                                            )}

                                            {unavailable && (
                                                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/35">
                                                    <span className="rounded-md bg-red-600 px-3 py-1 text-xs font-bold tracking-wide text-white shadow-xs">
                                                        Habis
                                                    </span>
                                                </div>
                                            )}
                                        </div>

                                        <div className="flex flex-1 flex-col justify-between gap-2.5 p-3">
                                            <div>
                                                <h2 className="line-clamp-2 text-sm leading-snug font-bold text-slate-900">
                                                    {menu.name}
                                                </h2>
                                                <p className="mt-1 text-xs font-bold text-slate-700 tabular-nums">
                                                    {formatRupiah(menu.price)}
                                                </p>
                                            </div>

                                            <div className="flex flex-col gap-1.5">
                                                {unavailable ? (
                                                    <button
                                                        type="button"
                                                        disabled
                                                        className="w-full cursor-not-allowed rounded-lg bg-slate-100 py-2 text-xs font-semibold text-slate-400"
                                                    >
                                                        Tidak Tersedia
                                                    </button>
                                                ) : qty === 0 ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => increment(menu)}
                                                        className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-amber-700 active:scale-[0.99]"
                                                    >
                                                        + Tambah
                                                    </button>
                                                ) : (
                                                    <>
                                                        <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-1 py-0.5">
                                                            <button
                                                                type="button"
                                                                onClick={() => decrement(menu.id)}
                                                                aria-label={`Kurangi ${menu.name}`}
                                                                className="flex h-7 w-7 items-center justify-center rounded-md text-base font-bold text-slate-700 hover:bg-white"
                                                            >
                                                                −
                                                            </button>
                                                            <span className="text-xs font-bold text-slate-900 tabular-nums">
                                                                {qty}
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={() => increment(menu)}
                                                                disabled={qty >= 99}
                                                                aria-label={`Tambah ${menu.name}`}
                                                                className="flex h-7 w-7 items-center justify-center rounded-md bg-amber-600 text-base font-bold text-white hover:bg-amber-700 disabled:opacity-40"
                                                            >
                                                                +
                                                            </button>
                                                        </div>

                                                        <input
                                                            type="text"
                                                            value={entry?.notes ?? ''}
                                                            onChange={(event) =>
                                                                updateNotes(menu.id, event.target.value)
                                                            }
                                                            maxLength={255}
                                                            placeholder="Catatan (mis. tanpa gula)"
                                                            className="w-full rounded-md border border-slate-200 bg-slate-50/70 px-2 py-1 text-[11px] text-slate-700 outline-none placeholder:text-slate-400 focus:border-amber-500 focus:bg-white"
                                                        />
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    )}
                </main>

                {totalQty > 0 && (
                    <div className="fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-slate-50 via-slate-50/95 to-transparent px-4 pt-2 pb-4">
                        <div className="mx-auto max-w-2xl">
                            <button
                                type="button"
                                onClick={() => setCartOpen(true)}
                                className="flex w-full items-center justify-between rounded-xl bg-amber-600 px-4 py-3.5 text-sm font-bold text-white shadow-lg shadow-amber-900/20 transition hover:bg-amber-700 active:scale-[0.99]"
                            >
                                <span className="tabular-nums">
                                    {totalQty} Item • {formatRupiah(estimatedTotal)}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                    Pesan Sekarang <span aria-hidden="true">→</span>
                                </span>
                            </button>
                        </div>
                    </div>
                )}

                {cartOpen && (
                    <div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-950/50 backdrop-blur-[1px] sm:items-center">
                        <div
                            role="dialog"
                            aria-modal="true"
                            aria-label="Keranjang Pesanan"
                            className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
                        >
                            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5">
                                <div>
                                    <h2 className="text-base font-bold text-slate-900">
                                        Keranjang • Meja {formatTableLabel(table.table_number)}
                                    </h2>
                                    <p className="text-xs text-slate-500">
                                        Total final dihitung server saat pesanan dikirim.
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setCartOpen(false)}
                                    className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100"
                                >
                                    Tutup
                                </button>
                            </div>

                            <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
                                {cartItems.length === 0 ? (
                                    <p className="py-8 text-center text-sm text-slate-500">Keranjang kosong.</p>
                                ) : (
                                    cartItems.map(({ entry, menu }) => (
                                        <div
                                            key={menu.id}
                                            className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3"
                                        >
                                            <div className="flex items-start justify-between gap-2">
                                                <div>
                                                    <p className="text-sm font-bold text-slate-900">{menu.name}</p>
                                                    <p className="text-xs text-slate-500 tabular-nums">
                                                        {formatRupiah(menu.price)} × {entry.qty} ={' '}
                                                        <span className="font-semibold text-slate-800">
                                                            {formatRupiah(menu.price * entry.qty)}
                                                        </span>
                                                    </p>
                                                </div>

                                                <div className="flex items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => decrement(menu.id)}
                                                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-sm font-bold text-slate-700 hover:bg-slate-50"
                                                    >
                                                        −
                                                    </button>
                                                    <span className="min-w-6 text-center text-sm font-bold tabular-nums">
                                                        {entry.qty}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => increment(menu)}
                                                        disabled={entry.qty >= 99}
                                                        className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-600 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-40"
                                                    >
                                                        +
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => removeItem(menu.id)}
                                                        className="ml-1 rounded-lg px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                                                    >
                                                        Hapus
                                                    </button>
                                                </div>
                                            </div>

                                            <input
                                                type="text"
                                                value={entry.notes}
                                                onChange={(event) => updateNotes(menu.id, event.target.value)}
                                                maxLength={255}
                                                placeholder="Catatan opsional (mis. tanpa gula, less ice)"
                                                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-amber-500"
                                            />
                                        </div>
                                    ))
                                )}
                            </div>

                            {cartItems.length > 0 && (
                                <div className="border-t border-slate-200 p-4">
                                    {errorMessage && (
                                        <p
                                            role="alert"
                                            className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
                                        >
                                            {errorMessage}
                                        </p>
                                    )}

                                    <dl className="mb-4 flex flex-col gap-1.5 text-sm tabular-nums">
                                        <div className="flex justify-between text-slate-600">
                                            <dt>Subtotal</dt>
                                            <dd>{formatRupiah(subtotal)}</dd>
                                        </div>
                                        {settings.tax_bp > 0 && (
                                            <div className="flex justify-between text-slate-600">
                                                <dt>Pajak ({formatBpPercent(settings.tax_bp)})</dt>
                                                <dd>{formatRupiah(taxAmount)}</dd>
                                            </div>
                                        )}
                                        {settings.service_bp > 0 && (
                                            <div className="flex justify-between text-slate-600">
                                                <dt>Service ({formatBpPercent(settings.service_bp)})</dt>
                                                <dd>{formatRupiah(serviceAmount)}</dd>
                                            </div>
                                        )}
                                        <div className="mt-1 flex justify-between border-t border-slate-200 pt-2 text-base font-bold text-slate-900">
                                            <dt>Estimasi Total</dt>
                                            <dd>{formatRupiah(estimatedTotal)}</dd>
                                        </div>
                                    </dl>

                                    <button
                                        type="button"
                                        disabled={submitting}
                                        onClick={() => void submitOrder()}
                                        className="w-full rounded-xl bg-amber-600 px-4 py-3.5 text-sm font-bold text-white shadow-sm hover:bg-amber-700 disabled:opacity-50"
                                    >
                                        {submitting ? 'Mengirim Pesanan...' : 'Pesan Sekarang'}
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </>
    );
}
