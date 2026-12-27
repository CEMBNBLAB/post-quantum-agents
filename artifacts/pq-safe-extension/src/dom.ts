// A few helpers for the extension's pages. Text is always set as text, never as HTML.
import { translate, type Key, type Lang } from './i18n.ts';

export let lang: Lang = 'en';
export async function loadLang() {
  const stored = (await chrome.storage.local.get('lang'))['lang'] as Lang | undefined;
  const browser = navigator.language.slice(0, 2);
  lang = stored ?? (browser === 'tr' || browser === 'zh' ? browser : 'en');
  document.documentElement.lang = lang;
}
export async function setLang(next: Lang) {
  await chrome.storage.local.set({ lang: next });
  lang = next;
  document.documentElement.lang = next;
}
export const t = (key: Key) => translate(lang, key);

type Child = Node | string | null | false | undefined;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value as EventListener);
    else if (name === 'class') el.className = String(value);
    else if (name === 'value') (el as unknown as HTMLInputElement).value = String(value);
    else el.setAttribute(name, value === true ? '' : String(value));
  }
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}

export const field = (label: string, input: HTMLElement) => h('label', { class: 'field' }, h('span', {}, label), input);
export const input = (props: Record<string, unknown> = {}) => h('input', { spellcheck: 'false', autocomplete: 'off', ...props });
export const button = (label: string, onclick: () => void, kind = 'ink', testid?: string) => h('button', { type: 'button', class: `btn ${kind}`, onclick, 'data-testid': testid }, label);
export const link = (label: string, href: string) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label);
export const note = (text: string, kind = '') => h('p', { class: `note ${kind}` }, text);
export const short = (hex: string) => `${hex.slice(0, 8)}…${hex.slice(-6)}`;

export function copyButton(label: string, text: () => string, testid?: string) {
  const el = button(label, () => void navigator.clipboard.writeText(text()).then(() => { el.textContent = t('copied'); }), 'line', testid);
  return el;
}

export const brand = () => h('div', { class: 'brand' }, h('img', { src: 'icons/icon.svg', alt: '', width: '28', height: '28' }), h('b', { class: 'display' }, 'PQ Safe Wallet'));
