// Prerenders public routes into static HTML after `vite build` so crawlers and first paint get
// real content instead of an empty <div id="root">.
//   PRERENDER_API_ORIGIN  where /api and /uploads are proxied from (default: live site)
//   PRERENDER=0           skip prerendering (plain SPA build)
//   PRERENDER_ROUTES      comma-separated routes to render instead of all (debugging)
// Never fails the build: if Chrome or the API is unavailable, dist/ stays a working SPA.
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const API_ORIGIN = (process.env.PRERENDER_API_ORIGIN || 'https://tebpestcontrol.com').replace(/\/$/, '')
const CONCURRENCY = Number(process.env.PRERENDER_CONCURRENCY || 3)
const BLOCKED = /googletagmanager\.com|google-analytics\.com|doubleclick\.net/

const STATIC_ROUTES = ['/', '/services', '/pest-control-amc-bangalore', '/about-us', '/contact-us', '/blogs']

const TYPES = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.txt': 'text/plain',
}

async function apiJson(pathname) {
  const res = await fetch(`${API_ORIGIN}${pathname}`)
  if (!res.ok) throw new Error(`${pathname} → HTTP ${res.status}`)
  return res.json()
}

async function collectRoutes() {
  const [services, blogs, flags] = await Promise.all([
    apiJson('/api/services/public'),
    apiJson('/api/blogs/public').catch(() => []),
    apiJson('/api/nav-flags').catch(() => ({})),
  ])
  const routes = new Set(STATIC_ROUTES)
  if (flags.show_gallery) routes.add('/gallery')
  for (const s of services) if (s.slug) routes.add(`/${s.slug}`)
  for (const b of blogs) if (b.slug) routes.add(`/blogs/${b.slug}`)
  return [...routes]
}

// Serves dist/ with the pristine shell for every route, proxying /api and /uploads.
function startServer(shell) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    try {
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/')) {
        const upstream = await fetch(`${API_ORIGIN}${url.pathname}${url.search}`)
        res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream' })
        res.end(Buffer.from(await upstream.arrayBuffer()))
        return
      }
      const ext = path.extname(url.pathname)
      if (ext) {
        const file = path.join(DIST, path.normalize(url.pathname))
        if (file.startsWith(DIST) && (await stat(file).catch(() => null))?.isFile()) {
          res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream' })
          res.end(await readFile(file))
          return
        }
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(shell)
    } catch (err) {
      res.writeHead(502).end(String(err))
    }
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

// The blog list renders only a 140-char excerpt of each post's body (BlogsPage excerptOf), so the
// embedded copy keeps the first 400 plain-text chars instead of full article HTML.
function trimPreload(preload) {
  for (const [key, value] of Object.entries(preload)) {
    if (!/^\/api\/blogs\/public(\?|$)/.test(key) || !Array.isArray(value)) continue
    preload[key] = value.map((post) => ({
      ...post,
      content: String(post.content || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 400),
    }))
  }
  return preload
}

function serializePreload(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(new RegExp(String.fromCharCode(0x2028), 'g'), '\\u2028')
    .replace(new RegExp(String.fromCharCode(0x2029), 'g'), '\\u2029')
}

async function renderRoute(browser, origin, route) {
  const page = await browser.newPage()
  const preload = {}
  const apiErrors = []
  try {
    await page.setViewport({ width: 1366, height: 900 })
    await page.setRequestInterception(true)
    page.on('request', (req) => (BLOCKED.test(req.url()) ? req.abort() : req.continue()))
    page.on('response', async (res) => {
      const url = new URL(res.url())
      if (!url.pathname.startsWith('/api/')) return
      if (res.status() !== 200) apiErrors.push(`${res.status()} ${url.pathname}`)
      if (res.request().method() !== 'GET' || res.status() !== 200) return
      try {
        preload[`${url.pathname}${url.search}`] = await res.json()
      } catch {
        /* non-JSON */
      }
    })

    const response = await page.goto(`${origin}${route}`, { waitUntil: 'networkidle0', timeout: 60000 })
    if (!response?.ok()) throw new Error(`HTTP ${response?.status()}`)
    await new Promise((r) => setTimeout(r, 300))

    const result = await page.evaluate((routePath) => {
      const root = document.getElementById('root')
      if (!root || !root.children.length) return { error: 'empty #root' }
      if ([...root.querySelectorAll('h1')].some((h) => /page not found/i.test(h.textContent))) {
        return { error: 'rendered NotFound' }
      }
      // Counters animate from their rendered "0"; store that so hydration matches.
      root.querySelectorAll('[data-count]').forEach((el) => {
        el.textContent = '0'
      })
      // Adjacent text nodes merge when HTML is re-parsed; separate them with <!-- --> like React's
      // own server renderer so hydration sees the same text nodes.
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const texts = []
      while (walker.nextNode()) texts.push(walker.currentNode)
      for (const node of texts) {
        if (node.nextSibling?.nodeType === Node.TEXT_NODE) node.after(document.createComment(' '))
      }
      // Reserve space for loaded images that have no size, so they don't push content down
      // (CLS). aspect-ratio only takes effect where the height would otherwise be auto.
      root.querySelectorAll('img').forEach((img) => {
        if (img.getAttribute('width') || img.getAttribute('height') || !img.naturalWidth) return
        if (!img.style.aspectRatio) img.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`
      })
      // Analytics loaders injected while rendering would load early (and twice) in the saved HTML.
      document.querySelectorAll('#ga4-src, script[src*="googletagmanager.com"]').forEach((el) => el.remove())
      root.setAttribute('data-prerendered', routePath)
      return { html: `<!doctype html>\n${document.documentElement.outerHTML}` }
    }, route)
    if (result.error) throw new Error([result.error, ...apiErrors].join('; '))

    const preloadTag = `<script>window.__TEB_PRELOAD__=${serializePreload(trimPreload(preload))}</script>`
    const html = result.html.replace(/<script type="module"/, `${preloadTag}\n    <script type="module"`)
    return html
  } finally {
    await page.close()
  }
}

function outputFile(route) {
  return route === '/' ? path.join(DIST, 'index.html') : path.join(DIST, route.slice(1), 'index.html')
}

async function main() {
  if (process.env.PRERENDER === '0') {
    console.log('[prerender] skipped (PRERENDER=0)')
    return
  }
  const shell = await readFile(path.join(DIST, 'index.html'), 'utf8')
  if (shell.includes('data-prerendered=')) throw new Error('dist/index.html is already prerendered — run vite build first')
  // Pristine SPA shell for routes that are not prerendered (scripts/serve.mjs falls back to it).
  await writeFile(path.join(DIST, '200.html'), shell)

  let puppeteer
  try {
    puppeteer = (await import('puppeteer')).default
  } catch {
    console.warn('[prerender] puppeteer not installed — skipping (site stays a plain SPA)')
    return
  }

  const routes = process.env.PRERENDER_ROUTES
    ? process.env.PRERENDER_ROUTES.split(',').map((r) => r.trim()).filter(Boolean)
    : await collectRoutes()
  const server = await startServer(shell)
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  console.log(`[prerender] ${routes.length} routes via ${API_ORIGIN}`)

  const failed = []
  let done = 0
  const queue = [...routes]
  async function worker() {
    while (queue.length) {
      const route = queue.shift()
      try {
        // One retry: a slow API response can time out a single navigation.
        const html = await renderRoute(browser, origin, route).catch(() => renderRoute(browser, origin, route))
        const file = outputFile(route)
        await mkdir(path.dirname(file), { recursive: true })
        await writeFile(file, html)
        done += 1
      } catch (err) {
        failed.push(`${route} (${err.message})`)
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  } finally {
    await browser.close()
    server.close()
  }
  console.log(`[prerender] ${done}/${routes.length} pages written`)
  if (failed.length) console.warn(`[prerender] not prerendered (served as SPA):\n  ${failed.join('\n  ')}`)
}

main().catch((err) => {
  console.warn(`[prerender] failed — site stays a plain SPA: ${err.message}`)
})
