import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../../lib/api'
import type { CompanySummary } from '../../lib/types'
import { BATCHES, type Batch, batchLabel, initialBatch, otherBatch, rememberBatch } from './batches'

export default function CompanyListPage() {
  const [params, setParams] = useSearchParams()
  const batch = initialBatch(params.get('module'))
  const [lists, setLists] = useState<Partial<Record<Batch, CompanySummary[]>>>({})
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')

  // Load both batches once, so the tab counts are right and switching is instant.
  useEffect(() => {
    Promise.all(
      BATCHES.map((b) =>
        api<CompanySummary[]>(`/api/companies?module=${encodeURIComponent(b.id)}`).then((list) => [b.id, list] as const),
      ),
    )
      .then((entries) => setLists(Object.fromEntries(entries)))
      .catch((e) => setError(e.message))
  }, [])

  // Keep the chosen batch in the URL so links and the back button keep it.
  useEffect(() => {
    if (params.get('module') !== batch) {
      const next = new URLSearchParams(params)
      next.set('module', batch)
      setParams(next, { replace: true })
    }
  }, [batch, params, setParams])

  const selectBatch = (b: Batch) => {
    rememberBatch(b)
    const next = new URLSearchParams(params)
    next.set('module', b)
    setParams(next)
  }

  const companies = lists[batch]
  const filtered = useMemo(() => {
    if (!companies) return []
    const q = query.trim().toLowerCase()
    if (!q) return companies
    return companies.filter((c) => c.name.toLowerCase().includes(q) || c.roles.some((r) => r.toLowerCase().includes(q)))
  }, [companies, query])

  // Search matches in the other batch, to point people there instead of a dead end.
  const otherMatches = useMemo(() => {
    const q = query.trim().toLowerCase()
    const other = lists[otherBatch(batch)]
    if (!q || !other) return 0
    return other.filter((c) => c.name.toLowerCase().includes(q) || c.roles.some((r) => r.toLowerCase().includes(q))).length
  }, [lists, batch, query])

  if (error) return <p className="text-red-600">{error}</p>
  if (!companies) return <p className="text-slate-500">Loading…</p>

  const jdTotal = companies.reduce((n, c) => n + c.jd_count, 0)
  const qTotal = companies.reduce((n, c) => n + c.question_count, 0)

  return (
    <div>
      <h1 className="text-2xl font-bold mb-1">Companies & Job Descriptions</h1>
      <p className="text-slate-500 mb-5">Choose your batch to see the companies that recruited from it.</p>

      <div role="tablist" aria-label="Batch" className="grid grid-cols-2 gap-2 max-w-xl mb-5">
        {BATCHES.map((b) => {
          const active = b.id === batch
          const count = lists[b.id]?.length
          return (
            <button
              key={b.id}
              role="tab"
              aria-selected={active}
              onClick={() => selectBatch(b.id)}
              className={`text-left rounded-xl border-2 px-4 py-3 transition ${
                active ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 bg-white hover:border-indigo-300'
              }`}
            >
              <span className={`block font-semibold ${active ? 'text-indigo-700' : 'text-slate-800'}`}>{b.title}</span>
              <span className="block text-xs text-slate-500">
                {b.subtitle}
                {count !== undefined && ` · ${count} companies`}
              </span>
            </button>
          )
        })}
      </div>

      <p className="text-sm text-slate-600 mb-4">
        <span className="font-medium text-slate-800">
          {batch} · {batchLabel(batch)}:
        </span>{' '}
        {companies.length} companies
        {jdTotal > 0 && ` · ${jdTotal} job descriptions`} · {qTotal} interview questions
        {batch === 'PGDM 1' && (
          <span className="block text-xs text-slate-500 mt-1">
            Job descriptions on file are from final placements -{' '}
            <button onClick={() => selectBatch('PGDM 2')} className="text-indigo-600 hover:underline">
              see PGDM 2
            </button>
            .
          </span>
        )}
      </p>

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={`Search ${batch} companies or roles…`}
        className="w-full sm:w-96 mb-6 px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-400"
      />

      {filtered.length === 0 && (
        <p className="text-slate-500">
          No {batch} companies match “{query}”.
          {otherMatches > 0 && (
            <>
              {' '}
              <button onClick={() => selectBatch(otherBatch(batch))} className="text-indigo-600 hover:underline">
                {otherMatches} found in {otherBatch(batch)}
              </button>
              .
            </>
          )}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((c) => (
          <Link
            key={c.id}
            to={`/companies/${c.slug}?module=${encodeURIComponent(batch)}`}
            className="bg-white rounded-xl border border-slate-200 p-4 hover:shadow-md hover:border-indigo-300 transition flex flex-col"
          >
            <h2 className="font-semibold">{c.name}</h2>
            <div className="flex flex-wrap gap-2 mt-2 text-xs">
              {c.jd_count > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-medium">
                  {c.jd_count} JD{c.jd_count > 1 ? 's' : ''}
                </span>
              )}
              {c.question_count > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                  {c.question_count} questions
                </span>
              )}
              {c.modules.includes(otherBatch(batch)) && (
                <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 font-medium">
                  Also in {otherBatch(batch)}
                </span>
              )}
            </div>
            {c.roles.length > 0 && <p className="text-xs text-slate-500 mt-2 line-clamp-2">{c.roles.join(' · ')}</p>}
          </Link>
        ))}
      </div>
    </div>
  )
}
