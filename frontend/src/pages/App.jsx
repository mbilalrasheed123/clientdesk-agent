import React, { useEffect, useState } from 'react'
import DashboardPage from './pages/DashboardPage.jsx'
import LeadsPage from './pages/LeadsPage.jsx'
import LeadDetailPage from './pages/LeadDetailPage.jsx'
import SettingsPage from './pages/SettingsPage.jsx'
import { KnowledgePage, TemplatesPage, FollowupsPage, ReportPage, LoginPage } from './pages/FeaturesPages.jsx'

// Hash routing keeps the preview working from a plain static build
// (no server rewrites needed): #/  #/leads  #/leads/:id  #/settings
function parseRoute() {
  const hash = window.location.hash.replace(/^#\/?/, '')
  const [page, param] = hash.split('/')
  if (page === 'leads' && param) return { page: 'lead', param }
  if (page === 'leads') return { page: 'leads' }
  if (page === 'settings') return { page: 'settings' }
  if (['knowledge','templates','followups','report','login'].includes(page)) return { page }
  return { page: 'dashboard' }
}

const NAV = [
  { page: 'dashboard', label: 'Dashboard', hash: '#/' },
  { page: 'leads', label: 'Leads / Inbox', hash: '#/leads' },
  { page: 'followups', label: 'Follow-ups', hash: '#/followups' },
  { page: 'knowledge', label: 'Knowledge Base', hash: '#/knowledge' },
  { page: 'templates', label: 'Reply Templates', hash: '#/templates' },
  { page: 'report', label: 'Weekly Report', hash: '#/report' },
  { page: 'settings', label: 'Settings / Prices', hash: '#/settings' },
  { page: 'login', label: 'Login Page', hash: '#/login' },
]

export default function App() {
  const [route, setRoute] = useState(parseRoute)
  // Mobile only: sidebar becomes a slide-in drawer (see styles.css).
  // On desktop the sidebar is always visible and this state is inert.
  const [menuOpen, setMenuOpen] = useState(false)
  const closeMenu = () => setMenuOpen(false)

  useEffect(() => {
    const onHash = () => { setRoute(parseRoute()); setMenuOpen(false); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // While the mobile drawer is open: lock page scroll, Escape closes it.
  useEffect(() => {
    if (!menuOpen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  const go = (page, param) => {
    closeMenu()
    window.location.hash = page === 'lead' ? `#/leads/${param}` : page === 'dashboard' ? '#/' : `#/${page}`
  }

  return (
    <div className="shell">
      {/* Mobile top bar (hidden on desktop via CSS) */}
      <header className="topbar">
        <button
          type="button"
          className="hamburger"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls="app-sidebar"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span aria-hidden="true" />
          <span aria-hidden="true" />
          <span aria-hidden="true" />
        </button>
        <div className="topbar-brand">
          <span className="brand-mark">CD</span>
          <b>ClientDesk</b>
        </div>
      </header>

      {menuOpen && (
        <button type="button" className="backdrop" aria-label="Close menu" onClick={closeMenu} />
      )}

      <aside id="app-sidebar" className={menuOpen ? 'sidebar open' : 'sidebar'}>
        <div className="sidebar-head">
          <div className="brand">
            <span className="brand-mark">CD</span>
            <div><b>ClientDesk</b><small>Lead agent · Digitable</small></div>
          </div>
          <button type="button" className="sidebar-close" aria-label="Close menu" onClick={closeMenu}>
            ×
          </button>
        </div>
        <nav>
          {NAV.map((item) => (
            <a key={item.page} href={item.hash} onClick={closeMenu}
              className={(route.page === item.page || (item.page === 'leads' && route.page === 'lead')) ? 'nav-item active' : 'nav-item'}>
              {item.label}
            </a>
          ))}
        </nav>
        <p className="sidebar-note">Approval gate ON.<br />No quote sends without Ho.</p>
      </aside>

      <main className="content">
        {route.page === 'dashboard' && <DashboardPage go={go} />}
        {route.page === 'leads' && <LeadsPage go={go} />}
        {route.page === 'lead' && <LeadDetailPage leadId={route.param} go={go} />}
        {route.page === 'settings' && <SettingsPage />}
        {route.page === 'knowledge' && <KnowledgePage />}
        {route.page === 'templates' && <TemplatesPage />}
        {route.page === 'followups' && <FollowupsPage go={go} />}
        {route.page === 'report' && <ReportPage />}
        {route.page === 'login' && <LoginPage go={go} />}
      </main>
    </div>
  )
}
