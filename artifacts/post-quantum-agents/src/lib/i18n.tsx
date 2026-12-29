import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Lang, Text } from '@/lib/pqa/index';

const STORAGE_KEY = 'pqa-lang';

const CJK_FONT_ID = 'font-noto-sans-sc';
const CJK_FONT_URL = 'https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400..900&display=swap';

/** The BCP 47 tag for numbers and dates. English keeps the regional tag each screen already used. */
export function localeFor(lang: Lang, english: 'en-US' | 'en-GB' = 'en-US'): string {
  return lang === 'tr' ? 'tr-TR' : lang === 'zh' ? 'zh-CN' : english;
}

interface LanguageValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  /** Inline copy: English first, Turkish second, Simplified Chinese third. */
  t: (en: string, tr: string, zh: string) => string;
  /** Copy that already carries every language. */
  pick: (text: Text) => string;
  num: (value: number) => string;
}

const LanguageContext = createContext<LanguageValue | null>(null);

function initialLang(): Lang {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === 'tr' || stored === 'zh' ? stored : 'en';
  } catch {
    return 'en';
  }
}

/** For screens that follow the browser's own date format: Chinese still gets zh-CN. */
export const browserLocale = (lang: Lang) => (lang === 'zh' ? 'zh-CN' : undefined);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);

  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
    // Loaded only for Chinese readers; system CJK fonts show until it arrives.
    if (lang === 'zh' && !document.getElementById(CJK_FONT_ID)) {
      const link = document.createElement('link');
      link.id = CJK_FONT_ID;
      link.rel = 'stylesheet';
      link.href = CJK_FONT_URL;
      document.head.appendChild(link);
    }
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage can be blocked; the choice then lasts for this visit only.
    }
  }, []);

  const value = useMemo<LanguageValue>(
    () => ({
      lang,
      setLang,
      t: (en, tr, zh) => (lang === 'tr' ? tr : lang === 'zh' ? zh : en),
      pick: (text) => text[lang],
      num: (n) => n.toLocaleString(localeFor(lang)),
    }),
    [lang, setLang],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLang(): LanguageValue {
  const value = useContext(LanguageContext);
  if (!value) throw new Error('useLang must be used inside LanguageProvider');
  return value;
}

export function usePageMeta(title: string, description: string) {
  useEffect(() => {
    document.title = title;
    document.querySelector('meta[name="description"]')?.setAttribute('content', description);
    document.querySelector('meta[property="og:title"]')?.setAttribute('content', title);
    document.querySelector('meta[property="og:description"]')?.setAttribute('content', description);
  }, [title, description]);
}
