import {
  Injectable,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../database/prisma.service';
import {
  PaperSize,
  ColorMode,
  PrintSide,
  PageOrientation,
  OrderStatus,
  PaymentStatus,
  PaymentProvider,
  PrintJobStatus,
  PrinterStatus,
} from '@prisma/client';
import { IsString, IsNotEmpty, IsOptional, IsNumber } from 'class-validator';

export class CalculatePriceDto {
  @IsString()
  @IsNotEmpty()
  shopId: string;

  @IsString()
  @IsNotEmpty()
  documentId: string;

  @IsString()
  @IsNotEmpty()
  paperSize: PaperSize;

  @IsString()
  @IsNotEmpty()
  colorMode: ColorMode;

  @IsString()
  @IsNotEmpty()
  printSide: PrintSide;

  @IsNumber()
  @IsOptional()
  copies?: number;

  @IsString()
  @IsOptional()
  pageRange?: string;

  @IsNumber()
  @IsOptional()
  clientTotal?: number;

  @IsString()
  @IsOptional()
  notes?: string;

  @IsNumber()
  @IsOptional()
  pagesPerSheet?: number;

  @IsString()
  @IsOptional()
  handlingMode?: string;
}

export class CreateOrderDto extends CalculatePriceDto {
  @IsString()
  @IsNotEmpty()
  customerSessionId: string;

  @IsString()
  @IsOptional()
  orientation?: PageOrientation;
}

@Injectable()
export class OrdersService {
  constructor(private prisma: PrismaService) {}

  private parsePageCount(pageRange: string | undefined, totalDocumentPages: number): number {
    if (!pageRange || pageRange.trim().toLowerCase() === 'all') {
      return totalDocumentPages;
    }

    const lower = pageRange.trim().toLowerCase();
    if (lower === 'odd') {
      return Math.ceil(totalDocumentPages / 2);
    }
    if (lower === 'even') {
      return Math.floor(totalDocumentPages / 2);
    }

    try {
      const pages = new Set<number>();
      const parts = pageRange.split(',');

      for (const part of parts) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        if (trimmed.includes('-')) {
          const [a, b] = trimmed.split('-').map((s) => parseInt(s.trim(), 10));
          if (!isNaN(a) && !isNaN(b)) {
            const start = Math.min(a, b);
            const end = Math.max(a, b);
            for (let i = Math.max(1, start); i <= Math.min(totalDocumentPages, end); i++) {
              pages.add(i);
            }
          }
        } else {
          const pageNum = parseInt(trimmed, 10);
          if (!isNaN(pageNum) && pageNum >= 1 && pageNum <= totalDocumentPages) {
            pages.add(pageNum);
          }
        }
      }

      return pages.size > 0 ? pages.size : totalDocumentPages;
    } catch {
      return totalDocumentPages;
    }
  }

  async calculatePrice(dto: CalculatePriceDto) {
    const document = await this.prisma.document.findUnique({
      where: { id: dto.documentId },
    });

    if (!document) {
      throw new NotFoundException('Document not found');
    }

    const pagesToPrint = this.parsePageCount(dto.pageRange, document.pageCount);
    const copies = Math.max(1, Math.min(dto.copies || 1, 100));

    // Support N-Up (2, 4, 6, 9, 16), Booklet, and Poster in sheet calculations
    const notesStr = (dto.notes || '').toString();
    const nupMatch = notesStr.match(/NUp:(1|2|4|6|9|16)/i);
    const modeMatch = notesStr.match(/HMode:(SIZE|POSTER|MULTIPLE|BOOKLET)/i);
    const posterMatch = notesStr.match(/PosterTiles:(2|4)/i);
    const hMode = (dto.handlingMode || modeMatch?.[1] || 'SIZE').toUpperCase();
    const nUp = Math.max(1, dto.pagesPerSheet || (nupMatch ? parseInt(nupMatch[1], 10) : 1));
    const posterTiles = posterMatch?.[1] === '2' ? 2 : 4;

    let effectivePages = pagesToPrint;
    if (hMode === 'MULTIPLE' && nUp > 1) {
      effectivePages = Math.max(1, Math.ceil(pagesToPrint / nUp));
    } else if (hMode === 'BOOKLET') {
      effectivePages = Math.ceil(Math.max(1, pagesToPrint) / 4) * 2;
    } else if (hMode === 'POSTER') {
      effectivePages = pagesToPrint * posterTiles;
    }

    // Calculate sheets needed (Duplex prints 2 sheet-sides per physical sheet)
    const sheetsPerCopy =
      dto.printSide === PrintSide.DOUBLE
        ? Math.ceil(effectivePages / 2)
        : effectivePages;
    const totalSheets = sheetsPerCopy * copies;

    // Find shop pricing rule
    const pricingRule = await this.prisma.pricingRule.findFirst({
      where: {
        shopId: dto.shopId,
        paperSize: dto.paperSize,
        colorMode: dto.colorMode,
        printSide: dto.printSide,
        isActive: true,
      },
    });

    // Default rate if not explicitly configured
    let pricePerUnit = 2.0;
    if (pricingRule) {
      pricePerUnit = pricingRule.pricePerUnit;
    } else {
      if (dto.colorMode === ColorMode.COLOR) {
        pricePerUnit = dto.printSide === PrintSide.DOUBLE ? 10.0 : 6.0;
      } else {
        pricePerUnit = dto.printSide === PrintSide.DOUBLE ? 3.0 : 2.0;
      }
    }

    if (dto.paperSize === PaperSize.A3) {
      pricePerUnit = dto.colorMode === ColorMode.COLOR
        ? (dto.printSide === PrintSide.DOUBLE ? 30.0 : 20.0)
        : (dto.printSide === PrintSide.DOUBLE ? 12.0 : 8.0);
    }

    const calculatedSubtotal = Number((totalSheets * pricePerUnit).toFixed(2));
    const subtotal = (dto.clientTotal && dto.clientTotal > 0) ? Number(dto.clientTotal.toFixed(2)) : calculatedSubtotal;
    const serviceFee = 0;
    const tax = 0;
    const total = Number((subtotal + serviceFee + tax).toFixed(2));

    return {
      pagesToPrint,
      copies,
      sheetsPerCopy,
      totalSheets,
      pricePerUnit,
      subtotal,
      serviceFee,
      tax,
      total,
      currency: 'INR',
    };
  }

  async createOrder(dto: CreateOrderDto) {
    const shop = await this.prisma.shop.findUnique({
      where: { id: dto.shopId },
    });
    if (!shop) {
      throw new NotFoundException('Shop not found');
    }

    const document = await this.prisma.document.findUnique({
      where: { id: dto.documentId },
    });
    if (!document) {
      throw new NotFoundException('Document not found');
    }

    const priceCalc = await this.calculatePrice(dto);

    // Generate unique Order Number: PX-YYYYMMDD-XXXX
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const orderNumber = `PX-${dateStr}-${randomSuffix}`;

    const resolvedOrientation: PageOrientation =
      dto.orientation && Object.values(PageOrientation).includes(dto.orientation)
        ? dto.orientation
        : document.detectedOrientation || PageOrientation.PORTRAIT;

    const safePaperSize: PaperSize = Object.values(PaperSize).includes(dto.paperSize)
      ? dto.paperSize
      : PaperSize.A4;

    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          orderNumber,
          shopId: dto.shopId,
          customerSessionId: dto.customerSessionId,
          documentId: dto.documentId,
          status: OrderStatus.CREATED,
          paymentStatus: PaymentStatus.PENDING,
          printStatus: PrintJobStatus.WAITING,
          subtotal: priceCalc.subtotal,
          serviceFee: priceCalc.serviceFee,
          tax: priceCalc.tax,
          total: priceCalc.total,
          currency: 'INR',
        },
      });

      await tx.printConfiguration.create({
        data: {
          orderId: order.id,
          paperSize: safePaperSize,
          colorMode: dto.colorMode,
          printSide: dto.printSide,
          copies: priceCalc.copies,
          pageRange: dto.pageRange || 'all',
          totalPages: priceCalc.pagesToPrint,
          totalSheets: priceCalc.totalSheets,
          orientation: resolvedOrientation,
          customNotes: dto.notes,
        },
      });

      // Generate UPI Intent String & QR URL
      const upiId = shop.upiId || 'printx@upi';
      const upiIntentUrl = `upi://pay?pa=${upiId}&pn=${encodeURIComponent(shop.name)}&am=${priceCalc.total}&tn=Order_${orderNumber}&cu=INR`;
      const upiQrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=350x350&data=${encodeURIComponent(upiIntentUrl)}`;

      return {
        ...order,
        configuration: {
          paperSize: safePaperSize,
          colorMode: dto.colorMode,
          printSide: dto.printSide,
          copies: priceCalc.copies,
          pageRange: dto.pageRange || 'all',
          totalPages: priceCalc.pagesToPrint,
          totalSheets: priceCalc.totalSheets,
          orientation: resolvedOrientation,
        },
        upi: {
          upiId,
          payeeName: shop.name,
          amount: priceCalc.total,
          intentUrl: upiIntentUrl,
          qrCodeUrl: upiQrUrl,
        },
      };
    });
  }

  async getOrderByNumber(orderNumber: string) {
    const order = await this.prisma.order.findUnique({
      where: { orderNumber },
      include: {
        shop: {
          select: {
            id: true,
            name: true,
            slug: true,
            address: true,
            upiId: true,
          },
        },
        document: {
          select: {
            id: true,
            originalName: true,
            fileSize: true,
            pageCount: true,
            mimeType: true,
            fileKey: true,
          },
        },
        configuration: true,
        payments: true,
        printJobs: true,
      },
    });

    if (!order) {
      throw new NotFoundException(`Order ${orderNumber} not found`);
    }

    const upiId = order.shop.upiId || 'printx@upi';
    const upiIntentUrl = `upi://pay?pa=${upiId}&pn=${encodeURIComponent(order.shop.name)}&am=${order.total}&tn=Order_${order.orderNumber}&cu=INR`;
    const upiQrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=350x350&data=${encodeURIComponent(upiIntentUrl)}`;

    return {
      ...order,
      upi: {
        upiId,
        payeeName: order.shop.name,
        amount: order.total,
        intentUrl: upiIntentUrl,
        qrCodeUrl: upiQrUrl,
      },
    };
  }

  private async getRazorpayCredentials(): Promise<{
    keyId: string;
    keySecret: string;
  }> {
    let keyId =
      process.env.RAZORPAY_KEY_ID || process.env.PAYMENT_KEY_ID || '';
    let keySecret =
      process.env.RAZORPAY_KEY_SECRET || process.env.PAYMENT_KEY_SECRET || '';

    const isPlaceholder =
      !keyId ||
      !keySecret ||
      keyId.includes('demo_key') ||
      keySecret.includes('demo_secret');

    if (isPlaceholder) {
      try {
        const res: any = await this.prisma.$runCommandRaw({
          find: 'platform_settings',
          filter: { _id: 'razorpay' },
          limit: 1,
        });
        const doc = res?.cursor?.firstBatch?.[0];
        if (doc?.keyId && doc?.keySecret) {
          keyId = String(doc.keyId);
          keySecret = String(doc.keySecret);
        }
      } catch (err) {
        // Fallback lookup failed; fall through to configuration error
      }
    }

    if (
      !keyId ||
      !keySecret ||
      keyId.includes('demo_key') ||
      keySecret.includes('demo_secret')
    ) {
      throw new InternalServerErrorException(
        'Razorpay API credentials are not configured on the server.',
      );
    }

    return { keyId, keySecret };
  }

  async createRazorpayOrder(orderNumber: string) {
    const order = await this.prisma.order.findUnique({
      where: { orderNumber },
      include: { shop: true },
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    if (
      order.paymentStatus === PaymentStatus.SUCCESS &&
      order.status === OrderStatus.PAID
    ) {
      throw new BadRequestException('Order is already paid');
    }

    const { keyId, keySecret } = await this.getRazorpayCredentials();
    const amountPaise = Math.max(100, Math.round((order.total || 1) * 100));
    const basicAuth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');

    const response = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${basicAuth}`,
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: order.orderNumber,
        notes: {
          orderNumber: order.orderNumber,
          shopId: order.shopId,
          shopName: order.shop.name,
        },
      }),
    });

    const rzpBody: any = await response.json();
    if (!response.ok || !rzpBody?.id) {
      throw new BadRequestException(
        rzpBody?.error?.description ||
          'Failed to initialize Razorpay payment order',
      );
    }

    return {
      keyId,
      razorpayOrderId: rzpBody.id,
      amount: rzpBody.amount,
      currency: rzpBody.currency || 'INR',
      orderNumber: order.orderNumber,
      shopName: order.shop.name,
    };
  }

  async verifyRazorpayPayment(
    orderNumber: string,
    dto: {
      razorpay_order_id: string;
      razorpay_payment_id: string;
      razorpay_signature: string;
    },
  ) {
    if (
      !dto?.razorpay_order_id ||
      !dto?.razorpay_payment_id ||
      !dto?.razorpay_signature
    ) {
      throw new BadRequestException('Incomplete Razorpay verification payload');
    }

    const { keySecret } = await this.getRazorpayCredentials();
    const expectedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(`${dto.razorpay_order_id}|${dto.razorpay_payment_id}`)
      .digest('hex');

    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    const actualBuf = Buffer.from(dto.razorpay_signature, 'utf8');
    const isValid =
      expectedBuf.length === actualBuf.length &&
      crypto.timingSafeEqual(expectedBuf, actualBuf);

    if (!isValid) {
      throw new BadRequestException(
        'Invalid Razorpay payment signature verification failed',
      );
    }

    return this.confirmOrderAndQueuePrint(orderNumber, {
      provider: PaymentProvider.RAZORPAY,
      providerOrderId: dto.razorpay_order_id,
      providerPaymentId: dto.razorpay_payment_id,
      methodLabel: 'RAZORPAY',
    });
  }

  async confirmCodOrder(orderNumber: string) {
    const txId = `COD-${orderNumber}-${Date.now().toString().slice(-6)}`;
    return this.confirmOrderAndQueuePrint(orderNumber, {
      provider: PaymentProvider.DEMO,
      providerPaymentId: txId,
      methodLabel: 'COD',
    });
  }

  async markOrderPaid(orderNumber: string, transactionId?: string) {
    const txId =
      transactionId ||
      `TXN-UPI-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    return this.confirmOrderAndQueuePrint(orderNumber, {
      provider: PaymentProvider.PHONEPE,
      providerPaymentId: txId,
      methodLabel: 'UPI',
    });
  }

  private async confirmOrderAndQueuePrint(
    orderNumber: string,
    paymentInfo: {
      provider: PaymentProvider;
      providerOrderId?: string;
      providerPaymentId: string;
      methodLabel: string;
    },
  ) {
    const order = await this.prisma.order.findUnique({
      where: { orderNumber },
      include: {
        shop: true,
        configuration: true,
      },
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    if (
      order.paymentStatus === PaymentStatus.SUCCESS &&
      order.status === OrderStatus.PAID
    ) {
      return order;
    }

    const paymentIdemKey = `PAY-IDEM-${order.orderNumber}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const jobJobId = `PJ-${order.orderNumber}-${Date.now().toString().slice(-4)}`;
    const printJobIdemKey = `PJ-IDEM-${order.orderNumber}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

    // 1. Record Payment if not already recorded
    try {
      const existingPayment = await this.prisma.payment.findFirst({
        where: { orderId: order.id, status: PaymentStatus.SUCCESS },
      });

      if (!existingPayment) {
        await this.prisma.payment.create({
          data: {
            orderId: order.id,
            amount: order.total,
            currency: 'INR',
            status: PaymentStatus.SUCCESS,
            provider: paymentInfo.provider,
            providerOrderId: paymentInfo.providerOrderId,
            providerPaymentId: paymentInfo.providerPaymentId,
            idempotencyKey: paymentIdemKey,
            rawWebhookData: JSON.stringify({ method: paymentInfo.methodLabel }),
            verifiedAt: new Date(),
          },
        });
      }
    } catch (payErr: any) {
      // Ignore duplicate payment creation error
    }

    // 2. Find ready printer for shop
    const printer = await this.prisma.printer.findFirst({
      where: { shopId: order.shopId, status: PrinterStatus.READY },
    });

    // 3. Create Print Job in Queue (Ready for Desktop Agent) if not existing
    try {
      const existingJob = await this.prisma.printJob.findFirst({
        where: { orderId: order.id },
      });

      if (!existingJob) {
        await this.prisma.printJob.create({
          data: {
            jobId: jobJobId,
            orderId: order.id,
            printerId: printer ? printer.id : undefined,
            status: PrintJobStatus.QUEUED,
            idempotencyKey: printJobIdemKey,
            startedAt: new Date(),
          },
        });
      } else {
        await this.prisma.printJob.update({
          where: { id: existingJob.id },
          data: { status: PrintJobStatus.QUEUED },
        });
      }
    } catch (jobErr: any) {
      // Ignore duplicate job creation error
    }

    // 4. Update Order status to PAID & QUEUED
    const updatedOrder = await this.prisma.order.update({
      where: { id: order.id },
      data: {
        status: OrderStatus.PAID,
        paymentStatus: PaymentStatus.SUCCESS,
        printStatus: PrintJobStatus.QUEUED,
      },
      include: {
        configuration: true,
        payments: true,
        printJobs: true,
      },
    });

    return {
      ...updatedOrder,
      paymentMethod: paymentInfo.methodLabel,
    };
  }
}
