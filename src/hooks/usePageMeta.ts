import { useEffect } from 'react';

const SITE = 'https://taxsenseindia.vercel.app';
const HOME_TITLE = document.title;
const TITLES: Record<string, string> = {
  '/': HOME_TITLE,
  '/start': 'Get Started — TaxSense',
  '/privacy': 'Privacy Policy — TaxSense',
  '/terms': 'Terms of Service — TaxSense',
};

/** Gives each public page its own title and main address for search engines. Other pages get no main address. */
export function usePageMeta(pathname: string): void {
  useEffect(() => {
    document.title = TITLES[pathname] ?? HOME_TITLE;
    if (!TITLES[pathname]) return;
    const link = document.createElement('link');
    link.rel = 'canonical';
    link.href = SITE + pathname;
    document.head.append(link);
    return () => link.remove();
  }, [pathname]);
}
