// PQ Orbit renderer: a 3D sphere of real post-quantum BSC testnet transactions circling the PQ mark.
// Canvas 2D only (no 3D library), with cached glow sprites, depth fading and capped pixel ratio for mobile.

import { KIND_COLORS, type OrbitKind, type OrbitDatum } from '@/lib/orbit-colors';

export { KIND_COLORS };
export type { OrbitKind, OrbitDatum };

interface Comet {
  tx: OrbitDatum;
  /** Orbit plane orientation. */
  node: number;
  incl: number;
  phase: number;
  speed: number;
  shell: number;
  born: number;
  flash: number;
  trail: { x: number; y: number; z: number }[];
  sx: number;
  sy: number;
  sr: number;
  depth: number;
  visible: boolean;
}

export interface OrbitSceneOptions {
  onHover?: (tx: OrbitDatum | null, x: number, y: number) => void;
  onSelect?: (tx: OrbitDatum) => void;
}

const TAU = Math.PI * 2;

function hashUnit(s: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

function sprite(color: string, size = 64): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.12, color);
  grad.addColorStop(0.35, color + 'aa');
  grad.addColorStop(0.7, color + '22');
  grad.addColorStop(1, color + '00');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/** Bright white core with a soft falloff, for comet heads. */
function coreSprite(): HTMLCanvasElement {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.85)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/** Soft colored cloud for the background, without a bright center. */
function cloudSprite(color: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, color + 'cc');
  grad.addColorStop(0.45, color + '55');
  grad.addColorStop(1, color + '00');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return c;
}

export class OrbitScene {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private opts: OrbitSceneOptions;
  private comets: Comet[] = [];
  private known = new Set<string>();
  private sprites = new Map<string, HTMLCanvasElement>();
  private stars: { x: number; y: number; z: number; s: number; tw: number }[] = [];
  private nebula: { x: number; y: number; r: number; c: string; ph: number; sp: number }[] = [];
  private raf = 0;
  private last = 0;
  private time = 0;
  private yaw = 0.6;
  private pitch = -0.32;
  private yawV = 0;
  private pitchV = 0;
  private zoom = 1;
  private targetZoom = 1;
  private dragging = false;
  private moved = 0;
  private px = 0;
  private py = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private hover: Comet | null = null;
  private selected: string | null = null;
  private query = '';
  private kinds = new Set<string>();
  private w = 0;
  private h = 0;
  private dpr = 1;
  private mobile = false;
  private reduced = false;
  private running = false;
  private logoPulse = 0;
  private intro = 0;
  private trailLen = 26;
  private resizeObs: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement, opts: OrbitSceneOptions = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.opts = opts;
    this.reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    for (const [k, c] of Object.entries(KIND_COLORS)) this.sprites.set(k, sprite(c));
    this.sprites.set('white', sprite('#ffffff'));
    this.sprites.set('rose', sprite('#F4AEBE', 128));
    this.sprites.set('gold', sprite('#E5A93C', 128));
    this.sprites.set('teal', cloudSprite('#148A85'));
    this.sprites.set('madder', cloudSprite('#CC3419'));
    this.sprites.set('cloud-rose', cloudSprite('#D96380'));
    this.sprites.set('cloud-gold', cloudSprite('#E5A93C'));
    this.sprites.set('core', coreSprite());
    this.bind();
    this.resize();
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(canvas);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.update(dt);
      this.draw();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  destroy() {
    this.stop();
    this.resizeObs?.disconnect();
    this.unbind();
  }

  /** Adds transactions. Ones that arrive after the first load flash brightly. */
  setTransactions(list: OrbitDatum[], initial: boolean) {
    const now = this.time;
    for (const tx of list) {
      if (this.known.has(tx.hash)) continue;
      this.known.add(tx.hash);
      const i = this.comets.length;
      const golden = 2.399963;
      const comet: Comet = {
        tx,
        node: (i * golden) % TAU,
        incl: Math.acos(1 - 2 * (((i * 0.754877666) + 0.17) % 1)),
        phase: (i * 1.6180339887 * 2.1) % TAU,
        speed: (0.07 + hashUnit(tx.hash, 4) * 0.06) * (hashUnit(tx.hash, 5) > 0.5 ? 1 : -1),
        shell: [0.68, 0.84, 1][i % 3]!,
        born: now,
        flash: initial ? 0 : 1,
        trail: [],
        sx: 0,
        sy: 0,
        sr: 0,
        depth: 0,
        visible: false,
      };
      if (initial) comet.born = now - 3;
      this.comets.push(comet);
    }
  }

  setQuery(q: string) {
    this.query = q.trim().toLowerCase();
  }

  setKinds(kinds: Set<string>) {
    this.kinds = kinds;
  }

  setSelected(hash: string | null) {
    this.selected = hash;
  }

  resetView() {
    this.yaw = 0.6;
    this.pitch = -0.32;
    this.targetZoom = 1;
    this.yawV = 0;
    this.pitchV = 0;
  }

  zoomBy(f: number) {
    this.targetZoom = Math.max(0.55, Math.min(2.4, this.targetZoom * f));
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    this.mobile = this.w < 720;
    this.dpr = Math.min(window.devicePixelRatio || 1, this.mobile ? 1.5 : 2);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.trailLen = this.mobile ? 22 : 36;
    this.nebula = [
      { x: -0.32, y: -0.22, r: 0.62, c: 'rose', ph: 0, sp: 0.05 },
      { x: 0.36, y: 0.18, r: 0.55, c: 'teal', ph: 2.1, sp: -0.04 },
      { x: 0.05, y: 0.34, r: 0.42, c: 'gold', ph: 4.2, sp: 0.03 },
      { x: -0.2, y: 0.3, r: 0.36, c: 'madder', ph: 1.3, sp: -0.06 },
    ];
    const count = this.mobile ? 90 : 220;
    this.stars = Array.from({ length: count }, (_, i) => ({
      x: hashUnit('s' + i, 11) * 2 - 1,
      y: hashUnit('s' + i, 12) * 2 - 1,
      z: hashUnit('s' + i, 13),
      s: 0.4 + hashUnit('s' + i, 14) * 1.4,
      tw: hashUnit('s' + i, 15) * TAU,
    }));
  }

  private onPointerDown = (e: PointerEvent) => {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinchDist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
    }
    this.dragging = true;
    this.moved = 0;
    this.px = e.clientX;
    this.py = e.clientY;
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      if (this.pinchDist > 0) this.zoomBy(d / this.pinchDist);
      this.pinchDist = d;
      this.moved += 10;
      return;
    }
    if (this.dragging) {
      const dx = e.clientX - this.px;
      const dy = e.clientY - this.py;
      this.moved += Math.abs(dx) + Math.abs(dy);
      this.yaw += dx * 0.006;
      this.pitch = Math.max(-1.35, Math.min(1.35, this.pitch + dy * 0.006));
      this.yawV = dx * 0.25;
      this.pitchV = dy * 0.25;
      this.px = e.clientX;
      this.py = e.clientY;
      return;
    }
    if (e.pointerType === 'mouse') {
      const rect = this.canvas.getBoundingClientRect();
      const hit = this.pick(e.clientX - rect.left, e.clientY - rect.top);
      if (hit !== this.hover) {
        this.hover = hit;
        this.canvas.style.cursor = hit ? 'pointer' : 'grab';
      }
      this.opts.onHover?.(hit?.tx ?? null, e.clientX - rect.left, e.clientY - rect.top);
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchDist = 0;
    if (this.dragging && this.moved < 8) {
      const rect = this.canvas.getBoundingClientRect();
      const hit = this.pick(e.clientX - rect.left, e.clientY - rect.top);
      if (hit) {
        this.selected = hit.tx.hash;
        this.opts.onSelect?.(hit.tx);
      } else {
        const cx = this.w / 2;
        const cy = this.h / 2 + 16;
        if (Math.hypot(e.clientX - rect.left - cx, e.clientY - rect.top - cy) < this.logoRadius() * 1.2) this.logoPulse = 1;
      }
    }
    this.dragging = false;
  };

  private onWheel = (e: WheelEvent) => {
    // The orbit fills the screen, so ordinary scrolling still moves down the page.
    if (!e.ctrlKey && !e.metaKey && !document.fullscreenElement) return;
    e.preventDefault();
    this.zoomBy(e.deltaY > 0 ? 0.92 : 1.08);
  };

  private onLeave = () => {
    this.hover = null;
    this.opts.onHover?.(null, 0, 0);
  };

  private bind() {
    const c = this.canvas;
    c.style.touchAction = 'pan-y';
    c.style.cursor = 'grab';
    c.addEventListener('pointerdown', this.onPointerDown);
    c.addEventListener('pointermove', this.onPointerMove);
    c.addEventListener('pointerup', this.onPointerUp);
    c.addEventListener('pointercancel', this.onPointerUp);
    c.addEventListener('pointerleave', this.onLeave);
    c.addEventListener('wheel', this.onWheel, { passive: false });
  }

  private unbind() {
    const c = this.canvas;
    c.removeEventListener('pointerdown', this.onPointerDown);
    c.removeEventListener('pointermove', this.onPointerMove);
    c.removeEventListener('pointerup', this.onPointerUp);
    c.removeEventListener('pointercancel', this.onPointerUp);
    c.removeEventListener('pointerleave', this.onLeave);
    c.removeEventListener('wheel', this.onWheel);
  }

  private pick(x: number, y: number): Comet | null {
    let best: Comet | null = null;
    let bestD = this.mobile ? 26 : 18;
    for (const c of this.comets) {
      if (!c.visible) continue;
      const d = Math.hypot(c.sx - x, c.sy - y);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  private baseRadius() {
    const r = this.mobile ? Math.min(this.w * 0.45, this.h * 0.36) : Math.min(this.w * 0.36, this.h * 0.39);
    return r * this.zoom;
  }

  private logoRadius() {
    return Math.min(this.w, this.h) * (this.mobile ? 0.085 : 0.08) * Math.sqrt(this.zoom);
  }

  private project(x: number, y: number, z: number) {
    // rotate around Y (yaw) then X (pitch)
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const x1 = x * cy + z * sy;
    const z1 = -x * sy + z * cy;
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const y2 = y * cp - z1 * sp;
    const z2 = y * sp + z1 * cp;
    const cam = 3.2;
    const f = cam / (cam - z2);
    const R = this.baseRadius();
    const wide = this.mobile ? 1 : Math.min(1.6, Math.max(1, this.w / this.h / 1.1));
    return { x: this.w / 2 + x1 * R * f * wide, y: this.h / 2 + 16 + y2 * R * f, z: z2, f };
  }

  private position(c: Comet, theta: number) {
    const r = c.shell;
    const x0 = Math.cos(theta) * r;
    const y0 = Math.sin(theta) * r;
    // tilt by inclination around X, then rotate node around Y
    const ci = Math.cos(c.incl);
    const si = Math.sin(c.incl);
    const y1 = y0 * ci;
    const z1 = y0 * si;
    const cn = Math.cos(c.node);
    const sn = Math.sin(c.node);
    return { x: x0 * cn + z1 * sn, y: y1, z: -x0 * sn + z1 * cn };
  }

  private matches(c: Comet) {
    if (this.kinds.size && !this.kinds.has(c.tx.kind)) return false;
    if (!this.query) return true;
    const q = this.query;
    return c.tx.hash.includes(q) || c.tx.from.includes(q) || c.tx.contract.includes(q) || c.tx.label.toLowerCase().includes(q);
  }

  private update(dt: number) {
    const motion = this.reduced ? 0.15 : 1;
    this.time += dt * motion;
    this.intro = Math.min(1, this.intro + dt * 0.8);
    if (!this.dragging) {
      this.yaw += (0.045 + this.yawV) * dt * motion;
      this.pitch += this.pitchV * dt;
      this.yawV *= Math.pow(0.05, dt);
      this.pitchV *= Math.pow(0.05, dt);
      this.pitch += (-0.32 - this.pitch) * Math.min(1, dt * 0.15);
    }
    this.zoom += (this.targetZoom - this.zoom) * Math.min(1, dt * 6);
    this.logoPulse = Math.max(0, this.logoPulse - dt * 1.2);
    for (const c of this.comets) {
      c.flash = Math.max(0, c.flash - dt * 0.45);
    }
  }

  private draw() {
    const ctx = this.ctx;
    const { w, h } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // deep plum backdrop with a soft rose core
    const bg = ctx.createRadialGradient(w / 2, h * 0.48, 0, w / 2, h * 0.5, Math.max(w, h) * 0.75);
    bg.addColorStop(0, '#4a1428');
    bg.addColorStop(0.35, '#320C1A');
    bg.addColorStop(1, '#17050d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // stars with slight parallax
    for (const s of this.stars) {
      const px = ((s.x + this.yaw * 0.03 * (0.3 + s.z)) % 2 + 2) % 2 - 1;
      const a = (0.18 + 0.5 * s.z) * (0.7 + 0.3 * Math.sin(this.time * 1.3 + s.tw));
      ctx.globalAlpha = a;
      ctx.fillStyle = s.z > 0.8 ? '#F4AEBE' : '#FAF0F2';
      ctx.fillRect(px * w * 0.5 + w / 2, s.y * h * 0.5 + h / 2, s.s, s.s);
    }
    ctx.globalAlpha = 1;

    // slow drifting nebula clouds for depth
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const span = Math.max(w, h);
    for (const n of this.nebula) {
      const t = this.time * n.sp + n.ph;
      const nx = w / 2 + (n.x + Math.cos(t) * 0.05 + this.yaw * 0.015) * w;
      const ny = h / 2 + (n.y + Math.sin(t) * 0.05) * h;
      const nr = span * n.r;
      ctx.globalAlpha = n.c === 'teal' ? 0.55 : 0.3;
      const img = this.sprites.get(n.c === 'rose' || n.c === 'gold' ? 'cloud-' + n.c : n.c)!;
      ctx.drawImage(img, nx - nr / 2, ny - nr / 2, nr, nr);
    }
    ctx.restore();

    this.drawRings();

    // depth-sorted draw list: comets behind the mark first
    const items: { z: number; draw: () => void }[] = [];
    for (const c of this.comets) {
      const theta = c.phase + this.time * c.speed;
      const p = this.position(c, theta);
      const pr = this.project(p.x, p.y, p.z);
      const appear = Math.min(1, Math.max(0, (this.time - c.born) / 1.2));
      c.sx = pr.x;
      c.sy = pr.y;
      c.depth = pr.z;
      c.visible = appear > 0.05 && this.matches(c);
      items.push({ z: pr.z, draw: () => this.drawComet(c, pr, appear) });
    }
    items.push({ z: 0, draw: () => this.drawLogo() });
    items.sort((a, b) => a.z - b.z);
    for (const it of items) it.draw();
    // Keep the central mark readable when foreground comets pass across it.
    this.drawLogo(true);

    // vignette
    const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.45, w / 2, h / 2, Math.max(w, h) * 0.72);
    vg.addColorStop(0, 'rgba(23,5,13,0)');
    vg.addColorStop(1, 'rgba(23,5,13,0.75)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  private drawRings() {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const shells = [0.62, 0.8, 1.0];
    const steps = this.mobile ? 48 : 90;

    shells.forEach((shell, idx) => {
      for (let plane = 0; plane < 3; plane++) {
        const fake = { node: plane * 1.05 + idx * 0.4, incl: 0.5 + plane * 0.8 + idx * 0.2, shell } as Comet;
        const col = plane === 1 ? '244,174,190' : '229,169,60';
        const points: { x: number; y: number; z: number }[] = [];
        for (let i = 0; i <= steps; i++) {
          const p = this.position(fake, (i / steps) * TAU);
          points.push(this.project(p.x, p.y, p.z));
        }
        for (let band = 0; band < 3; band++) {
          ctx.beginPath();
          for (let i = 1; i <= steps; i++) {
            const a = points[i - 1]!;
            const b = points[i]!;
            const d = (b.z + 1) / 2;
            const k = d < 0.4 ? 0 : d < 0.7 ? 1 : 2;
            if (k !== band) continue;
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
          }
          ctx.strokeStyle = 'rgba(' + col + ',' + [0.1, 0.21, 0.36][band] + ')';
          ctx.lineWidth = [0.7, 1, 1.3][band]!;
          ctx.stroke();
        }
      }
    });
    ctx.restore();
  }

  private drawComet(c: Comet, pr: { x: number; y: number; z: number; f: number }, appear: number) {
    const ctx = this.ctx;
    const match = this.matches(c);
    const dim = match ? 1 : 0.12;
    const dn = (pr.z + 1) / 2;
    const depthA = 0.28 + 0.72 * dn * dn;
    const color = KIND_COLORS[c.tx.kind] ?? '#FAF0F2';
    const spr = this.sprites.get(c.tx.kind) ?? this.sprites.get('white')!;
    const selected = this.selected === c.tx.hash || this.hover === c;
    const base = (this.mobile ? 14 : 17) * pr.f * (0.72 + 0.42 * dn) * (selected ? 1.35 : 1);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';


    // Analytic trails have the same length at any frame rate and are visible from the first frame.
    const segments = this.mobile ? 4 : 6;
    const theta = c.phase + this.time * c.speed;
    const tail = c.speed * (this.mobile ? 5.2 : 6.5);
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i <= segments; i++) {
      const p = this.position(c, theta - tail * (1 - i / segments));
      pts.push(this.project(p.x, p.y, p.z));
    }
    ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    const passes = this.mobile ? 1 : 2;
    for (let pass = 2 - passes; pass < 2; pass++) {
      for (let i = 0; i < segments; i++) {
        const a = pts[Math.max(0, i - 1)]!;
        const b = pts[i]!;
        const d = pts[i + 1]!;
        const k = (i + 1) / segments;
        ctx.globalAlpha = k * k * (pass === 0 ? 0.2 : 0.85) * (0.35 + 0.65 * depthA) * dim * appear;
        ctx.lineWidth = pass === 0 ? Math.max(1.5, base * 0.65 * k) : Math.max(0.8, base * 0.2 * k);
        ctx.beginPath();
        if (i === 0) {
          ctx.moveTo(b.x, b.y);
          ctx.lineTo((b.x + d.x) / 2, (b.y + d.y) / 2);
        } else {
          ctx.moveTo((a.x + b.x) / 2, (a.y + b.y) / 2);
          ctx.quadraticCurveTo(b.x, b.y, (b.x + d.x) / 2, (b.y + d.y) / 2);
        }
        if (i === segments - 1) ctx.lineTo(d.x, d.y);
        ctx.stroke();
      }
    }

    // glow head
    const glow = base * (3.5 + c.flash * 4);
    ctx.globalAlpha = Math.min(1, (0.4 + 0.42 * depthA) * dim * appear + c.flash * 0.4);
    ctx.drawImage(spr, pr.x - glow / 2, pr.y - glow / 2, glow, glow);
    const core = this.sprites.get('core')!;
    const cs = base * (0.9 + c.flash * 1.5);
    ctx.globalAlpha = Math.min(1, (0.55 + 0.35 * dn) * dim * appear);
    ctx.drawImage(core, pr.x - cs / 2, pr.y - cs / 2, cs, cs);

    // four-point sparkle on the nearest comets
    if (dn > 0.72 && match) {
      const len = base * (1.1 + 0.25 * Math.sin(this.time * 2 + c.phase));
      ctx.globalAlpha = (dn - 0.72) * 1.4 * dim * appear;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pr.x - len, pr.y);
      ctx.lineTo(pr.x + len, pr.y);
      ctx.moveTo(pr.x, pr.y - len);
      ctx.lineTo(pr.x, pr.y + len);
      ctx.stroke();
    }

    if (c.flash > 0) {
      const ring = base * (2 + (1 - c.flash) * 9);
      ctx.globalAlpha = c.flash * 0.9;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, ring, 0, TAU);
      ctx.stroke();
      const burst = this.sprites.get('gold')!;
      const bs = base * (4 + (1 - c.flash) * 6);
      ctx.globalAlpha = c.flash * 0.7;
      ctx.drawImage(burst, pr.x - bs / 2, pr.y - bs / 2, bs, bs);
    }

    if (selected && match) {
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = '#FAF0F2';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, base * 1.1, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
    c.sr = base;
  }

  private drawLogo(overlay = false) {
    const ctx = this.ctx;
    const cx = this.w / 2;
    const cy = this.h / 2 + 16;
    const R = this.logoRadius() * (1 + this.logoPulse * 0.12);
    ctx.save();

    // halo
    if (!overlay) {
    ctx.globalCompositeOperation = 'lighter';
    const halo = this.sprites.get('rose')!;
    const hs = R * (7.6 + Math.sin(this.time * 1.1) * 0.5 + this.logoPulse * 3);
    ctx.globalAlpha = 0.55;
    ctx.drawImage(halo, cx - hs / 2, cy - hs / 2, hs, hs);
    const gold = this.sprites.get('gold')!;
    const gs = R * 4.2;
    ctx.globalAlpha = 0.28;
    ctx.drawImage(gold, cx - gs / 2, cy - gs / 2, gs, gs);

    // orbiting halo rings around the mark
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 2; i++) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.time * (i ? -0.25 : 0.18) + i * 1.1);
      ctx.scale(1, 0.36);
      ctx.strokeStyle = i ? 'rgba(229,169,60,0.8)' : 'rgba(244,174,190,0.85)';
      ctx.beginPath();
      ctx.arc(0, 0, R * (1.75 + i * 0.35), 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = overlay ? 0.88 : 1;

    // pixel shield mark (same geometry as the site logo), drawn as a lit medallion
    const disc = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R * 1.25);
    disc.addColorStop(0, '#5a1a30');
    disc.addColorStop(0.7, '#320C1A');
    disc.addColorStop(1, '#1d0710');
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.22, 0, TAU);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(244,174,190,0.75)';
    ctx.stroke();

    const u = (R * 1.55) / 32;
    const ox = cx - 16 * u;
    const oy = cy - 16 * u;
    const px = (x: number, y: number, w: number, h: number, fill: string) => {
      ctx.fillStyle = fill;
      ctx.fillRect(ox + x * u, oy + y * u, w * u + 0.4, h * u + 0.4);
    };
    // outer octagon
    px(12, 0, 8, 4, '#FAF0F2'); px(8, 4, 4, 4, '#FAF0F2'); px(20, 4, 4, 4, '#FAF0F2');
    px(4, 8, 4, 4, '#FAF0F2'); px(24, 8, 4, 4, '#FAF0F2');
    px(0, 12, 4, 8, '#FAF0F2'); px(28, 12, 4, 8, '#FAF0F2');
    px(4, 20, 4, 4, '#FAF0F2'); px(24, 20, 4, 4, '#FAF0F2');
    px(8, 24, 4, 4, '#FAF0F2'); px(20, 24, 4, 4, '#FAF0F2'); px(12, 28, 8, 4, '#FAF0F2');
    // inner diamond
    px(12, 8, 8, 4, '#CC3419'); px(8, 12, 16, 8, '#CC3419'); px(12, 20, 8, 4, '#CC3419');
    px(14, 14, 4, 4, '#FAF0F2');
    ctx.restore();
  }
}
