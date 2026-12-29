'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Printer,
  UploadCloud,
  Camera,
  ShieldCheck,
  Zap,
  MapPin,
  AlertCircle,
  Info,
  Palette,
  FileText,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import { fetchShopBySlug, startCustomerSession } from '@/lib/api';

export default function ShopCustomerPage() {
  const params = useParams();
  const router = useRouter();
  const rawSlug = params?.slug as string;
  const slug =
    rawSlug ||
    (typeof window !== 'undefined'
      ? window.location.pathname.split('/shop/')[1]?.split('/')[0]
      : 'printx-shop') ||
    'printx-shop';

  const [shop, setShop] = useState<any>(null);
  const [session, setSession] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;

    async function init() {
      try {
        setLoading(true);
        setError(null);

        // Fetch shop details and start/restore customer session in parallel
        const storedSessionId =
          typeof window !== 'undefined'
            ? sessionStorage.getItem('printx_customer_session_id')
            : null;

        const [shopResult, sessionResult] = await Promise.allSettled([
          fetchShopBySlug(slug),
          storedSessionId
            ? Promise.resolve({ id: storedSessionId })
            : startCustomerSession(slug),
        ]);

        if (cancelled) return;

        if (shopResult.status === 'fulfilled' && shopResult.value) {
          setShop(shopResult.value);
          sessionStorage.setItem('printx_shop_id', shopResult.value.id);
        } else {
          const reason =
            shopResult.status === 'rejected' ? shopResult.reason?.message : null;
          setError(reason || 'Failed to connect to Xerox shop');
        }

        if (sessionResult.status === 'fulfilled' && sessionResult.value?.id) {
          setSession(sessionResult.value);
          sessionStorage.setItem(
            'printx_customer_session_id',
            sessionResult.value.id
          );
        }
      } catch (err: any) {
        if (!cancelled) {
          console.error('Session init error:', err);
          setError(err.message || 'Failed to connect to Xerox shop');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    init();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const handleSelectPrintMode = (mode: 'BW' | 'COLOR', triggerCamera = false) => {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('printx_preset_color', mode);
      sessionStorage.removeItem('printx_preset_binding');
      sessionStorage.removeItem('printx_preset_lamination');
      sessionStorage.removeItem('printx_preset_notes');
    }
    const modeParam = mode === 'COLOR' ? 'color' : 'bw';
    const suffix = triggerCamera ? '&camera=1' : '';
    router.push(`/shop/${slug}/upload?mode=${modeParam}${suffix}`);
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-slate-50 text-slate-900">
        <div className="w-full max-w-xs p-7 rounded-3xl bg-white border-2 border-slate-900 shadow-neo-lg flex flex-col items-center gap-5 text-center">
          {/* Smooth Dual-Ring Spinning Loader */}
          <div className="relative flex items-center justify-center w-20 h-20">
            <div className="absolute inset-0 rounded-full border-4 border-slate-200" />
            <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-brand-600 border-r-slate-950 animate-spin" />
            <div className="w-12 h-12 rounded-2xl bg-slate-950 border-2 border-slate-900 flex items-center justify-center text-white shadow-neo-sm">
              <Printer className="w-6 h-6 stroke-[2.2]" />
            </div>
          </div>

          <div className="space-y-1">
            <h2 className="text-base font-black text-slate-950 font-outfit">
              Connecting to PrintX Shop...
            </h2>
            <p className="text-xs text-slate-600 font-semibold">
              Checking printer status &amp; live rates
            </p>
          </div>

          {/* Smooth Shimmer Progress Track */}
          <div className="w-full h-2.5 rounded-full bg-slate-100 border-2 border-slate-900 overflow-hidden">
            <div className="h-full bg-brand-600 rounded-full animate-shimmer-bar" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !shop) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-4 bg-slate-50 text-slate-900 text-center">
        <div className="w-full max-w-sm p-6 rounded-3xl bg-white border-2 border-slate-900 shadow-neo-lg flex flex-col items-center">
          <div className="w-14 h-14 rounded-2xl bg-rose-100 border-2 border-slate-900 flex items-center justify-center mb-4 shadow-neo-sm">
            <AlertCircle className="w-7 h-7 text-rose-600 stroke-[2.2]" />
          </div>
          <h2 className="text-xl font-black text-slate-950 font-outfit">
            Shop Unavailable
          </h2>
          <p className="text-xs text-slate-600 font-semibold mt-2 max-w-xs leading-relaxed">
            {error || 'Could not connect to this Xerox shop right now.'}
          </p>
          <button
            onClick={() => window.location.reload()}
            className="mt-6 px-5 py-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 border-2 border-slate-900 text-xs font-black text-white shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 inline-flex items-center gap-2 transition-all cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Retry Connection</span>
          </button>
        </div>
      </div>
    );
  }

  if (shop && (shop.status === 'SUSPENDED' || shop.status === 'INACTIVE')) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-slate-50 text-slate-900 text-center">
        <div className="w-full max-w-md p-6 rounded-3xl bg-white border-2 border-slate-900 shadow-neo-lg">
          <div className="w-16 h-16 rounded-2xl bg-amber-100 border-2 border-slate-900 flex items-center justify-center mx-auto mb-4 text-amber-700 shadow-neo-sm">
            <AlertCircle className="w-8 h-8 stroke-[2.2]" />
          </div>
          <span className="inline-block px-3 py-1 rounded-full bg-amber-200 text-slate-950 text-[11px] font-black uppercase tracking-wider mb-2 border-2 border-slate-900 shadow-neo-sm">
            Subscription Inactive
          </span>
          <h2 className="text-2xl font-black text-slate-950 font-outfit">
            {shop.name}
          </h2>
          <p className="text-xs text-slate-600 font-medium mt-2 leading-relaxed">
            This Xerox counter&apos;s <strong>PRINTX Software Subscription (₹299/mo)</strong> is currently expired or paused. Please inform the shop counter staff to activate their license.
          </p>

          <div className="mt-6 p-4 rounded-2xl bg-slate-50 border-2 border-slate-900 text-xs text-left shadow-neo-sm space-y-1.5">
            <div className="font-black text-slate-950">Counter Information:</div>
            <div className="text-slate-700 font-semibold">
              Location: {shop.address || 'Registered Counter'}
            </div>
            {shop.owner?.phone && (
              <div className="text-slate-700 font-semibold">
                Phone: {shop.owner.phone}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 relative overflow-hidden">
      {/* Top Mobile-First Header with Modern Black Outline */}
      <header className="sticky top-0 z-40 backdrop-blur-xl bg-white/95 border-b-2 border-slate-900 shadow-neo-sm">
        <div className="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-slate-950 border border-slate-900 flex items-center justify-center text-white shadow-neo-sm">
              <Printer className="w-4 h-4 stroke-[2.2]" />
            </div>
            <span className="text-xl font-black tracking-tight text-slate-950 font-outfit">
              PRINT<span className="text-brand-600">X</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            {shop?.isAgentOnline ? (
              <span className="flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black bg-emerald-200 text-slate-950 border-2 border-slate-900 shadow-neo-sm">
                <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse border border-slate-900" />
                Agent Online
              </span>
            ) : (
              <span className="flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black bg-rose-200 text-slate-950 border-2 border-slate-900 shadow-neo-sm">
                <span className="w-2 h-2 rounded-full bg-rose-600 border border-slate-900" />
                Agent Offline
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main Customer Screen Container */}
      <main className="flex-1 max-w-2xl mx-auto w-full px-4 py-6 flex flex-col justify-between relative z-10">
        <div>
          {/* Shop Card with Crisp Modern Black Outline */}
          <div className="p-5 sm:p-6 rounded-3xl bg-white border-2 border-slate-900 shadow-neo-lg relative overflow-hidden mb-5">
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="text-[11px] font-black tracking-wider text-slate-900 uppercase">
                CONNECTED XEROX SHOP
              </div>
              {shop.isAgentOnline ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-md bg-emerald-200 text-slate-950 border border-slate-900 shadow-neo-sm">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse border border-slate-900" />
                  ONLINE
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-md bg-rose-200 text-slate-950 border border-slate-900 shadow-neo-sm">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-600 border border-slate-900" />
                  OFFLINE
                </span>
              )}
            </div>

            <h1 className="text-2xl font-black text-slate-950 font-outfit">
              Welcome to {shop.name}
            </h1>

            {shop.address && (
              <p className="text-xs text-slate-600 font-medium mt-1 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-slate-900 shrink-0 stroke-[2.2]" />
                <span>{shop.address}</span>
              </p>
            )}

            <div className="mt-4 pt-3.5 border-t-2 border-slate-900 flex items-center justify-between text-[11px] text-slate-700 flex-wrap gap-2 font-bold">
              <div className="flex items-center gap-1.5">
                {shop.isAgentOnline ? (
                  <>
                    <Zap className="w-3.5 h-3.5 text-emerald-600 stroke-[2.2]" />
                    <span className="text-emerald-800 font-extrabold">
                      Counter Agent Live &amp; Spooling
                    </span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-3.5 h-3.5 text-rose-600 stroke-[2.2]" />
                    <span className="text-rose-700 font-extrabold">
                      Counter Agent Offline (Spool Paused)
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-slate-950">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 stroke-[2.2]" />
                <span>UPI Verified</span>
              </div>
            </div>
          </div>

          {/* Offline Notice Banner if Agent is closed */}
          {!shop.isAgentOnline && (
            <div className="mb-5 p-4 rounded-2xl bg-amber-100 border-2 border-slate-900 text-slate-950 shadow-neo-sm flex items-start gap-3">
              <div className="w-8 h-8 rounded-xl bg-amber-200 border border-slate-900 text-slate-950 flex items-center justify-center shrink-0 mt-0.5 shadow-neo-sm">
                <AlertCircle className="w-5 h-5 stroke-[2.2]" />
              </div>
              <div className="flex-1">
                <div className="text-xs font-black text-slate-950 flex items-center gap-2">
                  <span>Counter PC Agent is Currently Offline</span>
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-rose-200 text-slate-950 uppercase border border-slate-900">
                    Agent Closed
                  </span>
                </div>
                <p className="text-[11px] text-slate-700 font-medium mt-1 leading-relaxed">
                  The PrintX Agent is not running on this shop&apos;s computer. Please ask the shopkeeper to double-click <strong>start-agent.bat</strong> on their counter PC to enable instant auto-printing.
                </p>
              </div>
            </div>
          )}

          {/* Core Heading */}
          <div className="mb-5 text-center">
            <h2 className="text-xl font-black text-slate-950 font-outfit">
              Select Print Type to Start
            </h2>
            <p className="text-xs text-slate-600 font-semibold mt-1">
              Upload PDF, Word, or Photos • Instant Price &amp; UPI Auto-Print
            </p>
          </div>

          {/* ONLY 2 CORE PRINT MODES: BLACK & WHITE + FULL COLOR */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* 1. Black & White Print */}
            <button
              type="button"
              onClick={() => handleSelectPrintMode('BW')}
              className="p-5 rounded-3xl bg-white border-2 border-slate-900 shadow-neo hover:shadow-neo-hover hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 text-left flex flex-col justify-between min-h-[190px] group transition-all cursor-pointer"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-4">
                  <div className="w-12 h-12 rounded-2xl bg-slate-950 border-2 border-slate-900 flex items-center justify-center text-white shadow-neo-sm group-hover:scale-105 transition-transform">
                    <FileText className="w-6 h-6 stroke-[2.2]" />
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-slate-100 text-slate-950 border-2 border-slate-900 shadow-neo-sm">
                    From ₹2 / page
                  </span>
                </div>

                <h3 className="text-lg font-black text-slate-950 font-outfit">
                  Black &amp; White Print
                </h3>
                <p className="text-xs text-slate-600 font-medium mt-1 leading-relaxed">
                  Sharp monochrome prints for documents, notes, PDFs &amp; forms. Single or Double sided.
                </p>
              </div>

              <div className="mt-5 pt-3 border-t-2 border-slate-900 flex items-center justify-between text-xs font-black text-slate-950">
                <span>Upload File / Photo</span>
                <span className="w-7 h-7 rounded-xl bg-slate-100 border-2 border-slate-900 flex items-center justify-center group-hover:bg-slate-950 group-hover:text-white transition-colors">
                  <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                </span>
              </div>
            </button>

            {/* 2. Full Color Print */}
            <button
              type="button"
              onClick={() => handleSelectPrintMode('COLOR')}
              className="p-5 rounded-3xl bg-white border-2 border-slate-900 shadow-neo hover:shadow-neo-hover hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 text-left flex flex-col justify-between min-h-[190px] group transition-all cursor-pointer"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-4">
                  <div className="w-12 h-12 rounded-2xl bg-brand-600 border-2 border-slate-900 flex items-center justify-center text-white shadow-neo-sm group-hover:scale-105 transition-transform">
                    <Palette className="w-6 h-6 stroke-[2.2]" />
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-amber-300 text-slate-950 border-2 border-slate-900 shadow-neo-sm">
                    From ₹6 / page
                  </span>
                </div>

                <h3 className="text-lg font-black text-slate-950 font-outfit">
                  Full Color Print
                </h3>
                <p className="text-xs text-slate-600 font-medium mt-1 leading-relaxed">
                  Vibrant high-resolution color prints for photos, charts, IDs &amp; PDFs. Single or Double sided.
                </p>
              </div>

              <div className="mt-5 pt-3 border-t-2 border-slate-900 flex items-center justify-between text-xs font-black text-brand-700">
                <span>Upload File / Photo</span>
                <span className="w-7 h-7 rounded-xl bg-blue-100 border-2 border-slate-900 text-slate-950 flex items-center justify-center group-hover:bg-brand-600 group-hover:text-white transition-colors">
                  <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                </span>
              </div>
            </button>
          </div>

          {/* Quick Action Buttons: Direct Upload & Camera Scan */}
          <div className="grid grid-cols-2 gap-3 mt-4">
            <button
              type="button"
              onClick={() => handleSelectPrintMode('BW', false)}
              className="py-3.5 px-4 rounded-2xl bg-slate-950 hover:bg-slate-800 border-2 border-slate-900 text-white text-xs font-black flex items-center justify-center gap-2 shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer"
            >
              <UploadCloud className="w-4 h-4 stroke-[2.2]" />
              <span>Upload PDF / Photo</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectPrintMode('COLOR', true)}
              className="py-3.5 px-4 rounded-2xl bg-white hover:bg-emerald-50 border-2 border-slate-900 text-slate-950 text-xs font-black flex items-center justify-center gap-2 shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer"
            >
              <Camera className="w-4 h-4 text-emerald-700 stroke-[2.2]" />
              <span>Camera Photo Print</span>
            </button>
          </div>

          {/* Verified B&W & Color Rates Banner */}
          <div className="mt-6 p-5 rounded-3xl bg-white border-2 border-slate-900 shadow-neo flex items-start gap-3.5">
            <div className="w-9 h-9 rounded-xl bg-blue-100 border-2 border-slate-900 flex items-center justify-center text-slate-950 shrink-0 mt-0.5 shadow-neo-sm">
              <Info className="w-4 h-4 stroke-[2.2]" />
            </div>
            <div className="text-xs text-slate-700 flex-1">
              <div className="text-slate-950 font-black flex items-center justify-between gap-2">
                <span className="font-outfit text-sm">
                  B&amp;W &amp; Color Rates — {shop.name}
                </span>
                <span className="text-[10px] text-slate-950 font-black px-2.5 py-0.5 rounded-full bg-emerald-200 border-2 border-slate-900 shadow-neo-sm shrink-0">
                  Live Rates
                </span>
              </div>
              <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px] text-slate-800">
                <div className="p-2.5 rounded-xl bg-slate-50 border-2 border-slate-900 shadow-neo-sm flex items-center justify-between">
                  <span className="font-bold">A4 B&amp;W (Single)</span>
                  <strong className="text-slate-950 font-black">₹2.00</strong>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 border-2 border-slate-900 shadow-neo-sm flex items-center justify-between">
                  <span className="font-bold">A4 B&amp;W (Double)</span>
                  <strong className="text-slate-950 font-black">₹3.00</strong>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 border-2 border-slate-900 shadow-neo-sm flex items-center justify-between">
                  <span className="font-bold">A3 B&amp;W (Single)</span>
                  <strong className="text-slate-950 font-black">₹8.00</strong>
                </div>
                <div className="p-2.5 rounded-xl bg-blue-50/70 border-2 border-slate-900 shadow-neo-sm flex items-center justify-between">
                  <span className="font-bold">A4 Color (Single)</span>
                  <strong className="text-slate-950 font-black">₹6.00</strong>
                </div>
                <div className="p-2.5 rounded-xl bg-blue-50/70 border-2 border-slate-900 shadow-neo-sm flex items-center justify-between">
                  <span className="font-bold">A4 Color (Double)</span>
                  <strong className="text-slate-950 font-black">₹10.00</strong>
                </div>
                <div className="p-2.5 rounded-xl bg-blue-50/70 border-2 border-slate-900 shadow-neo-sm flex items-center justify-between">
                  <span className="font-bold">A3 Color (Single)</span>
                  <strong className="text-slate-950 font-black">₹20.00</strong>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Security & Privacy Notice */}
        <div className="mt-8 text-center text-[10px] text-slate-500 pb-2 flex flex-col items-center gap-1">
          <div className="flex items-center gap-1.5 text-slate-600 font-semibold">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>256-Bit Encrypted • Auto-deleted after 24 hours</span>
          </div>
          <p>
            Session ID:{' '}
            {session?.id ? `${session.id.substring(0, 10)}...` : 'Guest'}
          </p>
        </div>
      </main>
    </div>
  );
}
