import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';
import { cn } from '@/lib/utils';

/**
 * Weaves bytes into a cloth: one cell per byte. The first bytes choose the
 * medallion and thread order, and every cell takes its motif and shade from its own byte.
 */
const THREADS = ['#320c1c', '#cc3a19', '#f4aebd', '#0d6362', '#f4ac2a', '#faeff2'];

interface ClothProps {
  bytes: Uint8Array;
  cols: number;
  label: string;
  /** Index of a byte whose thread has been pulled. */
  broken?: number | null;
  onPick?: (index: number) => void;
  onHover?: (index: number | null) => void;
  animate?: boolean;
  className?: string;
}

function threadOrder(bytes: Uint8Array): string[] {
  const order = [...THREADS];
  for (let i = order.length - 1; i > 0; i--) {
    const j = (bytes[i + 2] ?? i * 7) % (i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

function drawCloth(
  ctx: CanvasRenderingContext2D,
  bytes: Uint8Array,
  cols: number,
  cell: number,
  visibleRows: number,
  broken: number | null,
  pull: number,
) {
  const rows = Math.ceil(bytes.length / cols);
  const order = threadOrder(bytes);
  const period = (bytes[0] ?? 0) & 1 || cols < 12 ? cols : cols / 2;
  const tall = rows / ((bytes[1] ?? 0) % 3 === 0 || cols < 12 ? 1 : 2);
  const ring = cols < 12 ? 1 : 2 + ((bytes[2] ?? 0) & 1);
  const bx = broken === null ? 0 : broken % cols;
  const by = broken === null ? 0 : Math.floor(broken / cols);

  ctx.clearRect(0, 0, cols * cell, rows * cell + cell);

  for (let i = 0; i < bytes.length; i++) {
    const x = i % cols;
    const y = Math.floor(i / cols);
    if (y >= visibleRows) break;
    const b = bytes[i]!;

    let px = x * cell;
    let py = y * cell;
    if (broken !== null) {
      if (i === broken) continue;
      const dx = x - bx;
      const dy = y - by;
      const dist = Math.hypot(dx, dy);
      const force = Math.max(0, 1 - dist / 9) ** 2 * pull * cell * 3.4;
      px += (dx / dist) * force;
      py += (dy / dist) * force;
    }

    const u = Math.abs(((x + 0.5) % period) - period / 2);
    const v = Math.abs(((y + 0.5) % tall) - tall / 2);
    const r = Math.floor((u + (v * period) / tall) / ring);

    ctx.fillStyle = order[r % 6]!;
    ctx.fillRect(px, py, cell + 0.6, cell + 0.6);

    const motif = b & 7;
    if (motif < 4) {
      ctx.fillStyle = order[(r + 1 + (b >> 6)) % 6]!;
      if (motif === 0) {
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + cell, py);
        ctx.lineTo(px, py + cell);
        ctx.fill();
      } else if (motif === 1) {
        ctx.beginPath();
        ctx.moveTo(px + cell, py + cell);
        ctx.lineTo(px + cell, py);
        ctx.lineTo(px, py + cell);
        ctx.fill();
      } else if (motif === 2) {
        ctx.fillRect(px, py + cell * 0.3, cell, cell * 0.4);
      } else {
        ctx.fillRect(px + cell * 0.3, py + cell * 0.3, cell * 0.4, cell * 0.4);
      }
    }

    ctx.fillStyle = `rgba(50,12,28,${(((b >> 3) & 7) / 7) * 0.17})`;
    ctx.fillRect(px, py, cell + 0.6, cell + 0.6);
    if (cell > 5) {
      ctx.fillStyle = 'rgba(50,12,28,0.16)';
      ctx.fillRect(px, py + cell - 0.8, cell, 0.8);
    }
  }

  if (broken !== null && pull > 0) {
    const cx = (bx + 0.5) * cell;
    const cy = (by + 0.5) * cell;
    const side = bx > cols / 2 ? -1 : 1;
    const down = by > rows / 2 ? -1 : 1;
    ctx.lineCap = 'round';
    for (const [width, color] of [[cell * 0.75, '#320c1c'], [cell * 0.42, '#f4ac2a']] as const) {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.bezierCurveTo(
        cx + side * cell * 9 * pull, cy - down * cell * 5 * pull,
        cx + side * cell * 11 * pull, cy + down * cell * 9 * pull,
        cx + side * cell * 3 * pull, cy + down * cell * 12 * pull,
      );
      ctx.stroke();
    }
  }
}

export function Cloth({ bytes, cols, label, broken = null, onPick, onHover, animate = false, className }: ClothProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wovenFor = useRef<Uint8Array | null>(null);
  const rows = Math.ceil(bytes.length / cols);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const weaving = animate && !still && wovenFor.current !== bytes;
    const pulling = broken !== null && !still;
    const duration = weaving ? 1100 : 420;
    let frame = 0;
    let start: number | null = null;
    let done = !weaving && !pulling;

    const paint = (progress: number) => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = canvas.clientWidth;
      const cell = width / cols;
      const w = Math.round(width * ratio);
      const h = Math.round(cell * rows * ratio);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      drawCloth(ctx, bytes, cols, cell, weaving ? Math.ceil(progress * rows) : rows, broken, pulling ? progress : 1);
    };

    const step = (now: number) => {
      start ??= now;
      const linear = Math.min(1, (now - start) / duration);
      paint(1 - (1 - linear) ** 3);
      if (linear < 1) {
        frame = requestAnimationFrame(step);
      } else {
        done = true;
        wovenFor.current = bytes;
      }
    };

    if (done) {
      paint(1);
      wovenFor.current = bytes;
    } else {
      frame = requestAnimationFrame(step);
    }

    const observer = new ResizeObserver(() => {
      if (done) paint(1);
    });
    observer.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [bytes, cols, rows, broken, animate]);

  const indexAt = (event: MouseEvent | PointerEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = Math.min(cols - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * cols)));
    const y = Math.min(rows - 1, Math.max(0, Math.floor(((event.clientY - box.top) / box.height) * rows)));
    return Math.min(bytes.length - 1, y * cols + x);
  };

  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={label}
      className={cn('block w-full', onPick && 'cursor-crosshair', className)}
      style={{ aspectRatio: `${cols} / ${rows}` }}
      onClick={onPick ? (e) => onPick(indexAt(e)) : undefined}
      onPointerMove={onHover ? (e) => onHover(indexAt(e)) : undefined}
      onPointerLeave={onHover ? () => onHover(null) : undefined}
    />
  );
}
