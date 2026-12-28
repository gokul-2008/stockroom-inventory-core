import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowLeftRight,
  Boxes,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  MapPin,
  ScanBarcode,
  ShieldCheck,
} from 'lucide-react';
import { MEDIA_ASSETS } from '../../data/sampleData';
import { useAppContext } from '../../context/AppContext';
import { authService } from '../../services/authService';
import { IS_MOCK_ADAPTER_ACTIVE } from '../../services/apiClient';
import { AmbientVideo, SafeImage } from '../../components/common/MediaAssets';
import { getRoleDisplayTitle, getRoleHomeRoute } from '../../auth/rbac';

const LEFT_CAPABILITIES = [
  {
    title: 'Product Traceability',
    detail: 'IMEI & Serial custody tracked from dock receipt to service.',
    icon: ScanBarcode,
    accent: '#D5A52E',
  },
  {
    title: 'Multi-Location Inventory',
    detail: 'Unified warehouse and store stock pools across every branch.',
    icon: MapPin,
    accent: '#36A6A0',
  },
  {
    title: 'Controlled Stock Movements',
    detail: 'Verified dispatch, receipt confirmation, and approval gates.',
    icon: ArrowLeftRight,
    accent: '#D96B32',
  },
];

const DEV_DIRECTORY_EXAMPLES = [
  {
    label: 'Administrator',
    email: 'v.rao@zenmark-sample.local',
    scope: 'All Locations',
    badgeClass: 'border-[#3457D5]/25 bg-[#3457D5]/10 text-[#7AA2FF]',
  },
  {
    label: 'Manager',
    email: 'a.tiwari@zenmark-sample.local',
    scope: 'Lucknow Stores',
    badgeClass: 'border-[#176B52]/25 bg-[#176B52]/10 text-[#36A6A0]',
  },
  {
    label: 'Inventory Staff',
    email: 'm.kulkarni@zenmark-sample.local',
    scope: 'Daily Tasks',
    badgeClass: 'border-[#D96B32]/25 bg-[#D96B32]/10 text-[#F4A076]',
  },
];

export const LoginPage: React.FC = () => {
  const { login, pushToast } = useAppContext();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'LOGIN' | 'FORGOT'>('LOGIN');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberSession, setRememberSession] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resetFeedback, setResetFeedback] = useState<string | null>(null);
  const [loginSuccessMsg, setLoginSuccessMsg] = useState<string | null>(null);

  const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoginSuccessMsg(null);

    if (!isValidEmail(email)) {
      setErrorMsg('Enter a valid corporate email address.');
      return;
    }
    if (password.trim().length < 6) {
      setErrorMsg('Password must be at least 6 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const authenticatedSession = await login({
        email: email.trim(),
        password,
        rememberSession,
      });
      const destination = getRoleHomeRoute(authenticatedSession.user.role);
      const roleTitle = getRoleDisplayTitle(authenticatedSession.user.role);
      setLoginSuccessMsg(`Verified as ${roleTitle}. Redirecting to your workspace...`);
      pushToast({
        tone: 'success',
        title: `Signed in as ${roleTitle}`,
        description: `Connected to ${authenticatedSession.user.fullName}'s authorized workspace.`,
      });
      navigate(destination, { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Authentication failed. Check your credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setResetFeedback(null);

    if (!isValidEmail(email)) {
      setErrorMsg('Please enter a valid corporate email address.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await authService.requestPasswordReset(email.trim());
      setResetFeedback(res.message);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send reset request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full flex-col overflow-x-hidden bg-[#111827] text-[#FCFBF8] lg:flex-row">
      {/* Compact Mobile & Tablet Warehouse Header Banner */}
      <div className="relative h-52 w-full overflow-hidden border-b border-[#FCFBF8]/15 bg-[#161922] sm:h-56 lg:hidden">
        <SafeImage
          src={MEDIA_ASSETS.warehouse.authAisle}
          alt="Modern electronics warehouse aisle and storage shelves"
          eager
          fallbackLabel="StockRoom Warehouse"
          className="h-full w-full object-cover"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(150deg, rgba(17, 24, 39, 0.92) 0%, rgba(32, 35, 44, 0.86) 55%, rgba(23, 107, 82, 0.80) 100%)',
          }}
        />
        <div className="relative z-10 flex h-full flex-col justify-between p-5 sm:p-7">
          <div className="flex items-center justify-between gap-3">
            <Link
              to="/"
              className="inline-flex items-center gap-2 font-display text-sm font-extrabold tracking-[0.14em] text-[#FCFBF8]"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-gradient-to-br from-[#3457D5] to-[#176B52] text-[#FCFBF8] ring-1 ring-[#FCFBF8]/25">
                <Boxes className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span>STOCKROOM</span>
            </Link>
            <Link
              to="/"
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#FCFBF8]/22 bg-[#1B1D24]/70 px-3 text-xs font-medium text-[#FCFBF8]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Overview</span>
            </Link>
          </div>
          <div>
            <p className="font-mono text-[10px] font-semibold tracking-[0.14em] text-[#36A6A0] uppercase">
              Zenmark Digital · Inventory Operations
            </p>
            <h1 className="mt-1 font-display text-xl font-bold text-[#FCFBF8] sm:text-2xl">
              One Connected Inventory. Every Store. Every Movement.
            </h1>
          </div>
        </div>
      </div>

      {/* DESKTOP LEFT PANEL (52%): FactoryPulse-Inspired Split-Screen with Realistic Warehouse Photo */}
      <div className="relative hidden overflow-hidden border-r border-[#FCFBF8]/12 bg-[#111827] lg:flex lg:w-[52%] lg:flex-col lg:justify-between">
        <div className="absolute inset-0">
          <AmbientVideo
            videoSrc={MEDIA_ASSETS.videos.warehouseAuth}
            posterSrc={MEDIA_ASSETS.warehouse.authAisle}
            alt="Modern electronics distribution warehouse aisle and organized pallet storage"
            className="h-full w-full object-cover"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(158deg, rgba(17, 24, 39, 0.92) 0%, rgba(32, 35, 44, 0.86) 55%, rgba(23, 107, 82, 0.78) 100%)',
            }}
          />
        </div>

        {/* Top Branding Row */}
        <div className="relative z-10 flex items-center justify-between gap-4 p-10">
          <Link
            to="/"
            className="inline-flex items-center gap-3 font-display text-lg font-extrabold tracking-[0.16em] text-[#FCFBF8]"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-md bg-gradient-to-br from-[#3457D5] to-[#176B52] text-[#FCFBF8] ring-1 ring-[#36A6A0]/40">
              <Boxes className="h-4 w-4" aria-hidden="true" />
            </span>
            <span>STOCKROOM</span>
          </Link>

          <Link
            to="/"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#FCFBF8]/22 bg-[#111827]/70 px-3.5 text-xs font-medium text-[#FCFBF8] backdrop-blur-xs transition-colors hover:bg-[#111827]/90"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Overview</span>
          </Link>
        </div>

        {/* Center Narrative */}
        <div className="relative z-10 max-w-xl px-10">
          <p className="font-mono text-xs font-semibold tracking-[0.14em] text-[#36A6A0] uppercase">
            ENTERPRISE INVENTORY OPERATIONS
          </p>
          <h1 className="mt-3 font-display text-4xl leading-[1.1] font-extrabold tracking-tight text-[#FCFBF8] xl:text-[42px] [text-wrap:balance]">
            One Connected Inventory.
            <br />
            Every Store. Every Movement.
          </h1>
          <p className="mt-4 max-w-lg text-sm leading-relaxed text-[#D7DCE6]">
            Manage your products, warehouses, receiving, transfers and stock visibility from one centralized workspace.
          </p>
        </div>

        {/* Bottom 3 Capability Indicators */}
        <div className="relative z-10 p-10">
          <div className="grid grid-cols-3 gap-5 border-t border-[#FCFBF8]/18 pt-6">
            {LEFT_CAPABILITIES.map((cap) => {
              const Icon = cap.icon;
              return (
                <div key={cap.title} className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <Icon
                      className="h-4 w-4 shrink-0"
                      style={{ color: cap.accent }}
                      aria-hidden="true"
                    />
                    <p className="font-display text-xs font-semibold text-[#FCFBF8]">
                      {cap.title}
                    </p>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[#B8C0CE]">
                    {cap.detail}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* DESKTOP RIGHT PANEL (48%): Dark Midnight Charcoal Background + Emerald/Cobalt Accents */}
      <div className="relative flex flex-1 flex-col justify-center bg-[#111827] px-4 py-8 sm:px-10 lg:w-[48%] lg:flex-none lg:px-12 xl:px-16">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 88% 12%, rgba(52, 87, 213, 0.08), transparent 45%), radial-gradient(circle at 12% 88%, rgba(23, 107, 82, 0.08), transparent 45%)',
          }}
        />

        <div className="relative z-10 mx-auto w-full max-w-md animate-sr-enter">
          <div className="overflow-hidden rounded-lg border border-[#FCFBF8]/15 bg-[#1A202C] shadow-[0_20px_50px_rgba(0,0,0,0.55)]">
            <div className="h-1.5 w-full bg-gradient-to-r from-[#3457D5] via-[#176B52] to-[#D96B32]" />

            <div className="p-6 sm:p-8">
              {mode === 'LOGIN' ? (
                <>
                  <div className="mb-6">
                    <p className="font-mono text-[11px] font-semibold tracking-[0.14em] text-[#36A6A0] uppercase">
                      Zenmark Digital · StockRoom
                    </p>
                    <h2 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-[#FCFBF8]">
                      Welcome Back
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#B8C0CE]">
                      Sign in to access your StockRoom workspace.
                    </p>
                  </div>

                  {errorMsg && (
                    <div
                      role="alert"
                      className="mb-4 rounded-md border border-[#D95355]/50 bg-[#D95355]/15 px-3.5 py-2.5 text-xs font-medium text-[#F4A076]"
                    >
                      {errorMsg}
                    </div>
                  )}

                  {loginSuccessMsg && (
                    <div
                      role="status"
                      className="mb-4 flex items-center gap-2 rounded-md border border-[#176B52]/45 bg-[#176B52]/20 px-3.5 py-2.5 text-xs font-medium text-[#36A6A0]"
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{loginSuccessMsg}</span>
                    </div>
                  )}

                  <form onSubmit={handleLoginSubmit} noValidate className="space-y-4">
                    <div>
                      <label
                        htmlFor="login-email"
                        className="mb-1.5 block text-xs font-semibold text-[#FCFBF8]"
                      >
                        Email Address
                      </label>
                      <input
                        id="login-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          if (errorMsg) setErrorMsg(null);
                        }}
                        placeholder="name@zenmark-sample.local"
                        className="h-11 w-full rounded-md border border-[#FCFBF8]/20 bg-[#111827] px-3.5 text-sm text-[#FCFBF8] placeholder:text-[#69716B] transition-colors focus:border-[#3457D5] focus:bg-[#161922] focus:outline-none"
                      />
                    </div>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <label
                          htmlFor="login-password"
                          className="text-xs font-semibold text-[#FCFBF8]"
                        >
                          Password
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setMode('FORGOT');
                            setErrorMsg(null);
                            setLoginSuccessMsg(null);
                          }}
                          className="text-xs font-semibold text-[#36A6A0] transition-colors hover:text-[#7AA2FF] hover:underline"
                        >
                          Forgot Password?
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            if (errorMsg) setErrorMsg(null);
                          }}
                          placeholder="Enter password (min. 6 characters)"
                          className="h-11 w-full rounded-md border border-[#FCFBF8]/20 bg-[#111827] pr-11 pl-3.5 text-sm text-[#FCFBF8] placeholder:text-[#69716B] transition-colors focus:border-[#3457D5] focus:bg-[#161922] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-2 text-[#9DA4B3] transition-colors hover:text-[#FCFBF8] focus-visible:outline-2 focus-visible:outline-[#3457D5]"
                        >
                          {showPassword ? (
                            <EyeOff className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Eye className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>

                    <label className="flex min-h-[36px] cursor-pointer items-center gap-2.5 text-xs text-[#B8C0CE]">
                      <input
                        type="checkbox"
                        checked={rememberSession}
                        onChange={(e) => setRememberSession(e.target.checked)}
                        className="h-4 w-4 rounded-sm border-[#FCFBF8]/20 bg-[#111827] accent-[#176B52]"
                      />
                      <span>Remember Session</span>
                    </label>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-gradient-to-r from-[#3457D5] to-[#176B52] px-4 text-xs font-semibold tracking-wide text-[#FCFBF8] shadow-md transition-all duration-200 hover:brightness-110 disabled:opacity-60"
                    >
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{submitting ? 'Verifying Account...' : 'Sign In'}</span>
                    </button>
                  </form>

                  {IS_MOCK_ADAPTER_ACTIVE && (
                    <div className="mt-5 rounded-md border border-[#FCFBF8]/12 bg-[#161922] p-3.5">
                      <p className="font-mono text-[11px] font-semibold text-[#36A6A0] uppercase">
                        Quick Demo Accounts (Role Assigned Server-Side)
                      </p>
                      <p className="mt-1 text-[11px] leading-relaxed text-[#B8C0CE]">
                        Select a directory email below and enter any 6+ character password:
                      </p>
                      <div className="mt-2.5 space-y-1.5">
                        {DEV_DIRECTORY_EXAMPLES.map((acct) => (
                          <button
                            key={acct.email}
                            type="button"
                            onClick={() => {
                              setEmail(acct.email);
                              setErrorMsg(null);
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-sm border border-[#FCFBF8]/10 bg-[#111827] px-2.5 py-1.5 text-left transition-colors hover:border-[#36A6A0]/45"
                          >
                            <div className="min-w-0">
                              <span className="block truncate font-mono text-[11px] font-medium text-[#FCFBF8]">
                                {acct.email}
                              </span>
                            </div>
                            <span
                              className={`shrink-0 rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold ${acct.badgeClass}`}
                            >
                              {acct.label}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('LOGIN');
                      setErrorMsg(null);
                      setResetFeedback(null);
                    }}
                    className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-[#B8C0CE] transition-colors hover:text-[#FCFBF8]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Back to Sign In</span>
                  </button>

                  <h2 className="font-display text-2xl font-bold text-[#FCFBF8]">
                    Reset Password
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[#B8C0CE]">
                    Enter your registered corporate email address to request a password reset link.
                  </p>

                  {errorMsg && (
                    <div
                      role="alert"
                      className="mt-4 rounded-md border border-[#D95355]/50 bg-[#D95355]/15 px-3.5 py-2.5 text-xs font-medium text-[#F4A076]"
                    >
                      {errorMsg}
                    </div>
                  )}

                  {resetFeedback && (
                    <div
                      role="status"
                      className="mt-4 rounded-md border border-[#176B52]/45 bg-[#176B52]/20 px-3.5 py-2.5 text-xs text-[#36A6A0]"
                    >
                      {resetFeedback}
                    </div>
                  )}

                  <form onSubmit={handleForgotSubmit} noValidate className="mt-5 space-y-4">
                    <div>
                      <label
                        htmlFor="reset-email"
                        className="mb-1.5 block text-xs font-semibold text-[#FCFBF8]"
                      >
                        Corporate Email
                      </label>
                      <input
                        id="reset-email"
                        type="email"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          if (errorMsg) setErrorMsg(null);
                        }}
                        placeholder="name@zenmark-sample.local"
                        className="h-11 w-full rounded-md border border-[#FCFBF8]/20 bg-[#111827] px-3.5 text-sm text-[#FCFBF8] placeholder:text-[#69716B] transition-colors focus:border-[#3457D5] focus:bg-[#161922] focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="h-11 w-full rounded-md bg-gradient-to-r from-[#3457D5] to-[#176B52] px-4 text-xs font-semibold text-[#FCFBF8] transition-all duration-200 hover:brightness-110 disabled:opacity-60"
                    >
                      {submitting ? 'Submitting...' : 'Request Password Reset'}
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#B8C0CE]">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-[#36A6A0]" aria-hidden="true" />
              Role-verified, company-isolated access
            </span>
            <span className="font-mono">v1.0.0</span>
          </div>
        </div>
      </div>
    </div>
  );
};
