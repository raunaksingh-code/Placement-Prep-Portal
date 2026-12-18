import { useEffect, useRef, useState, type FormEvent } from 'react'
import { GraduationCap } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'

// Where to go after signing in or registering. The login pop-up keeps you on
// the page you opened (e.g. a shared GD invite link); the full-page forms use
// a `next` passed along in router state. Only same-site paths are allowed.
function useAfterAuthPath(isModal?: boolean) {
  const location = useLocation()
  const here = location.pathname + location.search
  const fromState = (location.state as { next?: unknown } | null)?.next
  const next = isModal ? here : typeof fromState === 'string' ? fromState : '/'
  return next.startsWith('/') && !next.startsWith('//') ? next : '/'
}
import { api, setAuth, type User } from '../../lib/api'
import ConsentCheckbox from '../../components/ConsentCheckbox'

interface TokenResponse {
  access_token: string
  user: User
}

// Populated by the Google Identity Services script once it loads.
declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: { client_id: string; callback: (response: { credential: string }) => void }) => void
          renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void
        }
      }
    }
  }
}

const GOOGLE_CLIENT_ID: string | undefined = import.meta.env.VITE_GOOGLE_CLIENT_ID

let googleScriptPromise: Promise<void> | null = null
function loadGoogleScript(): Promise<void> {
  if (!googleScriptPromise) {
    googleScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://accounts.google.com/gsi/client'
      script.async = true
      script.defer = true
      script.onload = () => resolve()
      script.onerror = () => reject(new Error('Failed to load Google Sign-In'))
      document.head.appendChild(script)
    })
  }
  return googleScriptPromise
}

function GoogleSignInButton({ onCredential }: { onCredential: (credential: string) => void }) {
  const buttonRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return
    let cancelled = false
    loadGoogleScript().then(() => {
      if (cancelled || !buttonRef.current || !window.google) return
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: (response) => onCredential(response.credential),
      })
      window.google.accounts.id.renderButton(buttonRef.current, {
        theme: 'outline',
        size: 'large',
        width: 336,
      })
    })
    return () => {
      cancelled = true
    }
  }, [onCredential])

  if (!GOOGLE_CLIENT_ID) return null

  return (
    <div className="mt-5">
      <div className="flex items-center gap-3 text-xs text-slate-400 mb-4">
        <div className="h-px flex-1 bg-slate-200" />
        <span>OR</span>
        <div className="h-px flex-1 bg-slate-200" />
      </div>
      <div ref={buttonRef} className="flex justify-center" />
    </div>
  )
}

function AuthShell({ title, children, isModal }: { title: string; children: React.ReactNode, isModal?: boolean }) {
  if (isModal) {
    return (
      <div className="w-full">
        <div className="flex justify-center mb-3">
          <img src="/logo.png" alt="Placement Mantra" className="h-16 w-auto object-contain" />
        </div>
        <p className="text-center text-slate-500 mb-6 text-sm">{title}</p>
        <div>{children}</div>
        <div className="mt-6 pt-4 border-t border-slate-100 text-center text-xs text-slate-400">
          By signing in, you agree to our{' '}
          <Link to="/terms" className="text-emerald-600 hover:underline">Terms of Service</Link>
          {' '}and{' '}
          <Link to="/privacy" className="text-emerald-600 hover:underline">Privacy Policy</Link>.
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-8 relative overflow-hidden bg-slate-50/40">
      {/* Background Watermark */}
      <div 
        aria-hidden="true" 
        className="fixed inset-0 flex items-center justify-center pointer-events-none z-0 overflow-hidden select-none"
      >
        <img
          src="/logo-symbol.png"
          alt=""
          className="w-[50vw] max-w-[500px] opacity-[0.035] object-contain rotate-[-12deg]"
        />
      </div>

      <div className="w-full max-w-md relative z-10">
        <div className="flex justify-center mb-4">
          <img src="/logo.png" alt="Placement Mantra" className="h-20 w-auto object-contain" />
        </div>
        <p className="text-center text-slate-500 mb-6 text-sm">{title}</p>
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">{children}</div>
        <div className="mt-6 text-center text-xs text-slate-400">
          By continuing, you agree to our{' '}
          <Link to="/terms" className="text-emerald-600 hover:underline">Terms of Service</Link>
          {' '}and{' '}
          <Link to="/privacy" className="text-emerald-600 hover:underline">Privacy Policy</Link>.
        </div>
      </div>
    </div>
  )
}

const inputCls =
  'w-full border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500'
const btnCls =
  'w-full bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-lg py-2 disabled:opacity-50'

export function LoginPage({ isModal }: { isModal?: boolean }) {
  const navigate = useNavigate()
  const next = useAfterAuthPath(isModal)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await api<TokenResponse>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      })
      setAuth(res.access_token, res.user)
      navigate(next, { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed')
    } finally {
      setBusy(false)
    }
  }

  async function submitGoogleCredential(credential: string) {
    setBusy(true)
    setError('')
    try {
      const res = await api<TokenResponse>('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ credential }),
      })
      setAuth(res.access_token, res.user)
      navigate(next, { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell title="Sign in to continue your preparation" isModal={isModal}>
      <form onSubmit={submit} className="space-y-4">
        <input className={inputCls} type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <div>
          <input className={inputCls} type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <div className="flex justify-end mt-1">
            <Link to="/forgot-password" className="text-xs text-emerald-600 hover:underline">Forgot password?</Link>
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className={btnCls} disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
      </form>
      <GoogleSignInButton onCredential={submitGoogleCredential} />
      <p className="text-sm text-center text-slate-500 mt-4">
        New here?{' '}
        <Link to="/register" state={{ next }} className="text-emerald-600 hover:underline">Create an account</Link>
      </p>
    </AuthShell>
  )
}

export function RegisterPage() {
  const navigate = useNavigate()
  const next = useAfterAuthPath()
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await api<TokenResponse>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, full_name: fullName, password }),
      })
      setAuth(res.access_token, res.user)
      navigate(next, { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell title="Create your account">
      <form onSubmit={submit} className="space-y-4">
        <input className={inputCls} placeholder="Full name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
        <input className={inputCls} type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input className={inputCls} type="password" placeholder="Password (min 8 characters)" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} maxLength={128} required />
        <ConsentCheckbox
          checked={agreed}
          onChange={setAgreed}
          label={
            <>
              I am 18 or older and agree to the{' '}
              <Link to="/terms" target="_blank" className="text-emerald-600 hover:underline">Terms of Service</Link> and{' '}
              <Link to="/privacy" target="_blank" className="text-emerald-600 hover:underline">Privacy Policy</Link>, and consent to
              my data being processed as described there.
            </>
          }
        />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className={btnCls} disabled={busy || !agreed}>{busy ? 'Creating…' : 'Create account'}</button>
      </form>
      <p className="text-sm text-center text-slate-500 mt-4">
        Already registered?{' '}
        <Link to="/login" state={{ next }} className="text-indigo-600 hover:underline">Sign in</Link>
      </p>
    </AuthShell>
  )
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [otp, setOtp] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [step, setStep] = useState<'request' | 'verify' | 'done'>('request')
  
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function requestOtp(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await api<{ dev_otp?: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      })
      if (res.dev_otp) {
        console.log("DEV OTP:", res.dev_otp) // helpful for local dev without real emails
      }
      setStep('verify')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed')
    } finally {
      setBusy(false)
    }
  }

  async function verifyOtp(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email, otp, new_password: newPassword }),
      })
      setStep('done')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell title="Reset your password">
      {step === 'done' ? (
        <div className="text-center">
          <p className="text-emerald-700 font-medium mb-4">Password reset successfully!</p>
          <Link to="/login" className="text-indigo-600 hover:underline">Return to sign in</Link>
        </div>
      ) : step === 'verify' ? (
        <>
          <p className="text-sm text-slate-600 mb-4 text-center">
            Enter the 6-digit OTP sent to {email}
          </p>
          <form onSubmit={verifyOtp} className="space-y-4">
            <input className={inputCls} type="text" placeholder="6-digit OTP" value={otp} onChange={(e) => setOtp(e.target.value)} required />
            <input className={inputCls} type="password" placeholder="New password (min 8 characters)" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={8} maxLength={128} />
            {error && <p className="text-sm text-red-600">{error}</p>}
            <button className={btnCls} disabled={busy}>{busy ? 'Verifying...' : 'Reset Password'}</button>
          </form>
        </>
      ) : (
        <>
          <form onSubmit={requestOtp} className="space-y-4">
            <input className={inputCls} type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            {error && <p className="text-sm text-red-600">{error}</p>}
            <button className={btnCls} disabled={busy}>{busy ? 'Sending...' : 'Send OTP'}</button>
          </form>
          <p className="text-sm text-center text-slate-500 mt-4">
            Remembered your password?{' '}
            <Link to="/login" className="text-indigo-600 hover:underline">Sign in</Link>
          </p>
        </>
      )}
    </AuthShell>
  )
}
