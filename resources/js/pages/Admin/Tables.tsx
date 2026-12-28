import { usePage } from '@inertiajs/react';
import { useState } from 'react';

import { AdminLayout } from '@/components/AdminLayout';
import { QrCodeSvg } from '@/components/QrCodeSvg';
import type { AdminTable } from '@/types/admin';
import type { SharedAuthProps } from '@/types/auth';
import { readXsrfToken } from '@/types/order';

interface Props {
    tables: AdminTable[];
}

export default function AdminTables({ tables: initialTables }: Props) {
    const pageProps = usePage<SharedAuthProps & { name?: string }>().props;
    const defaultBrand = pageProps.name && pageProps.name !== 'Laravel' ? pageProps.name.toUpperCase() : 'KAFE KITA';

    const [tables, setTables] = useState<AdminTable[]>(initialTables);
    const [editingId, setEditingId] = useState<number | null>(null);
    const [tableNumber, setTableNumber] = useState('');
    const [isActive, setIsActive] = useState(true);
    const [busy, setBusy] = useState(false);
    const [copiedId, setCopiedId] = useState<number | null>(null);
    const [printTarget, setPrintTarget] = useState<AdminTable[] | null>(null);
    const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

    // Local print card customization state (live-reflected in preview and print output)
    const [brandName, setBrandName] = useState(defaultBrand);
    const [headline, setHeadline] = useState('SCAN UNTUK MEMESAN');
    const [footerNote, setFooterNote] = useState('Pindai QR dengan kamera HP tanpa perlu login');
    const [showBrand, setShowBrand] = useState(true);
    const [showFooter, setShowFooter] = useState(true);

    function resetForm() {
        setEditingId(null);
        setTableNumber('');
        setIsActive(true);
    }

    function startEdit(table: AdminTable) {
        setEditingId(table.id);
        setTableNumber(table.table_number);
        setIsActive(table.is_active);
        setFeedback(null);
    }

    async function handleCopyUrl(table: AdminTable) {
        try {
            await navigator.clipboard.writeText(table.order_url);
            setCopiedId(table.id);
            window.setTimeout(() => setCopiedId((prev) => (prev === table.id ? null : prev)), 2_000);
        } catch {
            setFeedback({ kind: 'error', text: 'Gagal menyalin link. Salin manual dari tautan.' });
        }
    }

    async function handleSubmit(event: React.FormEvent) {
        event.preventDefault();
        if (busy) return;

        setBusy(true);
        setFeedback(null);

        const url = editingId ? `/admin/tables/${editingId}` : '/admin/tables';
        const method = editingId ? 'PUT' : 'POST';

        try {
            const response = await fetch(url, {
                method,
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'X-XSRF-TOKEN': readXsrfToken(),
                },
                body: JSON.stringify({
                    table_number: tableNumber.trim(),
                    is_active: isActive,
                }),
            });

            const data = (await response.json().catch(() => ({}))) as {
                table?: AdminTable;
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!response.ok || !data.table) {
                const firstError = data.errors ? Object.values(data.errors).flat()[0] : undefined;
                setFeedback({ kind: 'error', text: firstError ?? data.message ?? 'Gagal menyimpan meja.' });
                return;
            }

            const saved = data.table;
            setTables((prev) => {
                const next = editingId ? prev.map((item) => (item.id === saved.id ? saved : item)) : [...prev, saved];
                return next.sort((a, b) => a.table_number.localeCompare(b.table_number));
            });
            setFeedback({
                kind: 'success',
                text: editingId
                    ? `Meja ${saved.table_number} diperbarui.`
                    : `Meja ${saved.table_number} ditambahkan dengan QR baru.`,
            });
            resetForm();
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setBusy(false);
        }
    }

    async function handleRegenerateQr(table: AdminTable) {
        if (busy) return;
        if (
            !window.confirm(
                `Buat ulang QR untuk Meja ${table.table_number}? QR lama akan langsung tidak berlaku dan harus dicetak ulang.`,
            )
        ) {
            return;
        }

        setBusy(true);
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
            setPrintTarget((prev) => (prev ? prev.map((item) => (item.id === updated.id ? updated : item)) : null));
            setFeedback({
                kind: 'success',
                text: `QR Meja ${updated.table_number} berhasil dibuat ulang. QR lama sudah tidak berlaku.`,
            });
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setBusy(false);
        }
    }

    async function handleDelete(table: AdminTable) {
        if (busy) return;
        if (!window.confirm(`Hapus Meja ${table.table_number}?`)) {
            return;
        }

        setBusy(true);
        setFeedback(null);

        try {
            const response = await fetch(`/admin/tables/${table.id}`, {
                method: 'DELETE',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'X-XSRF-TOKEN': readXsrfToken(),
                },
            });

            const data = (await response.json().catch(() => ({}))) as { message?: string };

            if (!response.ok) {
                setFeedback({ kind: 'error', text: data.message ?? 'Meja tidak dapat dihapus.' });
                return;
            }

            setTables((prev) => prev.filter((item) => item.id !== table.id));
            setPrintTarget((prev) => {
                if (!prev) return null;
                const remaining = prev.filter((item) => item.id !== table.id);
                return remaining.length > 0 ? remaining : null;
            });
            if (editingId === table.id) {
                resetForm();
            }
            setFeedback({ kind: 'success', text: `Meja ${table.table_number} dihapus.` });
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setBusy(false);
        }
    }

    function openPrintView(selected: AdminTable[]) {
        setPrintTarget(selected);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    const activeTables = tables.filter((table) => table.is_active);
    const isSinglePrint = printTarget?.length === 1;

    return (
        <AdminLayout title="Meja & QR" active="tables">
            {/* Print-ready Tent Card QR Sheet */}
            {printTarget && (
                <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs print:mb-0 print:rounded-none print:border-none print:bg-white print:p-[12mm] print:shadow-none">
                    {/* Screen-only customization toolbar & actions */}
                    <div className="mb-6 flex flex-col gap-4 border-b border-slate-200 pb-5 print:hidden">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <h2 className="text-base font-bold text-slate-900">
                                    Pratinjau Kartu Cetak QR ({printTarget.length} meja)
                                </h2>
                                <p className="text-xs text-slate-500">
                                    Sesuaikan teks di bawah ini. Perubahan langsung terlihat pada pratinjau dan hasil
                                    cetak.
                                </p>
                            </div>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={() => window.print()}
                                    className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
                                >
                                    Cetak Sekarang
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPrintTarget(null)}
                                    className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                                >
                                    Tutup Pratinjau
                                </button>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 md:grid-cols-3">
                            <div className="flex flex-col gap-1.5">
                                <div className="flex items-center justify-between">
                                    <label htmlFor="print-brand" className="text-xs font-semibold text-slate-700">
                                        Nama Kafe / Brand
                                    </label>
                                    <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
                                        <input
                                            type="checkbox"
                                            checked={showBrand}
                                            onChange={(event) => setShowBrand(event.target.checked)}
                                            className="h-3.5 w-3.5 rounded border-slate-300"
                                        />
                                        Tampilkan
                                    </label>
                                </div>
                                <input
                                    id="print-brand"
                                    type="text"
                                    maxLength={40}
                                    disabled={!showBrand}
                                    value={brandName}
                                    onChange={(event) => setBrandName(event.target.value)}
                                    placeholder="KAFE KITA"
                                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-400"
                                />
                            </div>

                            <div className="flex flex-col gap-1.5">
                                <label htmlFor="print-headline" className="text-xs font-semibold text-slate-700">
                                    Judul Atas / Subjudul
                                </label>
                                <input
                                    id="print-headline"
                                    type="text"
                                    maxLength={50}
                                    value={headline}
                                    onChange={(event) => setHeadline(event.target.value)}
                                    placeholder="SCAN UNTUK MEMESAN"
                                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                                />
                            </div>

                            <div className="flex flex-col gap-1.5">
                                <div className="flex items-center justify-between">
                                    <label htmlFor="print-footer" className="text-xs font-semibold text-slate-700">
                                        Petunjuk Bawah
                                    </label>
                                    <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
                                        <input
                                            type="checkbox"
                                            checked={showFooter}
                                            onChange={(event) => setShowFooter(event.target.checked)}
                                            className="h-3.5 w-3.5 rounded border-slate-300"
                                        />
                                        Tampilkan
                                    </label>
                                </div>
                                <input
                                    id="print-footer"
                                    type="text"
                                    maxLength={100}
                                    disabled={!showFooter}
                                    value={footerNote}
                                    onChange={(event) => setFooterNote(event.target.value)}
                                    placeholder="Pindai QR dengan kamera HP tanpa perlu login"
                                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-400"
                                />
                            </div>
                        </div>
                    </div>

                    {/* Printable Tent Cards Grid */}
                    <div
                        className={
                            isSinglePrint
                                ? 'mx-auto max-w-[380px] print:mx-auto print:w-[105mm] print:max-w-none'
                                : 'grid grid-cols-1 gap-6 sm:grid-cols-2 print:grid-cols-2 print:gap-[10mm]'
                        }
                    >
                        {printTarget.map((table) => (
                            <article
                                key={table.id}
                                className="flex break-inside-avoid flex-col items-center rounded-3xl border-2 border-zinc-900 bg-white px-7 py-8 text-center shadow-xs print:px-6 print:py-7 print:shadow-none"
                            >
                                {showBrand && brandName.trim() !== '' && (
                                    <div className="mb-3 flex flex-col items-center">
                                        <span className="text-sm font-black tracking-[0.22em] text-zinc-900 uppercase">
                                            {brandName.trim()}
                                        </span>
                                        <span className="mt-2 h-0.5 w-10 rounded-full bg-amber-500" />
                                    </div>
                                )}

                                {headline.trim() !== '' && (
                                    <p className="text-xs font-bold tracking-[0.18em] text-zinc-500 uppercase">
                                        {headline.trim()}
                                    </p>
                                )}

                                <div className="mt-2.5 inline-flex items-center rounded-full bg-zinc-900 px-5 py-1.5 text-2xl font-black tracking-tight text-white">
                                    Meja {table.table_number}
                                </div>

                                <div className="my-6 rounded-2xl border border-zinc-200 bg-white p-3.5 shadow-2xs print:my-5 print:shadow-none">
                                    <QrCodeSvg
                                        value={table.order_url}
                                        size={220}
                                        label={`QR Meja ${table.table_number}`}
                                    />
                                </div>

                                {showFooter && footerNote.trim() !== '' && (
                                    <p className="max-w-[260px] text-xs leading-relaxed font-medium text-zinc-600">
                                        {footerNote.trim()}
                                    </p>
                                )}
                            </article>
                        ))}
                    </div>
                </section>
            )}

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 print:hidden">
                <section className="lg:col-span-4">
                    <form
                        onSubmit={(event) => void handleSubmit(event)}
                        className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5"
                    >
                        <h1 className="text-base font-bold">{editingId ? 'Ubah Meja' : 'Tambah Meja Baru'}</h1>
                        <p className="text-xs text-slate-500">
                            Token QR dibuat acak secara kriptografis dan dapat dibuat ulang kapan saja.
                        </p>

                        <div className="flex flex-col gap-1">
                            <label htmlFor="table-number" className="text-xs font-semibold text-slate-700">
                                Nomor Meja
                            </label>
                            <input
                                id="table-number"
                                required
                                maxLength={20}
                                value={tableNumber}
                                onChange={(event) => setTableNumber(event.target.value)}
                                placeholder="Mis. T07"
                                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                            />
                        </div>

                        <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                            <input
                                type="checkbox"
                                checked={isActive}
                                onChange={(event) => setIsActive(event.target.checked)}
                                className="h-4 w-4 rounded border-slate-300"
                            />
                            Meja aktif (dapat menerima pesanan)
                        </label>

                        <div className="mt-1 flex gap-2">
                            <button
                                type="submit"
                                disabled={busy}
                                className="flex-1 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                            >
                                {busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Tambah Meja'}
                            </button>
                            {editingId && (
                                <button
                                    type="button"
                                    onClick={resetForm}
                                    className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium text-slate-700"
                                >
                                    Batal
                                </button>
                            )}
                        </div>
                    </form>
                </section>

                <section className="flex flex-col gap-3 lg:col-span-8">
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

                    <div className="flex items-center justify-between">
                        <h2 className="text-sm font-bold text-slate-900">Daftar Meja ({tables.length})</h2>
                        {activeTables.length > 0 && (
                            <button
                                type="button"
                                onClick={() => openPrintView(activeTables)}
                                className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                            >
                                Cetak Semua QR Aktif ({activeTables.length})
                            </button>
                        )}
                    </div>

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        {tables.map((table) => (
                            <article
                                key={table.id}
                                className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4"
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-2">
                                            <h3 className="text-lg font-extrabold text-slate-900">
                                                Meja {table.table_number}
                                            </h3>
                                            <span
                                                className={
                                                    table.is_active
                                                        ? 'rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800'
                                                        : 'rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-600'
                                                }
                                            >
                                                {table.is_active ? 'Aktif' : 'Nonaktif'}
                                            </span>
                                        </div>
                                        <div className="mt-1.5 flex items-center gap-2">
                                            <a
                                                href={table.order_url}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="block max-w-[165px] truncate font-mono text-xs text-blue-700 underline"
                                            >
                                                {table.order_url}
                                            </a>
                                            <button
                                                type="button"
                                                onClick={() => void handleCopyUrl(table)}
                                                className="shrink-0 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                                            >
                                                {copiedId === table.id ? 'Tersalin' : 'Salin'}
                                            </button>
                                        </div>
                                    </div>

                                    <QrCodeSvg
                                        value={table.order_url}
                                        size={96}
                                        label={`QR Meja ${table.table_number}`}
                                    />
                                </div>

                                <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                                    <button
                                        type="button"
                                        onClick={() => openPrintView([table])}
                                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                                    >
                                        Cetak QR
                                    </button>
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleRegenerateQr(table)}
                                        className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                                    >
                                        Regenerate QR
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => startEdit(table)}
                                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                    >
                                        Ubah
                                    </button>
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleDelete(table)}
                                        className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                                    >
                                        Hapus
                                    </button>
                                </div>
                            </article>
                        ))}
                    </div>
                </section>
            </div>
        </AdminLayout>
    );
}
