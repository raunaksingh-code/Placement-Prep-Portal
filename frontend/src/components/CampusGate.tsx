import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Loader2, Lock, RefreshCw, Wifi } from 'lucide-react'
import { api } from '../lib/api'

interface CampusStatus {
  allowed: boolean
  on_campus: boolean
  restricted: boolean
  message: string | null
}

// Company JDs and interview questions are confidential placement material that
// the server only releases on the campus Wi-Fi (GLIMG-NET). This shows a clear
// explanation instead of the page when the visitor is on another network. The
// server enforces the rule either way; this is only the friendly face of it.
export default function CampusGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<CampusStatus | null>(null)
  const [checking, setChecking] = useState(true)

  const check = () => {
    setChecking(true)
    api<CampusStatus>('/api/campus/status')
      .then(setStatus)
      // If the check itself fails, let the page load and the server decide.
      .catch(() => setStatus({ allowed: true, on_campus: false, restricted: false, message: null }))
      .finally(() => setChecking(false))
  }

  useEffect(check, [])

  if (!status) {
    return (
      <div className="flex justify-center py-24 text-slate-400">
        <Loader2 className="animate-spin" size={28} />
      </div>
    )
  }

  if (status.allowed) return <>{children}</>

  return <CampusLocked onRetry={check} checking={checking} />
}

export function CampusLocked({ onRetry, checking }: { onRetry?: () => void; checking?: boolean }) {
  return (
    <div className="max-w-xl mx-auto py-16 px-4">
      <div className="bg-white border border-slate-200 rounded-3xl p-8 text-center shadow-sm">
        <div className="mx-auto mb-5 h-14 w-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center">
          <Lock size={26} />
        </div>
        <h1 className="text-xl font-bold text-slate-900">Available on campus Wi-Fi only</h1>
        <p className="mt-3 text-sm text-slate-600 leading-relaxed">
          Company JDs and interview questions are confidential placement material. They can only be opened while
          you are connected to the GLIM campus Wi-Fi{' '}
          <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
            <Wifi size={14} /> GLIMG-NET
          </span>
          .
        </p>
        <p className="mt-2 text-xs text-slate-400">
          Turn off mobile data and any VPN, connect to GLIMG-NET, then try again.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              disabled={checking}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50"
            >
              <RefreshCw size={15} className={checking ? 'animate-spin' : ''} /> Try again
            </button>
          )}
          <Link to="/" className="px-5 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            Back to home
          </Link>
        </div>
      </div>
    </div>
  )
}
