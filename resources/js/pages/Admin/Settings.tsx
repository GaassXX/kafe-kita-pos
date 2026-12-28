import { useState } from 'react';

import { AdminLayout } from '@/components/AdminLayout';
import type { AdminSettings } from '@/types/admin';
import { formatBpPercent, formatRupiah, readXsrfToken, roundHalfUpBp } from '@/types/order';

interface Props {
    settings: AdminSettings;
}

function bpToPercentInput(bp: number): string {
    return (bp / 100).toString();
}

function percentInputToBp(raw: string): number | null {
    const normalized = raw.replace(',', '.').trim();
    if (!normalized) return 0;
    const num = Number(normalized);
    if (Number.isNaN(num) || num < 0 || num > 100) {
        return null;
    }
    return Math.round(num * 100);
}

export default function AdminSettingsPage({ settings: initialSettings }: Props) {
    const [settings, setSettings] = useState<AdminSettings>(initialSettings);
    const [taxPercent, setTaxPercent] = useState(bpToPercentInput(initialSettings.tax_bp));
    const [servicePercent, setServicePercent] = useState(bpToPercentInput(initialSettings.service_bp));
    const [busy, setBusy] = useState(false);
    const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

    const previewTaxBp = percentInputToBp(taxPercent) ?? 0;
    const previewServiceBp = percentInputToBp(servicePercent) ?? 0;
    const sampleSubtotal = 50_000;
    const sampleTax = roundHalfUpBp(sampleSubtotal, previewTaxBp);
    const sampleService = roundHalfUpBp(sampleSubtotal, previewServiceBp);
    const sampleTotal = sampleSubtotal + sampleTax + sampleService;

    async function handleSubmit(event: React.FormEvent) {
        event.preventDefault();
        if (busy) return;

        const taxBp = percentInputToBp(taxPercent);
        const serviceBp = percentInputToBp(servicePercent);

        if (taxBp === null || serviceBp === null) {
            setFeedback({ kind: 'error', text: 'Persentase harus antara 0% sampai 100%.' });
            return;
        }

        setBusy(true);
        setFeedback(null);

        try {
            const response = await fetch('/admin/settings', {
                method: 'PUT',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'X-XSRF-TOKEN': readXsrfToken(),
                },
                body: JSON.stringify({
                    tax_bp: taxBp,
                    service_bp: serviceBp,
                }),
            });

            const data = (await response.json().catch(() => ({}))) as {
                settings?: AdminSettings;
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!response.ok || !data.settings) {
                const firstError = data.errors ? Object.values(data.errors).flat()[0] : undefined;
                setFeedback({ kind: 'error', text: firstError ?? data.message ?? 'Gagal menyimpan pengaturan.' });
                return;
            }

            setSettings(data.settings);
            setTaxPercent(bpToPercentInput(data.settings.tax_bp));
            setServicePercent(bpToPercentInput(data.settings.service_bp));
            setFeedback({
                kind: 'success',
                text: `Pengaturan disimpan: Pajak ${formatBpPercent(data.settings.tax_bp)}, Service ${formatBpPercent(data.settings.service_bp)}.`,
            });
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setBusy(false);
        }
    }

    return (
        <AdminLayout title="Pajak & Service" active="settings">
            <div className="mx-auto flex max-w-xl flex-col gap-4">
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

                <form
                    onSubmit={(event) => void handleSubmit(event)}
                    className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-6"
                >
                    <div>
                        <h1 className="text-lg font-bold text-zinc-900">Pengaturan Pajak & Service Charge</h1>
                        <p className="mt-1 text-xs text-zinc-500">
                            Ditambahkan di atas subtotal. Perubahan hanya berlaku untuk pesanan baru dan tidak mengubah
                            riwayat transaksi lama. Disimpan sebagai integer basis points (1% = 100 bp).
                        </p>
                    </div>

                    <div className="flex flex-col gap-1">
                        <label htmlFor="tax-percent" className="text-sm font-semibold text-zinc-700">
                            Pajak (%)
                        </label>
                        <input
                            id="tax-percent"
                            type="text"
                            inputMode="decimal"
                            value={taxPercent}
                            onChange={(event) => setTaxPercent(event.target.value)}
                            className="rounded-lg border border-zinc-300 px-3 py-2.5 text-sm"
                        />
                        <p className="font-mono text-xs text-zinc-500">Nilai tersimpan: {previewTaxBp} basis points</p>
                    </div>

                    <div className="flex flex-col gap-1">
                        <label htmlFor="service-percent" className="text-sm font-semibold text-zinc-700">
                            Service Charge (%)
                        </label>
                        <input
                            id="service-percent"
                            type="text"
                            inputMode="decimal"
                            value={servicePercent}
                            onChange={(event) => setServicePercent(event.target.value)}
                            className="rounded-lg border border-zinc-300 px-3 py-2.5 text-sm"
                        />
                        <p className="font-mono text-xs text-zinc-500">
                            Nilai tersimpan: {previewServiceBp} basis points (default 0)
                        </p>
                    </div>

                    <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-xs">
                        <p className="font-bold text-zinc-700">
                            Simulasi untuk Subtotal {formatRupiah(sampleSubtotal)}
                        </p>
                        <dl className="mt-2 flex flex-col gap-1 text-zinc-600">
                            <div className="flex justify-between">
                                <dt>Pajak ({formatBpPercent(previewTaxBp)})</dt>
                                <dd>{formatRupiah(sampleTax)}</dd>
                            </div>
                            <div className="flex justify-between">
                                <dt>Service ({formatBpPercent(previewServiceBp)})</dt>
                                <dd>{formatRupiah(sampleService)}</dd>
                            </div>
                            <div className="mt-1 flex justify-between border-t border-zinc-200 pt-1 text-sm font-bold text-zinc-900">
                                <dt>Total</dt>
                                <dd>{formatRupiah(sampleTotal)}</dd>
                            </div>
                        </dl>
                    </div>

                    {settings.updated_by_name && (
                        <p className="text-xs text-zinc-500">Terakhir diperbarui oleh {settings.updated_by_name}.</p>
                    )}

                    <button
                        type="submit"
                        disabled={busy}
                        className="rounded-xl bg-zinc-900 px-4 py-3 text-sm font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
                    >
                        {busy ? 'Menyimpan...' : 'Simpan Pengaturan'}
                    </button>
                </form>
            </div>
        </AdminLayout>
    );
}
