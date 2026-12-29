'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Printer,
  UploadCloud,
  FileText,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  AlertCircle,
  Sparkles,
  Layers,
  Palette,
  Maximize2,
  RefreshCw,
  Trash2,
  Eye,
  CreditCard,
  QrCode,
  ShieldCheck,
  Check,
  Zap,
  Camera,
  FolderDown,
  RotateCw,
  Copy,
  Plus,
  Minus,
  ZoomIn,
  ZoomOut,
  Scissors,
  BookOpen,
  Sliders,
  ChevronDown,
  ChevronUp,
  Share2,
  XCircle,
  AlertOctagon,
  RotateCcw,
  PartyPopper,
  Download,
  Clock,
} from 'lucide-react';
import {
  PhonePeIcon,
  GooglePayIcon,
  PaytmIcon,
  BhimUpiIcon,
  PaymentAppsBadgeRow,
} from '@/components/PaymentLogos';
import {
  fetchShopBySlug,
  calculateOrderPrice,
  createOrder,
  simulateOrderPayment,
  startCustomerSession,
} from '@/lib/api';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'https://printx-cib8.onrender.com/api';

interface PageItem {
  id: number;
  originalPageNumber: number;
  rotation: number; // 0, 90, 180, 270
  selected: boolean;
  isBlank?: boolean;
}

export default function DocumentUploadAndPrintFlowPage() {
  const params = useParams();
  const router = useRouter();
  const rawSlug = params?.slug as string;
  const slug =
    rawSlug ||
    (typeof window !== 'undefined'
      ? window.location.pathname.split('/shop/')[1]?.split('/')[0]
      : 'printx-shop') ||
    'printx-shop';

  // Flow Step: 1 = Upload, 2 = PRINTX Document Editor, 3 = UPI Payment & Tracking
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3>(1);

  // Shop & Session
  const [shop, setShop] = useState<any>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);

  // Step 1: Upload state
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStageMessage, setUploadStageMessage] = useState<string>('Analyzing Document...');
  const [uploadSubMessage, setUploadSubMessage] = useState<string>('Scanning page count & print rates...');
  const [processedDoc, setProcessedDoc] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const hasExplicitModePresetRef = useRef(false);

  // Step 2: PRINTX Document Editor State
  const [pagesList, setPagesList] = useState<PageItem[]>([]);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [zoomLevel, setZoomLevel] = useState(100);

  // Print Settings
  const [paperSize, setPaperSize] = useState('A4');
  const [orientation, setOrientation] = useState<'AUTO' | 'PORTRAIT' | 'LANDSCAPE'>('AUTO');
  const [colorMode, setColorMode] = useState<'BW' | 'GRAYSCALE' | 'COLOR'>('BW');
  const [printSide, setPrintSide] = useState<'SINGLE' | 'DOUBLE'>('SINGLE');
  const [copies, setCopies] = useState(1);
  const [paperGsm, setPaperGsm] = useState('75');
  const [pagesPerSheet, setPagesPerSheet] = useState<1 | 2 | 4 | 6 | 9>(1);
  const [pageRangeMode, setPageRangeMode] = useState<'ALL' | 'CURRENT' | 'CUSTOM'>('ALL');
  const [pageSubset, setPageSubset] = useState<'ALL' | 'ODD' | 'EVEN'>('ALL');
  const [reversePages, setReversePages] = useState(false);
  const [showMorePageOptions, setShowMorePageOptions] = useState(false);
  const [customRangeString, setCustomRangeString] = useState('');
  const [handlingMode, setHandlingMode] = useState<'SIZE' | 'MULTIPLE'>('SIZE');
  const [scaling, setScaling] = useState<'FIT' | 'ACTUAL' | 'SHRINK' | 'CUSTOM'>('FIT');
  const [customScalePercent, setCustomScalePercent] = useState(100);
  const [chooseSourceByPdfSize, setChooseSourceByPdfSize] = useState(true);
  const [margins, setMargins] = useState<'NORMAL' | 'NARROW' | 'NONE'>('NORMAL');
  const [collation, setCollation] = useState(true);

  // Optional Print Instructions
  const [customNotes, setCustomNotes] = useState('');

  // Mobile Bottom Sheet toggle
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);

  // Step 3: Order & UPI Payment
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [order, setOrder] = useState<any>(null);
  const [simulatingPayment, setSimulatingPayment] = useState(false);
  const [isPaid, setIsPaid] = useState(false);
  const [isPrintingStarted, setIsPrintingStarted] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<'idle' | 'processing' | 'success' | 'declined'>('idle');
  const [declineReason, setDeclineReason] = useState<string>('Transaction was cancelled in UPI app or timed out by bank.');
  const [hasOpenedUpi, setHasOpenedUpi] = useState(false);
  const [showReturnedBanner, setShowReturnedBanner] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [downloadingQr, setDownloadingQr] = useState(false);
  const [qrDownloaded, setQrDownloaded] = useState(false);
  const [paymentTimerStartedAt, setPaymentTimerStartedAt] = useState<number | null>(null);
  const [paymentLockSecondsLeft, setPaymentLockSecondsLeft] = useState(60);

  const handleCopyUpi = (upiId: string) => {
    try {
      navigator.clipboard?.writeText(upiId);
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 2500);
    } catch (e) {}
  };

  const handleDownloadQr = async (qrUrl: string, orderNumber: string, amountStr: string, upiId: string) => {
    if (downloadingQr) return;
    setDownloadingQr(true);
    try {
      const response = await fetch(qrUrl, { mode: 'cors' });
      const rawBlob = await response.blob();

      // Render crisp high-contrast PNG slip with padding so mobile Gallery scanners read 100% accurately
      const bitmapUrl = URL.createObjectURL(rawBlob);
      const img = new Image();
      const finalUrl: string = await new Promise((resolve) => {
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = 480;
          canvas.height = 580;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(bitmapUrl);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 6;
          ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);

          ctx.fillStyle = '#0f172a';
          ctx.font = 'bold 26px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('PRINTX UPI PAYMENT', canvas.width / 2, 58);

          ctx.fillStyle = '#0171c7';
          ctx.font = 'bold 22px sans-serif';
          ctx.fillText(`Pay Rs. ${amountStr}`, canvas.width / 2, 92);

          ctx.drawImage(img, 70, 115, 340, 340);

          ctx.fillStyle = '#334155';
          ctx.font = 'bold 16px monospace';
          ctx.fillText(`UPI: ${upiId}`, canvas.width / 2, 492);

          ctx.fillStyle = '#64748b';
          ctx.font = '14px sans-serif';
          ctx.fillText(`Order: ${orderNumber}`, canvas.width / 2, 524);

          canvas.toBlob(
            (pngBlob) => {
              if (pngBlob) {
                resolve(URL.createObjectURL(pngBlob));
              } else {
                resolve(bitmapUrl);
              }
            },
            'image/png',
            1.0
          );
        };
        img.onerror = () => resolve(bitmapUrl);
        img.src = bitmapUrl;
      });

      const a = document.createElement('a');
      a.href = finalUrl;
      a.download = `PRINTX-UPI-QR-${orderNumber}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      setTimeout(() => {
        URL.revokeObjectURL(bitmapUrl);
        if (finalUrl !== bitmapUrl) URL.revokeObjectURL(finalUrl);
      }, 4000);

      setQrDownloaded(true);
      setTimeout(() => setQrDownloaded(false), 4000);
    } catch {
      window.open(qrUrl, '_blank', 'noopener,noreferrer');
    } finally {
      setDownloadingQr(false);
    }
  };

  // Play pleasant notification sound effects
  const playSuccessSound = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const audioCtx = new AudioCtx();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, audioCtx.currentTime); // C5
      osc.frequency.exponentialRampToValueAtTime(880, audioCtx.currentTime + 0.15); // A5
      gain.gain.setValueAtTime(0.2, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.4);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.4);
    } catch (e) {}
  };

  const playErrorSound = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const audioCtx = new AudioCtx();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, audioCtx.currentTime); // A3
      osc.frequency.setValueAtTime(146.83, audioCtx.currentTime + 0.12); // D3
      gain.gain.setValueAtTime(0.25, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.4);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.4);
    } catch (e) {}
  };

  // Clean up object URL on unmount
  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  // Wall-clock 60-second security verification countdown for Step 3 payment
  useEffect(() => {
    if (currentStep !== 3 || !order || isPaid || paymentStatus === 'success' || !paymentTimerStartedAt) {
      return;
    }

    const updateCountdown = () => {
      const elapsedSeconds = Math.floor((Date.now() - paymentTimerStartedAt) / 1000);
      const remaining = Math.max(0, 60 - elapsedSeconds);
      setPaymentLockSecondsLeft(remaining);
    };

    updateCountdown();
    const timer = setInterval(updateCountdown, 300);
    document.addEventListener('visibilitychange', updateCountdown);
    window.addEventListener('focus', updateCountdown);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', updateCountdown);
      window.removeEventListener('focus', updateCountdown);
    };
  }, [currentStep, order, isPaid, paymentStatus, paymentTimerStartedAt]);

  useEffect(() => {
    if (!slug) return;

    // Immediately pre-warm Render cloud backend on page open
    fetch(`${API_BASE_URL}/shops/all`, { cache: 'no-store' }).catch(() => {});

    const storedSessionId = sessionStorage.getItem('printx_customer_session_id');
    if (!storedSessionId) {
      startCustomerSession(slug)
        .then((sess) => {
          if (sess?.id) {
            sessionStorage.setItem('printx_customer_session_id', sess.id);
            setSessionId(sess.id);
          }
        })
        .catch((err) => console.warn('Could not auto-start session on mount:', err));
    } else {
      setSessionId(storedSessionId);
    }

    fetchShopBySlug(slug)
      .then((data) => {
        if (data) setShop(data);
      })
      .catch((err) => {
        console.warn('Shop details delayed:', err?.message);
      });

    // Read query params & presets before returning cleanup
    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search);
      const modeParam = searchParams.get('mode')?.toLowerCase();
      if (modeParam === 'color') {
        setColorMode('COLOR');
        hasExplicitModePresetRef.current = true;
      } else if (modeParam === 'bw') {
        setColorMode('BW');
        hasExplicitModePresetRef.current = true;
      }

      if (searchParams.get('camera') === '1' || modeParam === 'camera') {
        setTimeout(() => cameraInputRef.current?.click(), 300);
      }

      const presetColor = sessionStorage.getItem('printx_preset_color');
      if (!modeParam && (presetColor === 'COLOR' || presetColor === 'BW')) {
        setColorMode(presetColor);
        hasExplicitModePresetRef.current = true;
      }
      const presetPaper = sessionStorage.getItem('printx_preset_paper');
      if (presetPaper) setPaperGsm(presetPaper);
      const presetSide = sessionStorage.getItem('printx_preset_side');
      if (presetSide === 'SINGLE' || presetSide === 'DOUBLE') setPrintSide(presetSide);
      const presetSize = sessionStorage.getItem('printx_preset_size');
      if (presetSize) setPaperSize(presetSize);
      const presetCopies = sessionStorage.getItem('printx_preset_copies');
      if (presetCopies) setCopies(Number(presetCopies) || 1);
      const presetNotes = sessionStorage.getItem('printx_preset_notes');
      if (presetNotes) setCustomNotes(presetNotes);
    }

    // 5-minute keep-alive ping to prevent Render free instance from sleeping
    const keepAlive = setInterval(() => {
      fetch(`${API_BASE_URL}/shops/all`, { cache: 'no-store' }).catch(() => {});
    }, 4 * 60 * 1000);

    return () => clearInterval(keepAlive);
  }, [slug, router]);

  // Synchronize Page List when document is analyzed
  useEffect(() => {
    if (processedDoc) {
      const count = processedDoc.pageCount || 1;
      const initialPages: PageItem[] = [];
      for (let i = 1; i <= count; i++) {
        initialPages.push({
          id: i,
          originalPageNumber: i,
          rotation: 0,
          selected: true,
        });
      }
      setPagesList(initialPages);
      setActivePageIndex(0);

      if (!hasExplicitModePresetRef.current && processedDoc.detectedColorPages > 0) {
        setColorMode('COLOR');
      }
    }
  }, [processedDoc]);

  // Helper function to parse ranges like "1-5, 8, 10-12" accurately
  const parseRangeString = (str: string, total: number): { set: Set<number>; hasInvalid: boolean } => {
    const set = new Set<number>();
    let hasInvalid = false;
    const parts = str.split(',');
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      if (trimmed.includes('-')) {
        const dashParts = trimmed.split('-').map((s) => s.trim());
        if (dashParts.length !== 2 || !dashParts[0] || !dashParts[1]) {
          hasInvalid = true;
          continue;
        }
        const a = Number(dashParts[0]);
        const b = Number(dashParts[1]);
        if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1) {
          hasInvalid = true;
          continue;
        }
        const start = Math.min(a, b);
        const end = Math.max(a, b);
        if (start > total) {
          hasInvalid = true;
        }
        for (let i = Math.max(1, start); i <= Math.min(total, end); i++) {
          set.add(i);
        }
      } else {
        const num = Number(trimmed);
        if (!Number.isInteger(num) || num < 1 || num > total) {
          hasInvalid = true;
        } else {
          set.add(num);
        }
      }
    }
    return { set, hasInvalid };
  };

  // Helper function to compress selected page numbers into canonical range string e.g. [1,2,3,5] -> "1-3,5"
  const formatPageNumbersToRange = (nums: number[], total: number): string => {
    const unique = Array.from(new Set(nums.filter((n) => n >= 1 && n <= total))).sort((a, b) => a - b);
    if (unique.length === 0) return '';
    if (unique.length === total && unique[0] === 1 && unique[unique.length - 1] === total) {
      return 'all';
    }
    const ranges: string[] = [];
    let start = unique[0];
    let end = unique[0];
    for (let i = 1; i < unique.length; i++) {
      if (unique[i] === end + 1) {
        end = unique[i];
      } else {
        ranges.push(start === end ? `${start}` : `${start}-${end}`);
        start = unique[i];
        end = unique[i];
      }
    }
    ranges.push(start === end ? `${start}` : `${start}-${end}`);
    return ranges.join(',');
  };

  // Synchronize Page Selection (All / Current / Custom Range + Odd/Even Subset)
  useEffect(() => {
    if (pagesList.length === 0) return;

    if (pageRangeMode === 'ALL') {
      setPagesList((prev) =>
        prev.map((p) => {
          const matchesSubset =
            pageSubset === 'ALL' ||
            (pageSubset === 'ODD' && p.originalPageNumber % 2 !== 0) ||
            (pageSubset === 'EVEN' && p.originalPageNumber % 2 === 0);
          return { ...p, selected: matchesSubset };
        })
      );
    } else if (pageRangeMode === 'CURRENT') {
      const currentTarget = pagesList[activePageIndex]?.originalPageNumber || activePageIndex + 1;
      setPagesList((prev) =>
        prev.map((p) => ({
          ...p,
          selected: p.originalPageNumber === currentTarget,
        }))
      );
    } else if (pageRangeMode === 'CUSTOM') {
      const { set } = parseRangeString(customRangeString, pagesList.length);
      setPagesList((prev) =>
        prev.map((p) => {
          const inRange = customRangeString.trim() ? set.has(p.originalPageNumber) : false;
          const matchesSubset =
            pageSubset === 'ALL' ||
            (pageSubset === 'ODD' && p.originalPageNumber % 2 !== 0) ||
            (pageSubset === 'EVEN' && p.originalPageNumber % 2 === 0);
          return { ...p, selected: inRange && matchesSubset };
        })
      );
    }
  }, [pageRangeMode, pageSubset, customRangeString, activePageIndex, pagesList.length]);

  // Page Operations
  const handleRotatePage = (index: number) => {
    setPagesList((prev) => {
      const updated = [...prev];
      updated[index].rotation = (updated[index].rotation + 90) % 360;
      return updated;
    });
  };

  const handleDeletePage = (index: number) => {
    if (pagesList.length <= 1) return;
    setPagesList((prev) => prev.filter((_, idx) => idx !== index));
    if (activePageIndex >= pagesList.length - 1) {
      setActivePageIndex(Math.max(0, pagesList.length - 2));
    }
  };

  const handleDuplicatePage = (index: number) => {
    const target = pagesList[index];
    const newPage: PageItem = {
      ...target,
      id: Date.now() + Math.random(),
    };
    setPagesList((prev) => {
      const updated = [...prev];
      updated.splice(index + 1, 0, newPage);
      return updated;
    });
    setActivePageIndex(index + 1);
  };

  const handleAddBlankPage = () => {
    const blank: PageItem = {
      id: Date.now(),
      originalPageNumber: pagesList.length + 1,
      rotation: 0,
      selected: true,
      isBlank: true,
    };
    setPagesList((prev) => [...prev, blank]);
    setActivePageIndex(pagesList.length);
  };

  const handleTogglePageSelect = (index: number) => {
    const updated = pagesList.map((p, idx) =>
      idx === index ? { ...p, selected: !p.selected } : p
    );
    setPagesList(updated);
    const selectedNums = updated.filter((p) => p.selected).map((p) => p.originalPageNumber);
    const canonical = formatPageNumbersToRange(selectedNums, updated.length);
    setPageSubset('ALL');
    if (canonical === 'all') {
      setPageRangeMode('ALL');
      setCustomRangeString(`1-${updated.length}`);
    } else {
      setPageRangeMode('CUSTOM');
      setCustomRangeString(canonical);
    }
  };

  // Smart Live Price Calculation Engine
  const priceCalculation = useMemo(() => {
    const selectedPagesCount = pagesList.filter((p) => p.selected).length;
    if (selectedPagesCount === 0) {
      return { totalPages: 0, totalSheets: 0, pricePerSheet: 0, printingCost: 0, paperCost: 0, finishingCost: 0, discount: 0, discountPercent: 0, grandTotal: 0 };
    }

    // Number of physical sheets needed based on N-Up and Duplex
    const effectivePages = Math.ceil(selectedPagesCount / pagesPerSheet);
    const totalSheetsPerCopy = printSide === 'DOUBLE' ? Math.ceil(effectivePages / 2) : effectivePages;
    const totalSheets = totalSheetsPerCopy * copies;

    // Base rates matching verified landing page rates
    let pricePerSheet = 2.0;
    if (colorMode === 'COLOR') {
      pricePerSheet = printSide === 'DOUBLE' ? 10.0 : 6.0;
    } else {
      pricePerSheet = printSide === 'DOUBLE' ? 3.0 : 2.0;
    }
    if (paperSize === 'A3') {
      pricePerSheet = colorMode === 'COLOR'
        ? (printSide === 'DOUBLE' ? 30.0 : 20.0)
        : (printSide === 'DOUBLE' ? 12.0 : 8.0);
    }

    // Dynamic Shop Pricing Rule matching if available
    if (shop?.pricingRules && Array.isArray(shop.pricingRules)) {
      const match = shop.pricingRules.find(
        (r: any) =>
          r.paperSize === paperSize &&
          r.colorMode === colorMode &&
          r.printSide === printSide &&
          r.isActive
      );
      if (match && typeof match.pricePerUnit === 'number') {
        pricePerSheet = match.pricePerUnit;
      }
    }

    const printingCost = totalSheets * pricePerSheet;

    // Paper GSM Surcharges per sheet
    let paperGsmSurchargePerSheet = 0;
    if (paperGsm === '80') paperGsmSurchargePerSheet = 1.0;
    else if (paperGsm === '100') paperGsmSurchargePerSheet = 2.0;
    else if (paperGsm === 'glossy') paperGsmSurchargePerSheet = 10.0;
    else if (paperGsm === 'matte') paperGsmSurchargePerSheet = 8.0;

    const paperCost = totalSheets * paperGsmSurchargePerSheet;
    const subtotal = printingCost + paperCost;

    // Tiered Bulk Discounts
    let discountPercent = 0;
    if (totalSheets >= 500) discountPercent = 0.15;
    else if (totalSheets >= 100) discountPercent = 0.10;
    else if (totalSheets >= 50) discountPercent = 0.05;

    const discountAmount = subtotal * discountPercent;
    const grandTotal = Math.max(1, Math.round(subtotal - discountAmount));

    return {
      selectedPagesCount,
      totalSheets,
      pricePerSheet,
      printingCost: Math.round(printingCost * 100) / 100,
      paperCost: Math.round(paperCost * 100) / 100,
      discount: Math.round(discountAmount * 100) / 100,
      discountPercent: discountPercent * 100,
      grandTotal,
    };
  }, [pagesList, pagesPerSheet, printSide, copies, colorMode, paperSize, paperGsm, shop]);

  // Client-side image optimization for fast mobile uploads
  const optimizeImageForUpload = async (inputFile: File): Promise<File> => {
    const isImageFile =
      (inputFile.type && inputFile.type.startsWith('image/')) ||
      /\.(jpe?g|png|webp|bmp)$/i.test(inputFile.name);
    if (!isImageFile) return inputFile;
    if (inputFile.size <= 800 * 1024) return inputFile; // Below 800KB is already small

    try {
      return await new Promise<File>((resolve) => {
        const img = new Image();
        const objectUrl = URL.createObjectURL(inputFile);

        img.onload = () => {
          URL.revokeObjectURL(objectUrl);
          const canvas = document.createElement('canvas');
          const maxDimension = 2048; // High-resolution 300 DPI for A4 photo prints
          let width = img.width;
          let height = img.height;

          if (width > maxDimension || height > maxDimension) {
            if (width > height) {
              height = Math.round((height * maxDimension) / width);
              width = maxDimension;
            } else {
              width = Math.round((width * maxDimension) / height);
              height = maxDimension;
            }
          }

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(inputFile);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);

          canvas.toBlob(
            (blob) => {
              if (blob && blob.size < inputFile.size) {
                const optimized = new File(
                  [blob],
                  inputFile.name.replace(/\.[^.]+$/, '') + '.jpg',
                  {
                    type: 'image/jpeg',
                    lastModified: Date.now(),
                  }
                );
                console.log(
                  `Image optimized: ${Math.round(inputFile.size / 1024)}KB -> ${Math.round(optimized.size / 1024)}KB`
                );
                resolve(optimized);
              } else {
                resolve(inputFile);
              }
            },
            'image/jpeg',
            0.88
          );
        };

        img.onerror = () => {
          URL.revokeObjectURL(objectUrl);
          resolve(inputFile);
        };

        img.src = objectUrl;
      });
    } catch {
      return inputFile;
    }
  };

  // Resilient XMLHttpRequest upload with progress and timeout
  const uploadWithXhr = (
    url: string,
    formData: FormData,
    onProgress: (percent: number) => void,
    timeoutMs = 90000
  ): Promise<{ status: number; body: string; ok: boolean }> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url, true);
      xhr.timeout = timeoutMs;

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const percent = Math.round((e.loaded / e.total) * 100);
          onProgress(percent);
        }
      };

      xhr.onload = () => {
        resolve({
          status: xhr.status,
          body: xhr.responseText,
          ok: xhr.status >= 200 && xhr.status < 300,
        });
      };

      xhr.onerror = () => reject(new Error('Network connection error during upload'));
      xhr.ontimeout = () => reject(new Error('Upload connection timed out'));
      xhr.onabort = () => reject(new Error('Upload was aborted'));

      xhr.send(formData);
    });
  };

  // Step 1: File selection & upload
  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') setDragActive(true);
    else if (e.type === 'dragleave') setDragActive(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileSelected(e.dataTransfer.files[0]);
    }
  };

  const handleFileSelected = (selectedFile: File) => {
    setError(null);
    setProcessedDoc(null);
    setFile(selectedFile);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    const objectUrl = URL.createObjectURL(selectedFile);
    setPreviewUrl(objectUrl);
    uploadAndAnalyze(selectedFile);
  };

  const uploadAndAnalyze = async (selectedFile: File) => {
    setError(null);
    setFile(selectedFile);
    setUploading(true);
    setUploadProgress(10);
    setUploadStageMessage('Preparing Document...');
    setUploadSubMessage(`Checking ${selectedFile.name}...`);

    // 1. Optimize image client-side to prevent network stalls & timeouts
    let fileToUpload = selectedFile;
    if (selectedFile.type.startsWith('image/')) {
      fileToUpload = await optimizeImageForUpload(selectedFile);
    }

    // 2. Ensure customer session
    let currentSessionId =
      sessionId || (typeof window !== 'undefined' ? sessionStorage.getItem('printx_customer_session_id') : null);

    if (!currentSessionId) {
      try {
        setUploadStageMessage('Connecting to Shop Terminal...');
        setUploadSubMessage('Starting print session...');
        setUploadProgress(15);
        const newSession = await startCustomerSession(slug || 'printx-shop');
        if (newSession?.id) {
          currentSessionId = newSession.id;
          setSessionId(newSession.id);
          sessionStorage.setItem('printx_customer_session_id', newSession.id);
        }
      } catch (sessErr: any) {
        console.warn('Could not auto-create session before upload:', sessErr);
      }
    }

    if (!currentSessionId) {
      setUploading(false);
      setError('Active customer session could not be established. PrintX cloud server is still waking up. Please tap "Retry Upload Now" in a few seconds.');
      return;
    }

    try {
      const totalAttempts = 3;
      let finalData: any = null;

      for (let attempt = 1; attempt <= totalAttempts; attempt++) {
        try {
          if (attempt === 1) {
            setUploadStageMessage('Uploading to Cloud Print Engine...');
            setUploadSubMessage(`Sending ${fileToUpload.name} (${Math.round(fileToUpload.size / 1024)} KB)...`);
          } else {
            setUploadStageMessage('Cloud Server Is Booting Up...');
            setUploadSubMessage(`Retrying upload automatically (Attempt ${attempt}/${totalAttempts})...`);
          }

          const formData = new FormData();
          formData.append('customerSessionId', currentSessionId);
          formData.append('file', fileToUpload);

          const uploadUrl = `${API_BASE_URL}/documents/upload?customerSessionId=${encodeURIComponent(currentSessionId)}`;
          const result = await uploadWithXhr(
            uploadUrl,
            formData,
            (percent) => {
              setUploadProgress(Math.min(95, Math.max(15, percent)));
            },
            45000
          );

          // If session expired (400), refresh session and retry
          if (result.status === 400 && result.body.toLowerCase().includes('session')) {
            console.warn('Session expired, regenerating new customer session...');
            const refreshed = await startCustomerSession(slug || 'printx-shop');
            if (refreshed?.id) {
              currentSessionId = refreshed.id;
              setSessionId(refreshed.id);
              sessionStorage.setItem('printx_customer_session_id', refreshed.id);
              continue;
            }
          }

          // If 5xx (cold start 502/503), wait and retry
          if (result.status >= 500 && attempt < totalAttempts) {
            setUploadStageMessage('Cloud Server Is Initializing...');
            setUploadSubMessage(`Server container is warming up (HTTP ${result.status}). Retrying in 4s...`);
            await new Promise((r) => setTimeout(r, 4000));
            continue;
          }

          let json: any = null;
          try {
            json = JSON.parse(result.body);
          } catch {
            throw new Error(`Server returned HTTP ${result.status}`);
          }

          if (!result.ok) {
            throw new Error(json.message || 'Failed to analyze document');
          }

          finalData = json.data;
          break;
        } catch (attemptErr: any) {
          console.warn(`Upload attempt ${attempt} error:`, attemptErr.message);
          if (attempt < totalAttempts) {
            setUploadStageMessage('Waking Up Cloud Server...');
            setUploadSubMessage(`Cloud instance is spinning up. Retrying in 4 seconds (${attempt}/${totalAttempts})...`);
            await new Promise((r) => setTimeout(r, 4000));
          } else {
            throw attemptErr;
          }
        }
      }

      setUploadProgress(100);

      if (!finalData) {
        throw new Error('Upload could not be completed. Please tap "Retry Upload Now" below.');
      }

      setProcessedDoc(finalData);
      sessionStorage.setItem('printx_current_doc_id', finalData.id);
      setCurrentStep(2);
    } catch (err: any) {
      console.error('Final upload failure:', err);
      let msg = err?.message || 'File upload and analysis failed';
      if (
        msg.toLowerCase().includes('network') ||
        msg.toLowerCase().includes('failed to fetch') ||
        msg.toLowerCase().includes('timed out')
      ) {
        msg = 'Connection to PrintX Cloud Server timed out. The server is still waking up from sleep mode. Please tap "Retry Upload Now" below!';
      }
      setError(msg);
    } finally {
      setUploading(false);
    }
  };

  const handleReset = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setFile(null);
    setProcessedDoc(null);
    setError(null);
    setUploadProgress(0);
    setCurrentStep(1);
    setOrder(null);
    setIsPaid(false);
    setHasOpenedUpi(false);
    setShowReturnedBanner(false);
    setPaymentTimerStartedAt(null);
    setPaymentLockSecondsLeft(60);
    setQrDownloaded(false);
    setPagesList([]);
    setOrientation('AUTO');
    setPageRangeMode('ALL');
    setPageSubset('ALL');
    setReversePages(false);
    setCustomRangeString('');
    setScaling('FIT');
    setCustomScalePercent(100);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Canonical Selected Pages & Range Computation
  const selectedPageNumbers = useMemo(
    () => pagesList.filter((p) => p.selected).map((p) => p.originalPageNumber),
    [pagesList]
  );

  const canonicalPageRange = useMemo(() => {
    if (pagesList.length === 0) return 'all';
    const range = formatPageNumbersToRange(selectedPageNumbers, pagesList.length);
    return range || 'all';
  }, [selectedPageNumbers, pagesList.length]);

  // Step 2 -> Step 3: Create Order & Proceed to UPI
  const handleProceedToPayment = async () => {
    if (!shop || !processedDoc || !sessionId || selectedPageNumbers.length === 0) return;

    try {
      setCreatingOrder(true);
      setError(null);

      const safeColorMode = colorMode === 'GRAYSCALE' ? 'BW' : colorMode;
      const safePaperSize = ['A4', 'A3', 'LETTER', 'LEGAL'].includes((paperSize || '').toUpperCase())
        ? (paperSize || '').toUpperCase()
        : 'A4';
      const safePrintSide = printSide === 'DOUBLE' ? 'DOUBLE' : 'SINGLE';

      const scaleNote =
        scaling === 'CUSTOM'
          ? `Scale:${customScalePercent}%`
          : scaling === 'ACTUAL'
          ? 'ActualSize'
          : scaling === 'SHRINK'
          ? 'ShrinkFit'
          : 'Fit';
      const extraFlags = [
        `Paper:${paperGsm}GSM`,
        scaleNote,
        pagesPerSheet > 1 ? `NUp:${pagesPerSheet}` : null,
        reversePages ? 'Reverse' : null,
      ]
        .filter(Boolean)
        .join(' | ');

      const newOrder = await createOrder({
        shopId: shop.id,
        customerSessionId: sessionId,
        documentId: processedDoc.id,
        paperSize: safePaperSize,
        colorMode: safeColorMode,
        printSide: safePrintSide,
        orientation,
        copies,
        pageRange: canonicalPageRange,
        notes: customNotes.trim() ? `${customNotes.trim()} | ${extraFlags}` : extraFlags,
        clientTotal: priceCalculation.grandTotal,
      });

      setOrder(newOrder);
      setIsPaid(false);
      setIsPrintingStarted(false);
      setPaymentStatus('idle');
      setHasOpenedUpi(false);
      setShowReturnedBanner(false);
      setPaymentLockSecondsLeft(60);
      setPaymentTimerStartedAt(Date.now());
      setQrDownloaded(false);
      setCurrentStep(3);
    } catch (err: any) {
      console.error('Create order failed:', err);
      setError(err.message || 'Failed to initialize order');
    } finally {
      setCreatingOrder(false);
    }
  };

  // Step 3: Simulate UPI Payment & Auto-Print trigger (Duplicate-Safe)
  const handleSimulatePayment = async () => {
    if (!order || isPaid || simulatingPayment) return;
    try {
      setSimulatingPayment(true);
      setPaymentStatus('processing');
      setError(null);
      await simulateOrderPayment(order.orderNumber);
      setIsPaid(true);
      setPaymentStatus('success');
      setShowReturnedBanner(false);
      playSuccessSound();
    } catch (err: any) {
      console.error('Payment error:', err);
      setPaymentStatus('declined');
      setDeclineReason(err.message || 'Payment verification was declined or timed out by the bank.');
      setError(err.message || 'Payment verification failed');
      playErrorSound();
    } finally {
      setSimulatingPayment(false);
    }
  };

  const handleSimulateDecline = () => {
    setPaymentStatus('declined');
    setDeclineReason('Payment was cancelled in UPI app or transaction failed at bank.');
    setShowReturnedBanner(false);
    playErrorSound();
  };

  const handleRetryPayment = () => {
    setPaymentStatus('idle');
    setError(null);
  };

  const activePage = pagesList[activePageIndex];
  const effectiveOrientation: 'PORTRAIT' | 'LANDSCAPE' =
    orientation === 'AUTO'
      ? processedDoc?.detectedOrientation === 'LANDSCAPE'
        ? 'LANDSCAPE'
        : 'PORTRAIT'
      : orientation;

  const paperDimensionsInches = useMemo(() => {
    const baseDims: Record<string, [number, number]> = {
      A4: [8.27, 11.69],
      A3: [11.69, 16.54],
      A5: [5.83, 8.27],
      LETTER: [8.5, 11.0],
      LEGAL: [8.5, 14.0],
    };
    const [w, h] = baseDims[paperSize] || baseDims.A4;
    return effectiveOrientation === 'LANDSCAPE'
      ? `${h.toFixed(2)} × ${w.toFixed(2)} Inches`
      : `${w.toFixed(2)} × ${h.toFixed(2)} Inches`;
  }, [paperSize, effectiveOrientation]);

  const effectiveDisplayScale =
    scaling === 'CUSTOM'
      ? customScalePercent
      : scaling === 'ACTUAL'
      ? 100
      : scaling === 'SHRINK'
      ? 95
      : 97;

  const isImage = Boolean(
    file?.type?.startsWith('image/') ||
    processedDoc?.mimeType?.startsWith('image') ||
    (processedDoc?.originalName && /\.(jpe?g|png|webp|gif|bmp)$/i.test(processedDoc.originalName)) ||
    (file?.name && /\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name))
  );

  const isPdf = Boolean(
    file?.type === 'application/pdf' ||
    (processedDoc?.originalName && /\.pdf$/i.test(processedDoc.originalName)) ||
    (file?.name && /\.pdf$/i.test(file.name))
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 relative overflow-hidden">
      {/* Top Header with Crisp Modern Black Outline */}
      <header className="sticky top-0 z-40 backdrop-blur-xl bg-white/95 border-b-2 border-slate-900 shadow-neo-sm">
        <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between">
          <button
            onClick={() => {
              if (currentStep === 3 && !isPaid) setCurrentStep(2);
              else if (currentStep === 2) setCurrentStep(1);
              else router.push(`/shop/${slug}`);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border-2 border-slate-900 text-xs text-slate-950 font-black shadow-neo-sm transition-all cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Back</span>
          </button>

          <div className="text-center">
            <span className="text-xs font-black text-slate-950 block font-outfit uppercase tracking-wider">
              {shop?.name || 'PRINTX SHOP'}
            </span>
            <span className="text-[10px] text-brand-600 block font-extrabold">
              {currentStep === 1
                ? 'Step 1: Document Upload'
                : currentStep === 2
                ? 'Step 2: PRINTX Document Studio'
                : 'Step 3: Instant UPI Auto-Print'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {shop?.isAgentOnline ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black bg-emerald-200 text-slate-950 border-2 border-slate-900 shadow-neo-sm">
                <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse border border-slate-900" />
                Online
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-200 text-slate-950 border-2 border-slate-900 shadow-neo-sm">
                <span className="w-2 h-2 rounded-full bg-rose-600 border border-slate-900" />
                Offline
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 py-6 flex flex-col justify-between">
        {/* Agent Offline Notice */}
        {shop && shop.isAgentOnline === false && (
          <div className="mb-4 p-4 rounded-2xl bg-amber-100 border-2 border-slate-900 text-slate-950 text-xs flex items-center gap-3 shadow-neo-sm">
            <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 stroke-[2.2]" />
            <div>
              <span className="font-black">Counter PC Agent Offline: </span>
              <span className="font-medium">Shop counter PC is currently offline. Your print will auto-spool once the shopkeeper starts the agent.</span>
            </div>
          </div>
        )}

        {/* Error Notification with 1-Click Retry */}
        {error && (
          <div className="mb-4 p-4 rounded-2xl bg-rose-50 border-2 border-slate-900 text-slate-950 text-xs shadow-neo-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-rose-700 shrink-0 stroke-[2.2] mt-0.5" />
                <div>
                  <span className="font-bold block leading-relaxed">{error}</span>
                  {file && (
                    <button
                      type="button"
                      onClick={() => uploadAndAnalyze(file)}
                      className="mt-2.5 px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 text-white font-black text-[11px] shadow-neo-sm inline-flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                    >
                      <RefreshCw className="w-3.5 h-3.5 stroke-[2.5]" />
                      <span>Retry Upload Now</span>
                    </button>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setError(null)}
                className="px-2.5 py-1 text-[11px] font-black rounded-lg bg-white border border-slate-900 hover:bg-slate-100 transition-colors shrink-0"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* ================= STEP 1: UPLOAD & ANALYSIS ================= */}
        {currentStep === 1 && (
          <div className="max-w-xl mx-auto w-full py-8">
            <div className="mb-6 text-center">
              <h1 className="text-2xl sm:text-3xl font-black text-slate-950 font-outfit">
                Upload Your Document
              </h1>
              <p className="text-xs text-slate-600 font-semibold mt-1">
                PDF, Word (DOCX), PowerPoint (PPTX), Excel (XLSX), Photos (JPG, PNG)
              </p>
            </div>

            {/* Upload Dropzone with Crisp Black Outline */}
            {!uploading && (
              <div
                onDragEnter={handleDrag}
                onDragLeave={handleDrag}
                onDragOver={handleDrag}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`p-10 rounded-3xl border-2 border-dashed border-slate-900 transition-all cursor-pointer flex flex-col items-center text-center group bg-white ${
                  dragActive
                    ? 'bg-blue-100 shadow-neo scale-[1.01]'
                    : 'shadow-neo hover:shadow-neo-hover hover:bg-slate-50'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.doc,.pptx,.ppt,.xlsx,.xls,.txt"
                  onChange={(e) => e.target.files?.[0] && handleFileSelected(e.target.files[0])}
                  className="hidden"
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => e.target.files?.[0] && handleFileSelected(e.target.files[0])}
                  className="hidden"
                />

                <div className="w-16 h-16 rounded-2xl bg-blue-100 border-2 border-slate-900 flex items-center justify-center text-slate-950 mb-4 group-hover:scale-105 transition-transform shadow-neo-sm">
                  <UploadCloud className="w-8 h-8 stroke-[2.2]" />
                </div>

                <h2 className="text-base font-black text-slate-950 font-outfit">
                  Tap to Select File or Drag & Drop
                </h2>
                <p className="text-xs text-slate-600 font-medium mt-1 max-w-xs">
                  Instant smart page count, color detection, and paper sizing.
                </p>

                <div className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-950 text-xs font-black border-2 border-slate-900 shadow-neo-sm transition-all">
                  <span>Browse Device Files</span>
                </div>
              </div>
            )}

            {/* Camera and Drive Quick Triggers with Black Outlines */}
            {!uploading && (
              <div className="grid grid-cols-2 gap-3 mt-4">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="py-3 px-4 rounded-2xl bg-white border-2 border-slate-900 hover:bg-emerald-50 text-slate-950 text-xs font-black flex items-center justify-center gap-2 shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-emerald-700 stroke-[2.2]" />
                  <span>Scan with Camera</span>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="py-3 px-4 rounded-2xl bg-white border-2 border-slate-900 hover:bg-blue-50 text-slate-950 text-xs font-black flex items-center justify-center gap-2 shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer"
                >
                  <UploadCloud className="w-4 h-4 text-brand-600 stroke-[2.2]" />
                  <span>Choose PDF / Files</span>
                </button>
              </div>
            )}

            {/* Upload Progress Loader with Smooth Dual-Ring Spinner & Shimmer Bar */}
            {uploading && (
              <div className="p-8 rounded-3xl bg-white border-2 border-slate-900 shadow-neo-lg text-center flex flex-col items-center">
                <div className="relative flex items-center justify-center w-20 h-20 mb-4">
                  <div className="absolute inset-0 rounded-full border-4 border-slate-200" />
                  <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-brand-600 border-r-slate-950 animate-spin" />
                  <div className="w-12 h-12 rounded-2xl bg-slate-950 border-2 border-slate-900 flex items-center justify-center text-white shadow-neo-sm">
                    <UploadCloud className="w-6 h-6 stroke-[2.2]" />
                  </div>
                </div>

                <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-blue-100 border-2 border-slate-900 text-[11px] font-black text-slate-950 mb-2 shadow-neo-sm">
                  <span>{uploadProgress}%</span>
                  <span>•</span>
                  <span>Processing</span>
                </div>

                <h2 className="text-base font-black text-slate-950 font-outfit">
                  {uploadStageMessage}
                </h2>
                <p className="text-xs text-slate-600 font-semibold mt-1 max-w-sm">
                  {uploadSubMessage || `Scanning page count & print rates (${uploadProgress}%)`}
                </p>

                <div className="w-full bg-slate-100 rounded-full h-3.5 mt-4 overflow-hidden max-w-xs border-2 border-slate-900 shadow-neo-sm relative">
                  <div
                    className="bg-brand-600 h-full rounded-full transition-all duration-300 relative overflow-hidden"
                    style={{ width: `${Math.max(8, uploadProgress)}%` }}
                  >
                    <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-shimmer-bar" />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= STEP 2: PRINTX DOCUMENT STUDIO ================= */}
        {currentStep === 2 && processedDoc && (
          <div className="space-y-4">
            {/* Top Workspace Toolbar with Black Outline */}
            <div className="p-3.5 rounded-2xl bg-white border-2 border-slate-900 shadow-neo flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-blue-100 border-2 border-slate-900 flex items-center justify-center text-slate-950 shadow-neo-sm">
                  <FileText className="w-5 h-5 stroke-[2.2]" />
                </div>
                <div>
                  <h2 className="text-xs font-black text-slate-950 truncate max-w-xs sm:max-w-md font-outfit">
                    {processedDoc.originalName}
                  </h2>
                  <span className="text-[10px] text-slate-600 font-bold block">
                    {pagesList.length} Total Pages • {(processedDoc.fileSize / 1024).toFixed(1)} KB
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleAddBlankPage}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-950 text-xs font-black flex items-center gap-1.5 border-2 border-slate-900 shadow-neo-sm transition-all cursor-pointer"
                  title="Add Blank Page"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span className="hidden sm:inline">Add Blank Page</span>
                </button>

                <button
                  onClick={handleReset}
                  className="p-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border-2 border-slate-900 shadow-neo-sm transition-all cursor-pointer"
                  title="Upload Another File"
                >
                  <Trash2 className="w-4 h-4 stroke-[2.2]" />
                </button>
              </div>
            </div>

            {/* 3-Column Studio Layout (Desktop) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* LEFT: Page Thumbnails Drawer (3 Cols) */}
              <div className="lg:col-span-3 bg-white p-4 rounded-3xl border-2 border-slate-900 shadow-neo flex flex-col max-h-[640px]">
                <div className="flex items-center justify-between pb-3 border-b-2 border-slate-900 mb-3">
                  <span className="text-xs font-black text-slate-950 font-outfit">
                    Pages ({selectedPageNumbers.length}/{pagesList.length})
                  </span>

                  <span className="px-2 py-0.5 text-[10px] rounded-lg bg-blue-100 border border-slate-900 text-slate-950 font-mono font-black shadow-neo-sm">
                    {canonicalPageRange === 'all' ? 'All Pages' : `Pages: ${canonicalPageRange}`}
                  </span>
                </div>

                {/* Thumbnails Scrollable List */}
                <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                  {pagesList.map((page, idx) => (
                    <div
                      key={page.id}
                      onClick={() => setActivePageIndex(idx)}
                      className={`p-2.5 rounded-2xl border-2 transition-all flex items-center justify-between cursor-pointer ${
                        activePageIndex === idx
                          ? 'border-slate-900 bg-blue-100 shadow-neo font-bold'
                          : page.selected
                          ? 'border-slate-900 hover:bg-slate-50 bg-white shadow-neo-sm'
                          : 'border-slate-400 bg-slate-100 opacity-60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={page.selected}
                          onChange={(e) => {
                            e.stopPropagation();
                            handleTogglePageSelect(idx);
                          }}
                          className="w-4 h-4 rounded text-brand-600 accent-slate-950 cursor-pointer"
                        />

                        {/* Page Preview Mini Badge */}
                        <div
                          className="w-10 h-13 rounded-lg bg-white border-2 border-slate-900 overflow-hidden flex items-center justify-center text-[10px] font-mono font-black text-slate-950 shadow-neo-sm shrink-0"
                          style={{ transform: `rotate(${page.rotation}deg)` }}
                        >
                          {isImage && previewUrl && !page.isBlank ? (
                            <img
                              src={previewUrl}
                              alt={`Thumb ${idx + 1}`}
                              className={`w-full h-full object-cover ${colorMode === 'BW' ? 'grayscale contrast-125' : ''}`}
                            />
                          ) : isPdf && previewUrl && !page.isBlank ? (
                            <div className="w-full h-full bg-slate-50 flex flex-col items-center justify-center p-0.5">
                              <FileText className="w-4 h-4 text-slate-950 stroke-[2.2]" />
                              <span className="text-[8px] font-black text-slate-800">P.{page.originalPageNumber}</span>
                            </div>
                          ) : (
                            <span>{page.isBlank ? 'BLANK' : `P.${page.originalPageNumber}`}</span>
                          )}
                        </div>

                        <div>
                          <div className="text-xs font-black text-slate-950">Page {idx + 1}</div>
                          <div className="text-[10px] text-slate-600 font-mono font-semibold">
                            {page.rotation > 0 ? `${page.rotation}° rotation` : 'Standard'}
                          </div>
                        </div>
                      </div>

                      {/* Quick Actions */}
                      <div className="flex items-center gap-1">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRotatePage(idx);
                          }}
                          className="p-1 rounded-lg hover:bg-white text-slate-600 hover:text-slate-950 transition-colors"
                          title="Rotate 90°"
                        >
                          <RotateCw className="w-3.5 h-3.5 stroke-[2.2]" />
                        </button>

                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDuplicatePage(idx);
                          }}
                          className="p-1 rounded-lg hover:bg-white text-slate-600 hover:text-slate-950 transition-colors"
                          title="Duplicate Page"
                        >
                          <Copy className="w-3.5 h-3.5 stroke-[2.2]" />
                        </button>

                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeletePage(idx);
                          }}
                          className="p-1 rounded-lg hover:bg-rose-100 text-slate-600 hover:text-rose-700 transition-colors"
                          title="Delete Page"
                        >
                          <Trash2 className="w-3.5 h-3.5 stroke-[2.2]" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* CENTER: Large Document Preview Canvas (5 Cols) */}
              <div className="lg:col-span-5 bg-white p-4 rounded-3xl border-2 border-slate-900 shadow-neo flex flex-col justify-between min-h-[500px]">
                {/* Canvas Controls Header */}
                <div className="flex items-center justify-between pb-3 border-b-2 border-slate-900 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-black text-slate-950 font-outfit">
                      Preview: Page {activePageIndex + 1} of {pagesList.length}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border border-slate-900 ${activePage?.selected ? 'bg-emerald-200 text-slate-950' : 'bg-amber-200 text-slate-950'}`}>
                      {activePage?.selected ? 'Included' : 'Skipped'}
                    </span>
                  </div>

                  {/* Zoom Buttons */}
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setZoomLevel((z) => Math.max(50, z - 15))}
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-900 text-slate-950 shadow-neo-sm"
                    >
                      <ZoomOut className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                    <span className="text-[11px] font-mono font-bold text-slate-950 w-10 text-center">{zoomLevel}%</span>
                    <button
                      onClick={() => setZoomLevel((z) => Math.min(150, z + 15))}
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-900 text-slate-950 shadow-neo-sm"
                    >
                      <ZoomIn className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                  </div>
                </div>

                {/* Document View Canvas Area with Scale & Exact Inches Header */}
                <div className="mt-3 px-2 flex items-center justify-between text-[11px] font-bold text-slate-700 font-mono">
                  <span>Scale: <strong className="text-slate-950">{effectiveDisplayScale}%</strong></span>
                  <span className="text-slate-950 font-black">{paperDimensionsInches}</span>
                </div>

                <div className="flex-1 my-2 flex items-center justify-center p-3 sm:p-4 bg-slate-100 rounded-2xl overflow-hidden relative min-h-[380px] max-h-[460px] border-2 border-slate-900 shadow-inner">
                  <div
                    className={`bg-white rounded-xl shadow-neo-lg border-2 border-slate-900 transition-all duration-200 flex flex-col justify-between relative overflow-hidden ${
                      colorMode === 'BW' ? 'grayscale contrast-125' : ''
                    } ${!activePage?.selected ? 'opacity-50 ring-2 ring-amber-400' : ''}`}
                    style={{
                      width: effectiveOrientation === 'LANDSCAPE' ? '94%' : '75%',
                      maxWidth: effectiveOrientation === 'LANDSCAPE' ? '460px' : '320px',
                      height: effectiveOrientation === 'LANDSCAPE' ? '265px' : '380px',
                      transform: `scale(${(zoomLevel / 100) * (effectiveDisplayScale / 100)}) rotate(${activePage?.rotation || 0}deg)`,
                      transformOrigin: 'center center',
                    }}
                  >
                    {/* Header bar on sheet */}
                    <div className="flex items-center justify-between px-3 py-1.5 bg-slate-100 border-b-2 border-slate-900 text-[10px] text-slate-700 font-mono shrink-0">
                      <span className="truncate max-w-[140px] font-bold text-slate-950">{processedDoc?.originalName || file?.name || 'Document'}</span>
                      <span className="font-bold text-slate-600">Page {activePageIndex + 1} of {pagesList.length}</span>
                    </div>

                    {/* Actual Real Document Content */}
                    <div className="flex-1 w-full h-full relative overflow-hidden flex items-center justify-center bg-white p-1">
                      {isImage && previewUrl && !activePage?.isBlank ? (
                        <img
                          src={previewUrl}
                          alt={`Page ${activePageIndex + 1}`}
                          className="max-w-full max-h-full object-contain select-none"
                        />
                      ) : isPdf && previewUrl && !activePage?.isBlank ? (
                        <iframe
                          src={`${previewUrl}#page=${activePage?.originalPageNumber || (activePageIndex + 1)}&view=Fit&toolbar=0&navpanes=0`}
                          title={`Page ${activePageIndex + 1} Preview`}
                          className="w-full h-full border-0 rounded bg-white"
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center text-center p-4 text-slate-500">
                          <FileText className="w-12 h-12 text-slate-950 mb-2 stroke-[2.2]" />
                          <span className="text-xs font-black text-slate-950">{processedDoc?.originalName || file?.name || 'Document Page'}</span>
                          <span className="text-[10px] text-slate-600 font-semibold mt-1">Page {activePageIndex + 1} • {paperSize} {colorMode}</span>
                        </div>
                      )}
                    </div>

                    {/* Footer bar on sheet */}
                    <div className="px-3 py-1 bg-slate-100 border-t-2 border-slate-900 flex items-center justify-between text-[9px] text-slate-700 font-mono shrink-0">
                      <span>{paperSize} • {effectiveOrientation === 'LANDSCAPE' ? 'Landscape' : 'Portrait'} • {colorMode === 'COLOR' ? 'Color' : 'B&W'} • {printSide === 'DOUBLE' ? 'Duplex' : 'Single'}</span>
                      <span className="text-slate-950 font-black">PRINTX Real Preview</span>
                    </div>
                  </div>
                </div>

                {/* Bottom Pager & Quick Orientation Controls */}
                <div className="flex items-center justify-between gap-2 pt-2 flex-wrap">
                  <button
                    disabled={activePageIndex === 0}
                    onClick={() => setActivePageIndex((p) => Math.max(0, p - 1))}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border-2 border-slate-900 text-slate-950 text-xs font-black shadow-neo-sm disabled:opacity-40 transition-all cursor-pointer"
                  >
                    ← Prev
                  </button>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setOrientation('PORTRAIT')}
                      className={`px-2.5 py-1.5 rounded-xl border-2 border-slate-900 text-[11px] font-black flex items-center gap-1.5 transition-all cursor-pointer shadow-neo-sm ${
                        effectiveOrientation === 'PORTRAIT'
                          ? 'bg-slate-950 text-white'
                          : 'bg-white text-slate-950 hover:bg-slate-100'
                      }`}
                    >
                      <span className="w-2.5 h-3.5 rounded-[2px] border-2 border-current inline-block" />
                      <span>Portrait</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setOrientation('LANDSCAPE')}
                      className={`px-2.5 py-1.5 rounded-xl border-2 border-slate-900 text-[11px] font-black flex items-center gap-1.5 transition-all cursor-pointer shadow-neo-sm ${
                        effectiveOrientation === 'LANDSCAPE'
                          ? 'bg-slate-950 text-white'
                          : 'bg-white text-slate-950 hover:bg-slate-100'
                      }`}
                    >
                      <span className="w-3.5 h-2.5 rounded-[2px] border-2 border-current inline-block" />
                      <span>Landscape</span>
                    </button>

                    <button
                      onClick={() => handleRotatePage(activePageIndex)}
                      className="px-2.5 py-1.5 rounded-xl bg-blue-100 hover:bg-blue-200 border-2 border-slate-900 text-slate-950 text-[11px] font-black flex items-center gap-1 shadow-neo-sm transition-all cursor-pointer"
                      title="Rotate 90°"
                    >
                      <RotateCw className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                  </div>

                  <button
                    disabled={activePageIndex >= pagesList.length - 1}
                    onClick={() => setActivePageIndex((p) => Math.min(pagesList.length - 1, p + 1))}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border-2 border-slate-900 text-slate-950 text-xs font-black shadow-neo-sm disabled:opacity-40 transition-all cursor-pointer"
                  >
                    Next →
                  </button>
                </div>
              </div>

              {/* RIGHT: Complete Print Settings Panel (4 Cols) */}
              <div className="lg:col-span-4 bg-white p-5 rounded-3xl border-2 border-slate-900 shadow-neo space-y-4">
                <div className="pb-3 border-b-2 border-slate-900 flex items-center justify-between">
                  <h3 className="font-black text-slate-950 text-sm font-outfit flex items-center gap-1.5">
                    <Sliders className="w-4 h-4 text-slate-950 stroke-[2.2]" />
                    <span>Print Specifications</span>
                  </h3>
                  <span className="text-[10px] text-slate-950 font-black px-2.5 py-0.5 rounded-full bg-emerald-200 border-2 border-slate-900 shadow-neo-sm">
                    Live Engine
                  </span>
                </div>

                {/* 1. Color Composition & Print Sides */}
                <div className="p-3.5 rounded-2xl bg-slate-50 border-2 border-slate-900 shadow-neo-sm space-y-3">
                  <div className="text-[11px] font-black text-slate-950 uppercase tracking-wider flex items-center gap-1.5">
                    <Palette className="w-3.5 h-3.5 text-slate-950 stroke-[2.2]" />
                    <span>1. Color & Print Sides</span>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black text-slate-900 mb-1.5">Color Mode</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setColorMode('BW')}
                        className={`p-2.5 rounded-xl border-2 text-left transition-all ${
                          colorMode === 'BW'
                            ? 'border-slate-900 bg-slate-950 text-white shadow-neo font-bold'
                            : 'border-slate-900 bg-white text-slate-950 hover:bg-slate-50 shadow-neo-sm'
                        }`}
                      >
                        <div className="text-xs font-black">Black & White</div>
                        <div className={`text-[10px] font-medium ${colorMode === 'BW' ? 'text-slate-300' : 'text-slate-500'}`}>Sharp Monochrome</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setColorMode('COLOR')}
                        className={`p-2.5 rounded-xl border-2 text-left transition-all ${
                          colorMode === 'COLOR'
                            ? 'border-slate-900 bg-blue-600 text-white shadow-neo font-bold'
                            : 'border-slate-900 bg-white text-slate-950 hover:bg-slate-50 shadow-neo-sm'
                        }`}
                      >
                        <div className="text-xs font-black">Full Color</div>
                        <div className={`text-[10px] font-medium ${colorMode === 'COLOR' ? 'text-blue-100' : 'text-brand-600'}`}>Rich Vibrant Ink</div>
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black text-slate-900 mb-1.5">Sides & Duplex</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setPrintSide('SINGLE')}
                        className={`p-2.5 rounded-xl border-2 text-left transition-all ${
                          printSide === 'SINGLE'
                            ? 'border-slate-900 bg-slate-950 text-white shadow-neo font-bold'
                            : 'border-slate-900 bg-white text-slate-950 hover:bg-slate-50 shadow-neo-sm'
                        }`}
                      >
                        <div className="text-xs font-black">Single Sided</div>
                        <div className={`text-[10px] font-medium ${printSide === 'SINGLE' ? 'text-slate-300' : 'text-slate-500'}`}>1 Side / Sheet</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPrintSide('DOUBLE')}
                        className={`p-2.5 rounded-xl border-2 text-left transition-all ${
                          printSide === 'DOUBLE'
                            ? 'border-slate-900 bg-emerald-600 text-white shadow-neo font-bold'
                            : 'border-slate-900 bg-white text-slate-950 hover:bg-slate-50 shadow-neo-sm'
                        }`}
                      >
                        <div className="text-xs font-black">Double Sided</div>
                        <div className={`text-[10px] font-semibold ${printSide === 'DOUBLE' ? 'text-emerald-100' : 'text-emerald-700'}`}>Save 50% Paper</div>
                      </button>
                    </div>
                  </div>
                </div>

                {/* 2. Pages to Print (Adobe Acrobat-Grade Accurate Range Selector) */}
                <div className="p-3.5 rounded-2xl bg-slate-50 border-2 border-slate-900 shadow-neo-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-[11px] font-black text-slate-950 uppercase tracking-wider flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-slate-950 stroke-[2.2]" />
                      <span>2. Pages to Print &amp; Copies</span>
                    </div>
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-emerald-200 border border-slate-900 text-slate-950">
                      {selectedPageNumbers.length} / {pagesList.length} selected
                    </span>
                  </div>

                  {/* Copies Row */}
                  <div>
                    <label className="block text-[11px] font-black text-slate-900 mb-1">Copies</label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCopies((c) => Math.max(1, c - 1))}
                        className="w-9 h-9 rounded-xl bg-white border-2 border-slate-900 hover:bg-slate-100 text-slate-950 font-black flex items-center justify-center transition-all shadow-neo-sm cursor-pointer"
                      >
                        <Minus className="w-4 h-4 stroke-[2.5]" />
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={999}
                        value={copies}
                        onChange={(e) => setCopies(Math.max(1, Math.min(999, Number(e.target.value) || 1)))}
                        className="w-16 text-center py-1.5 bg-white border-2 border-slate-900 rounded-xl font-black text-xs text-slate-950 shadow-neo-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setCopies((c) => Math.min(999, c + 1))}
                        className="w-9 h-9 rounded-xl bg-white border-2 border-slate-900 hover:bg-slate-100 text-slate-950 font-black flex items-center justify-center transition-all shadow-neo-sm cursor-pointer"
                      >
                        <Plus className="w-4 h-4 stroke-[2.5]" />
                      </button>

                      <div className="flex items-center gap-1 ml-auto">
                        {[1, 2, 5, 10].map((num) => (
                          <button
                            key={num}
                            type="button"
                            onClick={() => setCopies(num)}
                            className={`px-2 py-1 rounded-lg text-[10px] font-black transition-all border-2 border-slate-900 ${
                              copies === num ? 'bg-slate-950 text-white shadow-neo-sm' : 'bg-white text-slate-950 hover:bg-slate-100 shadow-neo-sm'
                            }`}
                          >
                            {num}x
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Pages to Print Radio Group: All | Current | Pages [1 - N] */}
                  <div className="p-3 rounded-xl bg-white border-2 border-slate-900 shadow-neo-sm space-y-2.5">
                    <div className="flex items-center flex-wrap gap-3 text-xs font-black text-slate-950">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="pagesToPrint"
                          checked={pageRangeMode === 'ALL'}
                          onChange={() => setPageRangeMode('ALL')}
                          className="w-4 h-4 accent-slate-950 cursor-pointer"
                        />
                        <span>All</span>
                      </label>

                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="pagesToPrint"
                          checked={pageRangeMode === 'CURRENT'}
                          onChange={() => {
                            setPageRangeMode('CURRENT');
                            setPageSubset('ALL');
                          }}
                          className="w-4 h-4 accent-slate-950 cursor-pointer"
                        />
                        <span>Current (P.{activePageIndex + 1})</span>
                      </label>

                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="pagesToPrint"
                          checked={pageRangeMode === 'CUSTOM'}
                          onChange={() => {
                            setPageRangeMode('CUSTOM');
                            if (!customRangeString.trim()) {
                              setCustomRangeString(`1-${pagesList.length}`);
                            }
                          }}
                          className="w-4 h-4 accent-slate-950 cursor-pointer"
                        />
                        <span>Pages</span>
                      </label>

                      <input
                        type="text"
                        placeholder={`1-${pagesList.length} (e.g. 1-3, 5)`}
                        value={pageRangeMode === 'CUSTOM' ? customRangeString : pageRangeMode === 'CURRENT' ? `${activePageIndex + 1}` : `1-${pagesList.length}`}
                        onFocus={() => {
                          if (pageRangeMode !== 'CUSTOM') {
                            setPageRangeMode('CUSTOM');
                            if (!customRangeString.trim()) {
                              setCustomRangeString(`1-${pagesList.length}`);
                            }
                          }
                        }}
                        onChange={(e) => {
                          setPageRangeMode('CUSTOM');
                          setCustomRangeString(e.target.value);
                        }}
                        className="flex-1 min-w-[110px] px-2.5 py-1 text-xs bg-slate-50 border-2 border-slate-900 rounded-lg text-slate-950 font-mono font-black focus:bg-white focus:outline-none"
                      />
                    </div>

                    {selectedPageNumbers.length === 0 && (
                      <div className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-300 px-2.5 py-1 rounded-lg">
                        Enter a valid page number or range between 1 and {pagesList.length} (e.g. 1-2 or 1,3).
                      </div>
                    )}

                    {/* Expandable More Options (Subset: Odd/Even/All + Reverse) */}
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowMorePageOptions((s) => !s)}
                        className="text-[11px] font-black text-brand-700 hover:text-brand-900 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {showMorePageOptions ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        <span>More Options (Odd / Even / Reverse)</span>
                      </button>

                      {showMorePageOptions && (
                        <div className="mt-2 pt-2 border-t border-slate-200 space-y-2">
                          <div className="grid grid-cols-3 gap-1.5">
                            {[
                              { id: 'ALL', label: 'All in Range' },
                              { id: 'ODD', label: 'Odd Only' },
                              { id: 'EVEN', label: 'Even Only' },
                            ].map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                disabled={pageRangeMode === 'CURRENT'}
                                onClick={() => setPageSubset(opt.id as any)}
                                className={`py-1.5 px-2 rounded-lg text-[10px] font-black border-2 border-slate-900 transition-all cursor-pointer disabled:opacity-40 ${
                                  pageSubset === opt.id
                                    ? 'bg-slate-950 text-white'
                                    : 'bg-slate-50 text-slate-950 hover:bg-slate-100'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>

                          <label className="inline-flex items-center gap-2 text-[11px] font-bold text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={reversePages}
                              onChange={(e) => setReversePages(e.target.checked)}
                              className="w-3.5 h-3.5 accent-slate-950 cursor-pointer"
                            />
                            <span>Reverse pages order</span>
                          </label>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 3. Page Sizing & Handling + Orientation (Acrobat Style) */}
                <div className="p-3.5 rounded-2xl bg-slate-50 border-2 border-slate-900 shadow-neo-sm space-y-3">
                  <div className="text-[11px] font-black text-slate-950 uppercase tracking-wider flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-slate-950 stroke-[2.2]" />
                    <span>3. Page Sizing, Orientation &amp; Paper</span>
                  </div>

                  {/* Size | Multiple Handling Switcher */}
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white border-2 border-slate-900 shadow-neo-sm">
                    <button
                      type="button"
                      onClick={() => {
                        setHandlingMode('SIZE');
                        setPagesPerSheet(1);
                      }}
                      className={`py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                        handlingMode === 'SIZE' ? 'bg-slate-950 text-white' : 'text-slate-950 hover:bg-slate-100'
                      }`}
                    >
                      Size
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHandlingMode('MULTIPLE');
                        if (pagesPerSheet === 1) setPagesPerSheet(2);
                      }}
                      className={`py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                        handlingMode === 'MULTIPLE' ? 'bg-slate-950 text-white' : 'text-slate-950 hover:bg-slate-100'
                      }`}
                    >
                      Multiple (N-Up)
                    </button>
                  </div>

                  {handlingMode === 'SIZE' ? (
                    <div className="p-3 rounded-xl bg-white border-2 border-slate-900 shadow-neo-sm space-y-2 text-xs font-bold text-slate-900">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="sizingMode"
                            checked={scaling === 'FIT'}
                            onChange={() => setScaling('FIT')}
                            className="w-4 h-4 accent-slate-950 cursor-pointer"
                          />
                          <span>Fit</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="sizingMode"
                            checked={scaling === 'ACTUAL'}
                            onChange={() => setScaling('ACTUAL')}
                            className="w-4 h-4 accent-slate-950 cursor-pointer"
                          />
                          <span>Actual size</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="sizingMode"
                            checked={scaling === 'SHRINK'}
                            onChange={() => setScaling('SHRINK')}
                            className="w-4 h-4 accent-slate-950 cursor-pointer"
                          />
                          <span>Shrink oversized</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="sizingMode"
                            checked={scaling === 'CUSTOM'}
                            onChange={() => setScaling('CUSTOM')}
                            className="w-4 h-4 accent-slate-950 cursor-pointer"
                          />
                          <span>Custom Scale</span>
                        </label>
                      </div>

                      {scaling === 'CUSTOM' && (
                        <div className="flex items-center gap-2 pt-1">
                          <span className="text-[11px] font-black text-slate-700">Scale %:</span>
                          <input
                            type="number"
                            min={25}
                            max={200}
                            value={customScalePercent}
                            onChange={(e) => setCustomScalePercent(Math.max(25, Math.min(200, Number(e.target.value) || 100)))}
                            className="w-20 px-2.5 py-1 bg-slate-50 border-2 border-slate-900 rounded-lg text-xs font-black text-center"
                          />
                          <span className="text-[11px] font-bold text-slate-600">%</span>
                        </div>
                      )}

                      <label className="flex items-center gap-2 pt-1.5 border-t border-slate-200 text-[11px] font-bold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={chooseSourceByPdfSize}
                          onChange={(e) => setChooseSourceByPdfSize(e.target.checked)}
                          className="w-3.5 h-3.5 accent-slate-950 cursor-pointer"
                        />
                        <span>Choose paper source by PDF page size</span>
                      </label>
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-white border-2 border-slate-900 shadow-neo-sm space-y-2">
                      <label className="block text-[11px] font-black text-slate-900">Pages Per Sheet</label>
                      <select
                        value={pagesPerSheet}
                        onChange={(e) => setPagesPerSheet(Number(e.target.value) as any)}
                        className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 border-2 border-slate-900 text-xs font-bold text-slate-950"
                      >
                        <option value={1}>1 Page / Sheet</option>
                        <option value={2}>2 Pages (Side-by-side)</option>
                        <option value={4}>4 Pages (Compact)</option>
                        <option value={6}>6 Pages / Sheet</option>
                        <option value={9}>9 Pages / Sheet</option>
                      </select>
                    </div>
                  )}

                  {/* Orientation Selector: Auto | Portrait | Landscape */}
                  <div>
                    <label className="block text-[11px] font-black text-slate-900 mb-1.5">Orientation</label>
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setOrientation('AUTO')}
                        className={`p-2 rounded-xl border-2 text-center transition-all flex flex-col items-center justify-center gap-1 cursor-pointer ${
                          orientation === 'AUTO'
                            ? 'border-slate-900 bg-amber-300 text-slate-950 shadow-neo font-black'
                            : 'border-slate-900 bg-white text-slate-950 hover:bg-slate-100 shadow-neo-sm font-bold'
                        }`}
                      >
                        <Maximize2 className="w-4 h-4 stroke-[2.2]" />
                        <span className="text-[11px] leading-none">Auto</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setOrientation('PORTRAIT')}
                        className={`p-2 rounded-xl border-2 text-center transition-all flex flex-col items-center justify-center gap-1 cursor-pointer ${
                          orientation === 'PORTRAIT'
                            ? 'border-slate-900 bg-slate-950 text-white shadow-neo font-black'
                            : 'border-slate-900 bg-white text-slate-950 hover:bg-slate-100 shadow-neo-sm font-bold'
                        }`}
                      >
                        <span className="w-3.5 h-5 rounded-[3px] border-2 border-current inline-block" />
                        <span className="text-[11px] leading-none">Portrait</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setOrientation('LANDSCAPE')}
                        className={`p-2 rounded-xl border-2 text-center transition-all flex flex-col items-center justify-center gap-1 cursor-pointer ${
                          orientation === 'LANDSCAPE'
                            ? 'border-slate-900 bg-brand-600 text-white shadow-neo font-black'
                            : 'border-slate-900 bg-white text-slate-950 hover:bg-slate-100 shadow-neo-sm font-bold'
                        }`}
                      >
                        <span className="w-5 h-3.5 rounded-[3px] border-2 border-current inline-block my-[3px]" />
                        <span className="text-[11px] leading-none">Landscape</span>
                      </button>
                    </div>
                  </div>

                  {/* Paper Size & Quality GSM */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-black text-slate-900 mb-1">Paper Size</label>
                      <select
                        value={paperSize}
                        onChange={(e) => setPaperSize(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl bg-white border-2 border-slate-900 text-xs font-bold text-slate-950 shadow-neo-sm"
                      >
                        <option value="A4">A4 (210 × 297 mm)</option>
                        <option value="A3">A3 (297 × 420 mm)</option>
                        <option value="A5">A5 (148 × 210 mm)</option>
                        <option value="LEGAL">Legal (8.5 × 14 in)</option>
                        <option value="LETTER">Letter (8.5 × 11 in)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-black text-slate-900 mb-1">Quality GSM</label>
                      <select
                        value={paperGsm}
                        onChange={(e) => setPaperGsm(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl bg-white border-2 border-slate-900 text-xs font-bold text-slate-950 shadow-neo-sm"
                      >
                        <option value="75">75 GSM Standard</option>
                        <option value="80">80 GSM Bond (+₹1)</option>
                        <option value="100">100 GSM Bond (+₹2)</option>
                        <option value="glossy">Glossy Photo (+₹10)</option>
                        <option value="matte">Matte Paper (+₹8)</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* 4. Print Note (Optional) */}
                <div className="p-3.5 rounded-2xl bg-slate-50 border-2 border-slate-900 shadow-neo-sm space-y-2">
                  <div className="text-[11px] font-black text-slate-950 uppercase tracking-wider flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-slate-950 stroke-[2.2]" />
                    <span>4. Print Note (Optional)</span>
                  </div>

                  <div>
                    <input
                      type="text"
                      placeholder="Optional note for counter (e.g. print urgently)..."
                      value={customNotes}
                      onChange={(e) => setCustomNotes(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border-2 border-slate-900 rounded-xl text-slate-950 font-medium placeholder-slate-400 shadow-neo-sm"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* BOTTOM: Smart Price Calculation Summary Bar */}
            <div className="p-5 rounded-3xl bg-white border-2 border-slate-900 shadow-neo-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-[11px] font-black text-slate-900 uppercase tracking-wider">
                  REAL-TIME SMART PRICE ENGINE
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl sm:text-3xl font-black text-slate-950 font-outfit">
                    ₹{priceCalculation.grandTotal.toFixed(2)}
                  </span>
                  <span className="text-xs text-slate-600 font-bold">
                    ({priceCalculation.totalSheets} sheets • {copies} {copies === 1 ? 'copy' : 'copies'})
                  </span>
                  {priceCalculation.discount > 0 && (
                    <span className="text-[11px] font-black text-slate-950 bg-emerald-200 px-2.5 py-0.5 rounded-full border-2 border-slate-900 shadow-neo-sm">
                      Saved ₹{priceCalculation.discount.toFixed(2)} ({priceCalculation.discountPercent}% bulk off)
                    </span>
                  )}
                </div>

                <div className="text-[10px] text-slate-700 font-bold flex items-center gap-2 flex-wrap">
                  <span>Print: ₹{priceCalculation.printingCost}</span>
                  {priceCalculation.paperCost > 0 && <span>• Paper: ₹{priceCalculation.paperCost}</span>}
                  <span>• GST Included</span>
                </div>
              </div>

              <button
                onClick={handleProceedToPayment}
                disabled={creatingOrder || priceCalculation.selectedPagesCount === 0}
                className="px-6 py-3.5 rounded-2xl bg-brand-600 hover:bg-brand-500 border-2 border-slate-900 text-white font-black text-sm shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
              >
                {creatingOrder ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin stroke-[2.5]" />
                    <span>Creating Order...</span>
                  </>
                ) : (
                  <>
                    <span>Proceed to Instant UPI Payment</span>
                    <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* ================= STEP 3: UPI PAYMENT & LIVE TRACKING ================= */}
        {currentStep === 3 && order && (
          <div className="max-w-md mx-auto w-full py-6 space-y-5">
            {/* Main Payment Container Card with Crisp 3px Black Border */}
            <div className={`p-6 rounded-3xl bg-white border-3 border-slate-900 text-center space-y-4 shadow-neo-lg transition-all duration-300 ${
              paymentStatus === 'declined'
                ? 'bg-rose-50 animate-shake'
                : paymentStatus === 'success' || isPaid
                ? 'bg-emerald-50'
                : 'bg-white'
            }`}>
              {/* Header Status Bar */}
              <div className="flex items-center justify-between pb-3 border-b-2 border-slate-900 text-xs">
                <span className="font-mono font-black text-slate-950">{order.orderNumber}</span>
                <span
                  className={`px-3 py-1 rounded-full text-[10px] font-black border-2 border-slate-900 shadow-neo-sm ${
                    paymentStatus === 'success' || isPaid
                      ? 'bg-emerald-300 text-slate-950'
                      : paymentStatus === 'declined'
                      ? 'bg-rose-300 text-slate-950'
                      : 'bg-amber-300 text-slate-950'
                  }`}
                >
                  {paymentStatus === 'success' || isPaid
                    ? 'PAYMENT VERIFIED'
                    : paymentStatus === 'declined'
                    ? 'PAYMENT DECLINED'
                    : 'AWAITING UPI'}
                </span>
              </div>

              {/* Amount Display */}
              <div>
                <span className="text-xs text-slate-600 font-bold block uppercase tracking-wider">Total Amount</span>
                <div className="text-3xl font-black text-slate-950 font-outfit mt-1">
                  ₹{(order.total || priceCalculation.grandTotal).toFixed(2)}
                </div>
              </div>

              {/* ----------------- STATE 1: PAYMENT SUCCESSFUL ANIMATION ----------------- */}
              {paymentStatus === 'success' || isPaid ? (
                <div className="space-y-5 py-3 animate-in fade-in zoom-in-95 duration-300">
                  {/* Glowing Animated Success Badge */}
                  <div className="relative mx-auto w-24 h-24 flex items-center justify-center">
                    <div className="absolute inset-0 rounded-full bg-emerald-400/30 animate-ping" />
                    <div className="relative w-20 h-20 rounded-2xl bg-emerald-400 border-2 border-slate-900 text-slate-950 flex items-center justify-center shadow-neo">
                      <CheckCircle2 className="w-10 h-10 stroke-[2.5]" />
                    </div>
                  </div>

                  <div>
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-200 text-slate-950 text-xs font-black border-2 border-slate-900 shadow-neo-sm mb-1.5">
                      <PartyPopper className="w-3.5 h-3.5 text-slate-950 stroke-[2.2]" />
                      <span>Payment Verified Successfully!</span>
                    </div>
                    <h2 className="text-xl font-black text-slate-950 font-outfit">
                      ₹{(order.total || priceCalculation.grandTotal).toFixed(2)} Received
                    </h2>
                    <p className="text-xs text-slate-700 font-medium mt-1 max-w-xs mx-auto">
                      {!isPrintingStarted
                        ? 'Payment has been verified. Tap the button below to start printing your pages on the Xerox machine!'
                        : 'Order sent to shop printer. Pages are being spooled and printed right now!'}
                    </p>
                  </div>

                  {/* Payment Receipt Box */}
                  <div className="p-3.5 rounded-2xl bg-white border-2 border-slate-900 shadow-neo-sm text-left text-xs space-y-1.5 text-slate-800">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 font-bold">Shop Station:</span>
                      <span className="font-black text-slate-950">{shop?.name || 'PRINTX SHOP'}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 font-bold">Order Number:</span>
                      <span className="font-mono font-black text-slate-950">{order.orderNumber}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 font-bold">Print Format:</span>
                      <span className="font-black text-slate-950">
                        {paperSize} • {colorMode === 'COLOR' ? 'Full Color' : 'B&W'} • {effectiveOrientation === 'LANDSCAPE' ? 'Landscape' : 'Portrait'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 font-bold">Pages to Print:</span>
                      <span className="font-mono font-black text-slate-950">
                        {canonicalPageRange === 'all' ? `All (1-${pagesList.length})` : canonicalPageRange} ({selectedPageNumbers.length} pgs × {copies})
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 font-bold">Payment Status:</span>
                      <span className="font-black text-emerald-700">PAID & VERIFIED (UPI)</span>
                    </div>
                  </div>

                  {/* If Print NOT yet started -> Show Confirm & Print Out Button */}
                  {!isPrintingStarted ? (
                    <div className="pt-2 space-y-2">
                      <button
                        type="button"
                        onClick={() => setIsPrintingStarted(true)}
                        className="w-full py-4 rounded-2xl bg-emerald-400 hover:bg-emerald-300 border-2 border-slate-900 text-slate-950 font-black text-sm shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 flex items-center justify-center gap-2.5 transition-all cursor-pointer"
                      >
                        <Printer className="w-5 h-5 stroke-[2.2]" />
                        <span>Confirm & Print Out Now</span>
                      </button>
                      <span className="text-[11px] text-slate-600 font-medium block">
                        Clicking this will instantly release the job to the printer
                      </span>
                    </div>
                  ) : (
                    /* If Print Started -> Show Hardware Spooling Status & Done */
                    <div className="space-y-4 pt-1">
                      <div className="p-4 rounded-2xl bg-slate-950 border-2 border-slate-900 text-white text-left space-y-3 shadow-neo">
                        <div className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2 font-black text-emerald-400">
                            <Printer className="w-4 h-4 stroke-[2.2] animate-pulse" />
                            <span>Hardware Spooling: Active</span>
                          </div>
                          <span className="text-[11px] font-mono font-bold text-slate-300">Printing Now</span>
                        </div>

                        {/* Progress Bar Animation */}
                        <div className="w-full h-2.5 rounded-full bg-slate-800 border border-slate-700 overflow-hidden relative">
                          <div className="h-full bg-emerald-400 rounded-full animate-shimmer-bar" />
                        </div>

                        <div className="space-y-1.5 text-[11px] text-slate-300 pt-1 border-t border-slate-800 font-medium">
                          <div className="flex items-center justify-between">
                            <span>Job ID:</span>
                            <span className="font-mono text-emerald-300 font-bold">PJ-{order.orderNumber.slice(-8)}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span>Sheets:</span>
                            <span className="text-white font-bold">{priceCalculation.totalSheets} sheets ({copies} copies)</span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => router.push(`/shop/${slug}`)}
                        className="w-full py-3.5 rounded-2xl bg-brand-600 hover:bg-brand-500 border-2 border-slate-900 text-white text-xs font-black shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer"
                      >
                        Done / Print Another Document
                      </button>
                    </div>
                  )}
                </div>
              ) : paymentStatus === 'declined' ? (
                /* ----------------- STATE 2: PAYMENT DECLINED ANIMATION ----------------- */
                <div className="space-y-5 py-3 animate-in fade-in zoom-in-95 duration-300">
                  {/* Glowing Animated Declined Badge with Shake */}
                  <div className="relative mx-auto w-24 h-24 flex items-center justify-center">
                    <div className="absolute inset-0 rounded-full bg-rose-400/30 animate-ping" />
                    <div className="relative w-20 h-20 rounded-2xl bg-rose-400 border-2 border-slate-900 text-slate-950 flex items-center justify-center shadow-neo animate-shake">
                      <XCircle className="w-10 h-10 stroke-[2.5]" />
                    </div>
                  </div>

                  <div>
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-200 text-slate-950 text-xs font-black border-2 border-slate-900 shadow-neo-sm mb-1.5">
                      <AlertOctagon className="w-3.5 h-3.5 text-rose-700 stroke-[2.2]" />
                      <span>Payment Declined / Incomplete</span>
                    </div>
                    <h2 className="text-xl font-black text-slate-950 font-outfit">
                      Payment Not Received
                    </h2>
                    <p className="text-xs text-slate-700 font-medium mt-1 max-w-xs mx-auto">
                      {declineReason}
                    </p>
                  </div>

                  {/* Safety & Bank Refund Note */}
                  <div className="p-3.5 rounded-2xl bg-white border-2 border-slate-900 shadow-neo-sm text-left text-xs space-y-1 text-slate-800">
                    <div className="flex items-center gap-1.5 font-black text-rose-800">
                      <ShieldCheck className="w-4 h-4 text-rose-700 stroke-[2.2]" />
                      <span>How to Pay Without Security Decline</span>
                    </div>
                    <p className="text-[11px] text-slate-700 leading-relaxed font-medium">
                      {declineReason}
                    </p>
                    <p className="text-[10px] text-slate-600 pt-0.5 font-medium">
                      💡 Use <strong>Download QR (Scan from Gallery)</strong> or <strong>Copy UPI ID</strong> inside PhonePe / GPay / Paytm.
                    </p>
                  </div>

                  {/* Action Buttons for Declined State */}
                  <div className="space-y-2.5 pt-1">
                    <button
                      type="button"
                      onClick={handleRetryPayment}
                      className="w-full py-3.5 rounded-2xl bg-amber-300 hover:bg-amber-400 border-2 border-slate-900 text-slate-950 text-xs font-black shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <QrCode className="w-4 h-4 stroke-[2.2]" />
                      <span>Show QR Code &amp; Copy UPI ID</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleSimulatePayment}
                      disabled={simulatingPayment || paymentLockSecondsLeft > 0}
                      className="w-full py-2.5 text-[11px] font-bold text-slate-700 hover:text-slate-950 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {paymentLockSecondsLeft > 0
                        ? `Verification unlocks in ${paymentLockSecondsLeft}s...`
                        : simulatingPayment
                        ? 'Re-checking Bank...'
                        : 'Already debited? Click here to re-verify payment'}
                    </button>
                  </div>
                </div>
              ) : (
                /* ----------------- STATE 3: QR DOWNLOAD + COPY UPI ID + 60s CONFIRMATION TIMER ----------------- */
                (() => {
                  const payeeUpi = shop?.upiId || '9002761536@axl';
                  const payAmountStr = (order.total || priceCalculation.grandTotal).toFixed(2);
                  const upiQrSrc =
                    order.upi?.qrCodeUrl ||
                    `https://api.qrserver.com/v1/create-qr-code/?size=350x350&data=${encodeURIComponent(
                      `upi://pay?pa=${payeeUpi}&pn=${encodeURIComponent(
                        shop?.name || 'PRINTX SHOP'
                      )}&am=${payAmountStr}&cu=INR&tn=${order.orderNumber}`
                    )}`;
                  const timerElapsedPct = Math.min(100, Math.round(((60 - paymentLockSecondsLeft) / 60) * 100));

                  return (
                    <div className="space-y-4">
                      {/* Dynamic UPI QR Code Card */}
                      <div className="p-4 bg-white border-2 border-slate-900 rounded-2xl shadow-neo-sm inline-block">
                        <img
                          src={upiQrSrc}
                          alt="UPI Payment QR"
                          className="w-44 h-44 object-contain mx-auto"
                        />
                        <div className="pt-2 flex flex-col items-center gap-2">
                          <div className="text-[10px] text-slate-600 font-black uppercase tracking-wider">
                            Scan QR or Upload from Gallery
                          </div>
                          <div className="flex items-center justify-center gap-1.5 flex-wrap">
                            <span className="inline-flex items-center gap-1 text-[10px] font-black text-slate-950 bg-purple-100 px-2 py-0.5 rounded-lg border-2 border-slate-900 shadow-neo-sm">
                              <PhonePeIcon className="w-3.5 h-3.5" />
                              <span>PhonePe</span>
                            </span>
                            <span className="inline-flex items-center gap-1 text-[10px] font-black text-slate-950 bg-blue-100 px-2 py-0.5 rounded-lg border-2 border-slate-900 shadow-neo-sm">
                              <GooglePayIcon className="w-3.5 h-3.5" />
                              <span>GPay</span>
                            </span>
                            <span className="inline-flex items-center gap-1 text-[10px] font-black text-slate-950 bg-sky-100 px-2 py-0.5 rounded-lg border-2 border-slate-900 shadow-neo-sm">
                              <PaytmIcon className="w-4 h-3.5" />
                              <span>Paytm</span>
                            </span>
                            <span className="inline-flex items-center gap-1 text-[10px] font-black text-slate-950 bg-emerald-100 px-2 py-0.5 rounded-lg border-2 border-slate-900 shadow-neo-sm">
                              <BhimUpiIcon className="w-3.5 h-3.5" />
                              <span>BHIM</span>
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Primary Error-Free Actions: Download QR + Copy UPI ID */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
                        <button
                          type="button"
                          onClick={() => handleDownloadQr(upiQrSrc, order.orderNumber, payAmountStr, payeeUpi)}
                          disabled={downloadingQr}
                          className={`py-3 px-3.5 rounded-2xl border-2 border-slate-900 text-xs font-black flex items-center justify-center gap-2 shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer ${
                            qrDownloaded
                              ? 'bg-emerald-300 text-slate-950'
                              : 'bg-brand-600 hover:bg-brand-500 text-white'
                          }`}
                        >
                          {qrDownloaded ? (
                            <>
                              <Check className="w-4 h-4 stroke-[2.5]" />
                              <span>QR Saved to Gallery!</span>
                            </>
                          ) : (
                            <>
                              <Download className="w-4 h-4 stroke-[2.4]" />
                              <span>{downloadingQr ? 'Saving QR...' : 'Download QR (Gallery)'}</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleCopyUpi(payeeUpi)}
                          className={`py-3 px-3.5 rounded-2xl border-2 border-slate-900 text-xs font-black flex items-center justify-center gap-2 shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer ${
                            copiedUpi
                              ? 'bg-emerald-300 text-slate-950'
                              : 'bg-amber-300 hover:bg-amber-400 text-slate-950'
                          }`}
                        >
                          {copiedUpi ? (
                            <>
                              <Check className="w-4 h-4 stroke-[2.5]" />
                              <span>UPI ID Copied!</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-4 h-4 stroke-[2.2]" />
                              <span>Copy UPI ID</span>
                            </>
                          )}
                        </button>
                      </div>

                      {/* Visible Shop UPI ID Box */}
                      <div className="p-3 rounded-2xl bg-slate-50 border-2 border-slate-900 shadow-neo-sm flex items-center justify-between gap-2 text-left">
                        <div className="min-w-0">
                          <span className="text-[10px] font-black text-slate-500 uppercase block">
                            Official Shop UPI ID (Pay ₹{payAmountStr})
                          </span>
                          <span className="font-mono font-black text-slate-950 text-xs truncate block mt-0.5">
                            {payeeUpi}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyUpi(payeeUpi)}
                          className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-950 font-black text-[11px] border-2 border-slate-900 shadow-neo-sm shrink-0 cursor-pointer"
                        >
                          {copiedUpi ? 'Copied ✓' : 'Copy'}
                        </button>
                      </div>

                      {/* Clean 3-Step Instructions */}
                      <div className="p-3.5 rounded-2xl bg-blue-50/70 border-2 border-slate-900 text-left text-[11px] text-slate-800 space-y-1 font-semibold shadow-neo-sm">
                        <div className="font-black text-slate-950 text-xs mb-1">How to Pay Safely (Zero Error):</div>
                        <div>1. Tap <strong>Download QR</strong> &amp; scan from Gallery in PhonePe / GPay / Paytm, <strong>OR</strong> tap <strong>Copy UPI ID</strong>.</div>
                        <div>2. Pay exact <strong>₹{payAmountStr}</strong> to <strong>{payeeUpi}</strong>.</div>
                        <div>3. Confirm button below unlocks after 1-minute bank verification timer.</div>
                      </div>

                      {/* 1-Minute (60s) Bank Verification Timer OR Confirm Payment Button */}
                      {paymentLockSecondsLeft > 0 ? (
                        <div className="p-4 rounded-2xl bg-slate-950 border-2 border-slate-900 text-white space-y-3 shadow-neo">
                          <div className="flex items-center justify-between text-xs">
                            <div className="flex items-center gap-2 font-black text-amber-300">
                              <Clock className="w-4 h-4 stroke-[2.2]" />
                              <span>Payment Verification Window</span>
                            </div>
                            <span className="px-2.5 py-0.5 rounded-lg bg-amber-300 text-slate-950 font-mono font-black text-xs">
                              00:{String(paymentLockSecondsLeft).padStart(2, '0')}
                            </span>
                          </div>

                          <div className="w-full h-2.5 rounded-full bg-slate-800 border border-slate-700 overflow-hidden">
                            <div
                              className="h-full bg-amber-300 rounded-full transition-all duration-300"
                              style={{ width: `${timerElapsedPct}%` }}
                            />
                          </div>

                          <p className="text-[11px] text-slate-300 font-medium leading-relaxed">
                            Complete your ₹{payAmountStr} UPI transfer now. Confirm Payment button unlocks automatically in <strong>{paymentLockSecondsLeft} seconds</strong>.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2.5 pt-1 animate-in fade-in zoom-in-95 duration-200">
                          <button
                            type="button"
                            onClick={handleSimulatePayment}
                            disabled={simulatingPayment || isPaid}
                            className="w-full py-4 rounded-2xl bg-emerald-400 hover:bg-emerald-300 border-2 border-slate-900 text-slate-950 text-xs sm:text-sm font-black shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
                          >
                            {simulatingPayment ? (
                              <>
                                <RefreshCw className="w-4 h-4 animate-spin stroke-[2.5]" />
                                <span>Verifying Payment with Bank...</span>
                              </>
                            ) : (
                              <>
                                <ShieldCheck className="w-5 h-5 stroke-[2.5]" />
                                <span>I Have Completed Payment — Confirm &amp; Print</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={handleSimulateDecline}
                            className="text-[11px] text-rose-700 hover:text-rose-900 font-bold underline cursor-pointer"
                          >
                            Payment Failed / Cancelled?
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
