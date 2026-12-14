import type { IntegrationProviderId } from '../../types/xona';

interface IntegrationBrandLogoProps {
  providerId: IntegrationProviderId;
  className?: string;
}

/**
 * Recognizable custom SVG brand marks for universal merchant platforms:
 * Any Website Embed, WordPress, Shopify, Wix, Custom Website/API, Webhook, Zapier/Make, and CRM.
 */
export function IntegrationBrandLogo({
  providerId,
  className = 'h-11 w-11',
}: IntegrationBrandLogoProps) {
  switch (providerId) {
    case 'website':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#0E6B5C] text-[#FAF6F0] flex items-center justify-center shadow-xs border border-[#E9A426]/35`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <circle cx="16" cy="16" r="10.5" stroke="#FAF6F0" strokeWidth="2" />
            <ellipse cx="16" cy="16" rx="4.8" ry="10.5" stroke="#E9A426" strokeWidth="1.8" />
            <path d="M6.2 12.5h19.6M6.2 19.5h19.6" stroke="#FAF6F0" strokeWidth="1.6" />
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

    case 'wix':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#111827] text-white flex items-center justify-center shadow-xs border border-white/15`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <path
              d="M4.5 11.5l2.7 9 2.6-6.8 2.6 6.8 2.7-9"
              stroke="#FFFFFF"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path d="M18.2 11.5v9" stroke="#FBBF24" strokeWidth="2.2" strokeLinecap="round" />
            <path
              d="M21.8 11.5l5.7 9M27.5 11.5l-5.7 9"
              stroke="#FFFFFF"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </svg>
        </div>
      );

    case 'custom_api':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#0A2E27] text-[#E9A426] flex items-center justify-center shadow-xs border border-[#E9A426]/35`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <path
              d="M11.5 10.5L6.5 16l5 5.5M20.5 10.5l5 5.5-5 5.5"
              stroke="#FAF6F0"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M17.8 9.2l-3.6 13.6"
              stroke="#E9A426"
              strokeWidth="2.3"
              strokeLinecap="round"
            />
          </svg>
        </div>
      );

    case 'zapier':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#FF4F00] text-white flex items-center justify-center shadow-xs`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <path
              d="M16 5.5v21M5.5 16h21M8.6 8.6l14.8 14.8M23.4 8.6L8.6 23.4"
              stroke="#FFFFFF"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
            <circle cx="16" cy="16" r="3.4" fill="#FF4F00" stroke="#FFFFFF" strokeWidth="2" />
          </svg>
        </div>
      );

    case 'crm':
      return (
        <div
          aria-hidden="true"
          className={`${className} shrink-0 rounded-2xl bg-[#4F46E5] text-white flex items-center justify-center shadow-xs`}
        >
          <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
            <circle cx="16" cy="12" r="3.8" stroke="#FFFFFF" strokeWidth="2.1" />
            <path
              d="M9.5 23.5c.8-3.4 3.3-5.3 6.5-5.3s5.7 1.9 6.5 5.3"
              stroke="#FFFFFF"
              strokeWidth="2.1"
              strokeLinecap="round"
            />
            <circle cx="24.2" cy="11.5" r="2.2" fill="#C7D2FE" />
            <circle cx="7.8" cy="11.5" r="2.2" fill="#C7D2FE" />
            <path
              d="M21.5 12.2h1.2M9.3 12.2h1.2"
              stroke="#C7D2FE"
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
