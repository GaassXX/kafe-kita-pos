import { useEffect, useMemo, useRef, useState } from 'react';

import { AdminLayout } from '@/components/AdminLayout';
import type { AdminMenu } from '@/types/admin';
import { formatRupiah, readXsrfToken } from '@/types/order';

interface Props {
    menus: AdminMenu[];
}

function formatNumberInput(raw: string): string {
    const digits = raw.replace(/[^\d]/g, '');
    if (!digits) {
        return '';
    }
    return Number.parseInt(digits, 10).toLocaleString('id-ID');
}

export default function AdminMenus({ menus: initialMenus }: Props) {
    const [menus, setMenus] = useState<AdminMenu[]>(initialMenus);
    const [editingId, setEditingId] = useState<number | null>(null);
    const [name, setName] = useState('');
    const [category, setCategory] = useState('');
    const [priceText, setPriceText] = useState('');
    const [imageUrl, setImageUrl] = useState('');
    const [imageFile, setImageFile] = useState<File | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [isAvailable, setIsAvailable] = useState(true);
    const [busy, setBusy] = useState(false);
    const [togglingId, setTogglingId] = useState<number | null>(null);
    const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const categories = useMemo(() => Array.from(new Set(menus.map((menu) => menu.category))).sort(), [menus]);

    useEffect(() => {
        if (!imageFile) {
            setPreviewUrl(imageUrl.trim() || null);
            return;
        }

        const objectUrl = URL.createObjectURL(imageFile);
        setPreviewUrl(objectUrl);
        return () => URL.revokeObjectURL(objectUrl);
    }, [imageFile, imageUrl]);

    function resetForm() {
        setEditingId(null);
        setName('');
        setCategory('');
        setPriceText('');
        setImageUrl('');
        setImageFile(null);
        setPreviewUrl(null);
        setIsAvailable(true);
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
    }

    function startEdit(menu: AdminMenu) {
        setEditingId(menu.id);
        setName(menu.name);
        setCategory(menu.category);
        setPriceText(menu.price.toLocaleString('id-ID'));
        setImageUrl(menu.image_url ?? '');
        setImageFile(null);
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
        setIsAvailable(menu.is_available);
        setFeedback(null);
    }

    function clearImage() {
        setImageFile(null);
        setImageUrl('');
        setPreviewUrl(null);
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
    }

    async function handleSubmit(event: React.FormEvent) {
        event.preventDefault();
        if (busy) return;

        const price = Number.parseInt(priceText.replace(/[^\d]/g, ''), 10);
        if (Number.isNaN(price) || price < 0) {
            setFeedback({ kind: 'error', text: 'Harga harus berupa angka rupiah ≥ 0.' });
            return;
        }

        setBusy(true);
        setFeedback(null);

        const url = editingId ? `/admin/menus/${editingId}` : '/admin/menus';
        const method = editingId ? 'PUT' : 'POST';

        try {
            let response: Response;

            if (imageFile) {
                const formData = new FormData();
                formData.append('name', name.trim());
                formData.append('category', category.trim());
                formData.append('price', String(price));
                formData.append('is_available', isAvailable ? 'true' : 'false');
                formData.append('image', imageFile);

                response = await fetch(url, {
                    method,
                    credentials: 'same-origin',
                    headers: {
                        Accept: 'application/json',
                        'X-XSRF-TOKEN': readXsrfToken(),
                    },
                    body: formData,
                });
            } else {
                response = await fetch(url, {
                    method,
                    credentials: 'same-origin',
                    headers: {
                        Accept: 'application/json',
                        'Content-Type': 'application/json',
                        'X-XSRF-TOKEN': readXsrfToken(),
                    },
                    body: JSON.stringify({
                        name: name.trim(),
                        category: category.trim(),
                        price,
                        image_url: imageUrl.trim() || null,
                        is_available: isAvailable,
                    }),
                });
            }

            const data = (await response.json().catch(() => ({}))) as {
                menu?: AdminMenu;
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!response.ok || !data.menu) {
                const firstError = data.errors ? Object.values(data.errors).flat()[0] : undefined;
                setFeedback({ kind: 'error', text: firstError ?? data.message ?? 'Gagal menyimpan menu.' });
                return;
            }

            const saved = data.menu;
            setMenus((prev) => {
                const next = editingId ? prev.map((item) => (item.id === saved.id ? saved : item)) : [...prev, saved];
                return next.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
            });
            setFeedback({
                kind: 'success',
                text: editingId ? `Menu "${saved.name}" diperbarui.` : `Menu "${saved.name}" ditambahkan.`,
            });
            resetForm();
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setBusy(false);
        }
    }

    async function handleToggleAvailability(menu: AdminMenu) {
        if (togglingId !== null) return;

        setTogglingId(menu.id);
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

            const nextAvailable = !menu.is_available;
            setMenus((prev) =>
                prev.map((item) => (item.id === menu.id ? { ...item, is_available: nextAvailable } : item)),
            );
            if (editingId === menu.id) {
                setIsAvailable(nextAvailable);
            }
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setTogglingId(null);
        }
    }

    async function handleDelete(menu: AdminMenu) {
        if (busy) return;
        if (!window.confirm(`Hapus permanen menu "${menu.name}"?`)) {
            return;
        }

        setBusy(true);
        setFeedback(null);

        try {
            const response = await fetch(`/admin/menus/${menu.id}`, {
                method: 'DELETE',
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
                    text: data.message ?? 'Menu tidak dapat dihapus.',
                });
                return;
            }

            setMenus((prev) => prev.filter((item) => item.id !== menu.id));
            if (editingId === menu.id) {
                resetForm();
            }
            setFeedback({ kind: 'success', text: `Menu "${menu.name}" dihapus.` });
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setBusy(false);
        }
    }

    return (
        <AdminLayout title="Kelola Menu" active="menus">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <section className="lg:col-span-4">
                    <form
                        onSubmit={(event) => void handleSubmit(event)}
                        className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
                    >
                        <h1 className="text-base font-bold text-slate-900">
                            {editingId ? 'Ubah Menu' : 'Tambah Menu Baru'}
                        </h1>
                        <p className="text-xs text-slate-500">
                            Perubahan nama/harga hanya berlaku untuk pesanan baru. Riwayat lama tetap memakai snapshot
                            transaksi.
                        </p>

                        <div className="flex flex-col gap-1">
                            <label htmlFor="menu-name" className="text-xs font-semibold text-slate-700">
                                Nama Menu
                            </label>
                            <input
                                id="menu-name"
                                required
                                maxLength={150}
                                value={name}
                                onChange={(event) => setName(event.target.value)}
                                className="rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-amber-600"
                            />
                        </div>

                        <div className="flex flex-col gap-1">
                            <label htmlFor="menu-category" className="text-xs font-semibold text-slate-700">
                                Kategori
                            </label>
                            <input
                                id="menu-category"
                                list="menu-categories"
                                required
                                maxLength={80}
                                value={category}
                                onChange={(event) => setCategory(event.target.value)}
                                placeholder="Mis. Kopi, Non-Kopi, Makanan"
                                className="rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-amber-600"
                            />
                            <datalist id="menu-categories">
                                {categories.map((cat) => (
                                    <option key={cat} value={cat} />
                                ))}
                            </datalist>
                        </div>

                        <div className="flex flex-col gap-1">
                            <label htmlFor="menu-price" className="text-xs font-semibold text-slate-700">
                                Harga (Rupiah)
                            </label>
                            <div className="relative">
                                <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-xs font-semibold text-slate-400">
                                    Rp
                                </span>
                                <input
                                    id="menu-price"
                                    type="text"
                                    inputMode="numeric"
                                    required
                                    value={priceText}
                                    onChange={(event) => setPriceText(formatNumberInput(event.target.value))}
                                    placeholder="22.000"
                                    className="w-full rounded-lg border border-slate-300 py-2 pr-3 pl-9 text-sm tabular-nums outline-none focus:border-amber-600"
                                />
                            </div>
                        </div>

                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="menu-image-file" className="text-xs font-semibold text-slate-700">
                                Foto Menu (PNG / JPG / WebP, maks. 4 MB)
                            </label>

                            {previewUrl && (
                                <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                                    <img src={previewUrl} alt="Pratinjau menu" className="h-36 w-full object-cover" />
                                    <button
                                        type="button"
                                        onClick={clearImage}
                                        className="absolute top-2 right-2 rounded-lg bg-slate-900/75 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-900"
                                    >
                                        Hapus Foto
                                    </button>
                                </div>
                            )}

                            <input
                                ref={fileInputRef}
                                id="menu-image-file"
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                onChange={(event) => {
                                    const file = event.target.files?.[0] ?? null;
                                    setImageFile(file);
                                }}
                                className="block w-full cursor-pointer rounded-lg border border-slate-300 bg-slate-50 text-xs text-slate-600 file:mr-3 file:cursor-pointer file:border-0 file:bg-amber-600 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-amber-700"
                            />

                            <input
                                id="menu-image-url"
                                type="url"
                                value={imageFile ? '' : imageUrl}
                                disabled={imageFile !== null}
                                onChange={(event) => setImageUrl(event.target.value)}
                                placeholder="Atau tempel URL gambar (opsional)"
                                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 outline-none placeholder:text-slate-400 focus:border-amber-600 disabled:bg-slate-100"
                            />
                        </div>

                        <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                            <input
                                type="checkbox"
                                checked={isAvailable}
                                onChange={(event) => setIsAvailable(event.target.checked)}
                                className="h-4 w-4 rounded border-slate-300 accent-emerald-600"
                            />
                            Tersedia untuk dipesan
                        </label>

                        <div className="mt-1 flex gap-2">
                            <button
                                type="submit"
                                disabled={busy}
                                className="flex-1 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                            >
                                {busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Tambah Menu'}
                            </button>
                            {editingId && (
                                <button
                                    type="button"
                                    onClick={resetForm}
                                    className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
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

                    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
                        <div className="border-b border-slate-200 px-4 py-3">
                            <h2 className="text-sm font-bold text-slate-900">Daftar Menu ({menus.length})</h2>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-sm">
                                <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
                                    <tr>
                                        <th className="px-4 py-2.5">Menu</th>
                                        <th className="px-4 py-2.5">Kategori</th>
                                        <th className="px-4 py-2.5 text-right">Harga</th>
                                        <th className="px-4 py-2.5">Status</th>
                                        <th className="px-4 py-2.5 text-right">Aksi</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {menus.map((menu) => (
                                        <tr key={menu.id} className="hover:bg-slate-50/60">
                                            <td className="px-4 py-2.5">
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
                                                    <span className="font-semibold text-slate-900">{menu.name}</span>
                                                </div>
                                            </td>
                                            <td className="px-4 py-2.5 text-slate-600">{menu.category}</td>
                                            <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                                                {formatRupiah(menu.price)}
                                            </td>
                                            <td className="px-4 py-2.5">
                                                <div className="inline-flex items-center gap-2.5">
                                                    <button
                                                        type="button"
                                                        role="switch"
                                                        aria-checked={menu.is_available}
                                                        aria-label={`Ubah ketersediaan ${menu.name}`}
                                                        disabled={togglingId === menu.id}
                                                        onClick={() => void handleToggleAvailability(menu)}
                                                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
                                                            menu.is_available ? 'bg-emerald-500' : 'bg-slate-300'
                                                        }`}
                                                    >
                                                        <span
                                                            className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow-xs transition-transform ${
                                                                menu.is_available ? 'translate-x-5.5' : 'translate-x-1'
                                                            }`}
                                                        />
                                                    </button>
                                                    <span
                                                        className={`w-14 text-xs font-semibold ${
                                                            menu.is_available ? 'text-emerald-700' : 'text-slate-400'
                                                        }`}
                                                    >
                                                        {menu.is_available ? 'Tersedia' : 'Habis'}
                                                    </span>
                                                </div>
                                            </td>
                                            <td className="px-4 py-2.5 text-right">
                                                <div className="inline-flex items-center gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => startEdit(menu)}
                                                        className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                                    >
                                                        Ubah
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={busy}
                                                        onClick={() => void handleDelete(menu)}
                                                        title={
                                                            menu.has_orders
                                                                ? 'Pernah dipesan — tidak dapat dihapus permanen'
                                                                : 'Hapus menu'
                                                        }
                                                        className="rounded-lg border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40"
                                                    >
                                                        Hapus
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </section>
            </div>
        </AdminLayout>
    );
}
