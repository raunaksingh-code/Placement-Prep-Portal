import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, clearAuth } from '../../lib/api'

// Self-service erasure of the account and its personal data - the right to
// erasure under the DPDP Act 2023. Password accounts confirm with their
// password; Google-only accounts type DELETE.
export default function DeleteAccountSection({ hasPassword }: { hasPassword: boolean }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/api/auth/me', {
        method: 'DELETE',
        body: JSON.stringify(hasPassword ? { password: value } : { confirm: value }),
      })
      clearAuth()
      navigate('/', { replace: true })
      window.location.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete your account. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="bg-white rounded-lg border border-red-200 p-5 mb-4">
      <h2 className="text-base font-semibold text-red-700">Delete account</h2>
      <p className="text-sm text-black/60 mt-1">
        Permanently deletes your account, profile, resume, test attempts, connections and messages. This cannot be undone.
      </p>
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-3 px-4 py-2 text-sm font-medium rounded-full border border-red-300 text-red-700 hover:bg-red-50"
        >
          Delete my account
        </button>
      ) : (
        <form onSubmit={submit} className="mt-3 space-y-3">
          <label className="block text-sm text-black/70">
            {hasPassword ? 'Enter your password to confirm' : 'Type DELETE to confirm'}
            <input
              type={hasPassword ? 'password' : 'text'}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              autoComplete={hasPassword ? 'current-password' : 'off'}
              required
              className="mt-1 w-full sm:w-80 px-3 py-2 rounded-md border border-black/20 focus:outline-none focus:ring-2 focus:ring-red-300"
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          <div className="flex gap-3">
            <button
              type="submit"
              disabled={busy || !value}
              className="px-4 py-2 text-sm font-medium rounded-full bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
            >
              {busy ? 'Deleting…' : 'Permanently delete'}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                setValue('')
                setError('')
              }}
              className="px-4 py-2 text-sm font-medium text-black/60 hover:text-black/90"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
