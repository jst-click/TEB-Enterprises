const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')

// Prerendered pages embed the API responses they were built with (scripts/prerender.mjs).
// Components seed their initial state from these so React adopts the static HTML without a
// re-layout; they still fetch fresh data on mount.
const PRELOAD = (typeof window !== 'undefined' && window.__TEB_PRELOAD__) || {}

export function preloaded(path) {
  return PRELOAD[path]
}

function servicesQuery(params = {}) {
  const qs = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
  })
  return qs.toString()
}

export const apiPath = {
  navFlags: () => '/api/nav-flags',
  gallery: () => '/api/gallery/public',
  blogs: (category) => `/api/blogs/public${category ? `?category=${encodeURIComponent(category)}` : ''}`,
  blogCategories: () => '/api/blogs/public/categories',
  blog: (slug) => `/api/blogs/public/${encodeURIComponent(slug)}`,
  settings: () => '/api/settings/public',
  services: (params = {}) => {
    const qs = servicesQuery(params)
    return `/api/services/public${qs ? `?${qs}` : ''}`
  },
  service: (slug) => `/api/services/public/${slug}`,
  homepage: () => '/api/homepage/public',
  amcPage: () => '/api/amc-page/public',
  gmbProfile: (refresh = false) => `/api/gmb/profile${refresh ? '?refresh=true' : ''}`,
}

export async function getNavFlags() {
  const res = await fetch(`${API_BASE}${apiPath.navFlags()}`)
  if (!res.ok) return { show_gallery: false, show_blogs: false, gallery_count: 0, blogs_count: 0 }
  return res.json()
}

export async function getPublicGallery() {
  const res = await fetch(`${API_BASE}${apiPath.gallery()}`)
  if (!res.ok) throw new Error('Failed to load gallery')
  return res.json()
}

export async function getPublicBlogs(category) {
  const res = await fetch(`${API_BASE}${apiPath.blogs(category)}`)
  if (!res.ok) throw new Error('Failed to load blogs')
  return res.json()
}

export async function getPublicBlogCategories() {
  const res = await fetch(`${API_BASE}${apiPath.blogCategories()}`)
  if (!res.ok) return []
  return res.json()
}

export async function getPublicBlog(slug) {
  const res = await fetch(`${API_BASE}${apiPath.blog(slug)}`)
  if (!res.ok) throw new Error('Blog not found')
  return res.json()
}

export async function getPublicSettings() {
  const res = await fetch(`${API_BASE}${apiPath.settings()}`)
  if (!res.ok) throw new Error('Failed to load settings')
  return res.json()
}

export async function submitContact(payload) {
  const res = await fetch(`${API_BASE}/api/contacts/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.detail || 'Failed to submit enquiry')
  return data
}

export async function getPublicServices(params = {}) {
  const res = await fetch(`${API_BASE}${apiPath.services(params)}`)
  if (!res.ok) throw new Error('Failed to load services')
  return res.json()
}

export async function getPublicService(slug) {
  const res = await fetch(`${API_BASE}${apiPath.service(slug)}`)
  if (!res.ok) throw new Error('Service not found')
  return res.json()
}

export async function getPublicHomepage() {
  const res = await fetch(`${API_BASE}${apiPath.homepage()}`)
  if (!res.ok) throw new Error('Failed to load homepage')
  return res.json()
}

export async function getPublicAmcPage() {
  const res = await fetch(`${API_BASE}${apiPath.amcPage()}`)
  if (!res.ok) throw new Error('Failed to load AMC page')
  return res.json()
}

/** Live Google Business Profile (Places API when key configured, else server seed). */
export async function getGmbProfile(refresh = false) {
  const res = await fetch(`${API_BASE}${apiPath.gmbProfile(refresh)}`)
  if (!res.ok) throw new Error('Failed to load Google Business Profile')
  return res.json()
}

export function mediaUrl(path) {
  if (!path) return ''
  if (path.startsWith('http')) return path
  return `${API_BASE}${path}`
}
