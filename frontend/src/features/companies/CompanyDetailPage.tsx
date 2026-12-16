import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../../lib/api'
import type { CompanyDetail } from '../../lib/types'
import { BATCHES, batchLabel, isBatch, otherBatch } from './batches'

export default function CompanyDetailPage() {
  const { slug } = useParams()
  const [params] = useSearchParams()
  const requested = params.get('module')
  const module = isBatch(requested) ? requested : null
  const [company, setCompany] = useState<CompanyDetail | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    setCompany(null)
    const qs = module ? `?module=${encodeURIComponent(module)}` : ''
    api<CompanyDetail>(`/api/companies/${slug}${qs}`).then(setCompany).catch((e) => setError(e.message))
  }, [slug, module])

  if (error) return <p className="text-red-600">{error}</p>
  if (!company) return <p className="text-slate-500">Loading…</p>

  // Without a batch in the link, a company that only recruited from one batch
  // is shown as that batch; one that recruited from both shows everything.
  const batch = module ?? (company.modules.length === 1 && isBatch(company.modules[0]) ? company.modules[0] : null)
  const inBoth = company.modules.length > 1
  const questionLink = `/question-bank?module=${encodeURIComponent(batch ?? 'all')}&company=${company.slug}`

  return (
    <div>
      <Link to={batch ? `/companies?module=${encodeURIComponent(batch)}` : '/companies'} className="text-sm text-indigo-600 hover:underline">
        ← {batch ? `${batch} companies` : 'All companies'}
      </Link>
      <div className="flex flex-wrap items-center gap-3 mt-2 mb-1">
        <h1 className="text-2xl font-bold">{company.name}</h1>
        {batch && (
          <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-xs font-semibold">
            {batch} · {batchLabel(batch)}
          </span>
        )}
      </div>

      {inBoth && (
        <div className="flex flex-wrap items-center gap-2 mb-3 text-sm">
          <span className="text-slate-500">This company recruited from both batches:</span>
          {BATCHES.map((b) => (
            <Link
              key={b.id}
              to={`/companies/${company.slug}?module=${encodeURIComponent(b.id)}`}
              className={`px-3 py-1 rounded-full border text-xs font-medium transition ${
                module === b.id ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-300 text-slate-700 hover:border-indigo-400'
              }`}
            >
              {b.title} · {b.subtitle}
            </Link>
          ))}
        </div>
      )}

      <p className="text-slate-500 mb-6">
        {company.job_descriptions.length} job description
        {company.job_descriptions.length === 1 ? '' : 's'} · {company.question_count} interview question
        {company.question_count === 1 ? '' : 's'}
        {batch ? ` for ${batch}` : ''}
      </p>

      {company.question_count > 0 && (
        <Link
          to={questionLink}
          className="inline-block mb-6 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700"
        >
          View {company.question_count} {batch ? `${batch} ` : ''}interview questions
          {company.rounds.length > 0 && ` (${company.rounds.join(', ')})`}
        </Link>
      )}

      <h2 className="font-semibold text-lg mb-3">Job descriptions</h2>
      {company.job_descriptions.length === 0 ? (
        <p className="text-slate-500 text-sm">
          {batch === 'PGDM 1' ? (
            <>
              Job descriptions on file are from final placements, so none are listed for PGDM 1.
              {company.modules.includes(otherBatch('PGDM 1')) && (
                <>
                  {' '}
                  <Link to={`/companies/${company.slug}?module=PGDM%202`} className="text-indigo-600 hover:underline">
                    See {company.name}&rsquo;s PGDM 2 job descriptions
                  </Link>
                  .
                </>
              )}
            </>
          ) : (
            'No job description on file for this company — only interview questions.'
          )}
        </p>
      ) : (
        <div className="grid gap-3">
          {company.job_descriptions.map((jd) => (
            <Link
              key={jd.id}
              to={`/jds/${jd.slug}`}
              className="bg-white rounded-xl border border-slate-200 p-4 hover:shadow-md hover:border-indigo-300 transition"
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="font-medium">{jd.role}</h3>
                <span className="shrink-0 text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">{jd.category}</span>
              </div>
              {jd.skills.length > 0 && <p className="text-xs text-slate-500 mt-2">{jd.skills.slice(0, 8).join(' · ')}</p>}
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
