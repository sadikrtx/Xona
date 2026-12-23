import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { BrandWordmark } from './BrandWordmark';
import { DevelopedByFooter } from './DevelopedByFooter';
import { ThemeToggle } from './ThemeToggle';
import { VoiceOrb } from './VoiceOrb';

interface AuthSplitShellProps {
  orbHeadline: string;
  orbSubline: string;
  children: React.ReactNode;
}

export function AuthSplitShell({ orbHeadline, orbSubline, children }: AuthSplitShellProps) {
  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#FAF6F0] text-[#06231E] dark:bg-[#06231E] dark:text-[#FAF6F0] transition-colors">
      {/* Left (desktop) / Top (mobile) glowing orb panel */}
      <aside className="relative flex flex-col justify-between overflow-hidden bg-[#06231E] text-[#FAF6F0] px-6 py-8 sm:px-10 lg:w-[46%] lg:min-h-screen lg:p-12 border-b lg:border-b-0 lg:border-r border-[#FAF6F0]/10">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 30% 20%, rgba(233, 164, 38, 0.16) 0%, rgba(14, 107, 92, 0.34) 44%, rgba(6, 35, 30, 0.96) 80%)',
          }}
        />

        <div className="relative z-10 flex items-center justify-between">
          <Link to="/" className="inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9A426] rounded-md">
            <BrandWordmark className="text-2xl" forceLightOnDark />
          </Link>
          <div className="lg:hidden">
            <ThemeToggle />
          </div>
        </div>

        <div className="relative z-10 my-8 lg:my-0 flex flex-col items-center text-center">
          <VoiceOrb size="auth" mode="active" showWaveform />
          <h2 className="mt-7 font-serif-bn text-2xl sm:text-3xl font-bold text-[#FAF6F0] max-w-sm text-balance">
            {orbHeadline}
          </h2>
          <p className="mt-3 text-sm sm:text-base text-[#B9CFC9] max-w-sm leading-relaxed">
            {orbSubline}
          </p>
        </div>

        <div className="relative z-10 hidden lg:block text-xs text-[#B9CFC9]/75">
          বাংলাদেশি ব্যবসার জন্য সুরক্ষিত মাল্টি-টেন্যান্ট AI কল সেন্টার
        </div>
      </aside>

      {/* Right (desktop) / Bottom (mobile) centered glass form area */}
      <main className="relative flex-1 flex flex-col justify-between px-4 py-8 sm:px-8 lg:p-12">
        <div className="flex items-center justify-between max-w-md w-full mx-auto lg:max-w-none">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-sm font-medium text-[#355952] hover:text-[#0E6B5C] dark:text-[#B9CFC9] dark:hover:text-[#E9A426] transition-colors"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.8} />
            <span>হোমে ফিরুন</span>
          </Link>
          <div className="hidden lg:block">
            <ThemeToggle />
          </div>
        </div>

        <div className="my-auto py-8 flex items-center justify-center">
          <div className="xona-glass w-full max-w-md p-6 sm:p-8 shadow-[0_24px_70px_-24px_rgba(6,35,30,0.45)]">
            {children}
          </div>
        </div>

        <footer className="pt-6 pb-2">
          <DevelopedByFooter />
        </footer>
      </main>
    </div>
  );
}
