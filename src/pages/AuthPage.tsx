import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Check, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext.tsx';

export function AuthPage() {
  const { signIn } = useApp();
  const navigate = useNavigate();
  const [rememberMe, setRememberMe] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      await signIn(rememberMe);
      navigate('/dashboard');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in.';
      if (!msg.includes('popup-closed-by-user')) {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-[#F8FAFC] dark:bg-[#0B1120] lg:grid-cols-12">
      {/* Left Visual Column */}
      <div className="relative hidden flex-col justify-between bg-[#101828] p-12 text-white lg:col-span-6 lg:flex">
        <div>
          <Link
            to="/"
            className="font-display text-xl font-bold tracking-tight text-white"
          >
            FinWise AI
          </Link>
          <h1 className="mt-12 max-w-md font-display text-4xl font-bold leading-tight tracking-tight [text-wrap:balance]">
            Your private ledger, budgets, and AI financial analyst.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-slate-300">
            Track income and expenses across every category, monitor real-time budget
            alerts, forecast future spending statistically, and query your actual
            financial history with Gemini.
          </p>
        </div>

        <div className="overflow-hidden rounded-xl border border-white/10">
          <img
            src="/src/assets/images/hero_fintech_workspace_1798364287834.jpg"
            alt="FinWise AI executive desk"
            referrerPolicy="no-referrer"
            className="h-64 w-full object-cover opacity-90"
          />
        </div>

        <div className="flex flex-wrap gap-6 text-xs text-slate-300">
          <span className="flex items-center gap-2">
            <Check className="h-3.5 w-3.5 text-[#12B76A]" />
            Per-user data isolation
          </span>
          <span className="flex items-center gap-2">
            <Check className="h-3.5 w-3.5 text-[#12B76A]" />
            Relational PostgreSQL storage
          </span>
          <span className="flex items-center gap-2">
            <Check className="h-3.5 w-3.5 text-[#12B76A]" />
            Server-side Gemini API
          </span>
        </div>
      </div>

      {/* Right Sign-In Column */}
      <div className="flex flex-col justify-center px-6 py-12 lg:col-span-6 lg:px-16">
        <div className="mx-auto w-full max-w-md">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-[#101828] dark:text-slate-400 dark:hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to home</span>
          </Link>

          <div className="mt-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#12B76A]/10 text-[#12B76A]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <h2 className="mt-5 font-display text-2xl font-bold text-[#101828] dark:text-white">
              Sign in to FinWise AI
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              Continue with your Google account to create or access your private
              personal finance workspace.
            </p>

            <label className="mt-6 flex cursor-pointer items-center gap-2.5 text-sm text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 accent-[#12B76A]"
              />
              <span>Remember me on this device</span>
            </label>

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="mt-5 flex w-full items-center justify-center gap-3 rounded-lg bg-[#101828] dark:bg-[#12B76A] px-4 py-3 text-sm font-medium text-white transition-colors hover:bg-[#1D2939] dark:hover:bg-[#0E9F5B] disabled:opacity-60"
            >
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#ffffff"
                  d="M21.35 11.1H12v2.9h5.35c-.25 1.4-1.65 4.1-5.35 4.1-3.22 0-5.85-2.67-5.85-5.95s2.63-5.95 5.85-5.95c1.83 0 3.06.78 3.76 1.45l2.57-2.47C16.68 3.65 14.54 2.7 12 2.7 6.86 2.7 2.7 6.86 2.7 12s4.16 9.3 9.3 9.3c5.37 0 8.93-3.77 8.93-9.08 0-.61-.07-1.08-.15-1.12z"
                />
              </svg>
              <span>{loading ? 'Signing in…' : 'Continue with Google'}</span>
            </button>

            {error && (
              <p className="mt-4 rounded-lg border border-[#F04438]/30 bg-[#F04438]/5 px-3 py-2 text-xs text-[#F04438]">
                {error}
              </p>
            )}

            <p className="mt-6 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Authentication is powered by Firebase Auth with server-side ID token
              verification. New users are automatically provisioned in the database
              on first sign-in.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
