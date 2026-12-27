// The shareable card for a scan, as a standalone SVG (system fonts, no external files).
export interface BadgeText {
  title: string;
  verdict: string;
  detail: string;
  footer: string;
  score: number | null;
  address: string;
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function badgeSvg(b: BadgeText): string {
  const tone = b.score === null ? '#f4aebd' : b.score >= 80 ? '#1c6b68' : b.score >= 60 ? '#f4a927' : '#b3261e';
  const onTone = b.score !== null && (b.score >= 80 || b.score < 60) ? '#faeff2' : '#320c1c';
  const text = (x: number, y: number, size: number, value: string, extra = '') =>
    `<text x="${x}" y="${y}" font-size="${size}" ${extra}>${escape(value)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="Arial, Helvetica, sans-serif" fill="#320c1c">
<rect width="1200" height="630" fill="#faeff2"/>
<rect width="1200" height="130" fill="#f4aebd"/>
${text(60, 82, 46, b.title, 'font-weight="bold"')}
<rect x="60" y="180" width="330" height="330" fill="${tone}"/>
${text(225, 375, 140, b.score === null ? '?' : String(b.score), `font-weight="bold" text-anchor="middle" fill="${onTone}"`)}
${text(225, 445, 36, '/ 100', `text-anchor="middle" fill="${onTone}"`)}
${text(440, 240, 34, b.verdict, 'font-weight="bold"')}
${text(440, 305, 26, b.detail)}
${text(440, 400, 27, b.address, 'font-family="Courier New, monospace"')}
${text(440, 500, 40, 'pqagents.fun', 'font-weight="bold"')}
<rect x="0" y="555" width="1200" height="75" fill="#320c1c"/>
${text(60, 601, 24, b.footer, 'fill="#faeff2"')}
</svg>`;
}
