// Production server for the built websites: static files with security headers. No dependencies.
//   PORT=21773 BASE_PATH=/ node scripts/serve-static.mjs artifacts/post-quantum-agents/dist/public
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

/** Every other host the web app calls. A new RPC or service must be added here. */
export const CONNECT_SOURCES = [
  "'self'", 'data:', 'blob:',
  'https://pqagents.fun', 'https://www.pqagents.fun',
  // BNB Chain: trading, wallets, the scanner and the SDK page's live check.
  'https://data-seed-prebsc-1-s1.bnbchain.org:8545', 'https://bsc-testnet-rpc.publicnode.com', 'https://bsc-dataseed.bnbchain.org',
  'https://opbnb-testnet-rpc.bnbchain.org', 'https://opbnb-mainnet-rpc.bnbchain.org',
  // The risk scanner's other chains.
  'https://ethereum-rpc.publicnode.com', 'https://solana-rpc.publicnode.com', 'https://rpc.mainnet.chain.robinhood.com',
  // Zama private vaults: relayer and the public keys it points to.
  'https://relayer.testnet.zama.org', 'https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com',
  // Hub file uploads and downloads (App Storage signed URLs).
  'https://storage.googleapis.com',
];

/**
 * The page may run only its own scripts (plus WebAssembly for Zama's encryption), cannot be framed,
 * and may call only the hosts above.
 */
export const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval' blob:",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    `connect-src ${CONNECT_SOURCES.join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.sha256': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.woff2': 'font/woff2',
  '.wasm': 'application/wasm', '.zip': 'application/zip', '.pdf': 'application/pdf',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.txt', '.md', '.xml', '.svg', '.wasm']);

export function createStaticServer(dir, basePath = '/') {
  const root = resolve(dir);
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  // Only files listed at start can ever be served, so a request path cannot reach anything else.
  const files = new Map(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [base + relative(root, path).split(sep).join('/'), path]),
  );
  const index = `${base}index.html`;
  if (!files.has(index)) throw new Error(`No index.html in ${root}`);
  const cache = new Map();
  const load = (path, encoding) => {
    const key = `${encoding}:${path}`;
    if (!cache.has(key)) {
      const raw = encoding ? load(path, '') : readFileSync(path);
      cache.set(key, encoding === 'br' ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })
        : encoding === 'gzip' ? gzipSync(raw) : raw);
    }
    return cache.get(key);
  };

  return createServer((req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      return void res.writeHead(400).end();
    }
    // Unknown paths are pages of the single-page app; a missing build asset is a real 404.
    if (!files.has(pathname) && pathname.startsWith(`${base}assets/`)) return void res.writeHead(404).end();
    const route = files.has(pathname) ? pathname : index;
    const path = files.get(route);
    const extension = extname(path).toLowerCase();
    const compress = COMPRESSIBLE.has(extension);
    const accepted = String(req.headers['accept-encoding'] ?? '');
    const encoding = !compress || req.headers.range ? '' : /\bbr\b/.test(accepted) ? 'br' : /\bgzip\b/.test(accepted) ? 'gzip' : '';
    let body = load(path, encoding);
    let status = 200;
    res.setHeader('Content-Type', TYPES[extension] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', route.startsWith(`${base}assets/`) ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (compress) res.setHeader('Vary', 'Accept-Encoding');
    else res.setHeader('Accept-Ranges', 'bytes');
    if (encoding) res.setHeader('Content-Encoding', encoding);

    // Audio and video players ask for parts of a file.
    const range = !compress && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (range && (range[1] || range[2])) {
      const size = body.length;
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end) return void res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      body = body.subarray(start, end + 1);
      status = 206;
    }
    res.writeHead(status, { 'Content-Length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT);
  if (!process.argv[2] || !port) throw new Error('Usage: PORT=… BASE_PATH=… node serve-static.mjs <directory>');
  createStaticServer(process.argv[2], process.env.BASE_PATH || '/').listen(port, '0.0.0.0', () => console.log(`Serving on ${port}`));
}
