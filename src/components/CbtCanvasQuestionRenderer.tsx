import React, { useEffect, useRef } from 'react';
import { cleanFormulaString } from '../utils/itemAnalysis';

export interface CanvasOptionItem {
  label: string;
  text: string;
}

interface CbtCanvasQuestionRendererProps {
  text: string;
  questionNumber?: number;
  options?: CanvasOptionItem[];
  selectedOptionLabel?: string;
  selectedMultiLabels?: string[];
  isRevealed?: boolean;
  blackoutMessage?: string;
  opticalStrobeEnabled?: boolean;
  fontSizeScale?: number;
  className?: string;
}

/**
 * Zero-Capture Recycled HTML5 <canvas> Question & Option Renderer
 * - Eliminates raw DOM text nodes for questions AND options (blocks Circle-to-Search, Google Lens & DOM scraping)
 * - Supports Dead-Man's Switch: wipes entire canvas synchronously to pure #000000 (< 1ms) when isRevealed === false
 * - Runs lightweight 60Hz/120Hz Temporal Rolling-Shutter & Moiré Carbon Optical Modulation (#0D0D0D / #1A1A1A)
 *   so human eyes read clearly while external CMOS phone cameras suffer rolling-shutter banding & exposure drop
 */
export const CbtCanvasQuestionRenderer: React.FC<CbtCanvasQuestionRendererProps> = ({
  text,
  questionNumber,
  options,
  selectedOptionLabel,
  selectedMultiLabels,
  isRevealed = true,
  blackoutMessage = 'TAHAN JARI PADA SENSOR DI BAWAH UNTUK MEMBACA SOAL',
  opticalStrobeEnabled = true,
  fontSizeScale = 1,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const frameTickRef = useRef<number>(0);

  // Instant <1ms synchronous blackout guard before animation loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || isRevealed) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvas.width || 360, canvas.height || 220);
    ctx.restore();
  }, [isRevealed]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let isDisposed = false;

    const wrapParagraphLines = (
      ctx: CanvasRenderingContext2D,
      rawText: string,
      maxTextWidth: number
    ): string[] => {
      const normalizedText = cleanFormulaString(rawText || '');
      const paragraphs = normalizedText.split(/\r?\n/);
      const lines: string[] = [];

      const breakLongWord = (word: string): string[] => {
        const chunks: string[] = [];
        let part = '';
        for (const ch of Array.from(word)) {
          const next = part + ch;
          if (ctx.measureText(next).width > maxTextWidth && part) {
            chunks.push(part);
            part = ch;
          } else {
            part = next;
          }
        }
        if (part) chunks.push(part);
        return chunks;
      };

      for (const para of paragraphs) {
        const words = para.split(/\s+/).filter(Boolean);
        if (words.length === 0) {
          lines.push('');
          continue;
        }
        let currentLine = '';
        for (const word of words) {
          if (ctx.measureText(word).width > maxTextWidth) {
            if (currentLine) {
              lines.push(currentLine);
              currentLine = '';
            }
            const wordChunks = breakLongWord(word);
            for (let c = 0; c < wordChunks.length - 1; c++) {
              lines.push(wordChunks[c]);
            }
            currentLine = wordChunks[wordChunks.length - 1] || '';
            continue;
          }
          const testLine = currentLine ? `${currentLine} ${word}` : word;
          if (ctx.measureText(testLine).width > maxTextWidth && currentLine) {
            lines.push(currentLine);
            currentLine = word;
          } else {
            currentLine = testLine;
          }
        }
        if (currentLine) lines.push(currentLine);
      }
      return lines;
    };

    const drawFrame = (tick: number) => {
      if (isDisposed || !container || !canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssWidth = Math.max(260, container.clientWidth || 320);
      const paddingX = 14;
      const paddingY = 14;
      const qFontSize = Math.round(14.5 * fontSizeScale * 10) / 10;
      const qLineHeight = Math.round(23 * fontSizeScale);
      const optFontSize = Math.round(13 * fontSizeScale * 10) / 10;
      const optLineHeight = Math.round(20 * fontSizeScale);
      const maxTextWidth = cssWidth - paddingX * 2;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const qFontSpec = `600 ${qFontSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
      const optFontSpec = `500 ${optFontSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;

      ctx.font = qFontSpec;
      const normalizedQuestion = cleanFormulaString(text || '');
      const prefixedText = questionNumber ? `${questionNumber}. ${normalizedQuestion}` : normalizedQuestion;
      const qLines = wrapParagraphLines(ctx, prefixedText, maxTextWidth);
      if (qLines.length === 0) {
        qLines.push('Soal siap dibaca.');
      }

      // Measure optional MCQ options block inside canvas
      const wrappedOptions: Array<{ label: string; lines: string[] }> = [];
      let optionsTotalHeight = 0;
      if (options && options.length > 0) {
        ctx.font = optFontSpec;
        for (const opt of options) {
          const optLines = wrapParagraphLines(ctx, opt.text || `Opsi ${opt.label}`, maxTextWidth - 34);
          const safeLines = optLines.length > 0 ? optLines : [`Pilihan ${opt.label}`];
          wrappedOptions.push({ label: opt.label, lines: safeLines });
          optionsTotalHeight += Math.max(30, safeLines.length * optLineHeight + 12);
        }
        optionsTotalHeight += 14;
      }

      const cssHeight = Math.max(
        130,
        paddingY * 2 + qLines.length * qLineHeight + optionsTotalHeight
      );

      const targetPixelW = Math.floor(cssWidth * dpr);
      const targetPixelH = Math.floor(cssHeight * dpr);

      // Recycle existing canvas node without recreating DOM element
      if (canvas.width !== targetPixelW || canvas.height !== targetPixelH) {
        canvas.width = targetPixelW;
        canvas.height = targetPixelH;
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // DEAD-MAN'S SWITCH BLACKOUT STATE (<1ms pure #000000 wipe)
      if (!isRevealed) {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, cssWidth, cssHeight);

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = 1;
        ctx.strokeRect(8, 8, cssWidth - 16, cssHeight - 16);

        ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
        ctx.font = '700 11.5px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(blackoutMessage, cssWidth / 2, cssHeight / 2 - 8);

        ctx.fillStyle = 'rgba(16, 185, 129, 0.75)';
        ctx.font = '600 10px monospace';
        ctx.fillText('ZERO-CAPTURE DEAD-MAN SWITCH ARMED (#000000)', cssWidth / 2, cssHeight / 2 + 12);
        ctx.textAlign = 'left';
        return;
      }

      // REVEALED STATE: Calibrated Polarized Dark Surface + 60Hz/120Hz Temporal Rolling-Shutter Modulation
      const phase = tick % 2;
      const subPhase = tick % 3;

      // Polarized dark base (#0D0D0D / #0A0A0D alternation)
      ctx.fillStyle = opticalStrobeEnabled && phase === 1 ? '#0B0B0D' : '#0D0D0D';
      ctx.fillRect(0, 0, cssWidth, cssHeight);

      if (opticalStrobeEnabled) {
        // High-frequency Moiré interference carbon stripes (#1A1A1A) that phase-shift every frame
        ctx.fillStyle = phase === 0 ? 'rgba(26, 26, 26, 0.85)' : 'rgba(22, 22, 26, 0.55)';
        const stripeStep = 4;
        const offset = phase * 2;
        for (let y = offset; y < cssHeight; y += stripeStep) {
          ctx.fillRect(0, y, cssWidth, 1.5);
        }

        // Subtle rolling-shutter luminance band to disrupt smartphone CMOS AE/shutter lock
        const bandY = ((tick * 29) % Math.max(60, cssHeight + 40)) - 20;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
        ctx.fillRect(0, bandY, cssWidth, 18);

        // Micro diagonal interference dots
        ctx.fillStyle = subPhase === 0 ? 'rgba(148, 163, 184, 0.07)' : 'rgba(56, 189, 248, 0.04)';
        for (let x = (tick % 4) * 5 + 8; x < cssWidth; x += 22) {
          for (let y = (tick % 3) * 4 + 8; y < cssHeight; y += 18) {
            ctx.fillRect(x, y, 1.2, 1.2);
          }
        }
      }

      // Draw Question Text with high human-eye legibility & slight sub-frame strobe contrast
      ctx.font = qFontSpec;
      ctx.textBaseline = 'top';
      ctx.fillStyle = opticalStrobeEnabled && phase === 1 ? '#CBD5E1' : '#E2E8F0';
      qLines.forEach((line, idx) => {
        ctx.fillText(line, paddingX, paddingY + idx * qLineHeight);
      });

      // Draw Protected Option Texts on the same Canvas if provided
      if (wrappedOptions.length > 0) {
        let curY = paddingY + qLines.length * qLineHeight + 10;

        // Divider
        ctx.fillStyle = 'rgba(148, 163, 184, 0.2)';
        ctx.fillRect(paddingX, curY - 4, maxTextWidth, 1);
        curY += 6;

        for (const opt of wrappedOptions) {
          const isPicked =
            selectedOptionLabel === opt.label ||
            (Array.isArray(selectedMultiLabels) && selectedMultiLabels.includes(opt.label));

          const boxH = opt.lines.length * optLineHeight + 8;

          if (isPicked) {
            ctx.fillStyle = 'rgba(79, 70, 229, 0.26)';
            ctx.fillRect(paddingX - 2, curY - 2, maxTextWidth + 4, boxH);
            ctx.strokeStyle = 'rgba(129, 140, 248, 0.8)';
            ctx.lineWidth = 1;
            ctx.strokeRect(paddingX - 2, curY - 2, maxTextWidth + 4, boxH);
          }

          // Option letter pill inside canvas
          ctx.fillStyle = isPicked ? '#6366F1' : '#1F2937';
          ctx.fillRect(paddingX + 2, curY + 2, 22, 20);
          ctx.fillStyle = isPicked ? '#FFFFFF' : '#94A3B8';
          ctx.font = `700 11.5px monospace`;
          ctx.fillText(opt.label, paddingX + 9, curY + 5);

          // Option text lines
          ctx.font = optFontSpec;
          ctx.fillStyle = isPicked ? '#F8FAFC' : phase === 1 ? '#94A3B8' : '#CBD5E1';
          opt.lines.forEach((line, lIdx) => {
            ctx.fillText(line, paddingX + 32, curY + 3 + lIdx * optLineHeight);
          });

          curY += boxH + 4;
        }
      }
    };

    // Initial synchronous draw
    drawFrame(frameTickRef.current);

    let lastStrobeTime = 0;
    const loop = (timestamp: number) => {
      if (isDisposed) return;
      if (isRevealed && opticalStrobeEnabled) {
        // ~30-60Hz visual phase cadence to stay sharp & energy-efficient on mobile GPUs
        if (timestamp - lastStrobeTime >= 32) {
          lastStrobeTime = timestamp;
          frameTickRef.current = (frameTickRef.current + 1) % 60;
          drawFrame(frameTickRef.current);
        }
        rafIdRef.current = window.requestAnimationFrame(loop);
      }
    };

    if (isRevealed && opticalStrobeEnabled) {
      rafIdRef.current = window.requestAnimationFrame(loop);
    }

    const handleResize = () => drawFrame(frameTickRef.current);
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    resizeObserver?.observe(container);
    window.addEventListener('resize', handleResize);

    return () => {
      isDisposed = true;
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
    };
  }, [
    text,
    questionNumber,
    options,
    selectedOptionLabel,
    selectedMultiLabels,
    isRevealed,
    blackoutMessage,
    opticalStrobeEnabled,
    fontSizeScale,
  ]);

  return (
    <div
      ref={containerRef}
      className={`w-full rounded-2xl overflow-hidden bg-black border border-slate-800 cbt-lockdown-surface ${className}`}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
    >
      <canvas
        ref={canvasRef}
        className="block w-full pointer-events-none select-none"
        aria-label="Konten Soal Terproteksi Canvas"
      />
    </div>
  );
};
