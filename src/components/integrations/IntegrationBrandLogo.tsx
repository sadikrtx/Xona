import type { IntegrationProviderId } from '../../types/xona';

interface IntegrationBrandLogoProps {
  providerId: IntegrationProviderId;
  className?: string;
}

/**
 * Crisp custom SVG brand marks for every merchant integration connector.
 * Designed with unmistakable silhouettes & brand colors for both light and dark modes.
 */
export function IntegrationBrandLogo({
  providerId,
  className = 'h-11 w-11',
}: IntegrationBrandLogoProps) {
  switch (providerId) {
    case 'kenax':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#0D4F44] text-[#FAF6F0] flex items-center justify-center shadow-xs border border-[#E9A426]/30`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <path
              d="M8 7v18M8 16l9-9M13 13l10 12"
              stroke="#FAF6F0"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="23.5" cy="9" r="3" fill="#E9A426" />
          </svg>
        </div>
      );

    case 'payverify':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#0F766E] text-white flex items-center justify-center shadow-xs`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <path
              d="M16 4l9.5 3.6v7.8c0 6.1-4.1 10.7-9.5 12.6-5.4-1.9-9.5-6.5-9.5-12.6V7.6L16 4z"
              fill="#14B8A6"
              fillOpacity="0.28"
              stroke="#FFFFFF"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <path
              d="M11.8 16.2l2.9 2.9 5.8-6.1"
              stroke="#FDE047"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      );

    case 'wordpress':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#21759B] text-white flex items-center justify-center shadow-xs`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <circle cx="16" cy="16" r="11.5" stroke="#FFFFFF" strokeWidth="2.1" />
            <path
              d="M8.8 11.8l4.1 11.4 3.1-8.5 3.1 8.5 4.1-11.4"
              stroke="#FFFFFF"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      );

    case 'shopify':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#5E8E3E] text-white flex items-center justify-center shadow-xs`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <path
              d="M11.5 10.5V9a4.5 4.5 0 0 1 9 0v1.5"
              stroke="#D9F99D"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <path
              d="M7.5 11.5h17l-1.4 14.2a2 2 0 0 1-2 1.8H10.9a2 2 0 0 1-2-1.8L7.5 11.5z"
              fill="#95BF47"
              stroke="#FFFFFF"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            <path
              d="M18.2 16.2c-.6-.4-1.5-.6-2.3-.4-.9.2-1.4.8-1.3 1.5.1.8.9 1.1 1.9 1.4 1.2.4 2.1.9 2.1 2.2 0 1.4-1.1 2.3-2.8 2.3-1 0-1.9-.3-2.5-.8"
              stroke="#FFFFFF"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </div>
      );

    case 'pathao':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#E83330] text-white flex items-center justify-center shadow-xs`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <path
              d="M10.5 25V7.5h7.2c3.5 0 5.8 2 5.8 5.2s-2.3 5.2-5.8 5.2h-4.4"
              stroke="#FFFFFF"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="22" cy="23.5" r="2.2" fill="#FDE68A" />
          </svg>
        </div>
      );

    case 'steadfast':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#00A884] text-white flex items-center justify-center shadow-xs`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <path
              d="M6.5 10.5h13v11h-13z"
              fill="#FFFFFF"
              fillOpacity="0.2"
              stroke="#FFFFFF"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <path
              d="M19.5 13.5h4.2l2.8 3.6v4.4h-7"
              stroke="#FFFFFF"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="11" cy="23.5" r="2" fill="#FFFFFF" />
            <circle cx="22.5" cy="23.5" r="2" fill="#FFFFFF" />
          </svg>
        </div>
      );

    case 'whatsapp':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#25D366] text-white flex items-center justify-center shadow-xs`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <path
              d="M16 5.5c-5.8 0-10.5 4.6-10.5 10.2 0 1.9.5 3.7 1.5 5.2L5.5 26.5l5.9-1.5c1.4.8 3 1.2 4.6 1.2 5.8 0 10.5-4.6 10.5-10.3C26.5 10.1 21.8 5.5 16 5.5z"
              stroke="#FFFFFF"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <path
              d="M12.6 12.2c.3-.6.7-.6 1-.6h.7c.3 0 .6.2.7.6l.6 1.6c.1.3 0 .7-.2.9l-.6.6c.5 1 1.4 1.9 2.4 2.4l.6-.6c.2-.2.6-.3.9-.2l1.6.6c.4.1.6.4.6.7v.7c0 .4-.1.8-.7 1-1 .4-2.8.1-4.8-1.4-2-1.5-3.2-3.7-2.8-5.3z"
              fill="#FFFFFF"
            />
          </svg>
        </div>
      );

    case 'sms':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#D97706] text-white flex items-center justify-center shadow-xs`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <rect
              x="5.5"
              y="7.5"
              width="21"
              height="14.5"
              rx="3.5"
              stroke="#FFFFFF"
              strokeWidth="2.2"
            />
            <path
              d="M11 22l-2.5 3.5L15 22"
              stroke="#FFFFFF"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="11.5" cy="14.8" r="1.4" fill="#FFFFFF" />
            <circle cx="16" cy="14.8" r="1.4" fill="#FFFFFF" />
            <circle cx="20.5" cy="14.8" r="1.4" fill="#FFFFFF" />
          </svg>
        </div>
      );

    case 'google_sheets':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#188038] text-white flex items-center justify-center shadow-xs`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <path
              d="M9 5.5h10l5 5v16a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 8 26.5V7A1.5 1.5 0 0 1 9.5 5.5z"
              stroke="#FFFFFF"
              strokeWidth="2.1"
              strokeLinejoin="round"
            />
            <path d="M19 5.5v5h5" stroke="#FFFFFF" strokeWidth="2" strokeLinejoin="round" />
            <path
              d="M11 15h10M11 19h10M11 23h10M15.5 15v8"
              stroke="#BBF7D0"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </div>
      );

    case 'webhook':
    default:
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#1E3A34] text-[#E9A426] flex items-center justify-center shadow-xs border border-[#E9A426]/35`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <circle cx="16" cy="9.5" r="3" stroke="#E9A426" strokeWidth="2.2" />
            <circle cx="9.5" cy="21.5" r="3" stroke="#FAF6F0" strokeWidth="2.2" />
            <circle cx="22.5" cy="21.5" r="3" stroke="#FAF6F0" strokeWidth="2.2" />
            <path
              d="M14.5 12.2L11 18.8M17.5 12.2L21 18.8M12.5 21.5h7"
              stroke="#E9A426"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </div>
      );
  }
}
