import React from 'react';
import { Mail } from 'lucide-react';
import { isIosApp } from '../lib/nativeApp';

interface SiteFooterProps {
  maxWidthClass?: string;
  compact?: boolean;
  darkAware?: boolean;
}

export const CONTACT_EMAIL = 'info@mudawen.app';

/** Plans are bought on the website only: the iPhone app shows no prices (App Store rule 3.1.1). */
export const SELLING_PAGES: readonly string[] = isIosApp ? ['pricing', 'refund'] : [];

const FOOTER_PUBLIC_LINKS = [
  { href: '#pricing', label: 'الأسعار' },
  { href: '#terms', label: 'الشروط والأحكام' },
  { href: '#refund', label: 'سياسة الاسترجاع' },
  { href: '#privacy', label: 'سياسة الخصوصية' },
  { href: '#contact', label: 'تواصل معنا' },
].filter((l) => !SELLING_PAGES.includes(l.href.slice(1)));

export const SiteFooter: React.FC<SiteFooterProps> = ({
  maxWidthClass = 'max-w-[1360px]',
  compact = false,
  darkAware = false,
}) => {
  const linkCls = darkAware
    ? 'text-[#475569] dark:text-[#CBD5E1] hover:text-[#0F5C4D] dark:hover:text-[#34D399] transition-colors whitespace-nowrap'
    : 'text-[#475569] hover:text-[#0F5C4D] transition-colors whitespace-nowrap';

  return (
    <footer
      className={`no-print w-full border-t shrink-0 ${
        darkAware
          ? 'border-[#E2E8F0] dark:border-[#243240] text-[#64748B] dark:text-[#94A3B8]'
          : 'border-[#E2E8F0] bg-white/70 text-[#64748B]'
      }`}
    >
      <div
        className={`w-full ${maxWidthClass} mx-auto ${
          compact ? 'px-4 py-3' : 'px-6 md:px-10 py-3.5'
        } flex flex-wrap items-center justify-between gap-x-5 gap-y-2 text-xs`}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">مدوّن</span>
          <nav aria-label="روابط عامة" className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
            {FOOTER_PUBLIC_LINKS.map((item) => (
              <a key={item.href} href={item.href} className={linkCls}>
                {item.label}
              </a>
            ))}
          </nav>
        </div>

        <a
          href={`mailto:${CONTACT_EMAIL}`}
          className={`inline-flex items-center gap-1.5 font-medium transition-colors ${
            darkAware
              ? 'text-[#334155] dark:text-[#CBD5E1] hover:text-[#0F5C4D] dark:hover:text-[#34D399]'
              : 'text-[#334155] hover:text-[#0F5C4D]'
          }`}
        >
          <Mail className="w-3.5 h-3.5 shrink-0 text-[#0F5C4D] dark:text-[#34D399]" />
          <span>للتواصل:</span>
          <span dir="ltr" className="font-mono">
            {CONTACT_EMAIL}
          </span>
        </a>
      </div>
    </footer>
  );
};
