import { Form, Head, usePage } from '@inertiajs/react';
import { useState } from 'react';

export default function Login() {
    const pageProps = usePage<{ name?: string }>().props;
    const brandName = (pageProps.name && pageProps.name !== 'Laravel' ? pageProps.name : 'KAFE KITA').toUpperCase();
    const [showPassword, setShowPassword] = useState(false);

    return (
        <>
            <Head title={`Masuk Staf - ${brandName}`} />

            <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12 text-slate-900">
                <main className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-7 shadow-xs">
                    <div className="mb-6 flex flex-col items-center text-center">
                        <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                            <svg
                                className="h-6 w-6"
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
                        <p className="text-xs font-extrabold tracking-widest text-amber-700 uppercase">{brandName}</p>
                        <h1 className="mt-1 text-xl font-bold text-slate-900">Masuk Staf</h1>
                        <p className="mt-1 text-xs text-slate-500">
                            Gunakan akun Kasir, Dapur, atau Admin untuk melanjutkan.
                        </p>
                    </div>

                    <Form action="/login" method="post" className="flex flex-col gap-4">
                        {({ errors, processing }) => (
                            <>
                                <div className="flex flex-col gap-1.5">
                                    <label htmlFor="email" className="text-xs font-semibold text-slate-700">
                                        Email
                                    </label>
                                    <input
                                        id="email"
                                        name="email"
                                        type="email"
                                        autoComplete="email"
                                        required
                                        className="rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-amber-600 focus:ring-2 focus:ring-amber-600/15"
                                    />
                                    {errors.email && (
                                        <p className="text-xs font-medium text-red-600" role="alert">
                                            {errors.email}
                                        </p>
                                    )}
                                </div>

                                <div className="flex flex-col gap-1.5">
                                    <label htmlFor="password" className="text-xs font-semibold text-slate-700">
                                        Kata Sandi
                                    </label>
                                    <div className="relative">
                                        <input
                                            id="password"
                                            name="password"
                                            type={showPassword ? 'text' : 'password'}
                                            autoComplete="current-password"
                                            required
                                            className="w-full rounded-xl border border-slate-300 py-2.5 pr-10 pl-3.5 text-sm outline-none focus:border-amber-600 focus:ring-2 focus:ring-amber-600/15"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setShowPassword((prev) => !prev)}
                                            aria-label={
                                                showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'
                                            }
                                            aria-pressed={showPassword}
                                            className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 transition hover:text-slate-700"
                                        >
                                            {showPassword ? (
                                                <svg
                                                    className="h-4.5 w-4.5"
                                                    viewBox="0 0 24 24"
                                                    fill="none"
                                                    stroke="currentColor"
                                                    strokeWidth="2"
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                >
                                                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                                                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                                                    <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                                                    <line x1="1" x2="23" y1="1" y2="23" />
                                                </svg>
                                            ) : (
                                                <svg
                                                    className="h-4.5 w-4.5"
                                                    viewBox="0 0 24 24"
                                                    fill="none"
                                                    stroke="currentColor"
                                                    strokeWidth="2"
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                >
                                                    <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                                                    <circle cx="12" cy="12" r="3" />
                                                </svg>
                                            )}
                                        </button>
                                    </div>
                                    {errors.password && (
                                        <p className="text-xs font-medium text-red-600" role="alert">
                                            {errors.password}
                                        </p>
                                    )}
                                </div>

                                <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                                    <input
                                        type="checkbox"
                                        name="remember"
                                        value="1"
                                        className="h-4 w-4 rounded border-slate-300 accent-amber-600"
                                    />
                                    Ingat saya
                                </label>

                                <button
                                    type="submit"
                                    disabled={processing}
                                    className="mt-1 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-amber-700 disabled:opacity-50"
                                >
                                    {processing ? 'Memproses...' : 'Masuk'}
                                </button>
                            </>
                        )}
                    </Form>
                </main>
            </div>
        </>
    );
}
