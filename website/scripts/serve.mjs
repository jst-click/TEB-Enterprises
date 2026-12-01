// Static server for the built website (replaces `serve -s dist`).
//   node scripts/serve.mjs [--port 3010] [--host 127.0.0.1]
// Serves prerendered pages (dist/<route>/index.html) when they exist and falls back to the
// SPA shell (dist/200.html, else dist/index.html) for every other route, e.g. new blog posts.
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist')

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const PORT = Number(arg('port', process.env.PORT || 3010))
const HOST = arg('host', process.env.HOST || '127.0.0.1')

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json',
}

async function isFile(file) {
  try {
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

async function resolveFile(pathname) {
  const clean = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '')
  const base = path.join(DIST, clean)
  if (!base.startsWith(DIST)) return null
  const candidates = [base, `${base.replace(/[/\\]+$/, '')}.html`, path.join(base, 'index.html')]
  for (const file of candidates) {
    if (await isFile(file)) return file
  }
  return null
}

async function fallbackShell() {
  const shell = path.join(DIST, '200.html')
  return (await isFile(shell)) ? shell : path.join(DIST, 'index.html')
}

const server = http.createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return
  }
  let pathname
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
  } catch {
    res.writeHead(400).end()
    return
  }

  let file = await resolveFile(pathname)
  if (!file && path.extname(pathname)) {
    // Missing static file (e.g. an old hashed asset) — never answer it with HTML.
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' })
    res.end('Not found')
    return
  }
  file ||= await fallbackShell()
  const ext = path.extname(file).toLowerCase()
  const headers = { 'Content-Type': TYPES[ext] || 'application/octet-stream' }
  if (pathname.startsWith('/assets/')) headers['Cache-Control'] = 'public, max-age=31536000, immutable'
  else if (ext === '.html') headers['Cache-Control'] = 'no-cache'
  else headers['Cache-Control'] = 'public, max-age=86400'

  res.writeHead(200, headers)
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  createReadStream(file).on('error', () => res.destroy()).pipe(res)
})

server.listen(PORT, HOST, () => {
  console.log(`TEB website serving ${DIST} on http://${HOST}:${PORT}`)
})
