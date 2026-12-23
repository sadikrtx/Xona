import { useId } from 'react';

export function DevelopedByFooter({ className = '' }: { className?: string }) {
  const uid = useId().replace(/:/g, '');
  const xMainId = `xadik-xm-${uid}`;
  const xTopId = `xadik-xt-${uid}`;
  const xBotId = `xadik-xb-${uid}`;
  const aDashId = `xadik-ad-${uid}`;
  const metalId = `xadik-mt-${uid}`;
  const sheenId = `xadik-sh-${uid}`;

  return (
    <div
      className={`flex items-center justify-center gap-3 w-full ${className}`.trim()}
    >
      <span
        aria-hidden="true"
        className="hidden sm:block h-px w-8 bg-gradient-to-r from-transparent to-[#0E6B5C]/22 dark:to-[#1AD7EE]/25"
      />
      <p className="inline-flex items-center justify-center gap-2 text-center leading-none">
        <span className="text-[11px] font-medium tracking-[0.06em] text-[#4C7169]/75 dark:text-[#B9CFC9]/70 select-none translate-y-[1.5px]">
          Developed by
        </span>
        <a
          href="https://xadik-bd.web.app"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="XADIK"
          className="group relative inline-flex items-center no-underline hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0E6B5C]/45 dark:focus-visible:ring-[#1AD7EE]/55 rounded-sm transition-all duration-300 ease-out hover:-translate-y-[0.5px] hover:brightness-110"
        >
          <span className="sr-only">XADIK</span>
          <svg
            viewBox="0 0 144 36"
            className="h-[17px] sm:h-[18px] w-auto shrink-0 overflow-visible"
            aria-hidden="true"
            focusable="false"
          >
            <defs>
              {/* Main \ ribbon of X */}
              <linearGradient id={xMainId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" className="[stop-color:#1BC6AD] dark:[stop-color:#EEFFFC]" />
                <stop offset="28%" className="[stop-color:#14CEB9] dark:[stop-color:#30EAD0]" />
                <stop offset="66%" className="[stop-color:#06A3CF] dark:[stop-color:#14CEF5]" />
                <stop offset="100%" className="[stop-color:#046C95] dark:[stop-color:#0786B6]" />
              </linearGradient>

              {/* Top-right / arm of X */}
              <linearGradient id={xTopId} x1="88%" y1="0%" x2="12%" y2="100%">
                <stop offset="0%" className="[stop-color:#12B6D4] dark:[stop-color:#DCFCFF]" />
                <stop offset="46%" className="[stop-color:#089FD6] dark:[stop-color:#26D7FC]" />
                <stop offset="100%" className="[stop-color:#057CAE] dark:[stop-color:#0EAEE8]" />
              </linearGradient>

              {/* Bottom-left / arm of X */}
              <linearGradient id={xBotId} x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" className="[stop-color:#07796E] dark:[stop-color:#22DFC2]" />
                <stop offset="56%" className="[stop-color:#0CA091] dark:[stop-color:#18C4AE]" />
                <stop offset="100%" className="[stop-color:#056A65] dark:[stop-color:#0A7E79]" />
              </linearGradient>

              {/* Floating glowing dash inside A */}
              <linearGradient id={aDashId} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" className="[stop-color:#13C7AF] dark:[stop-color:#23EBCD]" />
                <stop offset="100%" className="[stop-color:#07A1CB] dark:[stop-color:#0CCEF0]" />
              </linearGradient>

              {/* Brushed metallic sheen for A D I K */}
              <linearGradient id={metalId} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" className="[stop-color:#12493F] dark:[stop-color:#FFFFFF]" />
                <stop offset="42%" className="[stop-color:#1B5B4F] dark:[stop-color:#F5F2EB]" />
                <stop offset="76%" className="[stop-color:#0C352E] dark:[stop-color:#DEDAD1]" />
                <stop offset="100%" className="[stop-color:#06231E] dark:[stop-color:#B2BABA]" />
              </linearGradient>

              {/* Subtle diagonal highlight rim on top edge of X */}
              <linearGradient id={sheenId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.65" />
                <stop offset="45%" stopColor="#FFFFFF" stopOpacity="0.08" />
                <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Stylized split X with soft cyan-teal ambient glow */}
            <g className="dark:drop-shadow-[0_0_6px_rgba(24,218,236,0.38)] transition-[filter] duration-300 dark:group-hover:drop-shadow-[0_0_10px_rgba(24,218,236,0.62)]">
              <polygon points="2,3 10.4,3 34.4,33 26,33" fill={`url(#${xMainId})`} />
              <polygon points="2,3 10.4,3 22.4,18 14,18" fill={`url(#${sheenId})`} />
              <polygon points="26,3 34.4,3 24.1,16 19.9,10.7" fill={`url(#${xTopId})`} />
              <polygon points="2,33 10.4,33 16.5,25.3 12.3,20" fill={`url(#${xBotId})`} />
            </g>

            {/* A (bold slanted legs + crisp floating cyan-teal dash) */}
            <polygon
              points="48.2,9 55.2,9 64.7,33 58.6,33 51.7,15.2 44.8,33 38.7,33"
              fill={`url(#${metalId})`}
            />
            <polygon
              points="48.4,26.1 55,26.1 56,29.7 47.4,29.7"
              fill={`url(#${aDashId})`}
              className="dark:drop-shadow-[0_0_4px_rgba(20,218,232,0.45)]"
            />

            {/* D (bold geometric curve with brushed metallic finish) */}
            <path
              fillRule="evenodd"
              d="M 71.2 9 H 82.8 C 91.6 9 96 13.6 96 21 C 96 28.4 91.6 33 82.8 33 H 71.2 Z M 77.1 14 V 28 H 82.5 C 87.6 28 90 25.4 90 21 C 90 16.6 87.6 14 82.5 14 Z"
              fill={`url(#${metalId})`}
            />

            {/* I (chamfered top-left corner) */}
            <polygon points="105.7,9 108.8,9 108.8,33 102.5,33 102.5,12.7" fill={`url(#${metalId})`} />

            {/* K (vertical stem + crisp detached chevron arm) */}
            <rect x="116" y="9" width="6" height="24" fill={`url(#${metalId})`} />
            <polygon
              points="134.5,9 142,9 130,21 142,33 134.5,33 124.2,22.7 124.2,19.3"
              fill={`url(#${metalId})`}
            />
          </svg>
        </a>
      </p>
      <span
        aria-hidden="true"
        className="hidden sm:block h-px w-8 bg-gradient-to-l from-transparent to-[#0E6B5C]/22 dark:to-[#1AD7EE]/25"
      />
    </div>
  );
}
