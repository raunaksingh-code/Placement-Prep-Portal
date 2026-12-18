import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
// Poppins is bundled with the site instead of loaded from Google Fonts, so
// visitors' browsers make no request to a third party just to render text.
import '@fontsource/poppins/latin-400.css'
import '@fontsource/poppins/latin-500.css'
import '@fontsource/poppins/latin-600.css'
import '@fontsource/poppins/latin-700.css'
import '@fontsource/poppins/latin-800.css'
import '@fontsource/poppins/latin-900.css'
import './index.css'
import Layout from './app/Layout.tsx'
import { LoginPage, RegisterPage, ForgotPasswordPage } from './features/auth/AuthPages.tsx'
import HomePage from './features/home/HomePage.tsx'
import SubjectListPage from './features/learning/SubjectListPage.tsx'
import TopicListPage from './features/learning/TopicListPage.tsx'
import TopicDetailPage from './features/learning/TopicDetailPage.tsx'
import PracticePage from './features/practice/PracticePage.tsx'
import TestPage from './features/practice/TestPage.tsx'
import ResultPage from './features/practice/ResultPage.tsx'
import MockTestListPage from './features/practice/MockTestListPage.tsx'
import ProgressPage from './features/progress/ProgressPage.tsx'
import GuideListPage from './features/guides/GuideListPage.tsx'
import GuideDetailPage from './features/guides/GuideDetailPage.tsx'
import CompanyListPage from './features/companies/CompanyListPage.tsx'
import CompanyDetailPage from './features/companies/CompanyDetailPage.tsx'
import JDDetailPage from './features/companies/JDDetailPage.tsx'
import QuestionBankPage from './features/companies/QuestionBankPage.tsx'
import CampusGate from './components/CampusGate.tsx'

import ProfilePage from './features/profile/ProfilePage.tsx'
import NetworkPage from './features/network/NetworkPage.tsx'
import UserProfilePage from './features/network/UserProfilePage.tsx'
import AIPage from './features/ai/AIPage.tsx'
import AdminPage from './features/admin/AdminPage.tsx'
import BusinessNewsPage from './features/news/BusinessNewsPage.tsx'
import { PrivacyPolicyPage, RefundPolicyPage, TermsOfServicePage } from './features/legal/LegalPages.tsx'
import AboutPage from './features/about/AboutPage.tsx'
import ContactPage from './features/contact/ContactPage.tsx'

// GitHub Pages serves this from /<repo>/, so the router must know that prefix.
// import.meta.env.BASE_URL mirrors `base` in vite.config.ts ('/' in dev).
const basename = import.meta.env.BASE_URL.replace(/\/$/, '')

// 404.html (the GitHub Pages SPA fallback) stashes the path it was asked for.
// Restore it before the router mounts so deep links resolve.
const redirectPath = sessionStorage.getItem('redirectPath')
if (redirectPath) {
  sessionStorage.removeItem('redirectPath')
  window.history.replaceState(null, '', redirectPath)
}

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'aptitude', element: <SubjectListPage /> },
      {
        path: 'domain-prep',
        element: (
          <SubjectListPage
            track="domain"
            title="Domain Preparation"
            subtitle="Finance, Operations, Analytics and Marketing — pick a domain, learn the concepts, then practice."
          />
        ),
      },
      { path: 'subjects/:slug', element: <TopicListPage /> },
      { path: 'topics/:slug', element: <TopicDetailPage /> },
      { path: 'topics/:slug/practice', element: <PracticePage /> },
      { path: 'business-news', element: <BusinessNewsPage /> },
      { path: 'mock-tests', element: <MockTestListPage /> },
      { path: 'progress', element: <ProgressPage /> },
      { path: 'interview-prep', element: <GuideListPage /> },
      { path: 'interview-prep/:slug', element: <GuideDetailPage /> },
      { path: 'tests/:testId', element: <TestPage /> },
      { path: 'attempts/:attemptId', element: <ResultPage /> },
      // Confidential material: only on the campus Wi-Fi (enforced by the API).
      { path: 'companies', element: <CampusGate><CompanyListPage /></CampusGate> },
      { path: 'companies/:slug', element: <CampusGate><CompanyDetailPage /></CampusGate> },
      { path: 'jds/:slug', element: <CampusGate><JDDetailPage /></CampusGate> },
      { path: 'question-bank', element: <CampusGate><QuestionBankPage /></CampusGate> },
      { path: 'profile', element: <ProfilePage /> },
      { path: 'network', element: <NetworkPage /> },
      { path: 'users/:id', element: <UserProfilePage /> },
      { path: 'ai-coach', element: <AIPage /> },
      { path: 'admin', element: <AdminPage /> },
      { path: 'privacy', element: <PrivacyPolicyPage /> },
      { path: 'terms', element: <TermsOfServicePage /> },
      { path: 'refund-policy', element: <RefundPolicyPage /> },
      { path: 'about', element: <AboutPage /> },
      { path: 'contact', element: <ContactPage /> },
    ],
  },
], { basename })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
