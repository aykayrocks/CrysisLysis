import { Link, Route, Routes } from 'react-router'
import { AppShell } from './components/AppShell'
import { SessionProvider } from './context/SessionContext'
import Diagnostics from './pages/Diagnostics'
import Expiry from './pages/Expiry'
import Inventory from './pages/Inventory'
import Overview from './pages/Overview'
import Predictions from './pages/Predictions'
import Procurement from './pages/Procurement'
import Recommendations from './pages/Recommendations'
import Redistribution from './pages/Redistribution'
import Reports from './pages/Reports'
import Settings from './pages/Settings'

function NotFound() {
  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">404</p>
        <h1>Page not found</h1>
        <p>The requested route does not exist in this application.</p>
      </header>
      <div className="hero-cta">
        <Link to="/overview" className="btn sm">
          Go to Overview
        </Link>
        <Link to="/diagnostics" className="btn ghost sm">
          API Diagnostics
        </Link>
      </div>
    </div>
  )
}

export default function App() {
  return (
    <SessionProvider>
      <AppShell>
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/overview" element={<Overview />} />
          <Route path="/predictions" element={<Predictions />} />
          <Route path="/recommendations" element={<Recommendations />} />
          <Route path="/redistribution" element={<Redistribution />} />
          <Route path="/procurement" element={<Procurement />} />
          <Route path="/expiry" element={<Expiry />} />
          <Route path="/inventory" element={<Inventory />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/diagnostics" element={<Diagnostics />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </AppShell>
    </SessionProvider>
  )
}
