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
  showEma?: boolean;
  showRsi?: boolean;
  showMacd?: boolean;
}

export function CandlestickChart({
  symbol,
  candles,
  bid,
  ask,
  precision,
  showSma,
  showEma = false,
  showRsi = false,
  showMacd = false,
}: Props) {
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
    const hasSubPanel = showRsi || showMacd;
    const padBottom = hasSubPanel ? 86 : 26;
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

    // Optional EMA-20 overlay
    if (showEma && candles.length > 20) {
      const k = 2 / (20 + 1);
      let ema = candles.slice(0, 20).reduce((s, c) => s + c.close, 0) / 20;
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 19; i < candles.length; i++) {
        if (i > 19) ema = candles[i].close * k + ema * (1 - k);
        const x = i * slotW + slotW / 2;
        const y = toY(ema);
        if (i === 19) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Optional RSI-14 or MACD sub-panel
    if (hasSubPanel && candles.length > 26) {
      const subTop = padTop + chartH + 14;
      const subH = 56;
      ctx.strokeStyle = '#1E293B';
      ctx.strokeRect(0, subTop, chartW, subH);

      if (showRsi) {
        const rsiVals: number[] = [];
        for (let i = 14; i < candles.length; i++) {
          let gains = 0;
          let losses = 0;
          for (let j = i - 13; j <= i; j++) {
            const diff = candles[j].close - candles[j - 1].close;
            if (diff >= 0) gains += diff;
            else losses -= diff;
          }
          const rs = losses === 0 ? 100 : gains / losses;
          rsiVals.push(100 - 100 / (1 + rs));
        }
        ctx.strokeStyle = '#A855F7';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        rsiVals.forEach((val, idx) => {
          const x = (idx + 14) * slotW + slotW / 2;
          const y = subTop + subH - (val / 100) * subH;
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.fillStyle = '#A855F7';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText(`RSI(14): ${rsiVals[rsiVals.length - 1]?.toFixed(1) ?? '-'}`, 6, subTop + 12);
      } else if (showMacd) {
        const calcEma = (period: number) => {
          const k = 2 / (period + 1);
          const out: number[] = [];
          let val = candles[0].close;
          for (const c of candles) {
            val = c.close * k + val * (1 - k);
            out.push(val);
          }
          return out;
        };
        const ema12 = calcEma(12);
        const ema26 = calcEma(26);
        const macdLine = ema12.map((v, i) => v - ema26[i]);
        const maxM = Math.max(...macdLine.map(Math.abs), 0.0001);
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        macdLine.forEach((val, idx) => {
          const x = idx * slotW + slotW / 2;
          const y = subTop + subH / 2 - (val / maxM) * (subH * 0.42);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.fillStyle = '#38BDF8';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText(`MACD(12,26): ${macdLine[macdLine.length - 1]?.toFixed(5) ?? '-'}`, 6, subTop + 12);
      }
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
  }, [candles, bid, ask, precision, showSma, showEma, showRsi, showMacd, symbol]);

  return <canvas ref={canvasRef} className="h-full w-full" />;
}
