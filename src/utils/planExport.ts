import { SiteSummary } from '../types/planner';

export type PlanExportFormat = 'png' | 'pdf' | 'svg';

export interface PlanExportOptions {
  svgEl: SVGSVGElement;
  canvasWidth: number;
  canvasHeight: number;
  fieldSize: { width: number; height: number };
  summary: SiteSummary;
}

export function serializePlannerSvg(
  svgEl: SVGSVGElement,
  width: number,
  height: number
): string {
  const safeW = Math.max(100, Math.round(width));
  const safeH = Math.max(100, Math.round(height));
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  clone.setAttribute('width', String(safeW));
  clone.setAttribute('height', String(safeH));
  clone.setAttribute('viewBox', `0 0 ${safeW} ${safeH}`);
  return new XMLSerializer().serializeToString(clone);
}

export function generatePlanSvgBlob(
  svgEl: SVGSVGElement,
  width: number,
  height: number
): Blob {
  const source = serializePlannerSvg(svgEl, width, height);
  return new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
}

function loadSvgAsImage(svgString: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error('Не удалось преобразовать SVG чертёж в изображение.'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Не удалось сформировать файл изображения.'));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality
    );
  });
}

async function renderBlueprintSheetCanvas(
  options: PlanExportOptions,
  sheetWidth: number,
  sheetHeight: number
): Promise<HTMLCanvasElement> {
  const { svgEl, canvasWidth, canvasHeight, fieldSize, summary } = options;
  const svgSource = serializePlannerSvg(svgEl, canvasWidth, canvasHeight);
  const svgImage = await loadSvgAsImage(svgSource);

  const canvas = document.createElement('canvas');
  canvas.width = sheetWidth;
  canvas.height = sheetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Браузер не поддерживает 2D Canvas для экспорта.');
  }

  // Sheet background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, sheetWidth, sheetHeight);

  const pad = Math.round(sheetWidth * 0.025);
  const headerH = Math.round(sheetHeight * 0.075);
  const footerH = Math.round(sheetHeight * 0.085);
  const innerW = sheetWidth - pad * 2;
  const drawingTop = pad + headerH;
  const drawingH = sheetHeight - pad * 2 - headerH - footerH;

  // Outer blueprint frame
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = Math.max(2, Math.round(sheetWidth / 900));
  ctx.strokeRect(pad, pad, innerW, sheetHeight - pad * 2);

  // Header band
  ctx.fillStyle = '#F7F8F6';
  ctx.fillRect(pad + 1, pad + 1, innerW - 2, headerH - 1);
  ctx.strokeStyle = '#DCE2D8';
  ctx.lineWidth = Math.max(1.5, Math.round(sheetWidth / 1200));
  ctx.beginPath();
  ctx.moveTo(pad, drawingTop);
  ctx.lineTo(pad + innerW, drawingTop);
  ctx.stroke();

  const headerFontSize = Math.round(headerH * 0.36);
  const subFontSize = Math.round(headerH * 0.24);
  const textY = pad + Math.round(headerH * 0.62);
  let cursorX = pad + Math.round(pad * 0.8);

  // Brand name: AV (blue) poliv (green) .ru (blue)
  ctx.font = `700 ${headerFontSize}px "Manrope", "IBM Plex Sans", system-ui, sans-serif`;
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = '#0065AA';
  ctx.fillText('AV', cursorX, textY);
  cursorX += ctx.measureText('AV').width;

  ctx.fillStyle = '#45AA42';
  ctx.fillText('poliv', cursorX, textY);
  cursorX += ctx.measureText('poliv').width;

  ctx.fillStyle = '#0065AA';
  ctx.fillText('.ru', cursorX, textY);
  cursorX += ctx.measureText('.ru').width;

  ctx.fillStyle = '#475569';
  ctx.font = `500 ${subFontSize}px "IBM Plex Sans", system-ui, sans-serif`;
  ctx.fillText('  ·  План системы автополива с размерами', cursorX, textY);

  const dateStr = new Date().toLocaleDateString('ru-RU');
  const rightHeaderText = `Поле: ${fieldSize.width} × ${fieldSize.height} м  ·  ${dateStr}`;
  ctx.fillStyle = '#57665E';
  ctx.textAlign = 'right';
  ctx.fillText(rightHeaderText, pad + innerW - Math.round(pad * 0.8), textY);
  ctx.textAlign = 'left';

  // Fit SVG blueprint inside drawing box while preserving exact proportions
  const srcW = Math.max(100, canvasWidth);
  const srcH = Math.max(100, canvasHeight);
  const drawPad = Math.round(pad * 0.35);
  const availW = innerW - drawPad * 2;
  const availH = drawingH - drawPad * 2;
  const fitScale = Math.min(availW / srcW, availH / srcH);
  const dstW = srcW * fitScale;
  const dstH = srcH * fitScale;
  const dstX = pad + (innerW - dstW) / 2;
  const dstY = drawingTop + (drawingH - dstH) / 2;

  ctx.drawImage(svgImage, dstX, dstY, dstW, dstH);

  // Drawing border inside sheet
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = Math.max(1, Math.round(sheetWidth / 1400));
  ctx.strokeRect(dstX, dstY, dstW, dstH);

  // Footer engineering summary strip
  const footerTop = sheetHeight - pad - footerH;
  ctx.fillStyle = '#F7F8F6';
  ctx.fillRect(pad + 1, footerTop, innerW - 2, footerH - 1);
  ctx.strokeStyle = '#DCE2D8';
  ctx.lineWidth = Math.max(1.5, Math.round(sheetWidth / 1200));
  ctx.beginPath();
  ctx.moveTo(pad, footerTop);
  ctx.lineTo(pad + innerW, footerTop);
  ctx.stroke();

  const rotaryCount = summary.sprinklers.filter(
    (sp) => sp.kind === 'rotary'
  ).length;
  const sprayCount = summary.sprinklers.length - rotaryCount;

  const metrics = [
    { label: 'Чистая площадь полива', value: `${summary.netLawnArea} м²` },
    { label: 'Периметр полива', value: `${summary.totalPerimeter} м` },
    {
      label: 'Дождеватели',
      value: `${summary.sprinklers.length} шт. (${rotaryCount} рот. / ${sprayCount} веер.)`,
    },
    { label: 'Зон полива', value: `${summary.zonesCount}` },
    { label: 'Расход воды', value: `${summary.flowRateM3h} м³/ч` },
  ];

  const colW = innerW / metrics.length;
  const labelSize = Math.round(footerH * 0.2);
  const valSize = Math.round(footerH * 0.28);

  metrics.forEach((m, idx) => {
    const colX = pad + idx * colW;
    if (idx > 0) {
      ctx.strokeStyle = '#DCE2D8';
      ctx.beginPath();
      ctx.moveTo(colX, footerTop + Math.round(footerH * 0.16));
      ctx.lineTo(colX, footerTop + Math.round(footerH * 0.84));
      ctx.stroke();
    }
    const textPadX = colX + Math.round(colW * 0.08);
    ctx.fillStyle = '#57665E';
    ctx.font = `500 ${labelSize}px "IBM Plex Sans", system-ui, sans-serif`;
    ctx.fillText(m.label, textPadX, footerTop + Math.round(footerH * 0.39));

    ctx.fillStyle = '#141C18';
    ctx.font = `700 ${valSize}px "JetBrains Mono", "IBM Plex Sans", monospace`;
    ctx.fillText(m.value, textPadX, footerTop + Math.round(footerH * 0.74));
  });

  return canvas;
}

export async function generatePlanPngBlob(
  options: PlanExportOptions
): Promise<Blob> {
  const aspect =
    Math.max(100, options.canvasWidth) / Math.max(100, options.canvasHeight);
  const sheetWidth = 2200;
  const sheetHeight = Math.max(
    1200,
    Math.min(2600, Math.round(sheetWidth / aspect + sheetWidth * 0.14))
  );
  const canvas = await renderBlueprintSheetCanvas(
    options,
    sheetWidth,
    sheetHeight
  );
  return canvasToBlob(canvas, 'image/png');
}

function buildPdfFromJpeg(
  jpegBytes: Uint8Array,
  imgWidth: number,
  imgHeight: number,
  pageWidthPt = 841.89,
  pageHeightPt = 595.28
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteLength = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    byteLength += bytes.length;
  };
  const pushStr = (str: string) => {
    pushBytes(encoder.encode(str));
  };

  pushStr('%PDF-1.4\n');
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // 1: Catalog
  offsets[1] = byteLength;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages
  offsets[2] = byteLength;
  pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // 3: Page (A4 Landscape by default)
  offsets[3] = byteLength;
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt.toFixed(2)} ${pageHeightPt.toFixed(2)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  // 4: Embedded JPEG Image XObject
  offsets[4] = byteLength;
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgWidth} /Height ${imgHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');

  // 5: Page Content Stream drawing the image full-bleed onto the A4 sheet
  const contentStream = `q\n${pageWidthPt.toFixed(2)} 0 0 ${pageHeightPt.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
  const contentBytes = encoder.encode(contentStream);
  offsets[5] = byteLength;
  pushStr(`5 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
  pushBytes(contentBytes);
  pushStr('endstream\nendobj\n');

  // Cross-reference table
  const xrefStart = byteLength;
  pushStr('xref\n0 6\n');
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i <= 5; i++) {
    const off = String(offsets[i]).padStart(10, '0');
    pushStr(`${off} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  );

  const out = new Uint8Array(byteLength);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

export async function generatePlanPdfBlob(
  options: PlanExportOptions
): Promise<Blob> {
  // High-DPI A4 Landscape canvas (~210 DPI: 2480 x 1754 px)
  const pdfPixelWidth = 2480;
  const pdfPixelHeight = 1754;
  const canvas = await renderBlueprintSheetCanvas(
    options,
    pdfPixelWidth,
    pdfPixelHeight
  );
  const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', 0.94);
  const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
  const pdfBytes = buildPdfFromJpeg(
    jpegBytes,
    pdfPixelWidth,
    pdfPixelHeight,
    841.89,
    595.28
  );
  const pdfBuffer = pdfBytes.buffer.slice(
    pdfBytes.byteOffset,
    pdfBytes.byteOffset + pdfBytes.byteLength
  ) as ArrayBuffer;
  return new Blob([pdfBuffer], { type: 'application/pdf' });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
