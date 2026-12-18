import { useState } from 'react'
import { Link } from 'react-router-dom'

const KEY = 'pm_storage_notice_ack'

// The site uses no analytics or advertising cookies - only browser storage
// that it needs to work (sign-in, preferences). That needs a clear notice,
// not a consent wall; the notice is remembered once dismissed.
export default function StorageNotice() {
  const [visible, setVisible] = useState(() => {
    try {
      return localStorage.getItem(KEY) !== '1'
    } catch {
      return false
    }
  })
  if (!visible) return null

  const dismiss = () => {
    try {
      localStorage.setItem(KEY, '1')
    } catch {
      /* storage unavailable */
    }
    setVisible(false)
  }

  return (
    <div
      role="region"
      aria-label="Cookie and storage notice"
      className="fixed bottom-4 inset-x-4 sm:left-auto sm:right-6 sm:max-w-md z-50 bg-white border border-slate-200 shadow-lg rounded-2xl p-4 text-sm text-slate-600"
    >
      <p>
        We don&rsquo;t use tracking or advertising cookies. We only store what the site needs to work, such as keeping you signed in.{' '}
        <Link to="/privacy" className="text-emerald-700 hover:underline">
          Privacy Policy
        </Link>
      </p>
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          onClick={dismiss}
          className="px-4 py-1.5 rounded-full bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
        >
          Got it
        </button>
      </div>
    </div>
  )
}
