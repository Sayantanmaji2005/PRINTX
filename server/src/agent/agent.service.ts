import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../database/prisma.service';
import { StorageService } from '../storage/storage.service';
import { PrintImpositionService } from './print-imposition.service';
import { AgentStatus, PrinterStatus, PrintJobStatus, OrderStatus } from '@prisma/client';

export interface AgentHeartbeatDto {
  shopSlug: string;
  agentName: string;
  hostname?: string;
  ipAddress?: string;
  version?: string;
  printers: Array<{
    name: string;
    driverName?: string;
    isDefault?: boolean;
    status?: string;
    isOnline?: boolean;
  }>;
}

@Injectable()
export class AgentService {
  constructor(
    private prisma: PrismaService,
    private storageService: StorageService,
    private imposition: PrintImpositionService,
  ) {}

  async handleHeartbeat(dto: AgentHeartbeatDto) {
    const shop = await this.prisma.shop.findUnique({
      where: { slug: dto.shopSlug },
    });

    if (!shop) {
      throw new NotFoundException(`Shop with slug "${dto.shopSlug}" not found`);
    }

    // 1. Upsert PrintAgent entry
    const tokenHash = `agent-${dto.shopSlug}`;
    const agent = await this.prisma.printAgent.upsert({
      where: { tokenHash },
      create: {
        shopId: shop.id,
        name: dto.agentName || 'Shop Desktop Agent',
        tokenHash,
        version: dto.version || '1.0.0',
        hostname: dto.hostname || 'Local-PC',
        ipAddress: dto.ipAddress || '127.0.0.1',
        status: AgentStatus.ONLINE,
        lastHeartbeatAt: new Date(),
      },
      update: {
        name: dto.agentName || 'Shop Desktop Agent',
        version: dto.version || '1.0.0',
        hostname: dto.hostname || 'Local-PC',
        ipAddress: dto.ipAddress || '127.0.0.1',
        status: AgentStatus.ONLINE,
        lastHeartbeatAt: new Date(),
      },
    });

    // 2. Sync detected local printers into DB
    if (dto.printers && dto.printers.length > 0) {
      for (const p of dto.printers) {
        const existing = await this.prisma.printer.findFirst({
          where: { shopId: shop.id, name: p.name },
        });

        const printerStatus = p.isOnline === false ? PrinterStatus.OFFLINE : PrinterStatus.READY;

        if (existing) {
          await this.prisma.printer.update({
            where: { id: existing.id },
            data: {
              driverName: p.driverName || existing.driverName,
              status: printerStatus,
              isDefault: p.isDefault ?? existing.isDefault,
              lastSeenAt: new Date(),
            },
          });
        } else {
          await this.prisma.printer.create({
            data: {
              shopId: shop.id,
              name: p.name,
              driverName: p.driverName,
              connectionType: 'USB',
              status: printerStatus,
              isDefault: p.isDefault ?? false,
              capabilities: JSON.stringify({
                supportedSizes: ['A4', 'LETTER'],
                duplex: true,
              }),
              lastSeenAt: new Date(),
            },
          });
        }
      }
    }

    return {
      success: true,
      agentId: agent.id,
      shopName: shop.name,
      status: agent.status,
      timestamp: new Date().toISOString(),
    };
  }

  async getPendingJobs(shopSlug: string) {
    const shop = await this.prisma.shop.findUnique({
      where: { slug: shopSlug },
    });

    if (!shop) {
      throw new NotFoundException(`Shop ${shopSlug} not found`);
    }

    // Find orders that are paid and have pending/queued print jobs
    const pendingOrders = await this.prisma.order.findMany({
      where: {
        shopId: shop.id,
        paymentStatus: 'SUCCESS',
        printStatus: { in: [PrintJobStatus.WAITING, PrintJobStatus.QUEUED] },
      },
      include: {
        document: true,
        configuration: true,
        printJobs: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    return pendingOrders.map((ord) => {
      const layout = this.imposition.parseLayoutConfig({
        notes: ord.configuration?.customNotes,
        paperSize: ord.configuration?.paperSize,
        orientation: ord.configuration?.orientation,
        detectedOrientation: ord.document.detectedOrientation,
      });

      const preparedNeeded = this.imposition.needsPreparedPdf(
        ord.document.mimeType,
        layout,
        ord.configuration?.pageRange,
      );

      const rawPageCount = ord.configuration?.totalPages || ord.document.pageCount || 1;
      const effectiveTotalPages = preparedNeeded
        ? this.imposition.computeImposedSideCount(rawPageCount, layout)
        : rawPageCount;

      const resolvedFileKey = preparedNeeded
        ? `${ord.orderNumber}_prepared.pdf`
        : ord.document.fileKey;

      const resolvedDownloadUrl = preparedNeeded
        ? `/api/agent/jobs/${encodeURIComponent(ord.orderNumber)}/prepared`
        : `/api/documents/file/${ord.document.fileKey}`;

      return {
        orderId: ord.id,
        orderNumber: ord.orderNumber,
        jobId: ord.printJobs[0]?.jobId || `PJ-${ord.orderNumber}-1`,
        documentId: ord.documentId,
        documentName: ord.document.originalName,
        fileKey: resolvedFileKey,
        downloadUrl: resolvedDownloadUrl,
        config: {
          paperSize: layout.paperSize,
          colorMode: ord.configuration?.colorMode || 'BW',
          printSide: ord.configuration?.printSide || 'SINGLE',
          copies: ord.configuration?.copies || 1,
          pageRange: preparedNeeded ? 'all' : ord.configuration?.pageRange || 'all',
          totalPages: effectiveTotalPages,
          handlingMode: layout.handlingMode,
          pagesPerSheet: layout.pagesPerSheet,
          pageOrder: layout.pageOrder,
          pageBorder: layout.pageBorder,
          fillGrid: layout.fillGrid,
          isPreparedPdf: preparedNeeded,
          orientation:
            layout.handlingMode === 'BOOKLET'
              ? 'LANDSCAPE'
              : !ord.configuration?.orientation || ord.configuration.orientation === 'AUTO'
              ? ord.document.mimeType === 'application/pdf' || preparedNeeded
                ? layout.orientation
                : 'AUTO'
              : ord.configuration.orientation,
          detectedOrientation: ord.document.detectedOrientation || 'PORTRAIT',
          notes: ord.configuration?.customNotes || '',
        },
        createdAt: ord.createdAt,
      };
    });
  }

  async getPreparedOrderFile(orderNumber: string, duplexPass?: 'front' | 'back'): Promise<{
    buffer: Buffer;
    mimeType: string;
    fileName: string;
  }> {
    const order = await this.prisma.order.findUnique({
      where: { orderNumber },
      include: {
        document: true,
        configuration: true,
      },
    });

    if (!order || !order.document) {
      throw new NotFoundException(`Order ${orderNumber} or document not found`);
    }

    const sourceBuffer = await this.storageService.getFileBuffer(order.document.fileKey);
    const layout = this.imposition.parseLayoutConfig({
      notes: order.configuration?.customNotes,
      paperSize: order.configuration?.paperSize,
      orientation: order.configuration?.orientation,
      detectedOrientation: order.document.detectedOrientation,
    });

    const prepared = await this.imposition.generatePreparedPdf({
      cacheKey: `${order.orderNumber}:${order.updatedAt.getTime()}`,
      sourceBuffer,
      mimeType: order.document.mimeType,
      pageRange: order.configuration?.pageRange,
      layout,
      duplexPass,
    });

    if (prepared) {
      return {
        buffer: prepared.buffer,
        mimeType: prepared.mimeType,
        fileName: `${order.orderNumber}_${duplexPass || 'prepared'}.pdf`,
      };
    }

    return {
      buffer: sourceBuffer,
      mimeType: order.document.mimeType || 'application/octet-stream',
      fileName: order.document.fileKey,
    };
  }

  getSumatraPdfPath(): string {
    const candidates = [
      path.resolve(process.cwd(), 'agent', 'SumatraPDF.exe'),
      path.resolve(process.cwd(), '..', 'agent', 'SumatraPDF.exe'),
      path.resolve(__dirname, '..', '..', '..', 'agent', 'SumatraPDF.exe'),
      path.resolve(__dirname, '..', '..', '..', '..', 'agent', 'SumatraPDF.exe'),
    ];
    const found = candidates.find((p) => fs.existsSync(p));
    if (!found) {
      throw new NotFoundException('SumatraPDF.exe binary not found on server');
    }
    return found;
  }

  async updateJobStatus(dto: {
    orderNumber: string;
    jobId?: string;
    status: 'PRINTING' | 'PRINTED' | 'FAILED';
    printerName?: string;
    errorMessage?: string;
  }) {
    const order = await this.prisma.order.findUnique({
      where: { orderNumber: dto.orderNumber },
      include: { printJobs: true },
    });

    if (!order) {
      throw new NotFoundException(`Order ${dto.orderNumber} not found`);
    }

    const printJobStatus =
      dto.status === 'PRINTED'
        ? PrintJobStatus.PRINTED
        : dto.status === 'PRINTING'
        ? PrintJobStatus.PRINTING
        : PrintJobStatus.FAILED;

    const orderStatus =
      dto.status === 'PRINTED'
        ? OrderStatus.PRINTED
        : dto.status === 'PRINTING'
        ? OrderStatus.PRINTING
        : OrderStatus.FAILED;

    // Update PrintJob
    if (order.printJobs.length > 0) {
      await this.prisma.printJob.update({
        where: { id: order.printJobs[0].id },
        data: {
          status: printJobStatus,
          errorMessage: dto.errorMessage,
          completedAt: dto.status === 'PRINTED' ? new Date() : undefined,
          startedAt: dto.status === 'PRINTING' ? new Date() : undefined,
        },
      });
    }

    // Update Order
    await this.prisma.order.update({
      where: { id: order.id },
      data: {
        status: orderStatus,
        printStatus: printJobStatus,
      },
    });

    return { success: true, orderNumber: dto.orderNumber, status: printJobStatus };
  }
}
