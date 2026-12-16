import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'
import Topbar from './Topbar'

interface Props { children: ReactNode }

const STORAGE_KEY = 'dtl_sidebar_collapsed'
const MOBILE_QUERY = '(max-width: 900px)'

function subscribe(cb: () => void) {
  const mq = window.matchMedia(MOBILE_QUERY)
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}
const isMobileNow = () => window.matchMedia(MOBILE_QUERY).matches

export default function Layout({ children }: Props) {
  const isMobile = useSyncExternalStore(subscribe, isMobileNow)
  const location = useLocation()

  // Desktop: persistent collapse preference.
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(STORAGE_KEY) === '1')
  // Mobile: overlay drawer, open only for the page it was opened on, so any
  // navigation closes it without an effect.
  const [drawerOpenAt, setDrawerOpenAt] = useState<string | null>(null)
  const drawerOpen = isMobile && drawerOpenAt === location.pathname + location.search

  function toggleSidebar() {
    if (isMobile) {
      setDrawerOpenAt(drawerOpen ? null : location.pathname + location.search)
      return
    }
    setCollapsed(c => {
      const next = !c
      localStorage.setItem(STORAGE_KEY, next ? '1' : '0')
      return next
    })
  }

  const sidebarHidden = isMobile ? !drawerOpen : collapsed

  return (
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
      {isMobile ? (
        <>
          {drawerOpen && (
            <div onClick={() => setDrawerOpenAt(null)} aria-hidden
              style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.35)', zIndex: 40 }} />
          )}
          <div style={{ position: 'fixed', top: 0, left: 0, bottom: 0, zIndex: 50, display: 'flex' }}>
            <Sidebar collapsed={!drawerOpen} />
          </div>
        </>
      ) : (
        <Sidebar collapsed={collapsed} />
      )}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <Topbar sidebarCollapsed={sidebarHidden} onToggleSidebar={toggleSidebar} />
        <main style={{ flex: 1, minWidth: 0, overflowY: 'auto', overflowX: 'auto', background: 'var(--c-bg)' }}>
          {children}
        </main>
      </div>
    </div>
  )
}
