#!/usr/bin/env node
/** Static Cloudflare Pages parity server for the exported Expo PWA in dist/. */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';

const types = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.svg', 'image/svg+xml'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.map', 'application/json; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json'],
]);

function safeResolve(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const normalized = path.normalize(decoded).replace(/^([/\\])+/, '');
  const filePath = path.join(distDir, normalized);
  return filePath === distDir || filePath.startsWith(distDir + path.sep) ? filePath : null;
}

export function createDistServer() {
  return http.createServer((req, res) => {
    if (!req.url) {
      res.writeHead(400).end('Bad request');
      return;
    }

    let pathname;
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      res.writeHead(400).end('Bad request');
      return;
    }

    let filePath = safeResolve(pathname);
    if (!filePath) {
      res.writeHead(403).end('Forbidden');
      return;
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      // Cloudflare Pages native SPA fallback: application routes receive index.html,
      // while missing asset-looking paths remain honest 404s.
      if (path.extname(filePath)) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
        return;
      }
      filePath = path.join(distDir, 'index.html');
    }

    if (!fs.existsSync(filePath)) {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' }).end('dist/index.html missing; run npm run build:web first');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      'content-type': types.get(ext) || 'application/octet-stream',
      'cache-control': ext === '.html' || filePath.endsWith('sw.js') ? 'no-cache' : 'public, max-age=31536000, immutable',
    };
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
}

if (process.argv[1] && process.argv[1].endsWith('serve-dist.mjs')) {
  createDistServer().listen(port, host, () => {
    console.log(`PatchWork PWA available at http://localhost:${port}`);
  });
}
