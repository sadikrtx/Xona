import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';

interface ThemeToggleProps {
  className?: string;
}

export function ThemeToggle({ className = '' }: ThemeToggleProps) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'লাইট মোড চালু করুন' : 'ডার্ক মোড চালু করুন'}
      title={isDark ? 'লাইট মোড' : 'ডার্ক মোড'}
      className={`inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#0E6B5C]/20 bg-[#0E6B5C]/5 text-[#06231E] transition-colors hover:border-[#E9A426]/60 hover:text-[#0E6B5C] dark:border-[#FAF6F0]/15 dark:bg-[#0A2E27]/70 dark:text-[#FAF6F0] dark:hover:border-[#E9A426]/60 dark:hover:text-[#E9A426] shrink-0 cursor-pointer ${className}`}
    >
      {isDark ? <Sun className="h-4 w-4" strokeWidth={1.8} /> : <Moon className="h-4 w-4" strokeWidth={1.8} />}
    </button>
  );
}
