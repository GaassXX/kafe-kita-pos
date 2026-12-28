import { Form, Head, Link, usePage } from '@inertiajs/react';

import type { SharedAuthProps, UserRole } from '@/types/auth';

interface StaffShellProps {
    title: string;
    description: string;
    dark?: boolean;
}

const ROLE_LABELS: Record<UserRole, string> = {
    cashier: 'Kasir',
    kitchen: 'Dapur',
    admin: 'Admin',
};

export function StaffShell({ title, description, dark = false }: StaffShellProps) {
    const { auth } = usePage<SharedAuthProps>().props;
    const user = auth.user;

    return (
        <>
            <Head title={title} />

            <div className={dark ? 'min-h-screen bg-zinc-950 text-zinc-100' : 'min-h-screen bg-zinc-50 text-zinc-900'}>
                <header className={dark ? 'border-b border-zinc-800 bg-zinc-900' : 'border-b border-zinc-200 bg-white'}>
                    <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-4">
                        <div className="flex items-center gap-4">
                            <h1 className="text-lg font-semibold">{title}</h1>
                            {user && (
                                <nav className="flex items-center gap-3 text-sm">
                                    {(user.role === 'cashier' || user.role === 'admin') && (
                                        <Link href="/kasir" className="underline-offset-4 hover:underline">
                                            Kasir
                                        </Link>
                                    )}
                                    {(user.role === 'kitchen' || user.role === 'admin') && (
                                        <Link href="/dapur" className="underline-offset-4 hover:underline">
                                            Dapur
                                        </Link>
                                    )}
                                    {user.role === 'admin' && (
                                        <Link href="/admin" className="underline-offset-4 hover:underline">
                                            Admin
                                        </Link>
                                    )}
                                </nav>
                            )}
                        </div>

                        {user && (
                            <div className="flex items-center gap-4 text-sm">
                                <div className="text-right">
                                    <div className="font-medium">{user.name}</div>
                                    <div className={dark ? 'text-xs text-zinc-400' : 'text-xs text-zinc-500'}>
                                        {ROLE_LABELS[user.role]}
                                    </div>
                                </div>

                                <Form action="/logout" method="post">
                                    {({ processing }) => (
                                        <button
                                            type="submit"
                                            disabled={processing}
                                            className={
                                                dark
                                                    ? 'rounded-md border border-zinc-700 px-3 py-1.5 font-medium text-zinc-100 hover:bg-zinc-800 disabled:opacity-50'
                                                    : 'rounded-md border border-zinc-300 px-3 py-1.5 font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50'
                                            }
                                        >
                                            Keluar
                                        </button>
                                    )}
                                </Form>
                            </div>
                        )}
                    </div>
                </header>

                <main className="mx-auto max-w-5xl px-6 py-10">
                    <p className={dark ? 'text-zinc-300' : 'text-zinc-600'}>{description}</p>
                </main>
            </div>
        </>
    );
}
