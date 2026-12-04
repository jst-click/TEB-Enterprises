import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import './fonts.css'
import './index.css'
import App from './App.jsx'
import Analytics from './components/Analytics.jsx'

const container = document.getElementById('root')
const app = (
  <StrictMode>
    <Analytics />
    <App />
  </StrictMode>
)

// Pages prerendered by scripts/prerender.mjs are adopted in place when the HTML was built for
// this URL. Anything else (e.g. the SPA fallback serving another page's HTML, or a filtered URL
// like /services?category=amc whose content differs from the unfiltered snapshot) renders fresh.
// Other query strings (utm_*, gclid, ...) don't change content, so those pages still hydrate.
const normalize = (path) => path.replace(/\/+$/, '') || '/'
if (
  container.dataset.prerendered &&
  !new URLSearchParams(window.location.search).has('category') &&
  normalize(container.dataset.prerendered) === normalize(window.location.pathname)
) {
  hydrateRoot(container, app, {
    onRecoverableError: (error) => {
      ;(window.__TEB_HYDRATION_ERRORS__ ||= []).push(String(error?.message || error))
    },
  })
} else {
  // createRoot replaces any existing markup on its first commit, so the snapshot stays visible
  // until the fresh render is ready instead of flashing a blank page.
  createRoot(container).render(app)
}
