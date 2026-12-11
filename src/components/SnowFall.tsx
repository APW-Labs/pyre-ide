import React, { useEffect, useRef } from "react";

interface SnowFallProps {
  active?: boolean;
}

interface Flake {
  bx: number;
  y: number;
  r: number;
  vy: number;
  amp: number;
  freq: number;
  phase: number;
  a: number;
}

const MAX_FLAKES = 70;
const AREA_PER_FLAKE = 16000; // px² of pane per flake

export const SnowFall: React.FC<SnowFallProps> = ({ active = true }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.parentElement;
    const ctx = canvas?.getContext("2d");
    if (!active || !canvas || !host || !ctx) return;

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rand = (a: number, b: number) => a + Math.random() * (b - a);

    let w = 0;
    let h = 0;
    let raf = 0;
    let last = 0;
    let t = 0;
    let frames = 0;
    let rgb = "255,255,255";
    let flakes: Flake[] = [];

    const spawn = (anywhere: boolean): Flake => {
      const r = rand(0.7, 2.0);
      return {
        bx: rand(0, w),
        y: anywhere ? rand(0, h) : rand(-24, -4),
        r,
        vy: 10 + r * 9 + rand(0, 6), // px/s — larger flakes fall a bit faster
        amp: rand(4, 14),
        freq: rand(0.25, 0.7),
        phase: rand(0, Math.PI * 2),
        a: 0.16 + r * 0.14, // 0.26 – 0.44 : subtle
      };
    };

    const readColor = () => {
      const theme = canvas.closest("[data-atom-theme]")?.getAttribute("data-atom-theme") ?? "";
      rgb = theme.endsWith("light") ? "96,140,196" : "255,255,255";
    };

    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        const x = f.bx + Math.sin(t * f.freq + f.phase) * f.amp;
        const fade = Math.max(0, Math.min(1, f.y / 30, (h - f.y) / 50));
        ctx.fillStyle = `rgba(${rgb},${(f.a * fade).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = host.clientWidth;
      h = host.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const target = Math.min(MAX_FLAKES, Math.max(18, Math.round((w * h) / AREA_PER_FLAKE)));
      if (flakes.length > target) flakes.length = target;
      while (flakes.length < target) flakes.push(spawn(true));
      for (const f of flakes) if (f.bx > w) f.bx = rand(0, w);
      draw();
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
      last = now;
      t += dt;
      if (++frames % 90 === 0) readColor();
      for (const f of flakes) {
        f.y += f.vy * dt;
        if (f.y > h + 6) Object.assign(f, spawn(false));
      }
      draw();
      raf = requestAnimationFrame(frame);
    };

    const start = () => {
      if (reduceMotion || raf) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const onVisibility = () => (document.hidden ? stop() : start());

    readColor();
    resize();
    start();

    const ro = new ResizeObserver(resize);
    ro.observe(host);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stop();
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active]);

  if (!active) return null;
  return <canvas ref={canvasRef} className="pyre-snow" aria-hidden="true" />;
};