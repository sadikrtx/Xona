import { useSiteSettings } from '../contexts/SiteSettingsContext';

interface BrandWordmarkProps {
  className?: string;
  forceLightOnDark?: boolean;
}

export function BrandWordmark({ className = 'text-2xl', forceLightOnDark = false }: BrandWordmarkProps) {
  const { siteName } = useSiteSettings();
  const safeName = siteName || 'Xona';
  const chars = Array.from(safeName);
  const firstChar = chars[0] ?? 'X';
  const restChars = chars.slice(1).join('');

  return (
    <span
      className={`font-wordmark font-extrabold tracking-tight whitespace-nowrap shrink-0 select-none ${className}`}
      aria-label={safeName}
    >
      <span className="text-[#E9A426]">{firstChar}</span>
      <span className={forceLightOnDark ? 'text-[#FAF6F0]' : 'text-[#06231E] dark:text-[#FAF6F0]'}>
        {restChars}
      </span>
    </span>
  );
}
