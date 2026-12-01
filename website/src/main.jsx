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
// this URL. Anything else (e.g. the SPA fallback serving another page's HTML) renders fresh.
const normalize = (path) => path.replace(/\/+$/, '') || '/'
if (container.dataset.prerendered && normalize(container.dataset.prerendered) === normalize(window.location.pathname)) {
  hydrateRoot(container, app, {
    onRecoverableError: (error) => {
      ;(window.__TEB_HYDRATION_ERRORS__ ||= []).push(String(error?.message || error))
    },
  })
} else {
  container.replaceChildren()
  createRoot(container).render(app)
}
