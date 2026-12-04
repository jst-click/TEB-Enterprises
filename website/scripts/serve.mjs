// Static server for the built website (replaces `serve -s dist`).
//   node scripts/serve.mjs [--port 3010] [--host 127.0.0.1]
// Serves prerendered pages (dist/<route>/index.html) when they exist and falls back to the
// SPA shell (dist/200.html, else dist/index.html) for every other route, e.g. new blog posts.
// Text responses are Brotli/gzip-compressed (nginx does not compress proxied responses) and the
// compressed bytes are cached per file until the file changes.
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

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

// Filtered listings (/services?category=...) must be noindex in the raw HTML, not only after
// JavaScript runs, so the robots meta is rewritten before the page is sent.
const ROBOTS_META = /<meta name="robots" content="[^"]*"\s*\/?>/
const NOINDEX_META = '<meta name="robots" content="noindex, follow">'
function needsNoindex(pathname, searchParams) {
  return pathname.replace(/\/+$/, '') === '/services' && searchParams.has('category')
}

const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.xml', '.txt', '.svg', '.webmanifest'])
const compressed = new Map() // file -> { mtimeMs, br?, gzip? }

async function rawBody(file, noindex) {
  const raw = await readFile(file)
  return noindex ? Buffer.from(raw.toString('utf8').replace(ROBOTS_META, NOINDEX_META)) : raw
}

async function compressedBody(file, encoding, noindex = false) {
  const { mtimeMs } = await stat(file)
  const key = noindex ? `${file}|noindex` : file
  let entry = compressed.get(key)
  if (!entry || entry.mtimeMs !== mtimeMs) {
    entry = { mtimeMs }
    compressed.set(key, entry)
  }
  if (!entry[encoding]) {
    const raw = await rawBody(file, noindex)
    entry[encoding] =
      encoding === 'br'
        ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } })
        : zlib.gzipSync(raw, { level: 9 })
  }
  return entry[encoding]
}

function pickEncoding(acceptEncoding = '') {
  const accepted = acceptEncoding.split(',').map((part) => part.split(';')[0].trim().toLowerCase())
  if (accepted.includes('br')) return 'br'
  if (accepted.includes('gzip')) return 'gzip'
  return null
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
  let searchParams
  try {
    const url = new URL(req.url, 'http://localhost')
    pathname = decodeURIComponent(url.pathname)
    searchParams = url.searchParams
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
  if (pathname.startsWith('/assets/') || pathname.startsWith('/fonts/')) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable'
  } else if (ext === '.html') headers['Cache-Control'] = 'no-cache'
  else headers['Cache-Control'] = 'public, max-age=86400'

  const noindex = ext === '.html' && needsNoindex(pathname, searchParams)
  const encoding = COMPRESSIBLE.has(ext) ? pickEncoding(req.headers['accept-encoding']) : null
  if (COMPRESSIBLE.has(ext)) headers.Vary = 'Accept-Encoding'
  if (encoding) {
    const body = await compressedBody(file, encoding, noindex)
    headers['Content-Encoding'] = encoding
    headers['Content-Length'] = body.length
    res.writeHead(200, headers)
    res.end(req.method === 'HEAD' ? undefined : body)
    return
  }

  if (noindex) {
    const body = await rawBody(file, true)
    headers['Content-Length'] = body.length
    res.writeHead(200, headers)
    res.end(req.method === 'HEAD' ? undefined : body)
    return
  }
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
