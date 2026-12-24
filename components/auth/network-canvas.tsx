"use client";

import { useEffect, useRef, useState } from "react";
import { Shuffle } from "lucide-react";

/**
 * The login page artwork: a distribution network generated in code (no image
 * files). Suppliers feed the warehouse, deliveries travel out to shops. It
 * reacts to the pointer (nodes lean towards it, nearby shops light up), a
 * click / tap sends a wave of deliveries, and "Generate" draws a new network.
 * With "reduce motion" on, one still frame is drawn per network.
 */

type Node = {
  x: number;
  y: number;
  depth: number;
  kind: "hub" | "supplier" | "shop";
  pulse: number;
};
type Route = { from: number; to: number; bend: number };
type Packet = { route: number; t: number; speed: number; color: string };

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A new network for a seed, in 0..1 coordinates; `tall` = the desktop side panel, else a wide banner. */
function generate(seed: number, tall: boolean) {
  const r = rng(seed);
  const nodes: Node[] = [
    {
      x: tall ? 0.4 : 0.5,
      y: tall ? 0.42 : 0.52,
      depth: 1,
      kind: "hub",
      pulse: 0,
    },
  ];
  const suppliers = 3 + Math.floor(r() * 2);
  for (let i = 0; i < suppliers; i++) {
    const spread = (i + 0.5) / suppliers;
    nodes.push(
      tall
        ? {
            x: 0.08 + r() * 0.08,
            y: 0.18 + spread * 0.64,
            depth: 0.6 + r() * 0.3,
            kind: "supplier",
            pulse: 0,
          }
        : {
            x: 0.06 + r() * 0.06,
            y: 0.15 + spread * 0.7,
            depth: 0.6 + r() * 0.3,
            kind: "supplier",
            pulse: 0,
          },
    );
  }
  const shops = (tall ? 11 : 8) + Math.floor(r() * 4);
  let placed = 0;
  for (let tries = 0; placed < shops && tries < 400; tries++) {
    const angle = -Math.PI / 2.1 + r() * Math.PI * 1.05;
    const dist = 0.22 + r() * 0.34;
    const x = nodes[0].x + Math.cos(angle) * dist * (tall ? 1.15 : 1.25);
    const y = nodes[0].y + Math.sin(angle) * dist * (tall ? 1.3 : 0.9);
    if (x < 0.3 || x > 0.96 || y < 0.08 || y > 0.92) continue;
    if (nodes.some((n) => Math.hypot(n.x - x, n.y - y) < (tall ? 0.09 : 0.1))) continue;
    nodes.push({ x, y, depth: 0.3 + r() * 0.7, kind: "shop", pulse: 0 });
    placed++;
  }
  const routes: Route[] = nodes.slice(1).map((n, i) => ({
    from: n.kind === "supplier" ? i + 1 : 0,
    to: n.kind === "supplier" ? 0 : i + 1,
    bend: (r() - 0.5) * 0.35,
  }));
  return { nodes, routes };
}

const NAVY_LIGHT = "rgba(147, 197, 253,"; // sky-300
const AMBER = "rgba(251, 191, 36,"; // amber-400

export function NetworkCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [seed, setSeed] = useState(20261224);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const first = canvas.getBoundingClientRect();
    let tall = first.height >= first.width * 0.8;
    let { nodes, routes } = generate(seed, tall);
    let compact = !tall;
    const packets: Packet[] = [];
    const pointer = { x: -1, y: -1, active: false, lean: { x: 0, y: 0 } };
    let width = 0;
    let height = 0;
    let frame = 0;
    let last = performance.now();
    let spawnClock = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      // Tall panel (desktop side panel) vs. wide banner (phones): lay the network out to fit.
      const nowTall = height >= width * 0.8;
      if (nowTall !== tall && width > 0) {
        tall = nowTall;
        compact = !tall;
        ({ nodes, routes } = generate(seed, tall));
        packets.length = 0;
      }
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (reduceMotion) draw();
    };

    const position = (n: Node) => ({
      x: n.x * width + pointer.lean.x * n.depth * 18,
      y: n.y * height + pointer.lean.y * n.depth * 18,
    });
    const curve = (route: Route, t: number) => {
      const a = position(nodes[route.from]);
      const b = position(nodes[route.to]);
      const cx = (a.x + b.x) / 2 - (b.y - a.y) * route.bend;
      const cy = (a.y + b.y) / 2 + (b.x - a.x) * route.bend;
      const u = 1 - t;
      return {
        a,
        b,
        cx,
        cy,
        x: u * u * a.x + 2 * u * t * cx + t * t * b.x,
        y: u * u * a.y + 2 * u * t * cy + t * t * b.y,
      };
    };

    const spawn = (routeIndex: number) => {
      const toShop = nodes[routes[routeIndex].to].kind === "shop";
      packets.push({
        route: routeIndex,
        t: 0,
        speed: 0.25 + Math.random() * 0.25,
        color: toShop ? AMBER : NAVY_LIGHT,
      });
    };

    function draw() {
      context!.clearRect(0, 0, width, height);
      // Faint dot grid.
      context!.fillStyle = "rgba(255,255,255,0.06)";
      for (let x = 12; x < width; x += 28) for (let y = 12; y < height; y += 28) context!.fillRect(x, y, 1.5, 1.5);

      // Routes.
      routes.forEach((route) => {
        const { a, b, cx, cy } = curve(route, 0);
        context!.beginPath();
        context!.moveTo(a.x, a.y);
        context!.quadraticCurveTo(cx, cy, b.x, b.y);
        context!.strokeStyle = "rgba(255,255,255,0.13)";
        context!.lineWidth = 1.2;
        context!.setLineDash(nodes[route.from].kind === "supplier" ? [4, 6] : []);
        context!.stroke();
      });
      context!.setLineDash([]);

      // Pointer links to nearby shops.
      if (pointer.active) {
        nodes.forEach((n) => {
          if (n.kind !== "shop") return;
          const p = position(n);
          const d = Math.hypot(p.x - pointer.x, p.y - pointer.y);
          if (d > 140) return;
          context!.beginPath();
          context!.moveTo(pointer.x, pointer.y);
          context!.lineTo(p.x, p.y);
          context!.strokeStyle = `rgba(255,255,255,${0.35 * (1 - d / 140)})`;
          context!.lineWidth = 1;
          context!.stroke();
          n.pulse = Math.max(n.pulse, 0.5 * (1 - d / 140));
        });
      }

      // Packets with a short trail.
      packets.forEach((packet) => {
        for (let k = 0; k < 6; k++) {
          const t = packet.t - k * 0.012;
          if (t < 0) break;
          const p = curve(routes[packet.route], t);
          context!.beginPath();
          context!.arc(p.x, p.y, 2.6 - k * 0.35, 0, Math.PI * 2);
          context!.fillStyle = `${packet.color}${0.95 - k * 0.15})`;
          context!.fill();
        }
      });

      // Nodes.
      nodes.forEach((n) => {
        const p = position(n);
        if (n.kind === "hub") {
          const s = compact ? 26 : 34;
          context!.beginPath();
          context!.arc(p.x, p.y, s * 1.25 + n.pulse * 14, 0, Math.PI * 2);
          context!.fillStyle = `rgba(147,197,253,${0.08 + n.pulse * 0.15})`;
          context!.fill();
          context!.beginPath();
          context!.roundRect(p.x - s / 2, p.y - s / 2, s, s, 8);
          context!.fillStyle = "#ffffff";
          context!.fill();
          // Isometric box glyph.
          const g = s * 0.28;
          context!.beginPath();
          context!.moveTo(p.x, p.y - g);
          context!.lineTo(p.x + g, p.y - g / 2);
          context!.lineTo(p.x + g, p.y + g / 2);
          context!.lineTo(p.x, p.y + g);
          context!.lineTo(p.x - g, p.y + g / 2);
          context!.lineTo(p.x - g, p.y - g / 2);
          context!.closePath();
          context!.moveTo(p.x - g, p.y - g / 2);
          context!.lineTo(p.x, p.y);
          context!.lineTo(p.x + g, p.y - g / 2);
          context!.moveTo(p.x, p.y);
          context!.lineTo(p.x, p.y + g);
          context!.strokeStyle = "#1f3864";
          context!.lineWidth = 2;
          context!.lineJoin = "round";
          context!.stroke();
        } else {
          const base = n.kind === "supplier" ? 5 : 4 + n.depth * 2;
          if (n.pulse > 0.01) {
            context!.beginPath();
            context!.arc(p.x, p.y, base + 4 + n.pulse * 10, 0, Math.PI * 2);
            context!.strokeStyle = `${n.kind === "shop" ? AMBER : NAVY_LIGHT}${n.pulse * 0.8})`;
            context!.lineWidth = 1.5;
            context!.stroke();
          }
          context!.beginPath();
          if (n.kind === "supplier") context!.roundRect(p.x - base, p.y - base, base * 2, base * 2, 2);
          else context!.arc(p.x, p.y, base, 0, Math.PI * 2);
          context!.fillStyle = n.kind === "supplier" ? "rgba(147,197,253,0.9)" : `rgba(255,255,255,${0.55 + n.depth * 0.4})`;
          context!.fill();
        }
      });
    }

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!pointer.active) {
        pointer.lean.x *= 0.95;
        pointer.lean.y *= 0.95;
      }
      spawnClock += dt;
      if (spawnClock > 0.45) {
        spawnClock = 0;
        spawn(Math.floor(Math.random() * routes.length));
      }
      for (let i = packets.length - 1; i >= 0; i--) {
        const packet = packets[i];
        packet.t += packet.speed * dt;
        if (packet.t >= 1) {
          const target = nodes[routes[packet.route].to];
          target.pulse = 1;
          packets.splice(i, 1);
        }
      }
      nodes.forEach((n) => (n.pulse = Math.max(0, n.pulse - dt * 1.4)));
      draw();
      frame = requestAnimationFrame(tick);
    };

    const onMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
      pointer.active = true;
      pointer.lean.x = (pointer.x / width - 0.5) * 2;
      pointer.lean.y = (pointer.y / height - 0.5) * 2;
      if (reduceMotion) draw();
    };
    const onLeave = () => {
      pointer.active = false;
      if (reduceMotion) draw();
    };
    const onClick = () => {
      // A wave of deliveries from the warehouse to every shop.
      nodes[0].pulse = 1;
      routes.forEach((route, i) => {
        if (route.from === 0) spawn(i);
      });
    };
    const onVisibility = () => {
      cancelAnimationFrame(frame);
      if (!document.hidden && !reduceMotion) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("click", onClick);
    document.addEventListener("visibilitychange", onVisibility);
    if (reduceMotion) draw();
    else {
      // Start with deliveries already on the way.
      routes.forEach((_, i) => i % 2 === 0 && spawn(i));
      packets.forEach((p) => (p.t = Math.random() * 0.8));
      frame = requestAnimationFrame(tick);
    }
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("click", onClick);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [seed]);

  return (
    <div className="absolute inset-0">
      <canvas ref={canvasRef} className="size-full cursor-crosshair touch-pan-y" aria-hidden data-testid="login-network" />
      <button
        type="button"
        onClick={() => setSeed((s) => s + 1)}
        className="absolute right-3 bottom-3 z-10 inline-flex lg:top-10 lg:right-10 lg:bottom-auto items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-sm transition hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none"
        aria-label="Generate a new network picture"
      >
        <Shuffle className="size-3.5" aria-hidden />
        Generate
      </button>
    </div>
  );
}
