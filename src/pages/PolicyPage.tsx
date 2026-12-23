import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Clock, Mail, MapPin, MessageCircle, Phone } from 'lucide-react';
import { BrandWordmark } from '../components/BrandWordmark';
import { ThemeToggle } from '../components/ThemeToggle';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { applyPageSeo } from '../lib/seoUtils';

export type PolicyPageType = 'privacy' | 'terms' | 'refund';

const POLICY_META: Record<
  PolicyPageType,
  {
    title: string;
    subtitle: string;
  }
> = {
  privacy: {
    title: 'গোপনীয়তা নীতি (Privacy Policy)',
    subtitle: 'আপনার ব্যবসার তথ্য, কাস্টমার কল রেকর্ড এবং ডেটা সুরক্ষা সংক্রান্ত নীতিমালা।',
  },
  terms: {
    title: 'ব্যবহারের শর্তাবলী (Terms of Service)',
    subtitle: 'প্ল্যাটফর্ম, মিনিট প্যাক, 096 এবং SIM গেটওয়ে ব্যবহারের নিয়মাবলী।',
  },
  refund: {
    title: 'রিফান্ড ও পেমেন্ট নীতি (Refund Policy)',
    subtitle: 'মিনিট প্যাক ক্রয়, পেমেন্ট ত্রুটি সমন্বয় ও রিফান্ড সংক্রান্ত নির্দেশনা।',
  },
};

export function PolicyPage({ type }: { type: PolicyPageType }) {
  const { siteName, launchSettings } = useSiteSettings();
  const meta = POLICY_META[type];
  const body = launchSettings.policies[type];
  const contact = launchSettings.contact;
  const hasAnyContact = Boolean(
    contact.phone || contact.whatsapp || contact.email || contact.address,
  );

  useEffect(() => {
    window.scrollTo({ top: 0 });
    applyPageSeo({
      title: `${meta.title} – ${siteName || 'Xona'} (জোনা)`,
      description: meta.subtitle,
      canonicalPath: `/${type}`,
    });
  }, [type, meta.title, meta.subtitle, siteName]);

  const blocks = body
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#06231E] dark:bg-[#06231E] dark:text-[#FAF6F0] flex flex-col">
      <header className="sticky top-[var(--xona-test-bar-h,0px)] z-30 border-b border-[#0E6B5C]/12 bg-[#FAF6F0]/90 dark:border-[#FAF6F0]/10 dark:bg-[#06231E]/88 backdrop-blur-xl">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 sm:px-6 h-16">
          <Link to="/" className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9A426] rounded-md">
            <BrandWordmark className="text-2xl" />
          </Link>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeToggle />
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 px-4 py-2 text-xs sm:text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} />
              <span>হোমে ফিরুন</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-4xl px-4 sm:px-6 py-10 sm:py-14 space-y-8">
        <div>
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            {siteName} নীতিমালা
          </p>
          <h1 className="mt-2 font-serif-bn text-2xl sm:text-4xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            {meta.title}
          </h1>
          <p className="mt-2 text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9]">
            {meta.subtitle}
          </p>
        </div>

        <article className="xona-glass p-6 sm:p-9 space-y-5">
          {blocks.length === 0 ? (
            <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9]">
              এই নীতিমালার বিস্তারিত তথ্য শীঘ্রই প্রকাশ করা হবে।
            </p>
          ) : (
            blocks.map((block, index) => {
              const lines = block.split('\n');
              const firstLine = lines[0] ?? '';
              const rest = lines.slice(1).join('\n').trim();
              const looksLikeHeading = rest.length > 0 && firstLine.length <= 90;

              if (looksLikeHeading) {
                return (
                  <section
                    key={index}
                    className={
                      index > 0
                        ? 'pt-5 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 space-y-2'
                        : 'space-y-2'
                    }
                  >
                    <h2 className="font-serif-bn text-lg sm:text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      {firstLine}
                    </h2>
                    <p className="text-sm sm:text-[15px] leading-relaxed text-[#355952] dark:text-[#B9CFC9] whitespace-pre-line">
                      {rest}
                    </p>
                  </section>
                );
              }

              return (
                <p
                  key={index}
                  className="text-sm sm:text-[15px] leading-relaxed text-[#355952] dark:text-[#B9CFC9] whitespace-pre-line"
                >
                  {block}
                </p>
              );
            })
          )}
        </article>

        {hasAnyContact && (
          <section className="xona-glass p-6 space-y-3">
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              নীতিমালা বা সাপোর্ট সংক্রান্ত যোগাযোগ
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-[#355952] dark:text-[#B9CFC9]">
              {contact.phone && (
                <a
                  href={`tel:${contact.phone.replace(/\s+/g, '')}`}
                  className="flex items-center gap-2 hover:text-[#0E6B5C] dark:hover:text-[#E9A426]"
                >
                  <Phone className="h-4 w-4 text-[#E9A426] shrink-0" strokeWidth={1.9} />
                  <span className="font-mono">{contact.phone}</span>
                </a>
              )}
              {contact.whatsapp && (
                <a
                  href={`https://wa.me/${contact.whatsapp.replace(/[^0-9]/g, '')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 hover:text-[#0E6B5C] dark:hover:text-[#E9A426]"
                >
                  <MessageCircle className="h-4 w-4 text-[#2FBF71] shrink-0" strokeWidth={1.9} />
                  <span className="font-mono">{contact.whatsapp} (WhatsApp)</span>
                </a>
              )}
              {contact.email && (
                <a
                  href={`mailto:${contact.email}`}
                  className="flex items-center gap-2 hover:text-[#0E6B5C] dark:hover:text-[#E9A426]"
                >
                  <Mail className="h-4 w-4 text-[#E9A426] shrink-0" strokeWidth={1.9} />
                  <span className="font-mono break-all">{contact.email}</span>
                </a>
              )}
              {contact.hours && (
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" strokeWidth={1.9} />
                  <span>{contact.hours}</span>
                </div>
              )}
              {contact.address && (
                <div className="sm:col-span-2 flex items-start gap-2">
                  <MapPin className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426] shrink-0 mt-0.5" strokeWidth={1.9} />
                  <span>{contact.address}</span>
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      <footer className="border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 py-8">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs sm:text-sm text-[#42665E] dark:text-[#B9CFC9]">
          <span>© ২০২৬ {siteName}। সর্বস্বত্ব সংরক্ষিত।</span>
          <div className="flex flex-wrap items-center gap-5">
            <Link to="/status" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426]">
              সিস্টেম স্ট্যাটাস
            </Link>
            <Link to="/privacy" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426]">
              গোপনীয়তা নীতি
            </Link>
            <Link to="/terms" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426]">
              শর্তাবলী
            </Link>
            <Link to="/refund" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426]">
              রিফান্ড নীতি
            </Link>
            <Link to="/signup" className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              অ্যাকাউন্ট খুলুন
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
