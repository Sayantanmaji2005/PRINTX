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
  createRazorpayOrder,
  verifyRazorpayPayment,
  confirmCodOrder,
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
  const [pagesPerSheet, setPagesPerSheet] = useState<1 | 2 | 4 | 6 | 9 | 16>(1);
  const [nUpOrder, setNUpOrder] = useState<'H' | 'V'>('H');
  const [nUpPageBorder, setNUpPageBorder] = useState(true);
  const [nUpFillGrid, setNUpFillGrid] = useState(true);
  const [pageRangeMode, setPageRangeMode] = useState<'ALL' | 'CURRENT' | 'CUSTOM'>('ALL');
  const [pageSubset, setPageSubset] = useState<'ALL' | 'ODD' | 'EVEN'>('ALL');
  const [reversePages, setReversePages] = useState(false);
  const [showMorePageOptions, setShowMorePageOptions] = useState(false);
  const [customRangeString, setCustomRangeString] = useState('');
  const [handlingMode, setHandlingMode] = useState<'SIZE' | 'POSTER' | 'MULTIPLE' | 'BOOKLET'>('SIZE');
  const [posterTileCount, setPosterTileCount] = useState<2 | 4>(4);
  const [bookletSubset, setBookletSubset] = useState<'BOTH' | 'FRONT'>('BOTH');
  const [saveInkToner, setSaveInkToner] = useState(false);
  const [scaling, setScaling] = useState<'FIT' | 'ACTUAL' | 'SHRINK' | 'CUSTOM'>('FIT');
  const [customScalePercent, setCustomScalePercent] = useState(100);
  const [chooseSourceByPdfSize, setChooseSourceByPdfSize] = useState(true);
  const [margins, setMargins] = useState<'NORMAL' | 'NARROW' | 'NONE'>('NORMAL');
  const [collation, setCollation] = useState(true);

  // Optional Print Instructions
  const [customNotes, setCustomNotes] = useState('');

  // Mobile Bottom Sheet toggle
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);

  // Step 3: Order & Payment (Razorpay Online + Cash on Counter COD)
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [order, setOrder] = useState<any>(null);
  const [processingMethod, setProcessingMethod] = useState<'RAZORPAY' | 'COD' | null>(null);
  const [isPaid, setIsPaid] = useState(false);
  const [isPrintingStarted, setIsPrintingStarted] = useState(false);
  const [paymentMethodUsed, setPaymentMethodUsed] = useState<'RAZORPAY' | 'COD' | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<'idle' | 'processing' | 'success' | 'declined'>('idle');
  const [declineReason, setDeclineReason] = useState<string>('Payment was cancelled or declined. Please try again.');

  const loadRazorpayScript = (): Promise<boolean> => {
    return new Promise((resolve) => {
      if (typeof window === 'undefined') {
        resolve(false);
        return;
      }
      if ((window as any).Razorpay) {
        resolve(true);
        return;
      }
      const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
      if (existing) {
        existing.addEventListener('load', () => resolve(true));
        existing.addEventListener('error', () => resolve(false));
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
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

  // Preload Razorpay Checkout script when user reaches Step 3
  useEffect(() => {
    if (currentStep === 3) {
      loadRazorpayScript();
    }
  }, [currentStep]);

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

    // Number of physical sheet-sides needed based on Sizing Mode, N-Up (2/4/6/9/16), Poster, Booklet & Duplex
    let effectivePages = selectedPagesCount;
    if (handlingMode === 'MULTIPLE' && pagesPerSheet > 1) {
      effectivePages =
        selectedPagesCount === 1 && nUpFillGrid
          ? 1
          : Math.max(1, Math.ceil(selectedPagesCount / pagesPerSheet));
    } else if (handlingMode === 'BOOKLET') {
      effectivePages = Math.ceil(Math.max(1, selectedPagesCount) / 4) * 2;
    } else if (handlingMode === 'POSTER') {
      effectivePages = selectedPagesCount * posterTileCount;
    }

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
      effectivePages,
      totalSheets,
      pricePerSheet,
      printingCost: Math.round(printingCost * 100) / 100,
      paperCost: Math.round(paperCost * 100) / 100,
      discount: Math.round(discountAmount * 100) / 100,
      discountPercent: discountPercent * 100,
      grandTotal,
    };
  }, [pagesList, handlingMode, pagesPerSheet, nUpFillGrid, posterTileCount, printSide, copies, colorMode, paperSize, paperGsm, shop]);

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
    setIsPrintingStarted(false);
    setPaymentMethodUsed(null);
    setProcessingMethod(null);
    setPaymentStatus('idle');
    setPagesList([]);
    setOrientation('AUTO');
    setPageRangeMode('ALL');
    setPageSubset('ALL');
    setReversePages(false);
    setCustomRangeString('');
    setScaling('FIT');
    setCustomScalePercent(100);
    setHandlingMode('SIZE');
    setPagesPerSheet(1);
    setNUpOrder('H');
    setNUpPageBorder(true);
    setNUpFillGrid(true);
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
      const rawUpperPaper = (paperSize || 'A4').toUpperCase();
      const safePaperSize = ['A4', 'A3', 'LETTER', 'LEGAL'].includes(rawUpperPaper)
        ? rawUpperPaper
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
        `Paper:${rawUpperPaper}`,
        `GSM:${paperGsm}`,
        `HMode:${handlingMode}`,
        `NUp:${handlingMode === 'BOOKLET' ? 2 : handlingMode === 'MULTIPLE' ? pagesPerSheet : 1}`,
        handlingMode === 'MULTIPLE' ? `NUpOrder:${nUpOrder}` : null,
        handlingMode === 'MULTIPLE' || handlingMode === 'BOOKLET' ? `PageBorder:${nUpPageBorder ? 1 : 0}` : null,
        handlingMode === 'MULTIPLE' && pagesList.length === 1 ? `FillGrid:${nUpFillGrid ? 1 : 0}` : null,
        handlingMode === 'POSTER' ? `PosterTiles:${posterTileCount}` : null,
        scaleNote,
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
        pagesPerSheet: handlingMode === 'BOOKLET' ? 2 : handlingMode === 'MULTIPLE' ? pagesPerSheet : 1,
        handlingMode,
        notes: customNotes.trim() ? `${customNotes.trim()} | ${extraFlags}` : extraFlags,
        clientTotal: priceCalculation.grandTotal,
      });

      setOrder(newOrder);
      setIsPaid(false);
      setIsPrintingStarted(false);
      setPaymentMethodUsed(null);
      setProcessingMethod(null);
      setPaymentStatus('idle');
      setCurrentStep(3);
    } catch (err: any) {
      console.error('Create order failed:', err);
      setError(err.message || 'Failed to initialize order');
    } finally {
      setCreatingOrder(false);
    }
  };

  // Step 3 Option A: Pay Online via Razorpay -> Auto-Print immediately
  const handlePayWithRazorpay = async () => {
    if (!order || isPaid || processingMethod) return;

    try {
      setProcessingMethod('RAZORPAY');
      setPaymentStatus('processing');
      setError(null);

      const scriptLoaded = await loadRazorpayScript();
      if (!scriptLoaded || !(window as any).Razorpay) {
        throw new Error('Could not load Razorpay checkout. Please check your internet connection.');
      }

      const rzpOrder = await createRazorpayOrder(order.orderNumber);

      const options = {
        key: rzpOrder.keyId || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
        amount: rzpOrder.amount,
        currency: rzpOrder.currency || 'INR',
        name: shop?.name || 'PRINTX SHOP',
        description: `Print Order ${order.orderNumber} (${selectedPageNumbers.length} pgs × ${copies})`,
        order_id: rzpOrder.razorpayOrderId,
        theme: { color: '#0171c7' },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            await verifyRazorpayPayment(order.orderNumber, response);
            setIsPaid(true);
            setPaymentMethodUsed('RAZORPAY');
            setPaymentStatus('success');
            setIsPrintingStarted(true);
            playSuccessSound();
          } catch (verifyErr: any) {
            setPaymentStatus('declined');
            setDeclineReason(verifyErr?.message || 'Razorpay signature verification failed.');
            setError(verifyErr?.message || 'Razorpay verification failed');
            playErrorSound();
          } finally {
            setProcessingMethod(null);
          }
        },
        modal: {
          ondismiss: () => {
            setProcessingMethod(null);
            setPaymentStatus((prev) => (prev === 'success' ? 'success' : 'idle'));
          },
        },
      };

      const razorpay = new (window as any).Razorpay(options);
      razorpay.on('payment.failed', (resp: any) => {
        setProcessingMethod(null);
        setPaymentStatus('declined');
        setDeclineReason(resp?.error?.description || 'Payment failed in Razorpay checkout.');
        playErrorSound();
      });
      razorpay.open();
    } catch (err: any) {
      console.error('Razorpay init error:', err);
      setProcessingMethod(null);
      setPaymentStatus('declined');
      setDeclineReason(err?.message || 'Unable to start Razorpay payment.');
      setError(err?.message || 'Razorpay checkout failed');
      playErrorSound();
    }
  };

  // Step 3 Option B: Cash on Counter (COD) -> Auto-Print immediately
  const handleConfirmCod = async () => {
    if (!order || isPaid || processingMethod) return;

    try {
      setProcessingMethod('COD');
      setPaymentStatus('processing');
      setError(null);
      await confirmCodOrder(order.orderNumber);
      setIsPaid(true);
      setPaymentMethodUsed('COD');
      setPaymentStatus('success');
      setIsPrintingStarted(true);
      playSuccessSound();
    } catch (err: any) {
      console.error('COD error:', err);
      setPaymentStatus('declined');
      setDeclineReason(err?.message || 'Could not confirm Cash on Counter order.');
      setError(err?.message || 'COD confirmation failed');
      playErrorSound();
    } finally {
      setProcessingMethod(null);
    }
  };

  const handleRetryPayment = () => {
    setPaymentStatus('idle');
    setProcessingMethod(null);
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

        {/* ================= STEP 2: ACROBAT-STYLE PRINT DIALOG STUDIO ================= */}
        {currentStep === 2 && processedDoc && (
          <div className="space-y-4">
            {/* TOP DIALOG BAR: Printer, Copies, Grayscale / Color & Save Ink (Matching Reference Header) */}
            <div className="p-4 rounded-3xl bg-white border-2 border-slate-900 shadow-neo space-y-3">
              {/* Row 1: Printer & Document Info */}
              <div className="flex items-center justify-between flex-wrap gap-3 pb-3 border-b-2 border-slate-900">
                <div className="flex items-center gap-2.5 flex-1 min-w-[220px]">
                  <span className="text-xs font-black text-slate-950 shrink-0">Printer:</span>
                  <div className="flex-1 max-w-sm px-3 py-1.5 rounded-xl bg-slate-100 border-2 border-slate-900 text-xs font-black text-slate-950 flex items-center justify-between gap-2 shadow-neo-sm">
                    <span className="truncate">
                      {shop?.printers?.[0]?.name || `${shop?.name || 'PRINTX'} Counter Printer`}
                    </span>
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-md border border-slate-900 shrink-0 ${
                      shop?.isAgentOnline ? 'bg-emerald-200 text-slate-950' : 'bg-amber-200 text-slate-950'
                    }`}>
                      {shop?.isAgentOnline ? 'Ready' : 'Queued'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <div className="px-3 py-1 rounded-xl bg-blue-50 border-2 border-slate-900 text-[11px] font-bold text-slate-950 max-w-[220px] truncate shadow-neo-sm">
                    {processedDoc.originalName} ({pagesList.length} pgs)
                  </div>
                  <button
                    type="button"
                    onClick={handleAddBlankPage}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-950 text-[11px] font-black flex items-center gap-1 border-2 border-slate-900 shadow-neo-sm transition-all cursor-pointer"
                    title="Add Blank Page"
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                    <span className="hidden sm:inline">Blank Page</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="p-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border-2 border-slate-900 shadow-neo-sm transition-all cursor-pointer"
                    title="Upload Another File"
                  >
                    <Trash2 className="w-4 h-4 stroke-[2.2]" />
                  </button>
                </div>
              </div>

              {/* Row 2: Copies, Print in Grayscale (B&W) vs Color, Save Ink/Toner */}
              <div className="flex items-center justify-between flex-wrap gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-black text-slate-950">Copies:</span>
                  <div className="inline-flex items-center rounded-xl border-2 border-slate-900 bg-white overflow-hidden shadow-neo-sm">
                    <button
                      type="button"
                      onClick={() => setCopies((c) => Math.max(1, c - 1))}
                      className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-950 font-black border-r-2 border-slate-900 cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={999}
                      value={copies}
                      onChange={(e) => setCopies(Math.max(1, Math.min(999, Number(e.target.value) || 1)))}
                      className="w-12 text-center py-1 bg-white font-black text-xs text-slate-950 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setCopies((c) => Math.min(999, c + 1))}
                      className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-950 font-black border-l-2 border-slate-900 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                  </div>
                </div>

                {/* Print in Grayscale (B&W) vs Full Color */}
                <div className="flex items-center flex-wrap gap-3">
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border-2 border-slate-900 cursor-pointer shadow-neo-sm">
                    <input
                      type="checkbox"
                      checked={colorMode !== 'COLOR'}
                      onChange={(e) => setColorMode(e.target.checked ? 'BW' : 'COLOR')}
                      className="w-4 h-4 accent-slate-950 cursor-pointer"
                    />
                    <span className="font-black text-slate-950">Print in grayscale (black and white)</span>
                  </label>

                  {/* Explicit Color Mode Quick Pill */}
                  <div className="inline-flex rounded-xl border-2 border-slate-900 overflow-hidden shadow-neo-sm">
                    <button
                      type="button"
                      onClick={() => setColorMode('BW')}
                      className={`px-3 py-1.5 text-[11px] font-black transition-all cursor-pointer ${
                        colorMode !== 'COLOR' ? 'bg-slate-950 text-white' : 'bg-white text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      B&amp;W (₹2)
                    </button>
                    <button
                      type="button"
                      onClick={() => setColorMode('COLOR')}
                      className={`px-3 py-1.5 text-[11px] font-black border-l-2 border-slate-900 transition-all cursor-pointer ${
                        colorMode === 'COLOR' ? 'bg-brand-600 text-white' : 'bg-white text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      Color (₹6)
                    </button>
                  </div>

                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white border-2 border-slate-900 cursor-pointer shadow-neo-sm">
                    <input
                      type="checkbox"
                      checked={saveInkToner}
                      onChange={(e) => setSaveInkToner(e.target.checked)}
                      className="w-3.5 h-3.5 accent-slate-950 cursor-pointer"
                    />
                    <span className="text-[11px] font-bold text-slate-800">Save ink/toner</span>
                  </label>
                </div>
              </div>
            </div>

            {/* MAIN 2-COLUMN PRINT DIALOG (Left: Print Settings | Right: Live Preview) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              {/* LEFT PANEL: PRINT CONTROLS (6 Cols) */}
              <div className="lg:col-span-6 space-y-4">
                {/* 1. PAGES TO PRINT */}
                <div className="p-4 rounded-3xl bg-white border-2 border-slate-900 shadow-neo space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-black text-slate-950 uppercase tracking-wider font-outfit">
                      Pages to Print
                    </h3>
                    <span className="text-[10px] font-black px-2.5 py-0.5 rounded-full bg-emerald-200 border border-slate-900 text-slate-950">
                      {selectedPageNumbers.length} / {pagesList.length} selected
                    </span>
                  </div>

                  <div className="flex items-center flex-wrap gap-3 text-xs font-black text-slate-950">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="pagesToPrint"
                        checked={pageRangeMode === 'ALL'}
                        onChange={() => setPageRangeMode('ALL')}
                        className="w-4 h-4 accent-brand-600 cursor-pointer"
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
                        className="w-4 h-4 accent-brand-600 cursor-pointer"
                      />
                      <span>Current</span>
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
                        className="w-4 h-4 accent-brand-600 cursor-pointer"
                      />
                      <span>Pages</span>
                    </label>

                    <input
                      type="text"
                      placeholder={`1 - ${pagesList.length}`}
                      value={
                        pageRangeMode === 'CUSTOM'
                          ? customRangeString
                          : pageRangeMode === 'CURRENT'
                          ? `${activePageIndex + 1}`
                          : `1 - ${pagesList.length}`
                      }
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
                      className="flex-1 min-w-[120px] px-3 py-1.5 text-xs bg-slate-50 border-2 border-slate-900 rounded-xl text-slate-950 font-mono font-black focus:bg-white focus:outline-none shadow-neo-sm"
                    />
                  </div>

                  {selectedPageNumbers.length === 0 && (
                    <div className="text-[11px] font-bold text-rose-700 bg-rose-50 border-2 border-rose-300 px-3 py-1.5 rounded-xl">
                      Enter a valid page number or range between 1 and {pagesList.length} (e.g. 1-2 or 1,3).
                    </div>
                  )}

                  <div>
                    <button
                      type="button"
                      onClick={() => setShowMorePageOptions((s) => !s)}
                      className="text-[11px] font-black text-slate-800 hover:text-brand-700 inline-flex items-center gap-1 cursor-pointer"
                    >
                      {showMorePageOptions ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      <span>More Options</span>
                    </button>

                    {showMorePageOptions && (
                      <div className="mt-2.5 pt-2.5 border-t-2 border-slate-200 space-y-2.5">
                        <div className="grid grid-cols-3 gap-2">
                          {[
                            { id: 'ALL', label: 'All in Range' },
                            { id: 'ODD', label: 'Odd Pages Only' },
                            { id: 'EVEN', label: 'Even Pages Only' },
                          ].map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={pageRangeMode === 'CURRENT'}
                              onClick={() => setPageSubset(opt.id as any)}
                              className={`py-1.5 px-2 rounded-xl text-[11px] font-black border-2 border-slate-900 transition-all cursor-pointer disabled:opacity-40 shadow-neo-sm ${
                                pageSubset === opt.id
                                  ? 'bg-slate-950 text-white'
                                  : 'bg-slate-50 text-slate-950 hover:bg-slate-100'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>

                        <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={reversePages}
                            onChange={(e) => setReversePages(e.target.checked)}
                            className="w-4 h-4 accent-slate-950 cursor-pointer"
                          />
                          <span>Reverse pages</span>
                        </label>
                      </div>
                    )}
                  </div>
                </div>

                {/* 2. PAGE SIZING & HANDLING (Size | Poster | Multiple | Booklet) */}
                <div className="p-4 rounded-3xl bg-white border-2 border-slate-900 shadow-neo space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-black text-slate-950 uppercase tracking-wider font-outfit">
                      Page Sizing &amp; Handling
                    </h3>
                  </div>

                  {/* 4 Mode Buttons matching Acrobat screenshot */}
                  <div className="grid grid-cols-4 gap-2">
                    {[
                      { id: 'SIZE', label: 'Size' },
                      { id: 'POSTER', label: 'Poster' },
                      { id: 'MULTIPLE', label: 'Multiple' },
                      { id: 'BOOKLET', label: 'Booklet' },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setHandlingMode(tab.id as any);
                          if (tab.id === 'SIZE' || tab.id === 'POSTER') {
                            setPagesPerSheet(1);
                          } else if (tab.id === 'MULTIPLE' && pagesPerSheet === 1) {
                            setPagesPerSheet(2);
                          } else if (tab.id === 'BOOKLET') {
                            setPagesPerSheet(2);
                            setPrintSide('DOUBLE');
                          }
                        }}
                        className={`py-2 rounded-xl border-2 border-slate-900 text-xs font-black transition-all cursor-pointer ${
                          handlingMode === tab.id
                            ? 'bg-slate-950 text-white shadow-neo'
                            : 'bg-slate-50 text-slate-950 hover:bg-slate-100 shadow-neo-sm'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  {handlingMode === 'SIZE' && (
                    <div className="p-3 rounded-2xl bg-slate-50 border-2 border-slate-900 space-y-2.5 text-xs font-bold text-slate-900">
                      <div className="grid grid-cols-2 gap-2.5">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="sizingMode"
                            checked={scaling === 'FIT'}
                            onChange={() => setScaling('FIT')}
                            className="w-4 h-4 accent-brand-600 cursor-pointer"
                          />
                          <span>Fit</span>
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="sizingMode"
                            checked={scaling === 'ACTUAL'}
                            onChange={() => setScaling('ACTUAL')}
                            className="w-4 h-4 accent-brand-600 cursor-pointer"
                          />
                          <span>Actual size</span>
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="sizingMode"
                            checked={scaling === 'SHRINK'}
                            onChange={() => setScaling('SHRINK')}
                            className="w-4 h-4 accent-brand-600 cursor-pointer"
                          />
                          <span>Shrink oversized pages</span>
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="sizingMode"
                            checked={scaling === 'CUSTOM'}
                            onChange={() => setScaling('CUSTOM')}
                            className="w-4 h-4 accent-brand-600 cursor-pointer"
                          />
                          <span>Custom Scale:</span>
                        </label>
                      </div>

                      {scaling === 'CUSTOM' && (
                        <div className="flex items-center gap-2 pt-1">
                          <input
                            type="number"
                            min={25}
                            max={200}
                            value={customScalePercent}
                            onChange={(e) => setCustomScalePercent(Math.max(25, Math.min(200, Number(e.target.value) || 100)))}
                            className="w-20 px-2.5 py-1 bg-white border-2 border-slate-900 rounded-lg text-xs font-black text-center"
                          />
                          <span className="text-xs font-black text-slate-800">%</span>
                        </div>
                      )}

                      <label className="flex items-center gap-2 pt-2 border-t border-slate-200 text-[11px] font-bold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={chooseSourceByPdfSize}
                          onChange={(e) => setChooseSourceByPdfSize(e.target.checked)}
                          className="w-4 h-4 accent-brand-600 cursor-pointer"
                        />
                        <span>Choose paper source by PDF page size</span>
                      </label>
                    </div>
                  )}

                  {handlingMode === 'MULTIPLE' && (
                    <div className="p-3 rounded-2xl bg-slate-50 border-2 border-slate-900 space-y-3 text-xs">
                      <div>
                        <label className="block text-[11px] font-black text-slate-900 mb-1.5">
                          Pages per sheet (N-Up Layout)
                        </label>
                        <div className="grid grid-cols-5 gap-1.5">
                          {([2, 4, 6, 9, 16] as const).map((cnt) => (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => setPagesPerSheet(cnt)}
                              className={`py-2 rounded-xl border-2 border-slate-900 text-xs font-black transition-all cursor-pointer ${
                                pagesPerSheet === cnt
                                  ? 'bg-brand-600 text-white shadow-neo-sm'
                                  : 'bg-white text-slate-950 hover:bg-slate-100'
                              }`}
                            >
                              {cnt}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-black text-slate-700 mb-1 uppercase">Page Order</label>
                          <select
                            value={nUpOrder}
                            onChange={(e) => setNUpOrder(e.target.value as 'H' | 'V')}
                            className="w-full px-2.5 py-1.5 rounded-xl bg-white border-2 border-slate-900 text-[11px] font-bold text-slate-950"
                          >
                            <option value="H">Horizontal (L → R)</option>
                            <option value="V">Vertical (T → B)</option>
                          </select>
                        </div>

                        <div className="flex items-end pb-1">
                          <label className="inline-flex items-center gap-2 text-[11px] font-black text-slate-900 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={nUpPageBorder}
                              onChange={(e) => setNUpPageBorder(e.target.checked)}
                              className="w-4 h-4 accent-brand-600 cursor-pointer"
                            />
                            <span>Page borders</span>
                          </label>
                        </div>
                      </div>

                      {selectedPageNumbers.length === 1 && (
                        <label className="flex items-center gap-2 pt-2 border-t border-slate-200 text-[11px] font-bold text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={nUpFillGrid}
                            onChange={(e) => setNUpFillGrid(e.target.checked)}
                            className="w-4 h-4 accent-brand-600 cursor-pointer"
                          />
                          <span>Fill all {pagesPerSheet} slots with copies on 1 sheet (Photo/Card Grid)</span>
                        </label>
                      )}
                    </div>
                  )}

                  {handlingMode === 'POSTER' && (
                    <div className="p-3 rounded-2xl bg-slate-50 border-2 border-slate-900 space-y-2 text-xs">
                      <label className="block text-[11px] font-black text-slate-900">Poster Tile Grid</label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setPosterTileCount(2)}
                          className={`py-1.5 rounded-xl border-2 border-slate-900 text-xs font-black ${
                            posterTileCount === 2 ? 'bg-slate-950 text-white' : 'bg-white text-slate-950'
                          }`}
                        >
                          1 × 2 Banner (2 sheets)
                        </button>
                        <button
                          type="button"
                          onClick={() => setPosterTileCount(4)}
                          className={`py-1.5 rounded-xl border-2 border-slate-900 text-xs font-black ${
                            posterTileCount === 4 ? 'bg-slate-950 text-white' : 'bg-white text-slate-950'
                          }`}
                        >
                          2 × 2 Poster (4 sheets)
                        </button>
                      </div>
                    </div>
                  )}

                  {handlingMode === 'BOOKLET' && (
                    <div className="p-3 rounded-2xl bg-slate-50 border-2 border-slate-900 space-y-2 text-xs">
                      <label className="block text-[11px] font-black text-slate-900">Booklet Subset</label>
                      <select
                        value={bookletSubset}
                        onChange={(e) => setBookletSubset(e.target.value as any)}
                        className="w-full px-3 py-2 rounded-xl bg-white border-2 border-slate-900 text-xs font-bold text-slate-950"
                      >
                        <option value="BOTH">Both sides (Auto 2-Up Duplex)</option>
                        <option value="FRONT">Front side only</option>
                      </select>
                    </div>
                  )}
                </div>

                {/* 3. PRINT ON BOTH SIDES & ORIENTATION (Matching Reference Order) */}
                <div className="p-4 rounded-3xl bg-white border-2 border-slate-900 shadow-neo space-y-3">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <div className="inline-flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={printSide === 'DOUBLE'}
                        onChange={(e) => setPrintSide(e.target.checked ? 'DOUBLE' : 'SINGLE')}
                        className="w-4 h-4 accent-brand-600 cursor-pointer"
                      />
                      <span className="text-xs font-black text-slate-950">Print on both sides of paper</span>
                    </div>
                    {printSide === 'DOUBLE' && (
                      <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-200 border border-slate-900 text-slate-950">
                        Duplex Active
                      </span>
                    )}
                  </label>
                  {printSide === 'DOUBLE' && (priceCalculation.effectivePages || 1) === 1 && copies === 1 && (
                    <div className="text-[11px] font-semibold text-amber-900 bg-amber-50 border-2 border-amber-400 px-3 py-2 rounded-xl space-y-2">
                      <div>
                        Only <strong>1 sheet-side × 1 copy</strong> will be produced ({handlingMode === 'MULTIPLE' ? `${pagesPerSheet}-Up packed all pages onto 1 side` : 'only 1 page selected'}) — there is no Page 2 for the back side. Upload a <strong>2+ page PDF</strong> or use <strong>2 Copies</strong> to print Front &amp; Back.
                      </div>
                      <button
                        type="button"
                        onClick={() => setCopies(2)}
                        className="px-2.5 py-1 rounded-lg bg-slate-950 text-white text-[11px] font-black border border-slate-900 hover:bg-slate-800 transition"
                      >
                        Set Copies = 2 (Print Front &amp; Back)
                      </button>
                    </div>
                  )}

                  <div className="pt-2 border-t-2 border-slate-100">
                    <label className="block text-xs font-black text-slate-950 mb-2">Orientation:</label>
                    <div className="flex items-center flex-wrap gap-3 text-xs font-black text-slate-950">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border-2 border-slate-900 cursor-pointer shadow-neo-sm bg-white hover:bg-slate-50">
                        <input
                          type="radio"
                          name="orientationMode"
                          checked={orientation === 'AUTO'}
                          onChange={() => setOrientation('AUTO')}
                          className="w-4 h-4 accent-brand-600 cursor-pointer"
                        />
                        <span>Auto</span>
                      </label>

                      <label className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border-2 border-slate-900 cursor-pointer shadow-neo-sm transition-all ${
                        orientation === 'PORTRAIT' ? 'bg-slate-950 text-white' : 'bg-white text-slate-950 hover:bg-slate-50'
                      }`}>
                        <input
                          type="radio"
                          name="orientationMode"
                          checked={orientation === 'PORTRAIT'}
                          onChange={() => setOrientation('PORTRAIT')}
                          className="w-4 h-4 accent-brand-600 cursor-pointer"
                        />
                        <span className="w-2.5 h-3.5 rounded-[2px] border-2 border-current inline-block" />
                        <span>Portrait</span>
                      </label>

                      <label className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border-2 border-slate-900 cursor-pointer shadow-neo-sm transition-all ${
                        orientation === 'LANDSCAPE' ? 'bg-brand-600 text-white' : 'bg-white text-slate-950 hover:bg-slate-50'
                      }`}>
                        <input
                          type="radio"
                          name="orientationMode"
                          checked={orientation === 'LANDSCAPE'}
                          onChange={() => setOrientation('LANDSCAPE')}
                          className="w-4 h-4 accent-slate-950 cursor-pointer"
                        />
                        <span className="w-3.5 h-2.5 rounded-[2px] border-2 border-current inline-block" />
                        <span>Landscape</span>
                      </label>
                    </div>
                  </div>
                </div>

                {/* 4. PAPER SIZE, QUALITY & OPTIONAL NOTE */}
                <div className="p-4 rounded-3xl bg-white border-2 border-slate-900 shadow-neo space-y-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-black text-slate-900 mb-1">Paper Size</label>
                      <select
                        value={paperSize}
                        onChange={(e) => setPaperSize(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl bg-slate-50 border-2 border-slate-900 text-xs font-bold text-slate-950 shadow-neo-sm"
                      >
                        <option value="A4">A4 (8.27 × 11.69 in)</option>
                        <option value="A3">A3 (11.69 × 16.54 in)</option>
                        <option value="A5">A5 (5.83 × 8.27 in)</option>
                        <option value="LEGAL">Legal (8.50 × 14.00 in)</option>
                        <option value="LETTER">Letter (8.50 × 11.00 in)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-black text-slate-900 mb-1">Paper Quality</label>
                      <select
                        value={paperGsm}
                        onChange={(e) => setPaperGsm(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl bg-slate-50 border-2 border-slate-900 text-xs font-bold text-slate-950 shadow-neo-sm"
                      >
                        <option value="75">75 GSM Standard</option>
                        <option value="80">80 GSM Bond (+₹1)</option>
                        <option value="100">100 GSM Bond (+₹2)</option>
                        <option value="glossy">Glossy Photo (+₹10)</option>
                        <option value="matte">Matte Paper (+₹8)</option>
                      </select>
                    </div>
                  </div>

                  <input
                    type="text"
                    placeholder="Optional note for counter..."
                    value={customNotes}
                    onChange={(e) => setCustomNotes(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border-2 border-slate-900 rounded-xl text-slate-950 font-medium placeholder-slate-400 shadow-neo-sm"
                  />
                </div>
              </div>

              {/* RIGHT PANEL: LIVE PREVIEW PANE (6 Cols — Matching Reference Right Side) */}
              <div className="lg:col-span-6 bg-white p-4 sm:p-5 rounded-3xl border-2 border-slate-900 shadow-neo flex flex-col justify-between min-h-[540px]">
                {/* Scale, Exact Inches & Quick Tools Header */}
                <div className="flex items-center justify-between pb-3 border-b-2 border-slate-900 text-xs flex-wrap gap-2">
                  <div>
                    <div className="text-xs font-black text-slate-950 font-mono">
                      Scale: {effectiveDisplayScale}%
                    </div>
                    <div className="text-[11px] font-bold text-slate-600 font-mono">
                      {paperDimensionsInches}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border border-slate-900 ${
                      activePage?.selected ? 'bg-emerald-200 text-slate-950' : 'bg-amber-200 text-slate-950'
                    }`}>
                      {activePage?.selected ? 'Will Print' : 'Skipped'}
                    </span>

                    <button
                      type="button"
                      onClick={() => handleRotatePage(activePageIndex)}
                      className="p-1.5 rounded-lg bg-blue-100 hover:bg-blue-200 border border-slate-900 text-slate-950 shadow-neo-sm cursor-pointer"
                      title="Rotate 90°"
                    >
                      <RotateCw className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setZoomLevel((z) => Math.max(50, z - 15))}
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-900 text-slate-950 shadow-neo-sm cursor-pointer"
                    >
                      <ZoomOut className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomLevel((z) => Math.min(150, z + 15))}
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-900 text-slate-950 shadow-neo-sm cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                  </div>
                </div>

                {/* Centered Live Page Sheet Canvas */}
                <div className="flex-1 my-3 flex items-center justify-center p-4 bg-slate-100 rounded-2xl overflow-hidden relative min-h-[370px] border-2 border-slate-900 shadow-inner">
                  <div
                    className={`bg-white rounded-md shadow-neo-lg border-2 border-slate-900 transition-all duration-200 flex flex-col justify-between relative overflow-hidden ${
                      colorMode !== 'COLOR' ? 'grayscale contrast-125' : ''
                    } ${!activePage?.selected ? 'opacity-45 ring-2 ring-amber-400' : ''}`}
                    style={{
                      width: effectiveOrientation === 'LANDSCAPE' ? '92%' : '70%',
                      maxWidth: effectiveOrientation === 'LANDSCAPE' ? '440px' : '300px',
                      height: effectiveOrientation === 'LANDSCAPE' ? '265px' : '380px',
                      transform: `scale(${(zoomLevel / 100) * (effectiveDisplayScale / 100)}) rotate(${activePage?.rotation || 0}deg)`,
                      transformOrigin: 'center center',
                    }}
                  >
                    <div className="flex-1 w-full h-full relative overflow-hidden flex items-center justify-center bg-white p-1.5">
                      {handlingMode === 'MULTIPLE' && pagesPerSheet > 1 ? (
                        (() => {
                          const isLand = effectiveOrientation === 'LANDSCAPE';
                          const gridDims =
                            pagesPerSheet === 2
                              ? isLand
                                ? { cols: 2, rows: 1 }
                                : { cols: 1, rows: 2 }
                              : pagesPerSheet === 4
                              ? { cols: 2, rows: 2 }
                              : pagesPerSheet === 6
                              ? isLand
                                ? { cols: 3, rows: 2 }
                                : { cols: 2, rows: 3 }
                              : pagesPerSheet === 9
                              ? { cols: 3, rows: 3 }
                              : { cols: 4, rows: 4 };

                          const ordered = reversePages ? [...selectedPageNumbers].reverse() : selectedPageNumbers;
                          const slots =
                            ordered.length === 1 && nUpFillGrid
                              ? Array.from({ length: pagesPerSheet }, () => ordered[0])
                              : Array.from({ length: pagesPerSheet }, (_, idx) => ordered[idx] || null);

                          return (
                            <div
                              className="w-full h-full grid gap-1.5 p-1 bg-white"
                              style={{
                                gridTemplateColumns: `repeat(${gridDims.cols}, minmax(0, 1fr))`,
                                gridTemplateRows: `repeat(${gridDims.rows}, minmax(0, 1fr))`,
                              }}
                            >
                              {slots.map((pgNum, sIdx) => {
                                const col = nUpOrder === 'V' ? Math.floor(sIdx / gridDims.rows) : sIdx % gridDims.cols;
                                const row = nUpOrder === 'V' ? sIdx % gridDims.rows : Math.floor(sIdx / gridDims.cols);
                                return (
                                  <div
                                    key={sIdx}
                                    style={{ gridColumnStart: col + 1, gridRowStart: row + 1 }}
                                    className={`flex flex-col items-center justify-center overflow-hidden rounded-[3px] p-1 ${
                                      pgNum
                                        ? nUpPageBorder
                                          ? 'border border-slate-700 bg-slate-50'
                                          : 'bg-slate-50/70'
                                        : 'border border-dashed border-slate-200 bg-white'
                                    }`}
                                  >
                                    {pgNum ? (
                                      isImage && previewUrl ? (
                                        <img
                                          src={previewUrl}
                                          alt={`Slot ${sIdx + 1}`}
                                          className="w-full h-full object-contain"
                                        />
                                      ) : (
                                        <div className="flex flex-col items-center justify-center text-center">
                                          <FileText className="w-4 h-4 text-slate-800 mb-0.5" />
                                          <span className="text-[9px] font-black text-slate-900 leading-none">Pg {pgNum}</span>
                                        </div>
                                      )
                                    ) : (
                                      <span className="text-[8px] font-bold text-slate-300">Empty</span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })()
                      ) : handlingMode === 'BOOKLET' ? (
                        <div className="w-full h-full grid grid-cols-2 gap-2 p-2 bg-white relative">
                          <div className="border border-dashed border-slate-500 rounded flex flex-col items-center justify-center bg-slate-50 p-2">
                            <FileText className="w-6 h-6 text-slate-900 mb-1" />
                            <span className="text-[10px] font-black text-slate-900">Back Cover / Left</span>
                          </div>
                          <div className="border border-dashed border-slate-500 rounded flex flex-col items-center justify-center bg-slate-50 p-2">
                            <FileText className="w-6 h-6 text-slate-900 mb-1" />
                            <span className="text-[10px] font-black text-slate-900">Pg 1 / Right</span>
                          </div>
                          <div className="absolute inset-y-1 left-1/2 w-[1px] border-l-2 border-dashed border-brand-600 pointer-events-none" />
                        </div>
                      ) : isImage && previewUrl && !activePage?.isBlank ? (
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
                          <span className="text-[10px] text-slate-600 font-semibold mt-1">
                            Page {activePageIndex + 1} • {paperSize} • {colorMode === 'COLOR' ? 'Color' : 'Grayscale'}
                          </span>
                        </div>
                      )}
                      {handlingMode === 'POSTER' && (
                        <div
                          className="absolute inset-0 grid pointer-events-none"
                          style={{
                            gridTemplateColumns: `repeat(${posterTileCount === 4 || effectiveOrientation === 'LANDSCAPE' ? 2 : 1}, 1fr)`,
                            gridTemplateRows: `repeat(${posterTileCount === 4 || effectiveOrientation === 'PORTRAIT' ? 2 : 1}, 1fr)`,
                          }}
                        >
                          {Array.from({ length: posterTileCount }).map((_, idx) => (
                            <div key={idx} className="border-2 border-dashed border-brand-600/80 flex items-end justify-end p-1">
                              <span className="bg-brand-600 text-white text-[8px] font-black px-1 rounded">Tile {idx + 1}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="px-2.5 py-1 bg-slate-100 border-t border-slate-900 flex items-center justify-between text-[9px] text-slate-700 font-mono shrink-0">
                      <span>
                        {paperSize} • {handlingMode === 'BOOKLET' ? 'Booklet' : effectiveOrientation === 'LANDSCAPE' ? 'Landscape' : 'Portrait'}
                        {handlingMode === 'MULTIPLE' ? ` • ${pagesPerSheet}-Up` : handlingMode === 'POSTER' ? ` • ${posterTileCount}x Poster` : ''}
                      </span>
                      <span className="font-black text-slate-950">
                        {colorMode === 'COLOR' ? 'Color' : 'B&W'} • {printSide === 'DOUBLE' ? 'Both Sides' : '1-Side'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Bottom Navigation Bar (< | Slider | > + Page X of N matching screenshot) */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      disabled={activePageIndex === 0}
                      onClick={() => setActivePageIndex((p) => Math.max(0, p - 1))}
                      className="px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border-2 border-slate-900 text-slate-950 text-xs font-black shadow-neo-sm disabled:opacity-40 transition-all cursor-pointer"
                    >
                      &lt;
                    </button>

                    <div className="flex-1 flex flex-col items-center gap-1">
                      {pagesList.length > 1 && (
                        <input
                          type="range"
                          min={0}
                          max={pagesList.length - 1}
                          value={activePageIndex}
                          onChange={(e) => setActivePageIndex(Number(e.target.value))}
                          className="w-full accent-brand-600 cursor-pointer"
                        />
                      )}
                      <span className="text-xs font-black text-slate-950 font-mono">
                        Page {activePageIndex + 1} of {pagesList.length}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={activePageIndex >= pagesList.length - 1}
                      onClick={() => setActivePageIndex((p) => Math.min(pagesList.length - 1, p + 1))}
                      className="px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border-2 border-slate-900 text-slate-950 text-xs font-black shadow-neo-sm disabled:opacity-40 transition-all cursor-pointer"
                    >
                      &gt;
                    </button>
                  </div>

                  {/* Compact Horizontal Page Checkboxes Strip */}
                  <div className="flex items-center gap-2 overflow-x-auto pb-1 pt-2 border-t-2 border-slate-200">
                    {pagesList.map((page, idx) => (
                      <div
                        key={page.id}
                        onClick={() => setActivePageIndex(idx)}
                        className={`px-2.5 py-1.5 rounded-xl border-2 shrink-0 flex items-center gap-1.5 cursor-pointer text-[11px] font-black transition-all ${
                          activePageIndex === idx
                            ? 'border-slate-900 bg-blue-100 text-slate-950 shadow-neo-sm'
                            : page.selected
                            ? 'border-slate-900 bg-white text-slate-950 hover:bg-slate-50'
                            : 'border-slate-300 bg-slate-100 text-slate-400'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={page.selected}
                          onChange={(e) => {
                            e.stopPropagation();
                            handleTogglePageSelect(idx);
                          }}
                          className="w-3.5 h-3.5 accent-slate-950 cursor-pointer"
                        />
                        <span>P.{idx + 1}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* BOTTOM: Smart Price Calculation & Payment Action Bar */}
            <div className="p-5 rounded-3xl bg-white border-2 border-slate-900 shadow-neo-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-[11px] font-black text-slate-900 uppercase tracking-wider">
                  PRINT SUMMARY &amp; LIVE RATE
                </div>
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="text-2xl sm:text-3xl font-black text-slate-950 font-outfit">
                    ₹{priceCalculation.grandTotal.toFixed(2)}
                  </span>
                  <span className="text-xs text-slate-600 font-bold">
                    ({priceCalculation.totalSheets} sheets • {copies} {copies === 1 ? 'copy' : 'copies'} • {colorMode === 'COLOR' ? 'Color' : 'B&W'})
                  </span>
                  {priceCalculation.discount > 0 && (
                    <span className="text-[11px] font-black text-slate-950 bg-emerald-200 px-2.5 py-0.5 rounded-full border-2 border-slate-900 shadow-neo-sm">
                      Saved ₹{priceCalculation.discount.toFixed(2)} ({priceCalculation.discountPercent}% bulk off)
                    </span>
                  )}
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
                    <span>Proceed to Payment (Razorpay / COD)</span>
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
                    ? 'AUTO-PRINTING'
                    : paymentStatus === 'declined'
                    ? 'PAYMENT FAILED'
                    : 'SELECT PAYMENT'}
                </span>
              </div>

              {/* Amount Display */}
              <div>
                <span className="text-xs text-slate-600 font-bold block uppercase tracking-wider">Total Amount</span>
                <div className="text-3xl font-black text-slate-950 font-outfit mt-1">
                  ₹{(order.total || priceCalculation.grandTotal).toFixed(2)}
                </div>
              </div>

              {/* ----------------- STATE 1: PAYMENT / COD CONFIRMED -> AUTOMATIC PRINT ----------------- */}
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
                      <span>
                        {paymentMethodUsed === 'COD'
                          ? 'Cash on Counter Confirmed!'
                          : 'Razorpay Payment Successful!'}
                      </span>
                    </div>
                    <h2 className="text-xl font-black text-slate-950 font-outfit">
                      ₹{(order.total || priceCalculation.grandTotal).toFixed(2)}{' '}
                      {paymentMethodUsed === 'COD' ? '(Pay at Counter)' : 'Paid'}
                    </h2>
                    <p className="text-xs text-slate-700 font-medium mt-1 max-w-xs mx-auto">
                      Auto-print started automatically! Your pages are being sent directly to the Xerox machine right now.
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
                      <span className="text-slate-500 font-bold">Payment Mode:</span>
                      <span className="font-black text-emerald-700">
                        {paymentMethodUsed === 'COD' ? 'CASH ON COUNTER (COD)' : 'PAID VIA RAZORPAY'}
                      </span>
                    </div>
                  </div>

                  {/* Hardware Auto-Print Status (Triggered Automatically) */}
                  <div className="space-y-4 pt-1">
                    <div className="p-4 rounded-2xl bg-slate-950 border-2 border-slate-900 text-white text-left space-y-3 shadow-neo">
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2 font-black text-emerald-400">
                          <Printer className="w-4 h-4 stroke-[2.2] animate-pulse" />
                          <span>Auto-Print Spooling: Active</span>
                        </div>
                        <span className="text-[11px] font-mono font-bold text-slate-300">Printing Now</span>
                      </div>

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
                </div>
              ) : paymentStatus === 'declined' ? (
                /* ----------------- STATE 2: PAYMENT FAILED / CANCELLED ----------------- */
                <div className="space-y-5 py-3 animate-in fade-in zoom-in-95 duration-300">
                  <div className="relative mx-auto w-24 h-24 flex items-center justify-center">
                    <div className="absolute inset-0 rounded-full bg-rose-400/30 animate-ping" />
                    <div className="relative w-20 h-20 rounded-2xl bg-rose-400 border-2 border-slate-900 text-slate-950 flex items-center justify-center shadow-neo animate-shake">
                      <XCircle className="w-10 h-10 stroke-[2.5]" />
                    </div>
                  </div>

                  <div>
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-200 text-slate-950 text-xs font-black border-2 border-slate-900 shadow-neo-sm mb-1.5">
                      <AlertOctagon className="w-3.5 h-3.5 text-rose-700 stroke-[2.2]" />
                      <span>Payment Not Completed</span>
                    </div>
                    <h2 className="text-xl font-black text-slate-950 font-outfit">
                      Try Again or Choose COD
                    </h2>
                    <p className="text-xs text-slate-700 font-medium mt-1 max-w-xs mx-auto">
                      {declineReason}
                    </p>
                  </div>

                  <div className="space-y-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        handleRetryPayment();
                        handlePayWithRazorpay();
                      }}
                      className="w-full py-3.5 rounded-2xl bg-brand-600 hover:bg-brand-500 border-2 border-slate-900 text-white text-xs font-black shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 flex items-center justify-center gap-2 transition-all cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4 stroke-[2.5]" />
                      <span>Retry with Razorpay</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleConfirmCod}
                      className="w-full py-3.5 rounded-2xl bg-amber-300 hover:bg-amber-400 border-2 border-slate-900 text-slate-950 text-xs font-black shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <CreditCard className="w-4 h-4 stroke-[2.2]" />
                      <span>Switch to Cash on Counter (COD)</span>
                    </button>
                  </div>
                </div>
              ) : (
                /* ----------------- STATE 3: ONLY 2 OPTIONS -> RAZORPAY & COD (NO TIMER) ----------------- */
                <div className="space-y-4 text-left">
                  <div className="p-3.5 rounded-2xl bg-slate-50 border-2 border-slate-900 shadow-neo-sm text-xs space-y-1 text-slate-800">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 font-bold">Document:</span>
                      <span className="font-black text-slate-950 truncate max-w-[180px]">{processedDoc?.originalName}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 font-bold">Print Specs:</span>
                      <span className="font-black text-slate-950">
                        {paperSize} • {colorMode === 'COLOR' ? 'Color' : 'B&W'} • {effectiveOrientation === 'LANDSCAPE' ? 'Landscape' : 'Portrait'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 font-bold">Pages:</span>
                      <span className="font-mono font-black text-slate-950">
                        {canonicalPageRange === 'all' ? `All (1-${pagesList.length})` : canonicalPageRange} ({copies} {copies === 1 ? 'copy' : 'copies'})
                      </span>
                    </div>
                  </div>

                  {/* Option 1: Pay Online via Razorpay */}
                  <button
                    type="button"
                    onClick={handlePayWithRazorpay}
                    disabled={processingMethod !== null}
                    className="w-full p-4 rounded-2xl bg-brand-600 hover:bg-brand-500 border-2 border-slate-900 text-white shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer disabled:opacity-60 text-left flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-11 rounded-xl bg-white border-2 border-slate-900 flex items-center justify-center text-brand-600 shrink-0 shadow-neo-sm">
                        {processingMethod === 'RAZORPAY' ? (
                          <RefreshCw className="w-5 h-5 animate-spin stroke-[2.5]" />
                        ) : (
                          <CreditCard className="w-5 h-5 stroke-[2.2]" />
                        )}
                      </div>
                      <div>
                        <div className="text-sm font-black font-outfit">
                          {processingMethod === 'RAZORPAY'
                            ? 'Opening Razorpay...'
                            : `Pay ₹${(order.total || priceCalculation.grandTotal).toFixed(2)} Online (Razorpay)`}
                        </div>
                        <div className="text-[11px] text-blue-100 font-semibold mt-0.5">
                          UPI, GPay, PhonePe, Cards &amp; Netbanking • Instant Auto-Print
                        </div>
                      </div>
                    </div>
                    <ArrowRight className="w-5 h-5 shrink-0 stroke-[2.5]" />
                  </button>

                  {/* Option 2: Cash on Counter (COD) */}
                  <button
                    type="button"
                    onClick={handleConfirmCod}
                    disabled={processingMethod !== null}
                    className="w-full p-4 rounded-2xl bg-amber-300 hover:bg-amber-400 border-2 border-slate-900 text-slate-950 shadow-neo hover:shadow-neo-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer disabled:opacity-60 text-left flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-11 rounded-xl bg-white border-2 border-slate-900 flex items-center justify-center text-slate-950 shrink-0 shadow-neo-sm">
                        {processingMethod === 'COD' ? (
                          <RefreshCw className="w-5 h-5 animate-spin stroke-[2.5]" />
                        ) : (
                          <Printer className="w-5 h-5 stroke-[2.2]" />
                        )}
                      </div>
                      <div>
                        <div className="text-sm font-black font-outfit">
                          {processingMethod === 'COD'
                            ? 'Starting Auto-Print...'
                            : 'Cash on Counter (COD)'}
                        </div>
                        <div className="text-[11px] text-slate-800 font-semibold mt-0.5">
                          Pay ₹{(order.total || priceCalculation.grandTotal).toFixed(2)} cash at shop counter • Instant Auto-Print
                        </div>
                      </div>
                    </div>
                    <ArrowRight className="w-5 h-5 shrink-0 stroke-[2.5]" />
                  </button>

                  <div className="pt-1 text-center text-[11px] text-slate-600 font-semibold flex items-center justify-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 stroke-[2.2]" />
                    <span>Print starts automatically right after selection</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
