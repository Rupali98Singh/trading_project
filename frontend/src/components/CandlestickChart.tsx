'use client';

import { useEffect, useRef } from 'react';

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface Props {
  symbol: string;
  candles: Candle[];
  bid?: string;
  ask?: string;
  precision: number;
  showSma: boolean;
}

export function CandlestickChart({ symbol, candles, bid, ask, precision, showSma }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || candles.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = rect.height;
    const padRight = 68;
    const padTop = 20;
    const padBottom = 26;
    const chartW = w - padRight;
    const chartH = h - padTop - padBottom;

    ctx.fillStyle = '#090E1A';
    ctx.fillRect(0, 0, w, h);

    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);
    const maxP = Math.max(...highs);
    const minP = Math.min(...lows);
    const range = maxP - minP || 0.0001;

    const toY = (price: number) => padTop + ((maxP - price) / range) * chartH;

    // Horizontal grid
    ctx.strokeStyle = '#151F32';
    ctx.lineWidth = 1;
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillStyle = '#64748B';
    for (let i = 0; i <= 5; i++) {
      const y = padTop + (chartH / 5) * i;
      const pVal = maxP - (range / 5) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(chartW, y);
      ctx.stroke();
      ctx.fillText(pVal.toFixed(precision), chartW + 6, y + 4);
    }

    // Candles
    const slotW = chartW / candles.length;
    const bodyW = Math.max(3, slotW * 0.62);

    candles.forEach((c, idx) => {
      const x = idx * slotW + slotW / 2;
      const isBull = c.close >= c.open;
      const color = isBull ? '#10B981' : '#F43F5E';
      ctx.strokeStyle = color;
      ctx.fillStyle = color;

      // Wick
      ctx.beginPath();
      ctx.moveTo(x, toY(c.high));
      ctx.lineTo(x, toY(c.low));
      ctx.stroke();

      // Body
      const yOpen = toY(c.open);
      const yClose = toY(c.close);
      const top = Math.min(yOpen, yClose);
      const height = Math.max(2, Math.abs(yClose - yOpen));
      ctx.fillRect(x - bodyW / 2, top, bodyW, height);
    });

    // Optional SMA-14 overlay
    if (showSma && candles.length > 14) {
      ctx.strokeStyle = '#06B6D4';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let started = false;
      for (let i = 13; i < candles.length; i++) {
        const avg = candles.slice(i - 13, i + 1).reduce((s, c) => s + c.close, 0) / 14;
        const x = i * slotW + slotW / 2;
        const y = toY(avg);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }

    // Live Bid line
    if (bid) {
      const bidNum = Number(bid);
      if (bidNum >= minP && bidNum <= maxP) {
        const y = toY(bidNum);
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = '#10B981';
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#10B981';
        ctx.fillRect(chartW + 2, y - 9, 64, 18);
        ctx.fillStyle = '#052E16';
        ctx.font = 'bold 10px ui-monospace, monospace';
        ctx.fillText(bidNum.toFixed(precision), chartW + 5, y + 3);
      }
    }

    // Watermark
    ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(`${symbol} • SIMULATED DATA`, 18, 36);
  }, [candles, bid, ask, precision, showSma, symbol]);

  return <canvas ref={canvasRef} className="h-full w-full" />;
}
