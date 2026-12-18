import { useEffect, type ReactNode } from 'react'
import { ArrowLeft, FileText, Receipt, Scale, ShieldCheck } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { BUSINESS } from '../../lib/business'

// Plain-language legal pages for an Indian, free-to-use student platform:
// Privacy Policy (Digital Personal Data Protection Act, 2023), Terms of
// Service, and Refund & Cancellation. Keep statements factual - every claim
// here must match how the product actually works.

function LegalShell({
  icon,
  badge,
  title,
  intro,
  children,
}: {
  icon: ReactNode
  badge: string
  title: string
  intro: ReactNode
  children: ReactNode
}) {
  // Client-side navigation doesn't jump to #anchors on its own (e.g. the
  // footer's "Grievance Officer" link to /privacy#grievance).
  const { hash, pathname } = useLocation()
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
    else window.scrollTo(0, 0)
  }, [hash, pathname])

  return (
    <div className="max-w-4xl mx-auto py-10 px-4 sm:px-6">
      <div className="mb-6">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-600 hover:text-emerald-700">
          <ArrowLeft size={16} /> Back to Portal
        </Link>
      </div>
      <article className="bg-white rounded-3xl p-8 sm:p-12 border border-slate-200/80 shadow-sm space-y-8">
        <header className="border-b border-slate-100 pb-6">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-semibold uppercase tracking-wider mb-4">
            {icon} {badge}
          </div>
          <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight">{title}</h1>
          <p className="text-slate-500 mt-2 text-sm">Last updated: {BUSINESS.policiesUpdated}</p>
          <div className="text-slate-600 mt-4 text-sm sm:text-base leading-relaxed">{intro}</div>
        </header>
        {children}
        <nav className="border-t border-slate-100 pt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <Link to="/privacy" className="text-emerald-700 hover:underline">Privacy Policy</Link>
          <Link to="/terms" className="text-emerald-700 hover:underline">Terms of Service</Link>
          <Link to="/refund-policy" className="text-emerald-700 hover:underline">Refund & Cancellation</Link>
          <Link to="/privacy#grievance" className="text-emerald-700 hover:underline">Grievance Officer</Link>
        </nav>
      </article>
    </div>
  )
}

function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="space-y-3 scroll-mt-24">
      <h2 className="text-xl font-bold text-slate-800">{title}</h2>
      <div className="text-slate-600 leading-relaxed text-sm sm:text-base space-y-3">{children}</div>
    </section>
  )
}

function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className="list-disc pl-5 space-y-2">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  )
}

function ContactCard() {
  return (
    <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-5 text-sm text-slate-700 space-y-1">
      <p>
        <strong>{BUSINESS.owner}</strong>, {BUSINESS.ownerRole}, {BUSINESS.name}
      </p>
      <p>
        Email:{' '}
        <a href={`mailto:${BUSINESS.email}`} className="text-emerald-700 hover:underline break-all">
          {BUSINESS.email}
        </a>
      </p>
      <p>Phone: {BUSINESS.phone}</p>
      <p>{BUSINESS.location}</p>
      <p>Udyam Registration No.: {BUSINESS.udyam}</p>
    </div>
  )
}

export function PrivacyPolicyPage() {
  return (
    <LegalShell
      icon={<ShieldCheck size={16} />}
      badge="Privacy & Data Protection"
      title="Privacy Policy"
      intro={
        <p>
          This policy explains what personal data {BUSINESS.name} ({BUSINESS.website}) collects, why, who it is shared with,
          how long it is kept, and the rights you have under India&rsquo;s Digital Personal Data Protection Act, 2023
          (&ldquo;DPDP Act&rdquo;). {BUSINESS.name} is run by {BUSINESS.owner} as a sole proprietorship (Udyam {BUSINESS.udyam})
          and is the &ldquo;Data Fiduciary&rdquo; for the data described here.
        </p>
      }
    >
      <Section title="1. Data we collect">
        <p>We only collect what is needed to run each feature:</p>
        <Bullets
          items={[
            <><strong>Account:</strong> your name, email address and password (stored only as a one-way hash). If you use &ldquo;Sign in with Google&rdquo;, we receive your name, email and Google account ID from Google.</>,
            <><strong>Profile (optional):</strong> headline, bio, domain, LinkedIn/GitHub links, experience, education and skills you choose to add.</>,
            <><strong>Resume (optional):</strong> the PDF or Word file you upload.</>,
            <><strong>Learning activity:</strong> test attempts, answers, scores and time taken.</>,
            <><strong>Campus network:</strong> connection requests and messages you send to other students.</>,
            <><strong>Contact form:</strong> the name, email and message you submit.</>,
            <><strong>Technical:</strong> sign-in timestamps, and IP address and request logs kept by our hosting providers for security.</>,
          ]}
        />
        <p>We do not collect payment details, government IDs, precise location, or contact lists.</p>
      </Section>

      <Section title="2. Why we use it">
        <Bullets
          items={[
            'To create and secure your account and keep you signed in.',
            'To provide the features you use: tests and progress, company and interview preparation, your profile, the campus network and messaging, and the AI Coach.',
            'To reply to messages you send us.',
            'To prevent abuse, such as limiting repeated sign-in attempts.',
          ]}
        />
        <p>
          We process your data on the basis of the consent you give when you create an account or submit a form. We do not sell your
          data, use it for advertising, or share it with recruiters.
        </p>
      </Section>

      <Section title="3. AI Coach">
        <p>
          Text you send to the AI Coach (for example resume text, interview answers, or what you say in a mock GD) is sent to
          Google&rsquo;s Gemini API to generate the reply. Google processes it under its own API terms. We do not save AI Coach
          conversations to our database. Please do not include sensitive personal information you would not want processed this way.
        </p>
        <p>
          Group discussion video and audio travel directly between participants&rsquo; browsers and are not recorded or stored by us.
        </p>
      </Section>

      <Section title="4. Who we share data with">
        <p>Only with service providers that run the platform for us, and only what each needs:</p>
        <Bullets
          items={[
            <><strong>Render</strong> &ndash; hosts our server and database.</>,
            <><strong>GitHub Pages</strong> &ndash; serves the website.</>,
            <><strong>Google</strong> &ndash; Sign in with Google (if you use it), the Gemini API (AI Coach), and connection-setup (STUN) servers for live group discussions.</>,
            <><strong>Telegram and our email provider</strong> &ndash; to deliver contact-form messages to us.</>,
          ]}
        />
        <p>
          Some of these providers may process data outside India. Other students can see the profile details you add and the messages
          you send them; your resume is visible only to you and site administrators. We will disclose data to authorities only where
          required by law.
        </p>
      </Section>

      <Section title="5. Cookies and browser storage">
        <p>
          We do not use advertising or analytics cookies or trackers. The site stores a few items in your browser&rsquo;s local storage
          that are needed for it to work: your sign-in token, basic account details, your chosen batch (PGDM 1 / PGDM 2) and a cache of
          news articles. Signing out removes the sign-in items. If you use &ldquo;Sign in with Google&rdquo;, Google may set its own
          cookies under Google&rsquo;s policy.
        </p>
      </Section>

      <Section title="6. How long we keep data">
        <Bullets
          items={[
            'Account, profile, resume, test history, connections and messages: until you delete your account.',
            'Contact-form messages: until your query is resolved, and no longer than 12 months.',
            'Hosting and security logs: for the period set by our hosting providers.',
          ]}
        />
        <p>When you delete your account, the data above is erased from our database and storage straight away.</p>
      </Section>

      <Section title="7. Your rights">
        <p>Under the DPDP Act you can:</p>
        <Bullets
          items={[
            <><strong>Access</strong> a summary of your personal data and how it is processed &ndash; email us.</>,
            <><strong>Correct or update</strong> it &ndash; edit your profile at any time.</>,
            <><strong>Erase</strong> it &ndash; use &ldquo;Delete my account&rdquo; on your profile page, or email us.</>,
            <><strong>Withdraw consent</strong> &ndash; delete your account; this does not affect processing already done.</>,
            <><strong>Nominate</strong> a person to exercise these rights for you in case of death or incapacity &ndash; email us.</>,
            <><strong>Raise a grievance</strong> with our Grievance Officer (below), and if unresolved, with the Data Protection Board of India.</>,
          ]}
        />
      </Section>

      <Section title="8. Security">
        <p>
          Data travels over HTTPS. Passwords are stored as bcrypt hashes, access to each record is checked on the server, and sign-in
          and other sensitive actions are rate-limited. No system is perfectly secure; if a breach affects your data we will inform you
          and the Data Protection Board as the law requires.
        </p>
      </Section>

      <Section title="9. Children">
        <p>
          {BUSINESS.name} is meant for students aged 18 and above. If you are under 18, please do not create an account. If we learn
          that a child&rsquo;s data was collected without verifiable parental consent, we will delete it.
        </p>
      </Section>

      <Section id="grievance" title="10. Grievance Officer">
        <p>
          For any question, request or complaint about your personal data or this website, contact our Grievance Officer. We
          acknowledge complaints within 24 hours and aim to resolve them within 15 days.
        </p>
        <ContactCard />
      </Section>

      <Section title="11. Changes to this policy">
        <p>
          We will update the date at the top when this policy changes, and tell signed-in users about significant changes on the site.
        </p>
      </Section>
    </LegalShell>
  )
}

export function TermsOfServicePage() {
  return (
    <LegalShell
      icon={<Scale size={16} />}
      badge="Terms"
      title="Terms of Service"
      intro={
        <p>
          These terms govern your use of {BUSINESS.name} ({BUSINESS.website}), run by {BUSINESS.owner} as a sole proprietorship
          (Udyam {BUSINESS.udyam}). By creating an account or using the site you agree to them and to our{' '}
          <Link to="/privacy" className="text-emerald-700 hover:underline">Privacy Policy</Link>.
        </p>
      }
    >
      <Section title="1. Eligibility and your account">
        <Bullets
          items={[
            'You must be 18 or older and give accurate details when registering.',
            'Registration may be limited to certain institute email domains.',
            'Keep your password private. You are responsible for activity on your account; tell us promptly if you suspect misuse.',
          ]}
        />
      </Section>

      <Section title="2. The service is free">
        <p>
          {BUSINESS.name} is currently free to use. There are no fees, subscriptions or hidden charges. If paid features are ever
          introduced, prices and terms will be shown clearly before you pay, and nothing will be charged without your explicit action.
          See our <Link to="/refund-policy" className="text-emerald-700 hover:underline">Refund & Cancellation Policy</Link>.
        </p>
      </Section>

      <Section title="3. Confidential placement material">
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 text-sm text-amber-900 leading-relaxed">
          Company job descriptions, selection processes, compensation details and interview experiences on {BUSINESS.name} are shared
          in confidence for eligible students. Do not copy, publish or share them outside the platform. Doing so may lead to removal of
          your account and action by your institute.
        </div>
      </Section>

      <Section title="4. Acceptable use">
        <p>You agree not to:</p>
        <Bullets
          items={[
            'Share test questions or answers, or tamper with tests, scores or the site\u2019s code.',
            'Harass, impersonate, spam or mislead other users, or post false interview experiences.',
            'Upload content that is unlawful, infringes someone else\u2019s rights, or contains malware.',
            'Scrape the site, overload it, or try to get around its security or rate limits.',
          ]}
        />
        <p>We may remove content or suspend accounts that break these rules.</p>
      </Section>

      <Section title="5. Your content">
        <p>
          You keep ownership of what you post (profile details, resume, messages). You allow us to store and display it only as needed
          to run the features you use. You can edit it or delete your account at any time.
        </p>
      </Section>

      <Section title="6. Our content">
        <p>
          The site&rsquo;s design, code, study material and tests belong to {BUSINESS.name} or are used with permission. Company names
          belong to their owners and are used only to identify the companies; {BUSINESS.name} is not affiliated with or endorsed by them.
        </p>
      </Section>

      <Section title="7. AI Coach and preparation material">
        <p>
          AI Coach feedback, scores and study material are for practice and self-improvement. They may contain mistakes, and they do
          not guarantee shortlisting, selection or a job offer.
        </p>
      </Section>

      <Section title="8. Disclaimer and limitation of liability">
        <p>
          The service is provided &ldquo;as is&rdquo;. We work to keep it accurate and available but cannot promise it will always be
          error-free or uninterrupted. To the extent the law allows, {BUSINESS.name} is not liable for indirect or consequential loss
          arising from use of the site.
        </p>
      </Section>

      <Section title="9. Ending your use">
        <p>
          You can stop using the site and delete your account at any time from your profile page. We may suspend or close accounts that
          break these terms.
        </p>
      </Section>

      <Section title="10. Governing law and disputes">
        <p>
          These terms are governed by the laws of India. Please contact our{' '}
          <Link to="/privacy#grievance" className="text-emerald-700 hover:underline">Grievance Officer</Link> first; we will try to resolve
          any issue informally. Otherwise, the courts at Gurugram, Haryana have jurisdiction.
        </p>
      </Section>

      <Section title="11. Contact">
        <ContactCard />
      </Section>
    </LegalShell>
  )
}

export function RefundPolicyPage() {
  return (
    <LegalShell
      icon={<Receipt size={16} />}
      badge="Refunds"
      title="Refund & Cancellation Policy"
      intro={<p>{BUSINESS.name} is currently free to use, so there is nothing to pay for, refund or cancel.</p>}
    >
      <Section title="1. No payments are collected">
        <p>
          We do not charge fees, run subscriptions, or collect payment details. There are no hidden or automatic charges. If anyone asks
          you to pay on behalf of {BUSINESS.name}, please report it to us.
        </p>
      </Section>

      <Section title="2. Cancelling your account">
        <p>
          You can cancel at any time by using &ldquo;Delete my account&rdquo; on your profile page. This permanently deletes your
          account and personal data, as described in our{' '}
          <Link to="/privacy" className="text-emerald-700 hover:underline">Privacy Policy</Link>.
        </p>
      </Section>

      <Section title="3. If paid features are introduced">
        <p>
          Before any paid feature launches, this page will be updated with the price, what is included, and the cancellation and refund
          terms, and you will see them before you pay. Payments would never be taken without your explicit action.
        </p>
      </Section>

      <Section title="4. Contact">
        <ContactCard />
        <p className="flex items-center gap-2 text-xs text-slate-500">
          <FileText size={14} /> Also see our <Link to="/terms" className="text-emerald-700 hover:underline">Terms of Service</Link>.
        </p>
      </Section>
    </LegalShell>
  )
}
