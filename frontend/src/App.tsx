import { Link, Route, Routes } from 'react-router'
import Diagnostics from './pages/Diagnostics'

function NotFound() {
  return <main><h1>Page not found</h1><p><Link to="/">Back to the connectivity check</Link></p></main>
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Diagnostics />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}
