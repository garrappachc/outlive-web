import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, realpath, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

try {
  process.loadEnvFile(new URL('../.env', import.meta.url));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const { UMAMI_SCRIPT_URL, UMAMI_WEBSITE_ID, UMAMI_DOMAINS } = process.env;

function escapeAttribute(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

let umamiTag;
if (UMAMI_SCRIPT_URL && UMAMI_WEBSITE_ID) {
  const domains = UMAMI_DOMAINS ? ` data-domains="${escapeAttribute(UMAMI_DOMAINS)}"` : '';
  umamiTag = `    <script defer src="${escapeAttribute(UMAMI_SCRIPT_URL)}" data-website-id="${escapeAttribute(UMAMI_WEBSITE_ID)}"${domains}></script>`;
}

const root = await realpath(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public'),
);
const port = Number(process.env.PORT || 3030);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.wav': 'audio/wav',
  '.bin': 'application/octet-stream',
  '.paf': 'application/octet-stream',
};
const server = http.createServer(async (req, res) => {
  try {
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405);
      res.end();
      return;
    }
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = await realpath(path.join(root, pathname === '/' ? 'index.html' : pathname));
    if (!file.startsWith(root + path.sep)) {
      res.writeHead(403);
      res.end();
      return;
    }
    const info = await stat(file);
    if (!info.isFile()) throw new Error('Not a file');
    const page =
      umamiTag && file === path.join(root, 'index.html')
        ? Buffer.from(
            (await readFile(file, 'utf8')).replace(
              /^[ \t]*<\/head>$/m,
              line => `${umamiTag}\n${line}`,
            ),
          )
        : null;
    const size = page?.length ?? info.size;
    let start = 0,
      end = size - 1,
      status = 200;
    if (req.headers.range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
      if (!match) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        res.end();
        return;
      }
      start = Number(match[1]);
      end = match[2] ? Math.min(Number(match[2]), end) : end;
      if (start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        res.end();
        return;
      }
      status = 206;
    }
    const headers = {
      'Content-Type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': end - start + 1,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    res.writeHead(status, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    if (page) {
      res.end(page.subarray(start, end + 1));
      return;
    }
    const stream = createReadStream(file, { start, end });
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
});
server.listen(port, '127.0.0.1', () => console.log(`Outlive: http://127.0.0.1:${port}`));
server.on('error', e => {
  console.error(e.message);
  process.exitCode = 1;
});
