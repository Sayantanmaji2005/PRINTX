import { Injectable, Logger } from '@nestjs/common';
import { PDFDocument, rgb } from 'pdf-lib';
import { PaperSize, PageOrientation } from '@prisma/client';

export type HandlingMode = 'SIZE' | 'POSTER' | 'MULTIPLE' | 'BOOKLET';
export type NUpCount = 1 | 2 | 4 | 6 | 9 | 16;

export interface ParsedLayoutConfig {
  handlingMode: HandlingMode;
  pagesPerSheet: NUpCount;
  pageOrder: 'H' | 'V';
  pageBorder: boolean;
  fillGrid: boolean;
  posterTiles: 2 | 4;
  scaleMode: 'FIT' | 'ACTUAL' | 'SHRINK' | 'CUSTOM';
  customScalePercent: number;
  reversePages: boolean;
  paperSize: 'A4' | 'A3' | 'A5' | 'LETTER' | 'LEGAL';
  orientation: 'AUTO' | 'PORTRAIT' | 'LANDSCAPE';
}

const PAPER_POINTS: Record<string, [number, number]> = {
  A4: [595.28, 841.89],
  A3: [841.89, 1190.55],
  A5: [419.53, 595.28],
  LETTER: [612, 792],
  LEGAL: [612, 1008],
};

@Injectable()
export class PrintImpositionService {
  private readonly logger = new Logger(PrintImpositionService.name);
  private readonly cache = new Map<string, { buffer: Buffer; pageCount: number; ts: number }>();

  parseLayoutConfig(params: {
    notes?: string | null;
    paperSize?: PaperSize | string | null;
    orientation?: PageOrientation | string | null;
    detectedOrientation?: PageOrientation | string | null;
  }): ParsedLayoutConfig {
    const notes = (params.notes || '').toString();

    const modeMatch = notes.match(/HMode:(SIZE|POSTER|MULTIPLE|BOOKLET)/i);
    const nupMatch = notes.match(/NUp:(1|2|4|6|9|16)/i);
    const orderMatch = notes.match(/NUpOrder:(H|V)/i);
    const borderMatch = notes.match(/PageBorder:(0|1|true|false)/i);
    const fillMatch = notes.match(/FillGrid:(0|1|true|false)/i);
    const posterMatch = notes.match(/PosterTiles:(2|4)/i);
    const scaleMatch = notes.match(/Scale:(\d+)%/i);
    const paperMatch = notes.match(/Paper:(A4|A3|A5|LETTER|LEGAL)\b/i);

    const parsedNup = nupMatch ? (parseInt(nupMatch[1], 10) as NUpCount) : 1;
    let handlingMode: HandlingMode = modeMatch
      ? (modeMatch[1].toUpperCase() as HandlingMode)
      : parsedNup > 1
      ? 'MULTIPLE'
      : 'SIZE';

    const pagesPerSheet: NUpCount =
      handlingMode === 'BOOKLET' ? 2 : handlingMode === 'MULTIPLE' ? (parsedNup > 1 ? parsedNup : 2) : 1;

    let scaleMode: ParsedLayoutConfig['scaleMode'] = 'FIT';
    let customScalePercent = 100;
    if (scaleMatch) {
      scaleMode = 'CUSTOM';
      customScalePercent = Math.max(25, Math.min(200, parseInt(scaleMatch[1], 10) || 100));
    } else if (/ActualSize/i.test(notes)) {
      scaleMode = 'ACTUAL';
    } else if (/ShrinkFit/i.test(notes)) {
      scaleMode = 'SHRINK';
    }

    const rawOrient = (params.orientation || 'AUTO').toString().toUpperCase();
    const detected = (params.detectedOrientation || 'PORTRAIT').toString().toUpperCase();
    const effectiveOrient =
      rawOrient === 'LANDSCAPE' || rawOrient === 'PORTRAIT'
        ? (rawOrient as 'PORTRAIT' | 'LANDSCAPE')
        : detected === 'LANDSCAPE'
        ? 'LANDSCAPE'
        : 'PORTRAIT';

    const paperRaw = (paperMatch?.[1] || params.paperSize || 'A4').toString().toUpperCase();
    const paperSize = (['A4', 'A3', 'A5', 'LETTER', 'LEGAL'].includes(paperRaw) ? paperRaw : 'A4') as ParsedLayoutConfig['paperSize'];

    return {
      handlingMode,
      pagesPerSheet,
      pageOrder: orderMatch && orderMatch[1].toUpperCase() === 'V' ? 'V' : 'H',
      pageBorder: Boolean(borderMatch && (borderMatch[1] === '1' || borderMatch[1].toLowerCase() === 'true')),
      fillGrid: Boolean(fillMatch && (fillMatch[1] === '1' || fillMatch[1].toLowerCase() === 'true')),
      posterTiles: posterMatch && posterMatch[1] === '2' ? 2 : 4,
      scaleMode,
      customScalePercent,
      reversePages: /\bReverse\b/i.test(notes),
      paperSize,
      orientation: effectiveOrient,
    };
  }

  expandPageNumbers(pageRange: string | undefined | null, totalPages: number, reversePages = false): number[] {
    const total = Math.max(1, totalPages || 1);
    const clean = (pageRange || 'all').toString().replace(/\s+/g, '').toLowerCase();
    let result: number[] = [];

    if (!clean || clean === 'all') {
      result = Array.from({ length: total }, (_, i) => i + 1);
    } else if (clean === 'odd') {
      result = Array.from({ length: total }, (_, i) => i + 1).filter((p) => p % 2 === 1);
    } else if (clean === 'even') {
      result = Array.from({ length: total }, (_, i) => i + 1).filter((p) => p % 2 === 0);
    } else {
      const set = new Set<number>();
      for (const part of clean.split(',')) {
        if (!part) continue;
        const m = part.match(/^(\d+)-(\d+)$/);
        if (m) {
          const a = parseInt(m[1], 10);
          const b = parseInt(m[2], 10);
          const lo = Math.max(1, Math.min(a, b));
          const hi = Math.min(total, Math.max(a, b));
          for (let p = lo; p <= hi; p++) set.add(p);
        } else if (/^\d+$/.test(part)) {
          const n = parseInt(part, 10);
          if (n >= 1 && n <= total) set.add(n);
        }
      }
      result = Array.from(set).sort((a, b) => a - b);
      if (result.length === 0) result = Array.from({ length: total }, (_, i) => i + 1);
    }

    return reversePages ? result.reverse() : result;
  }

  computeImposedSideCount(selectedPageCount: number, layout: ParsedLayoutConfig): number {
    if (layout.handlingMode === 'MULTIPLE' && layout.pagesPerSheet > 1) {
      if (selectedPageCount === 1 && layout.fillGrid) return 1;
      return Math.max(1, Math.ceil(selectedPageCount / layout.pagesPerSheet));
    }
    if (layout.handlingMode === 'BOOKLET') {
      const padded = Math.ceil(Math.max(1, selectedPageCount) / 4) * 4;
      return padded / 2;
    }
    if (layout.handlingMode === 'POSTER') {
      return selectedPageCount * layout.posterTiles;
    }
    return selectedPageCount;
  }

  needsPreparedPdf(mimeType: string, layout: ParsedLayoutConfig, pageRange?: string | null): boolean {
    const isPdf = mimeType === 'application/pdf';
    const isSupportedImg = mimeType.startsWith('image/');
    if (!isPdf && !isSupportedImg) return false;

    if (layout.handlingMode !== 'SIZE') return true;
    if (layout.reversePages) return true;
    if (layout.scaleMode === 'CUSTOM' && layout.customScalePercent !== 100) return true;
    if (layout.paperSize === 'A5') return true;
    if (isPdf && pageRange && pageRange.trim().toLowerCase() !== 'all') return true;
    return false;
  }

  private getGridDimensions(nUp: NUpCount, isLandscape: boolean): { cols: number; rows: number } {
    switch (nUp) {
      case 2:
        return isLandscape ? { cols: 2, rows: 1 } : { cols: 1, rows: 2 };
      case 4:
        return { cols: 2, rows: 2 };
      case 6:
        return isLandscape ? { cols: 3, rows: 2 } : { cols: 2, rows: 3 };
      case 9:
        return { cols: 3, rows: 3 };
      case 16:
        return { cols: 4, rows: 4 };
      default:
        return { cols: 1, rows: 1 };
    }
  }

  private getSheetSize(paperSize: string, isLandscape: boolean): [number, number] {
    const [w, h] = PAPER_POINTS[paperSize] || PAPER_POINTS.A4;
    return isLandscape ? [h, w] : [w, h];
  }

  private isJpegBuffer(buf: Buffer): boolean {
    return buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8;
  }

  private isPngBuffer(buf: Buffer): boolean {
    return buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }

  async generatePreparedPdf(params: {
    cacheKey: string;
    sourceBuffer: Buffer;
    mimeType: string;
    pageRange?: string | null;
    layout: ParsedLayoutConfig;
    duplexPass?: 'front' | 'back';
  }): Promise<{ buffer: Buffer; pageCount: number; mimeType: string; ext: string } | null> {
    const cacheKey = params.duplexPass ? `${params.cacheKey}:${params.duplexPass}` : params.cacheKey;
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
      return { buffer: cached.buffer, pageCount: cached.pageCount, mimeType: 'application/pdf', ext: '.pdf' };
    }

    const { sourceBuffer, mimeType, pageRange, layout } = params;
    const isPdf = mimeType === 'application/pdf';
    const isJpg = this.isJpegBuffer(sourceBuffer);
    const isPng = this.isPngBuffer(sourceBuffer);

    if (!isPdf && !isJpg && !isPng) {
      return null;
    }

    const outDoc = await PDFDocument.create();
    const isLandscape =
      layout.handlingMode === 'BOOKLET' ? true : layout.orientation === 'LANDSCAPE';
    const [sheetW, sheetH] = this.getSheetSize(layout.paperSize, isLandscape);

    if (isPdf) {
      const srcDoc = await PDFDocument.load(sourceBuffer, { ignoreEncryption: true });
      const totalSrcPages = srcDoc.getPageCount();
      const selectedNums = this.expandPageNumbers(pageRange, totalSrcPages, layout.reversePages);
      const selectedIndices = selectedNums.map((n) => n - 1);

      if (layout.handlingMode === 'MULTIPLE' && layout.pagesPerSheet > 1) {
        await this.renderPdfNUp(outDoc, srcDoc, selectedIndices, sheetW, sheetH, isLandscape, layout);
      } else if (layout.handlingMode === 'BOOKLET') {
        await this.renderPdfBooklet(outDoc, srcDoc, selectedIndices, sheetW, sheetH, layout);
      } else if (layout.handlingMode === 'POSTER') {
        await this.renderPdfPoster(outDoc, srcDoc, selectedIndices, sheetW, sheetH, isLandscape, layout);
      } else {
        await this.renderPdfSinglePerSheet(outDoc, srcDoc, selectedIndices, sheetW, sheetH, layout);
      }
    } else {
      const embeddedImg = isJpg
        ? await outDoc.embedJpg(sourceBuffer)
        : await outDoc.embedPng(sourceBuffer);
      const imgDims = embeddedImg.scale(1);

      if (layout.handlingMode === 'MULTIPLE' && layout.pagesPerSheet > 1) {
        const count = layout.fillGrid ? layout.pagesPerSheet : 1;
        this.renderImageNUp(outDoc, embeddedImg, imgDims.width, imgDims.height, count, sheetW, sheetH, isLandscape, layout);
      } else if (layout.handlingMode === 'POSTER') {
        this.renderImagePoster(outDoc, embeddedImg, imgDims.width, imgDims.height, sheetW, sheetH, isLandscape, layout);
      } else {
        const page = outDoc.addPage([sheetW, sheetH]);
        const margin = 12;
        const availW = sheetW - margin * 2;
        const availH = sheetH - margin * 2;
        const baseScale = Math.min(availW / imgDims.width, availH / imgDims.height);
        const factor = layout.scaleMode === 'CUSTOM' ? layout.customScalePercent / 100 : 1;
        const drawW = imgDims.width * baseScale * factor;
        const drawH = imgDims.height * baseScale * factor;
        page.drawImage(embeddedImg, {
          x: (sheetW - drawW) / 2,
          y: (sheetH - drawH) / 2,
          width: drawW,
          height: drawH,
        });
      }
    }

    let finalDoc = outDoc;
    if (params.duplexPass && outDoc.getPageCount() >= 2) {
      const splitDoc = await PDFDocument.create();
      const totalOut = outDoc.getPageCount();
      const pickIdx = [];
      for (let idx = 0; idx < totalOut; idx++) {
        if (params.duplexPass === 'front' && idx % 2 === 0) pickIdx.push(idx);
        if (params.duplexPass === 'back' && idx % 2 === 1) pickIdx.push(idx);
      }
      if (pickIdx.length > 0) {
        const copied = await splitDoc.copyPages(outDoc, pickIdx);
        copied.forEach((p) => splitDoc.addPage(p));
        finalDoc = splitDoc;
      }
    }

    const bytes = await finalDoc.save({ useObjectStreams: false });
    const buffer = Buffer.from(bytes);
    const pageCount = finalDoc.getPageCount();

    if (this.cache.size >= 15) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(cacheKey, { buffer, pageCount, ts: Date.now() });

    this.logger.log(
      `Prepared PDF [${params.cacheKey}]: mode=${layout.handlingMode} nUp=${layout.pagesPerSheet} pages=${pageCount} bytes=${buffer.length}`,
    );

    return { buffer, pageCount, mimeType: 'application/pdf', ext: '.pdf' };
  }

  private async safeEmbedPages(outDoc: PDFDocument, pages: any[], boxes?: any[]) {
    for (const p of pages) {
      try {
        if (!p.node?.Contents?.()) {
          p.drawRectangle({ x: 0, y: 0, width: 0.1, height: 0.1, opacity: 0 });
        }
      } catch {}
    }
    return boxes ? outDoc.embedPages(pages, boxes) : outDoc.embedPages(pages);
  }

  private async renderPdfSinglePerSheet(
    outDoc: PDFDocument,
    srcDoc: PDFDocument,
    indices: number[],
    sheetW: number,
    sheetH: number,
    layout: ParsedLayoutConfig,
  ) {
    const margin = layout.scaleMode === 'ACTUAL' ? 0 : 12;
    const availW = sheetW - margin * 2;
    const availH = sheetH - margin * 2;
    const embedded = await this.safeEmbedPages(outDoc, indices.map((i) => srcDoc.getPage(i)));

    for (const ep of embedded) {
      const page = outDoc.addPage([sheetW, sheetH]);
      const baseScale =
        layout.scaleMode === 'ACTUAL'
          ? 1
          : layout.scaleMode === 'SHRINK'
          ? Math.min(1, availW / ep.width, availH / ep.height)
          : Math.min(availW / ep.width, availH / ep.height);
      const factor = layout.scaleMode === 'CUSTOM' ? layout.customScalePercent / 100 : 1;
      const drawW = ep.width * baseScale * factor;
      const drawH = ep.height * baseScale * factor;
      page.drawPage(ep, {
        x: (sheetW - drawW) / 2,
        y: (sheetH - drawH) / 2,
        width: drawW,
        height: drawH,
      });
    }
  }

  private async renderPdfNUp(
    outDoc: PDFDocument,
    srcDoc: PDFDocument,
    indices: number[],
    sheetW: number,
    sheetH: number,
    isLandscape: boolean,
    layout: ParsedLayoutConfig,
  ) {
    const { cols, rows } = this.getGridDimensions(layout.pagesPerSheet, isLandscape);
    const perSheet = cols * rows;
    const outerMargin = 16;
    const gap = 8;
    const cellW = (sheetW - outerMargin * 2 - gap * (cols - 1)) / cols;
    const cellH = (sheetH - outerMargin * 2 - gap * (rows - 1)) / rows;

    const effectiveIndices =
      indices.length === 1 && layout.fillGrid
        ? Array.from({ length: perSheet }, () => indices[0])
        : indices;

    for (let offset = 0; offset < effectiveIndices.length; offset += perSheet) {
      const chunk = effectiveIndices.slice(offset, offset + perSheet);
      const page = outDoc.addPage([sheetW, sheetH]);
      const embedded = await this.safeEmbedPages(outDoc, chunk.map((i) => srcDoc.getPage(i)));

      embedded.forEach((ep, slot) => {
        const col = layout.pageOrder === 'V' ? Math.floor(slot / rows) : slot % cols;
        const rowFromTop = layout.pageOrder === 'V' ? slot % rows : Math.floor(slot / cols);
        const cellX = outerMargin + col * (cellW + gap);
        const cellY = sheetH - outerMargin - (rowFromTop + 1) * cellH - rowFromTop * gap;

        const pad = layout.pageBorder ? 4 : 1;
        const scale = Math.min((cellW - pad * 2) / ep.width, (cellH - pad * 2) / ep.height);
        const drawW = ep.width * scale;
        const drawH = ep.height * scale;

        page.drawPage(ep, {
          x: cellX + (cellW - drawW) / 2,
          y: cellY + (cellH - drawH) / 2,
          width: drawW,
          height: drawH,
        });

        if (layout.pageBorder) {
          page.drawRectangle({
            x: cellX,
            y: cellY,
            width: cellW,
            height: cellH,
            borderColor: rgb(0.35, 0.4, 0.48),
            borderWidth: 0.75,
          });
        }
      });
    }
  }

  private renderImageNUp(
    outDoc: PDFDocument,
    img: any,
    imgW: number,
    imgH: number,
    count: number,
    sheetW: number,
    sheetH: number,
    isLandscape: boolean,
    layout: ParsedLayoutConfig,
  ) {
    const { cols, rows } = this.getGridDimensions(layout.pagesPerSheet, isLandscape);
    const outerMargin = 16;
    const gap = 8;
    const cellW = (sheetW - outerMargin * 2 - gap * (cols - 1)) / cols;
    const cellH = (sheetH - outerMargin * 2 - gap * (rows - 1)) / rows;
    const page = outDoc.addPage([sheetW, sheetH]);

    for (let slot = 0; slot < count; slot++) {
      const col = layout.pageOrder === 'V' ? Math.floor(slot / rows) : slot % cols;
      const rowFromTop = layout.pageOrder === 'V' ? slot % rows : Math.floor(slot / cols);
      const cellX = outerMargin + col * (cellW + gap);
      const cellY = sheetH - outerMargin - (rowFromTop + 1) * cellH - rowFromTop * gap;

      const pad = layout.pageBorder ? 4 : 1;
      const scale = Math.min((cellW - pad * 2) / imgW, (cellH - pad * 2) / imgH);
      const drawW = imgW * scale;
      const drawH = imgH * scale;

      page.drawImage(img, {
        x: cellX + (cellW - drawW) / 2,
        y: cellY + (cellH - drawH) / 2,
        width: drawW,
        height: drawH,
      });

      if (layout.pageBorder) {
        page.drawRectangle({
          x: cellX,
          y: cellY,
          width: cellW,
          height: cellH,
          borderColor: rgb(0.35, 0.4, 0.48),
          borderWidth: 0.75,
        });
      }
    }
  }

  private async renderPdfBooklet(
    outDoc: PDFDocument,
    srcDoc: PDFDocument,
    indices: number[],
    sheetW: number,
    sheetH: number,
    layout: ParsedLayoutConfig,
  ) {
    const paddedCount = Math.ceil(Math.max(1, indices.length) / 4) * 4;
    const outerMargin = 14;
    const gap = 10;
    const cellW = (sheetW - outerMargin * 2 - gap) / 2;
    const cellH = sheetH - outerMargin * 2;

    const getSlotPageIdx = (slotPos: number) =>
      slotPos < indices.length ? indices[slotPos] : -1;

    for (let k = 0; k < paddedCount / 2; k++) {
      const leftPos = k % 2 === 0 ? paddedCount - 1 - k : k;
      const rightPos = k % 2 === 0 ? k : paddedCount - 1 - k;
      const pair = [getSlotPageIdx(leftPos), getSlotPageIdx(rightPos)];
      const page = outDoc.addPage([sheetW, sheetH]);

      for (let col = 0; col < 2; col++) {
        const srcIdx = pair[col];
        if (srcIdx < 0) continue;
        const [ep] = await this.safeEmbedPages(outDoc, [srcDoc.getPage(srcIdx)]);
        const cellX = outerMargin + col * (cellW + gap);
        const scale = Math.min(cellW / ep.width, cellH / ep.height);
        const drawW = ep.width * scale;
        const drawH = ep.height * scale;
        page.drawPage(ep, {
          x: cellX + (cellW - drawW) / 2,
          y: outerMargin + (cellH - drawH) / 2,
          width: drawW,
          height: drawH,
        });
        if (layout.pageBorder) {
          page.drawRectangle({
            x: cellX,
            y: outerMargin,
            width: cellW,
            height: cellH,
            borderColor: rgb(0.35, 0.4, 0.48),
            borderWidth: 0.75,
          });
        }
      }
    }
  }

  private async renderPdfPoster(
    outDoc: PDFDocument,
    srcDoc: PDFDocument,
    indices: number[],
    sheetW: number,
    sheetH: number,
    isLandscape: boolean,
    layout: ParsedLayoutConfig,
  ) {
    const { cols, rows } =
      layout.posterTiles === 2
        ? isLandscape
          ? { cols: 2, rows: 1 }
          : { cols: 1, rows: 2 }
        : { cols: 2, rows: 2 };

    const margin = 12;
    const availW = sheetW - margin * 2;
    const availH = sheetH - margin * 2;

    for (const idx of indices) {
      const srcPage = srcDoc.getPage(idx);
      const { width: srcW, height: srcH } = srcPage.getSize();
      const tileW = srcW / cols;
      const tileH = srcH / rows;

      for (let r = rows - 1; r >= 0; r--) {
        for (let c = 0; c < cols; c++) {
          const [ep] = await this.safeEmbedPages(
            outDoc,
            [srcPage],
            [{ left: c * tileW, bottom: r * tileH, right: (c + 1) * tileW, top: (r + 1) * tileH }],
          );
          const page = outDoc.addPage([sheetW, sheetH]);
          const scale = Math.min(availW / ep.width, availH / ep.height);
          const drawW = ep.width * scale;
          const drawH = ep.height * scale;
          page.drawPage(ep, {
            x: (sheetW - drawW) / 2,
            y: (sheetH - drawH) / 2,
            width: drawW,
            height: drawH,
          });
        }
      }
    }
  }

  private renderImagePoster(
    outDoc: PDFDocument,
    img: any,
    imgW: number,
    imgH: number,
    sheetW: number,
    sheetH: number,
    isLandscape: boolean,
    layout: ParsedLayoutConfig,
  ) {
    const { cols, rows } =
      layout.posterTiles === 2
        ? isLandscape
          ? { cols: 2, rows: 1 }
          : { cols: 1, rows: 2 }
        : { cols: 2, rows: 2 };
    const margin = 12;
    const totalW = (sheetW - margin * 2) * cols;
    const totalH = (sheetH - margin * 2) * rows;
    const scale = Math.min(totalW / imgW, totalH / imgH);
    const fullW = imgW * scale;
    const fullH = imgH * scale;
    const tileDrawW = sheetW - margin * 2;
    const tileDrawH = sheetH - margin * 2;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const page = outDoc.addPage([sheetW, sheetH]);
        const offsetX = margin - c * tileDrawW + (tileDrawW * cols - fullW) / 2;
        const offsetY = margin - (rows - 1 - r) * tileDrawH + (tileDrawH * rows - fullH) / 2;
        page.drawImage(img, { x: offsetX, y: offsetY, width: fullW, height: fullH });
      }
    }
  }
}
