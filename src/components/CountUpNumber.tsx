import { useEffect, useState } from 'react';
import { toBanglaNumber } from '../types/xona';

interface CountUpNumberProps {
  value: number;
  banglaDigits?: boolean;
  className?: string;
}

export function CountUpNumber({
  value,
  banglaDigits = true,
  className = '',
}: CountUpNumberProps) {
  const [displayValue, setDisplayValue] = useState<number>(value);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced || value <= 0) {
      setDisplayValue(value);
      return;
    }

    let rafId = 0;
    const duration = 680;
    const start = performance.now();

    const step = (now: number) => {
      const progress = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayValue(Math.round(eased * value));
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  const formatted = banglaDigits
    ? toBanglaNumber(displayValue.toLocaleString('en-US'))
    : displayValue.toLocaleString('en-US');

  return <span className={`tabular-nums ${className}`}>{formatted}</span>;
}
