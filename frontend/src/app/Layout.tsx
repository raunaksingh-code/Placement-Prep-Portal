import { GraduationCap, LogOut, Search, Bell, X, MessageSquare, UserPlus } from 'lucide-react'
import { Link, Navigate, NavLink, Outlet, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import { api, clearAuth, getToken, getUser } from '../lib/api'
import { LoginPage } from '../features/auth/AuthPages'
import HomePage from '../features/home/HomePage'
import { useState, useEffect, useRef } from 'react'
import { BUSINESS } from '../lib/business'
import StorageNotice from '../components/StorageNotice'

const NAV = [
  { to: '/aptitude', label: 'Aptitude' },
  { to: '/domain-prep', label: 'Domains' },
  { to: '/business-news', label: 'Business News' },
  { to: '/companies', label: 'Companies' },
  { to: '/mock-tests', label: 'Tests' },
  { to: '/interview-prep', label: 'Interviews' },
  { to: '/ai-coach', label: 'AI Coach' },
]

export default function Layout() {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const user = getUser()
  const isAuth = !!getToken()

  const [notifications, setNotifications] = useState({ connection_requests: 0, unread_messages: 0, total: 0 })
  const [showNotifications, setShowNotifications] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!isAuth) return
    const fetchNotifs = () => {
      api<any>('/api/notifications/unread').then(setNotifications).catch(() => {})
    }
    fetchNotifs()
    const interval = setInterval(fetchNotifs, 15000)
    return () => clearInterval(interval)
  }, [isAuth, location.pathname]) // re-fetch on navigation too

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowNotifications(false)
      }
    }
    if (showNotifications) document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [showNotifications])

  const handleSearch = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newParams = new URLSearchParams(searchParams)
    if (e.target.value) {
      newParams.set('q', e.target.value)
    } else {
      newParams.delete('q')
    }
    setSearchParams(newParams)
  }

  // If they aren't authenticated and are trying to access a page other than root or public pages,
  // we show the login modal over the homepage.
  const PUBLIC_PATHS = ['/', '/privacy', '/terms', '/about', '/contact']
  const showLoginModal = !isAuth && !PUBLIC_PATHS.includes(location.pathname)

  const nav = user?.is_admin ? [...NAV, { to: '/admin', label: 'Admin' }] : NAV
  const initials = (user?.full_name ?? '?')
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()

  return (
    <div className="min-h-screen bg-white relative">
      {/* Background Watermark of Official Logo */}
      <div 
        aria-hidden="true" 
        className="fixed inset-0 flex items-center justify-center pointer-events-none z-0 overflow-hidden select-none"
      >
        <img
          src="/logo-symbol.png"
          alt=""
          className="w-[45vw] max-w-[650px] opacity-[0.03] object-contain rotate-[-12deg]"
        />
      </div>

      <header className="bg-white/95 backdrop-blur-md border-b border-slate-200 sticky top-0 z-50">
        <div className="max-w-[95rem] mx-auto px-4 h-[72px] flex items-center justify-between gap-6">
          <div className="flex items-center gap-6 xl:gap-10 shrink-0">
            <Link to="/" className="flex items-center gap-2.5 group">
              <img src="/logo-symbol.png" alt="Placement Mantra" className="h-10 w-auto object-contain transition-transform group-hover:scale-105" />
              <span className="font-extrabold text-xl sm:text-2xl text-slate-900 tracking-tight">
                Placement<span className="text-emerald-500">Mantra</span>
              </span>
            </Link>
            
            <nav className="hidden lg:flex items-center gap-1.5 text-[15px] font-medium">
              {nav.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  className={({ isActive }) =>
                    `px-3.5 py-2 rounded-md whitespace-nowrap transition-colors ${
                      isActive
                        ? 'text-emerald-600 bg-emerald-50'
                        : 'text-slate-600 hover:text-emerald-600 hover:bg-slate-50'
                    }`
                  }
                >
                  {n.label}
                </NavLink>
              ))}
            </nav>
          </div>
          
          <div className="flex items-center gap-4 sm:gap-6 flex-1 justify-end">
            <div className="hidden md:flex relative max-w-md w-full mr-4">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
              <input 
                type="text" 
                value={searchParams.get('q') || ''}
                onChange={handleSearch}
                placeholder="Search for modules..." 
                className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </div>

            {isAuth && (
              <div className="relative" ref={dropdownRef}>
                <button 
                  onClick={() => setShowNotifications(!showNotifications)}
                  className="hidden sm:flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 transition-colors relative"
                >
                  <Bell size={18} />
                  {notifications.total > 0 && (
                    <span className="absolute top-2 right-2.5 w-2 h-2 bg-red-500 rounded-full ring-2 ring-white"></span>
                  )}
                </button>
                
                {showNotifications && (
                  <div className="absolute right-0 mt-3 w-72 bg-white border border-slate-200 rounded-xl shadow-xl py-2 z-50 overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-100 font-semibold text-sm text-slate-800 bg-slate-50/50">
                      Notifications
                    </div>
                    {notifications.total === 0 ? (
                      <div className="px-4 py-6 text-sm text-center text-slate-500">
                        You're all caught up!
                      </div>
                    ) : (
                      <div className="flex flex-col">
                        {notifications.connection_requests > 0 && (
                          <Link 
                            to="/network" 
                            state={{ tab: 'requests' }} 
                            onClick={() => setShowNotifications(false)} 
                            className="px-4 py-4 text-sm hover:bg-slate-50 border-b border-slate-50 flex items-start gap-3 transition-colors"
                          >
                            <div className="mt-0.5 p-1.5 bg-blue-100 text-blue-600 rounded-full">
                              <UserPlus size={14} />
                            </div>
                            <div className="flex-1">
                              <div className="font-medium text-slate-800">New Connection Request</div>
                              <div className="text-slate-500 mt-0.5">You have {notifications.connection_requests} pending request{notifications.connection_requests > 1 ? 's' : ''}.</div>
                            </div>
                          </Link>
                        )}
                        {notifications.unread_messages > 0 && (
                          <Link 
                            to="/network" 
                            state={{ tab: 'messages' }} 
                            onClick={() => setShowNotifications(false)} 
                            className="px-4 py-4 text-sm hover:bg-slate-50 flex items-start gap-3 transition-colors"
                          >
                            <div className="mt-0.5 p-1.5 bg-emerald-100 text-emerald-600 rounded-full">
                              <MessageSquare size={14} />
                            </div>
                            <div className="flex-1">
                              <div className="font-medium text-slate-800">New Message</div>
                              <div className="text-slate-500 mt-0.5">You have {notifications.unread_messages} unread message{notifications.unread_messages > 1 ? 's' : ''}.</div>
                            </div>
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {isAuth ? (
              <button
                onClick={() => {
                  clearAuth()
                  navigate('/login')
                }}
                className="px-5 py-2 rounded-md border border-slate-200 text-slate-700 font-semibold text-sm hover:bg-slate-50 hover:border-slate-300 transition-colors"
              >
                Logout
              </button>
            ) : (
              <button
                onClick={() => navigate('/login')}
                className="px-5 py-2 rounded-md bg-emerald-500 text-white font-semibold text-sm hover:bg-emerald-600 transition-colors shadow-sm"
              >
                Login
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="max-w-[85rem] mx-auto px-4 py-8 relative z-10">
        {showLoginModal && (
           <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
             <div className="bg-white rounded-3xl w-full max-w-md p-6 relative shadow-2xl">
                <button onClick={() => navigate('/')} className="absolute top-4 right-4 text-slate-400 hover:text-slate-600 bg-slate-100 rounded-full p-1 transition-colors">
                  <X size={20} />
                </button>
                <LoginPage isModal={true} />
             </div>
           </div>
        )}
        {showLoginModal ? <HomePage /> : <Outlet />}
      </main>

      {/* Footer with Legal Policies, About, and Contact details */}
      <footer className="border-t border-slate-200/80 bg-slate-50/60 mt-16 text-slate-600 text-sm">
        <div className="max-w-[85rem] mx-auto px-4 py-12 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-5 gap-8 mb-10">
            <div className="md:col-span-2 space-y-3">
              <Link to="/" className="inline-flex items-center gap-2.5 font-bold text-xl text-slate-900 group">
                <img src="/logo-symbol.png" alt="Placement Mantra" className="h-9 w-auto object-contain transition-transform group-hover:scale-105" />
                <span>Placement <span className="text-emerald-600">Mantra</span></span>
              </Link>
              <p className="text-slate-500 text-sm max-w-md leading-relaxed">
                Campus placement readiness, corporate recruitment intelligence, and AI-powered interview preparation designed for MBA graduates and business professionals.
              </p>
            </div>

            <div>
              <h4 className="font-semibold text-slate-900 mb-3 text-sm">Preparation</h4>
              <ul className="space-y-2 text-sm text-slate-500">
                <li><Link to="/aptitude" className="hover:text-slate-900 transition-colors">Aptitude Tests</Link></li>
                <li><Link to="/domain-prep" className="hover:text-slate-900 transition-colors">Domain Specializations</Link></li>
                <li><Link to="/companies" className="hover:text-slate-900 transition-colors">Company Intel & JDs</Link></li>
                <li><Link to="/business-news" className="hover:text-slate-900 transition-colors">Business News</Link></li>
                <li><Link to="/ai-coach" className="hover:text-slate-900 transition-colors">AI Placement Coach</Link></li>
              </ul>
            </div>

            <div>
              <h4 className="font-semibold text-slate-900 mb-3 text-sm">About & Support</h4>
              <ul className="space-y-2 text-sm text-slate-500">
                <li><Link to="/about" className="hover:text-slate-900 transition-colors">About Us</Link></li>
                <li><Link to="/contact" className="hover:text-slate-900 transition-colors">Contact Us</Link></li>
                <li>
                  <a href="mailto:raunaksingh181190@gmail.com" className="hover:text-slate-900 transition-colors text-xs break-all">
                    raunaksingh181190@gmail.com
                  </a>
                </li>
                <li>
                  <a href="tel:+919334318989" className="hover:text-slate-900 transition-colors text-xs">
                    +91 9334318989
                  </a>
                </li>
                <li>
                  <a href="https://wa.me/918539036364" target="_blank" rel="noopener noreferrer" className="text-emerald-600 hover:text-emerald-700 font-medium text-xs">
                    WhatsApp: +91 8539036364
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <h4 className="font-semibold text-slate-900 mb-3 text-sm">Legal & Policies</h4>
              <ul className="space-y-2 text-sm text-slate-500">
                <li><Link to="/privacy" className="hover:text-slate-900 transition-colors">Privacy Policy</Link></li>
                <li><Link to="/terms" className="hover:text-slate-900 transition-colors">Terms of Service</Link></li>
                <li><Link to="/refund-policy" className="hover:text-slate-900 transition-colors">Refund & Cancellation</Link></li>
                <li><Link to="/privacy#grievance" className="hover:text-slate-900 transition-colors">Grievance Officer</Link></li>
              </ul>
            </div>
          </div>

          <div className="border-t border-slate-200/80 pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
            <p>
              © {new Date().getFullYear()} {BUSINESS.name} &middot; Proprietor: {BUSINESS.owner} &middot; {BUSINESS.location} &middot; Udyam Reg. No. {BUSINESS.udyam}
            </p>
            <p>Free to use &middot; No hidden charges &middot; All rights reserved.</p>
          </div>
        </div>
      </footer>
      <StorageNotice />
    </div>
  )
}
