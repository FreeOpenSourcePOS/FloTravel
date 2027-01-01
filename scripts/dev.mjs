// Serves the phone app on this computer and reloads the page when a file changes.
import { createServer } from 'node:http';
import { watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../app/', import.meta.url));
const port = Number(process.env.PORT ?? 5180);
const types = { '.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const pages = new Set();
let timer;
watch(root, () => {
  clearTimeout(timer);
  timer = setTimeout(() => pages.forEach(page => page.write('data: reload\n\n')), 80);
});

createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (path === '/dev-events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      res.write('\n');
      pages.add(res);
      return res.on('close', () => pages.delete(res));
    }
    if (path === '/dev-reload.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' });
      return res.end("new EventSource('/dev-events').onmessage = () => location.reload();");
    }
    const file = normalize(join(root, path === '/' ? 'index.html' : path));
    if (!file.startsWith(root)) throw new Error('Outside the app folder');
    let content = await readFile(file);
    if (file.endsWith('index.html')) content = String(content).replace('</body>', '<script src="/dev-reload.js"></script></body>');
    res.writeHead(200, { 'Content-Type': (types[extname(file)] ?? 'application/octet-stream') + '; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(content);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is busy. Try: PORT=${port + 1} npm run dev` : error.message);
  process.exit(1);
}).listen(port, '127.0.0.1', () => console.log(`FloTravel is ready at http://localhost:${port}`));
