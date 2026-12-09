import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '../api/client'
import type {
  EvaluationResponse,
  ExampleResponse,
  RecommendationsResponse,
  RecommendationsSummary,
} from '../api/types'
import { DemoBanner } from '../components/DemoBanner'
import { formatUnits } from '../components/ForecastView'
import { useSession } from '../context/SessionContext'

export default function Reports() {
  const { session, sessionError, openAuth } = useSession()

  const [summary, setSummary] = useState<RecommendationsSummary | null>(null)
  const [evaluation, setEvaluation] = useState<EvaluationResponse | null>(null)
  const [example, setExample] = useState<ExampleResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!session) {
      setSummary(null)
      setEvaluation(null)
      setExample(null)
      setLoading(false)
      return
    }

    let cancelled = false
    setLoading(true)
    setError(null)

    Promise.all([
      api<RecommendationsResponse>('GET', '/api/recommendations'),
      api<EvaluationResponse>('GET', '/api/evaluation'),
      api<ExampleResponse>('GET', '/api/example').catch(() => null),
    ])
      .then(([rec, ev, ex]) => {
        if (cancelled) return
        setSummary(rec.summary)
        setEvaluation(ev)
        setExample(ex)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load reports.')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [session])

  const exportsList = summary
    ? [
        {
          kind: 'stockout',
          title: 'Stockout predictions',
          desc: `${summary.at_risk.toLocaleString('en-US')} predicted shortages with explanations and suggested actions.`,
        },
        {
          kind: 'redistribution',
          title: 'Redistribution',
          desc: `${summary.transfers.toLocaleString('en-US')} feasible transfers (${formatUnits(summary.units_moved)}).`,
        },
        {
          kind: 'expiry',
          title: 'Expiry and wastage',
          desc: `${summary.expiring.toLocaleString('en-US')} lines, ${formatUnits(summary.waste_units)} at risk of waste.`,
        },
        {
          kind: 'procurement',
          title: 'Procurement',
          desc: `${formatUnits(summary.procurement_units)} to order after transfers.`,
        },
        {
          kind: 'evaluation',
          title: 'Forecast accuracy and impact',
          desc: 'Hold-out forecast error and stockout detection scores.',
        },
      ]
    : []

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Exports &amp; Model Evaluation</p>
        <h1>Reports</h1>
        <p>
          Export the platform’s calculations as CSV files. Exports are recorded in the audit log.
          Figures come from synthetic data and are simulated, not real-world outcomes.
        </p>
      </header>

      <DemoBanner />

      {!session && sessionError ? (
        <section className="panel">
          <div className="panel-head">
            <h2>Sign in required</h2>
            <span className="badge warn">Session locked</span>
          </div>
          <p className="note" style={{ marginTop: 0 }}>
            {sessionError}
          </p>
          <div className="hero-cta">
            <button type="button" className="btn sm" onClick={() => openAuth('signin')}>
              Sign In
            </button>
            <Link to="/diagnostics" className="btn ghost sm">
              API Diagnostics
            </Link>
          </div>
        </section>
      ) : error ? (
        <section className="panel" role="alert">
          <p className="err-text">{error}</p>
        </section>
      ) : loading || !summary || !evaluation ? (
        <div className="reports-grid">
          <div className="skel" />
          <div className="skel" />
          <div className="skel" />
        </div>
      ) : (
        <>
          <div className="reports-grid">
            {exportsList.map((rep) => (
              <section key={rep.kind} className="panel">
                <header className="panel-head">
                  <h2>{rep.title}</h2>
                </header>
                <p className="note" style={{ marginTop: 0 }}>
                  {rep.desc}
                </p>
                <a
                  className="btn sm"
                  href={`/api/report?kind=${rep.kind}`}
                  download={`crysislysis-${rep.kind}.csv`}
                >
                  <Download size={15} aria-hidden="true" />
                  Download CSV
                </a>
              </section>
            ))}

            <section className="panel">
              <header className="panel-head">
                <h2>System performance and impact</h2>
                <span className="tag">Simulated</span>
              </header>
              <dl className="kv-dl">
                <div className="kv-pair">
                  <dt>EWMA forecast error (MAE)</dt>
                  <dd className="num">{evaluation.mae} units / week</dd>
                </div>
                <div className="kv-pair">
                  <dt>Last-week baseline</dt>
                  <dd className="num">{evaluation.naive_mae} units / week</dd>
                </div>
                {evaluation.operational_8_week_mean && (
                  <div className="kv-pair">
                    <dt>{evaluation.operational_8_week_mean.label} MAE</dt>
                    <dd className="num">{evaluation.operational_8_week_mean.mae} units / week</dd>
                  </div>
                )}
                <div className="kv-pair">
                  <dt>EWMA stockout precision</dt>
                  <dd className="num">{evaluation.stockout.precision}</dd>
                </div>
                <div className="kv-pair">
                  <dt>EWMA stockout recall</dt>
                  <dd className="num">{evaluation.stockout.recall}</dd>
                </div>
                <div className="kv-pair">
                  <dt>EWMA stockout F1</dt>
                  <dd className="num">{evaluation.stockout.f1}</dd>
                </div>
                {evaluation.operational_8_week_mean && (
                  <div className="kv-pair">
                    <dt>8-week mean stockout F1</dt>
                    <dd className="num">{evaluation.operational_8_week_mean.stockout.f1}</dd>
                  </div>
                )}
              </dl>
            </section>
          </div>

          <p className="infobox" style={{ marginTop: '1rem' }}>
            {evaluation.assumptions}
          </p>

          {example && (
            <section className="panel" style={{ marginTop: '1.25rem' }} aria-labelledby="ex-title">
              <header className="panel-head">
                <h2 id="ex-title">Reference worked example (Facility A / B / C)</h2>
                <span className="badge info">Deterministic check</span>
              </header>
              <p className="note" style={{ marginTop: 0 }}>
                Live output from <code>GET /api/example</code> showing isolated interactions between{' '}
                {example.facilities.map((f) => f.name).join(', ')}.
              </p>
              <div className="kv-grid" style={{ borderTop: 0, paddingTop: 0, marginTop: '0.5rem' }}>
                <div className="kv-item">
                  <small>Flagged risks</small>
                  <strong>{example.risks.length}</strong>
                </div>
                <div className="kv-item">
                  <small>Recommended transfers</small>
                  <strong>{example.transfers.length}</strong>
                </div>
                <div className="kv-item">
                  <small>Expiring batches</small>
                  <strong>{example.expiring.length}</strong>
                </div>
                <div className="kv-item">
                  <small>Procurement lines</small>
                  <strong>{example.procurement.length}</strong>
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}
