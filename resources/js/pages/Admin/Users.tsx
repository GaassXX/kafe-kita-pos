import { usePage } from '@inertiajs/react';
import { useState } from 'react';

import { AdminLayout } from '@/components/AdminLayout';
import type { AdminUser } from '@/types/admin';
import type { SharedAuthProps, UserRole } from '@/types/auth';
import { readXsrfToken } from '@/types/order';

interface Props {
    users: AdminUser[];
}

const ROLE_LABELS: Record<UserRole, string> = {
    cashier: 'Kasir',
    kitchen: 'Dapur',
    admin: 'Admin',
};

export default function AdminUsers({ users: initialUsers }: Props) {
    const { auth } = usePage<SharedAuthProps>().props;
    const currentUserId = auth.user?.id ?? null;

    const [users, setUsers] = useState<AdminUser[]>(initialUsers);
    const [editingId, setEditingId] = useState<number | null>(null);
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [role, setRole] = useState<UserRole>('cashier');
    const [isActive, setIsActive] = useState(true);
    const [busy, setBusy] = useState(false);
    const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

    function resetForm() {
        setEditingId(null);
        setName('');
        setEmail('');
        setPassword('');
        setRole('cashier');
        setIsActive(true);
    }

    function startEdit(staff: AdminUser) {
        setEditingId(staff.id);
        setName(staff.name);
        setEmail(staff.email);
        setPassword('');
        setRole(staff.role);
        setIsActive(staff.is_active);
        setFeedback(null);
    }

    async function handleSubmit(event: React.FormEvent) {
        event.preventDefault();
        if (busy) return;

        setBusy(true);
        setFeedback(null);

        const url = editingId ? `/admin/users/${editingId}` : '/admin/users';
        const method = editingId ? 'PUT' : 'POST';

        const payload: Record<string, unknown> = {
            name: name.trim(),
            email: email.trim(),
            role,
            is_active: isActive,
        };
        if (!editingId || password.trim() !== '') {
            payload.password = password;
        }

        try {
            const response = await fetch(url, {
                method,
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'X-XSRF-TOKEN': readXsrfToken(),
                },
                body: JSON.stringify(payload),
            });

            const data = (await response.json().catch(() => ({}))) as {
                user?: AdminUser;
                message?: string;
                errors?: Record<string, string[]>;
            };

            if (!response.ok || !data.user) {
                const firstError = data.errors ? Object.values(data.errors).flat()[0] : undefined;
                setFeedback({ kind: 'error', text: firstError ?? data.message ?? 'Gagal menyimpan staf.' });
                return;
            }

            const saved = data.user;
            setUsers((prev) =>
                editingId ? prev.map((item) => (item.id === saved.id ? saved : item)) : [...prev, saved],
            );
            setFeedback({
                kind: 'success',
                text: editingId ? `Akun staf "${saved.name}" diperbarui.` : `Akun staf "${saved.name}" ditambahkan.`,
            });
            resetForm();
        } catch {
            setFeedback({ kind: 'error', text: 'Koneksi terputus. Coba lagi.' });
        } finally {
            setBusy(false);
        }
    }

    return (
        <AdminLayout title="Staf" active="users">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <section className="lg:col-span-4">
                    <form
                        onSubmit={(event) => void handleSubmit(event)}
                        className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-5"
                    >
                        <h1 className="text-base font-bold">{editingId ? 'Ubah Akun Staf' : 'Tambah Staf Baru'}</h1>
                        <p className="text-xs text-zinc-500">
                            Menonaktifkan akun langsung mengeluarkan sesi aktif staf yang bersangkutan.
                        </p>

                        <div className="flex flex-col gap-1">
                            <label htmlFor="staff-name" className="text-xs font-semibold text-zinc-700">
                                Nama
                            </label>
                            <input
                                id="staff-name"
                                required
                                maxLength={150}
                                value={name}
                                onChange={(event) => setName(event.target.value)}
                                className="rounded-lg border border-zinc-300 px-3 py-2 text-sm"
                            />
                        </div>

                        <div className="flex flex-col gap-1">
                            <label htmlFor="staff-email" className="text-xs font-semibold text-zinc-700">
                                Email
                            </label>
                            <input
                                id="staff-email"
                                type="email"
                                required
                                maxLength={255}
                                value={email}
                                onChange={(event) => setEmail(event.target.value)}
                                className="rounded-lg border border-zinc-300 px-3 py-2 text-sm"
                            />
                        </div>

                        <div className="flex flex-col gap-1">
                            <label htmlFor="staff-password" className="text-xs font-semibold text-zinc-700">
                                {editingId
                                    ? 'Kata Sandi Baru (kosongkan jika tidak ganti)'
                                    : 'Kata Sandi (min. 8 karakter)'}
                            </label>
                            <input
                                id="staff-password"
                                type="password"
                                required={!editingId}
                                minLength={8}
                                value={password}
                                onChange={(event) => setPassword(event.target.value)}
                                className="rounded-lg border border-zinc-300 px-3 py-2 text-sm"
                            />
                        </div>

                        <div className="flex flex-col gap-1">
                            <label htmlFor="staff-role" className="text-xs font-semibold text-zinc-700">
                                Peran
                            </label>
                            <select
                                id="staff-role"
                                value={role}
                                onChange={(event) => setRole(event.target.value as UserRole)}
                                className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm"
                            >
                                <option value="cashier">Kasir</option>
                                <option value="kitchen">Dapur</option>
                                <option value="admin">Admin</option>
                            </select>
                        </div>

                        <label className="flex items-center gap-2 text-sm font-medium text-zinc-700">
                            <input
                                type="checkbox"
                                checked={isActive}
                                onChange={(event) => setIsActive(event.target.checked)}
                                className="h-4 w-4 rounded border-zinc-300"
                            />
                            Akun aktif
                        </label>

                        <div className="mt-1 flex gap-2">
                            <button
                                type="submit"
                                disabled={busy}
                                className="flex-1 rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
                            >
                                {busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Tambah Staf'}
                            </button>
                            {editingId && (
                                <button
                                    type="button"
                                    onClick={resetForm}
                                    className="rounded-xl border border-zinc-300 px-3 py-2.5 text-sm font-medium text-zinc-700"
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

                    <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
                        <div className="border-b border-zinc-200 px-4 py-3">
                            <h2 className="text-sm font-bold text-zinc-900">Daftar Staf ({users.length})</h2>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-sm">
                                <thead className="bg-zinc-50 text-xs text-zinc-600 uppercase">
                                    <tr>
                                        <th className="px-4 py-2.5">Nama</th>
                                        <th className="px-4 py-2.5">Email</th>
                                        <th className="px-4 py-2.5">Peran</th>
                                        <th className="px-4 py-2.5">Status</th>
                                        <th className="px-4 py-2.5 text-right">Aksi</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-100">
                                    {users.map((staff) => (
                                        <tr key={staff.id}>
                                            <td className="px-4 py-2.5 font-semibold text-zinc-900">
                                                {staff.name}
                                                {staff.id === currentUserId && (
                                                    <span className="ml-2 rounded bg-zinc-200 px-1.5 py-0.5 text-[10px] font-bold text-zinc-700">
                                                        Anda
                                                    </span>
                                                )}
                                            </td>
                                            <td className="px-4 py-2.5 text-zinc-600">{staff.email}</td>
                                            <td className="px-4 py-2.5">
                                                <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-semibold text-zinc-800">
                                                    {ROLE_LABELS[staff.role]}
                                                </span>
                                            </td>
                                            <td className="px-4 py-2.5">
                                                <span
                                                    className={
                                                        staff.is_active
                                                            ? 'rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800'
                                                            : 'rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800'
                                                    }
                                                >
                                                    {staff.is_active ? 'Aktif' : 'Nonaktif'}
                                                </span>
                                            </td>
                                            <td className="px-4 py-2.5 text-right">
                                                <button
                                                    type="button"
                                                    onClick={() => startEdit(staff)}
                                                    className="rounded-lg border border-zinc-300 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                                                >
                                                    Ubah
                                                </button>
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
