import { useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bot, FileUp, Loader2, MessagesSquare, Mic, Users, Headphones, User as UserIcon } from 'lucide-react'
import { api } from '../../lib/api'
import { extractPdfText } from '../../lib/pdf'
import type { ATSResponse, AnswerResponse, ChatMessage, ChatReply } from '../../lib/types'
import ChatThread from './ChatThread'
import InterviewCall from './InterviewCall'
import GdCall from './GdCall'
import GdRoom from './GdRoom'
import EnglishCall from './EnglishCall'

type Tab = 'ats' | 'answer' | 'mock-interview' | 'mock-gd' | 'chatbot' | 'english-practice'

const TABS: { id: Tab; label: string; icon: typeof Bot }[] = [
  { id: 'ats', label: 'ATS Resume Grader', icon: FileUp },
  { id: 'answer', label: 'Answer Framer', icon: MessagesSquare },
  { id: 'mock-interview', label: 'Virtual Interview', icon: Mic },
  { id: 'mock-gd', label: 'Virtual GD', icon: Users },
  { id: 'english-practice', label: 'English Practice', icon: Headphones },
  { id: 'chatbot', label: 'Ask AI', icon: Bot },
]

const INTERVIEW_TYPES = ['HR', 'Technical', 'Behavioral', 'Case Study']
const GD_TOPICS = [
  'Should AI replace human jobs?',
  'Is work-from-home better than office culture?',
  'Social media: boon or bane for society?',
  'Should college placements be merit-only?',
]

export default function AIPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  // A shared GD invite link looks like /ai-coach?gd=<room-id>.
  const gdRoomId = searchParams.get('gd')
  const [activeTab, setActiveTab] = useState<Tab>(gdRoomId ? 'mock-gd' : 'ats')

  // ATS State
  const [resumeText, setResumeText] = useState('')
  const [jobDescription, setJobDescription] = useState('')
  const [atsResult, setAtsResult] = useState<ATSResponse | null>(null)
  const [loadingAts, setLoadingAts] = useState(false)

  // PDF upload state, keyed by field
  const [extracting, setExtracting] = useState<'jd' | 'resume' | 'interview-jd' | 'interview-cv' | null>(null)
  const [uploadError, setUploadError] = useState<{ field: 'jd' | 'resume' | 'interview-jd' | 'interview-cv'; message: string } | null>(null)
  const jdFileRef = useRef<HTMLInputElement>(null)
  const resumeFileRef = useRef<HTMLInputElement>(null)
  const intJdFileRef = useRef<HTMLInputElement>(null)
  const intCvFileRef = useRef<HTMLInputElement>(null)

  const handlePdfUpload = async (field: 'jd' | 'resume' | 'interview-jd' | 'interview-cv', file: File | undefined) => {
    if (!file) return
    setUploadError(null)
    setExtracting(field)
    try {
      const text = await extractPdfText(file)
      if (field === 'jd') setJobDescription(text)
      else if (field === 'resume') setResumeText(text)
      else if (field === 'interview-jd') setInterviewJD(text)
      else if (field === 'interview-cv') setInterviewCV(text)
    } catch (err) {
      setUploadError({ field, message: err instanceof Error ? err.message : 'Could not read that PDF.' })
    } finally {
      setExtracting(null)
    }
  }

  // Answer Framer State
  const [question, setQuestion] = useState('')
  const [draftAnswer, setDraftAnswer] = useState('')
  const [answerResult, setAnswerResult] = useState<AnswerResponse | null>(null)
  const [loadingAnswer, setLoadingAnswer] = useState(false)

  // Virtual Interview state
  const [interviewType, setInterviewType] = useState(INTERVIEW_TYPES[1])
  const [interviewCompany, setInterviewCompany] = useState('')
  const [interviewRole, setInterviewRole] = useState('')
  const [interviewJD, setInterviewJD] = useState('')
  const [interviewCV, setInterviewCV] = useState('')
  const [interviewDuration, setInterviewDuration] = useState('15')
  const [interviewDifficulty, setInterviewDifficulty] = useState('Medium')
  const [interviewStarted, setInterviewStarted] = useState(false)

  // Virtual GD state
  const [gdTopic, setGdTopic] = useState('')
  const [gdStarted, setGdStarted] = useState(false)
  const [gdDuration, setGdDuration] = useState(10)
  const [gdCustomDuration, setGdCustomDuration] = useState('')
  const [gdMode, setGdMode] = useState<'solo' | 'friends'>('solo')
  const [gdCreating, setGdCreating] = useState(false)
  const [gdError, setGdError] = useState('')

  const setGdRoom = (id: string | null) => {
    const next = new URLSearchParams(searchParams)
    if (id) next.set('gd', id)
    else next.delete('gd')
    setSearchParams(next)
  }

  const startGd = async (topic: string) => {
    const t = topic.trim()
    if (!t) return
    setGdTopic(t)
    if (gdMode === 'solo') {
      setGdStarted(true)
      return
    }
    setGdCreating(true)
    setGdError('')
    try {
      const room = await api<{ id: string }>('/api/gd-rooms', {
        method: 'POST',
        body: JSON.stringify({ topic: t, duration_minutes: gdDuration }),
      })
      setGdRoom(room.id)
    } catch (err) {
      setGdError(err instanceof Error ? err.message : 'Could not create the GD room.')
    } finally {
      setGdCreating(false)
    }
  }

  // English Practice state
  const [englishTopic, setEnglishTopic] = useState('')
  const [englishStarted, setEnglishStarted] = useState(false)

  // Chatbot state
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [chatLoading, setChatLoading] = useState(false)

  const handleAtsSubmit = async () => {
    if (!resumeText || !jobDescription) return
    setLoadingAts(true)
    try {
      const res = await api<ATSResponse>('/api/ai/ats-score', {
        method: 'POST',
        body: JSON.stringify({ resume_text: resumeText, job_description: jobDescription }),
      })
      setAtsResult(res)
    } catch (err) {
      console.error(err)
    } finally {
      setLoadingAts(false)
    }
  }

  const handleAnswerSubmit = async () => {
    if (!question || !draftAnswer) return
    setLoadingAnswer(true)
    try {
      const res = await api<AnswerResponse>('/api/ai/frame-answer', {
        method: 'POST',
        body: JSON.stringify({ question, draft_answer: draftAnswer }),
      })
      setAnswerResult(res)
    } catch (err) {
      console.error(err)
    } finally {
      setLoadingAnswer(false)
    }
  }

  const restartInterview = () => setInterviewStarted(false)
  const restartGd = () => {
    setGdStarted(false)
    setGdTopic('')
  }

  const sendChatMessage = async (text: string) => {
    const next: ChatMessage[] = [...chatMessages, { role: 'user', content: text }]
    setChatMessages(next)
    setChatLoading(true)
    try {
      const res = await api<ChatReply>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({ messages: next }),
      })
      setChatMessages([...next, { role: 'ai', content: res.reply }])
    } catch (err) {
      console.error(err)
    } finally {
      setChatLoading(false)
    }
  }

  return (
    <div className="max-w-5xl mx-auto py-8 px-4 sm:px-6 relative">
      {/* Decorative background glow */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-full max-w-3xl h-[300px] bg-gradient-to-br from-fuchsia-400/20 via-purple-400/20 to-indigo-400/20 blur-[80px] -z-10 rounded-full pointer-events-none" />

      <div className="text-center mb-10">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-3xl bg-gradient-to-br from-fuchsia-500 to-purple-600 text-white shadow-xl shadow-fuchsia-500/20 mb-5 ring-4 ring-white">
          <Bot size={30} strokeWidth={2} />
        </div>
        <h1 className="text-4xl font-extrabold mb-4 text-slate-900 tracking-tight">
          AI <span className="text-transparent bg-clip-text bg-gradient-to-r from-fuchsia-600 to-indigo-600">Placement Coach</span>
        </h1>
        <p className="text-slate-500 max-w-2xl mx-auto text-lg leading-relaxed">
          Powered by Gemini. Grade your resume, practice mock interviews and group discussions, or
          just ask anything about placements.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-1.5 mb-8 bg-slate-100/80 p-1.5 rounded-2xl max-w-fit mx-auto border border-slate-200/60 backdrop-blur-sm shadow-sm">
        {TABS.map((t) => {
          const Icon = t.icon
          const active = activeTab === t.id
          return (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-medium text-sm transition-all duration-300 ${
                active
                  ? 'bg-white text-fuchsia-600 shadow-sm border border-slate-200/50 scale-100 ring-1 ring-slate-900/5'
                  : 'text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 border border-transparent'
              }`}
            >
              <Icon size={16} className={active ? 'text-fuchsia-600' : 'opacity-70'} />
              {t.label}
            </button>
          )
        })}
      </div>

      <div className="bg-white/80 backdrop-blur-xl rounded-[2rem] shadow-2xl shadow-slate-200/50 border border-slate-200/60 overflow-hidden">
        <div className="p-6 sm:p-8">
          {activeTab === 'ats' && (
            <div className="grid md:grid-cols-2 gap-8">
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-sm font-medium text-slate-700">Job Description</label>
                    <button
                      type="button"
                      onClick={() => jdFileRef.current?.click()}
                      disabled={extracting === 'jd'}
                      className="flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800 disabled:opacity-60"
                    >
                      {extracting === 'jd' ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <FileUp size={13} />
                      )}
                      {extracting === 'jd' ? 'Reading PDF...' : 'Upload PDF'}
                    </button>
                    <input
                      ref={jdFileRef}
                      type="file"
                      accept="application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        handlePdfUpload('jd', e.target.files?.[0])
                        e.target.value = ''
                      }}
                    />
                  </div>
                  <textarea
                    rows={6}
                    value={jobDescription}
                    onChange={(e) => setJobDescription(e.target.value)}
                    placeholder="Paste the JD here, or upload a PDF..."
                    className="w-full px-4 py-3 rounded-xl border border-slate-300 focus:ring-2 focus:ring-indigo-500 outline-none resize-none text-sm"
                  />
                  {uploadError?.field === 'jd' && (
                    <p className="text-xs text-red-600 mt-1">{uploadError.message}</p>
                  )}
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-sm font-medium text-slate-700">Your Resume Text</label>
                    <button
                      type="button"
                      onClick={() => resumeFileRef.current?.click()}
                      disabled={extracting === 'resume'}
                      className="flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800 disabled:opacity-60"
                    >
                      {extracting === 'resume' ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <FileUp size={13} />
                      )}
                      {extracting === 'resume' ? 'Reading PDF...' : 'Upload PDF'}
                    </button>
                    <input
                      ref={resumeFileRef}
                      type="file"
                      accept="application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        handlePdfUpload('resume', e.target.files?.[0])
                        e.target.value = ''
                      }}
                    />
                  </div>
                  <textarea
                    rows={10}
                    value={resumeText}
                    onChange={(e) => setResumeText(e.target.value)}
                    placeholder="Paste your resume content here, or upload a PDF..."
                    className="w-full px-4 py-3 rounded-xl border border-slate-300 focus:ring-2 focus:ring-indigo-500 outline-none resize-none text-sm"
                  />
                  {uploadError?.field === 'resume' && (
                    <p className="text-xs text-red-600 mt-1">{uploadError.message}</p>
                  )}
                </div>
                <button
                  onClick={handleAtsSubmit}
                  disabled={loadingAts || !resumeText || !jobDescription}
                  className="w-full py-3 bg-indigo-600 text-white font-medium rounded-xl hover:bg-indigo-700 transition shadow-md disabled:opacity-70 flex justify-center items-center gap-2"
                >
                  {loadingAts ? (
                    <>
                      <span className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                      Analyzing...
                    </>
                  ) : (
                    'Get ATS Score'
                  )}
                </button>
              </div>

              <div className="bg-slate-50 rounded-xl p-6 border border-slate-200">
                {atsResult ? (
                  <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                    <div className="text-center mb-6">
                      <div className={`inline-flex items-center justify-center w-24 h-24 rounded-full text-3xl font-bold text-white shadow-lg ${
                        atsResult.score >= 80 ? 'bg-green-500 shadow-green-500/30' :
                        atsResult.score >= 60 ? 'bg-amber-500 shadow-amber-500/30' : 'bg-red-500 shadow-red-500/30'
                      }`}>
                        {atsResult.score}
                      </div>
                      <p className="mt-3 font-medium text-slate-700">ATS Match Score</p>
                    </div>

                    <div className="mb-6 bg-white p-4 rounded-lg border border-slate-100 shadow-sm">
                      <h3 className="font-semibold text-slate-900 mb-2">Overall Feedback</h3>
                      <p className="text-sm text-slate-600">{atsResult.feedback}</p>
                    </div>

                    <div className="bg-white p-4 rounded-lg border border-slate-100 shadow-sm">
                      <h3 className="font-semibold text-slate-900 mb-2">Suggestions for Improvement</h3>
                      <ul className="space-y-2 text-sm text-slate-600">
                        {atsResult.suggestions.map((s, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="text-indigo-500 mt-0.5">•</span>
                            <span>{s}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-slate-400 p-6 text-center">
                    <div className="text-5xl mb-4 opacity-50">📄</div>
                    <p>Paste the Job Description and your Resume to see your ATS match score and get actionable feedback.</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'answer' && (
            <div className="grid md:grid-cols-2 gap-8">
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Interview Question</label>
                  <input
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="e.g. Tell me about a time you failed."
                    className="w-full px-4 py-3 rounded-xl border border-slate-300 focus:ring-2 focus:ring-indigo-500 outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Your Draft Answer</label>
                  <textarea
                    rows={8}
                    value={draftAnswer}
                    onChange={(e) => setDraftAnswer(e.target.value)}
                    placeholder="How would you answer this? Just type your thoughts..."
                    className="w-full px-4 py-3 rounded-xl border border-slate-300 focus:ring-2 focus:ring-indigo-500 outline-none resize-none text-sm"
                  />
                </div>
                <button
                  onClick={handleAnswerSubmit}
                  disabled={loadingAnswer || !question || !draftAnswer}
                  className="w-full py-3 bg-indigo-600 text-white font-medium rounded-xl hover:bg-indigo-700 transition shadow-md disabled:opacity-70 flex justify-center items-center gap-2"
                >
                  {loadingAnswer ? (
                    <>
                      <span className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                      Framing Answer...
                    </>
                  ) : (
                    'Improve My Answer'
                  )}
                </button>
              </div>

              <div className="bg-slate-50 rounded-xl p-6 border border-slate-200">
                {answerResult ? (
                  <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                    <div className="mb-6 bg-white p-5 rounded-xl border border-slate-100 shadow-sm relative">
                      <div className="absolute -top-3 -left-3 bg-indigo-100 text-indigo-700 w-8 h-8 flex items-center justify-center rounded-full font-bold shadow-sm">✨</div>
                      <h3 className="font-semibold text-slate-900 mb-2 pl-3">Improved Answer</h3>
                      <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{answerResult.improved_answer}</p>
                    </div>

                    <div className="bg-amber-50 p-5 rounded-xl border border-amber-100">
                      <h3 className="font-semibold text-amber-900 mb-2">Coach's Feedback</h3>
                      <p className="text-sm text-amber-800">{answerResult.feedback}</p>
                    </div>
                  </div>
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-slate-400 p-6 text-center">
                    <div className="text-5xl mb-4 opacity-50">💬</div>
                    <p>Enter an interview question and your rough draft answer. The AI will structure it professionally.</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'mock-interview' && (
            <div>
              {!interviewStarted ? (
                <div className="max-w-md mx-auto text-center py-6">
                  <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-lg mb-4">
                    <Mic size={24} />
                  </div>
                  <h2 className="text-xl font-semibold text-slate-900 mb-1">Start a Virtual Interview</h2>
                  <p className="text-sm text-slate-500 mb-6">
                    The AI plays the interviewer and asks you questions one at a time, then gives you a
                    scored summary at the end.
                  </p>
                  <div className="text-left space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">Interview Type</label>
                      <div className="flex flex-wrap gap-2">
                        {INTERVIEW_TYPES.map((t) => (
                          <button
                            key={t}
                            onClick={() => setInterviewType(t)}
                            className={`px-3 py-1.5 rounded-full text-sm font-medium border transition ${
                              interviewType === t
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'border-slate-300 text-slate-600 hover:border-emerald-400'
                            }`}
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">
                        Company <span className="text-slate-400 font-normal">(optional)</span>
                      </label>
                      <input
                        value={interviewCompany}
                        onChange={(e) => setInterviewCompany(e.target.value)}
                        placeholder="e.g. Deloitte, TCS..."
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-emerald-500 outline-none text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">
                        Role <span className="text-slate-400 font-normal">(optional)</span>
                      </label>
                      <input
                        value={interviewRole}
                        onChange={(e) => setInterviewRole(e.target.value)}
                        placeholder="e.g. Frontend Developer, Data Analyst..."
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-emerald-500 outline-none text-sm"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="block text-sm font-medium text-slate-700">
                          Job Description <span className="text-slate-400 font-normal">(optional)</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => intJdFileRef.current?.click()}
                          disabled={extracting === 'interview-jd'}
                          className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 hover:text-emerald-800 disabled:opacity-60"
                        >
                          {extracting === 'interview-jd' ? <Loader2 size={13} className="animate-spin" /> : <FileUp size={13} />}
                          Upload PDF
                        </button>
                        <input
                          ref={intJdFileRef}
                          type="file"
                          accept="application/pdf"
                          className="hidden"
                          onChange={(e) => {
                            handlePdfUpload('interview-jd', e.target.files?.[0])
                            e.target.value = ''
                          }}
                        />
                      </div>
                      <textarea
                        rows={3}
                        value={interviewJD}
                        onChange={(e) => setInterviewJD(e.target.value)}
                        placeholder="Paste the JD here..."
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-emerald-500 outline-none resize-none text-sm"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="block text-sm font-medium text-slate-700">
                          Your CV <span className="text-slate-400 font-normal">(optional)</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => intCvFileRef.current?.click()}
                          disabled={extracting === 'interview-cv'}
                          className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 hover:text-emerald-800 disabled:opacity-60"
                        >
                          {extracting === 'interview-cv' ? <Loader2 size={13} className="animate-spin" /> : <FileUp size={13} />}
                          Upload PDF
                        </button>
                        <input
                          ref={intCvFileRef}
                          type="file"
                          accept="application/pdf"
                          className="hidden"
                          onChange={(e) => {
                            handlePdfUpload('interview-cv', e.target.files?.[0])
                            e.target.value = ''
                          }}
                        />
                      </div>
                      <textarea
                        rows={3}
                        value={interviewCV}
                        onChange={(e) => setInterviewCV(e.target.value)}
                        placeholder="Paste your CV here..."
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-emerald-500 outline-none resize-none text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">Difficulty</label>
                      <select
                        value={interviewDifficulty}
                        onChange={(e) => setInterviewDifficulty(e.target.value)}
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-emerald-500 outline-none text-sm bg-white"
                      >
                        <option value="Easy">Easy</option>
                        <option value="Medium">Medium</option>
                        <option value="Hard">Hard</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">Timer (minutes)</label>
                      <select
                        value={interviewDuration}
                        onChange={(e) => setInterviewDuration(e.target.value)}
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-emerald-500 outline-none text-sm bg-white"
                      >
                        <option value="10">10 minutes</option>
                        <option value="15">15 minutes</option>
                        <option value="20">20 minutes</option>
                        <option value="25">25 minutes</option>
                        <option value="30">30 minutes</option>
                      </select>
                    </div>
                  </div>
                  <p className="text-xs text-slate-400 mt-3">
                    You'll be asked to allow camera and microphone access - this is a real video call
                    with the AI interviewer.
                  </p>
                  <button
                    onClick={() => setInterviewStarted(true)}
                    className="mt-3 w-full py-3 bg-emerald-600 text-white font-medium rounded-xl hover:bg-emerald-700 transition shadow-md"
                  >
                    Start Interview
                  </button>
                </div>
              ) : (
                <InterviewCall interviewType={interviewType} company={interviewCompany} role={interviewRole} jd={interviewJD} cv={interviewCV} duration={parseInt(interviewDuration, 10)} difficulty={interviewDifficulty} onRestart={restartInterview} />
              )}
            </div>
          )}

          {activeTab === 'mock-gd' && (
            <div>
              {gdRoomId ? (
                <GdRoom
                  key={gdRoomId}
                  roomId={gdRoomId}
                  onLeave={() => {
                    setGdRoom(null)
                    setGdTopic('')
                  }}
                />
              ) : !gdStarted ? (
                <div className="max-w-md mx-auto text-center py-6">
                  <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-br from-cyan-500 to-blue-600 text-white shadow-lg mb-4">
                    <Users size={24} />
                  </div>
                  <h2 className="text-xl font-semibold text-slate-900 mb-1">Start a Virtual Group Discussion</h2>
                  <p className="text-sm text-slate-500 mb-6">
                    Three AI participants - Aisha, Rohan and Kabir - discuss the topic with you like a
                    real campus GD panel. You get a detailed assessment when time runs out or you end it.
                  </p>
                  <div className="text-left space-y-3">
                    <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100" role="radiogroup" aria-label="Who is taking part">
                      {([
                        ['solo', 'Solo practice', UserIcon],
                        ['friends', 'With friends', Users],
                      ] as const).map(([mode, label, Icon]) => (
                        <button
                          key={mode}
                          role="radio"
                          aria-checked={gdMode === mode}
                          onClick={() => setGdMode(mode)}
                          className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-medium transition ${
                            gdMode === mode ? 'bg-white text-cyan-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Icon size={15} />
                          {label}
                        </button>
                      ))}
                    </div>
                    {gdMode === 'friends' && (
                      <p className="text-xs text-slate-500">
                        You'll get an invite link to share. Friends sign in, open it on their own device and
                        join you on video with the AI participants. You start the GD when everyone is in.
                      </p>
                    )}
                    <label className="block text-sm font-medium text-slate-700">GD duration</label>
                    <div className="flex flex-wrap items-center gap-2">
                      {[5, 10, 15, 20].map((m) => (
                        <button
                          key={m}
                          onClick={() => {
                            setGdDuration(m)
                            setGdCustomDuration('')
                          }}
                          className={`px-3.5 py-1.5 rounded-full border text-sm transition ${
                            gdDuration === m && !gdCustomDuration
                              ? 'bg-cyan-600 border-cyan-600 text-white'
                              : 'border-slate-300 text-slate-700 hover:border-cyan-400'
                          }`}
                        >
                          {m} min
                        </button>
                      ))}
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={1}
                          max={60}
                          value={gdCustomDuration}
                          onChange={(e) => {
                            setGdCustomDuration(e.target.value)
                            const n = parseInt(e.target.value, 10)
                            if (n >= 1 && n <= 60) setGdDuration(n)
                          }}
                          placeholder="Custom"
                          aria-label="Custom GD duration in minutes"
                          className={`w-24 px-3 py-1.5 rounded-full border text-sm outline-none focus:ring-2 focus:ring-cyan-500 ${
                            gdCustomDuration ? 'border-cyan-500' : 'border-slate-300'
                          }`}
                        />
                        <span className="text-xs text-slate-500">min (1-60)</span>
                      </div>
                    </div>
                    <label className="block text-sm font-medium text-slate-700">Pick a topic</label>
                    <div className="flex flex-col gap-2">
                      {GD_TOPICS.map((t) => (
                        <button
                          key={t}
                          onClick={() => startGd(t)}
                          disabled={gdCreating}
                          className="text-left px-4 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-700 hover:border-cyan-400 hover:bg-cyan-50 transition"
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2 pt-1">
                      <input
                        value={gdTopic}
                        onChange={(e) => setGdTopic(e.target.value)}
                        placeholder="Or type your own topic..."
                        className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-cyan-500 outline-none text-sm"
                      />
                      <button
                        onClick={() => startGd(gdTopic)}
                        disabled={!gdTopic.trim() || gdCreating}
                        className="px-4 py-2.5 bg-cyan-600 text-white font-medium rounded-xl hover:bg-cyan-700 transition disabled:opacity-50"
                      >
                        {gdCreating ? <Loader2 size={16} className="animate-spin" /> : gdMode === 'friends' ? 'Create room' : 'Start'}
                      </button>
                    </div>
                    {gdError && <p className="text-xs text-red-600">{gdError}</p>}
                  </div>
                  <p className="text-xs text-slate-400 mt-3">
                    You'll be asked to allow camera and microphone access - this is a real video call
                    with the group.
                  </p>
                </div>
              ) : (
                <GdCall topic={gdTopic} durationMinutes={gdDuration} onRestart={restartGd} />
              )}
            </div>
          )}

          {activeTab === 'english-practice' && (
            <div>
              {!englishStarted ? (
                <div className="max-w-md mx-auto text-center py-6">
                  <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white shadow-lg mb-4">
                    <Headphones size={24} />
                  </div>
                  <h2 className="text-xl font-semibold text-slate-900 mb-1">English Practice Partner</h2>
                  <p className="text-sm text-slate-500 mb-6">
                    Have a casual voice conversation with the AI to practice your English articulation and fluency.
                  </p>
                  <div className="text-left space-y-3">
                    <label className="block text-sm font-medium text-slate-700">What would you like to talk about?</label>
                    <input
                      value={englishTopic}
                      onChange={(e) => setEnglishTopic(e.target.value)}
                      placeholder="e.g. My favorite hobbies, A recent trip..."
                      className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-indigo-500 outline-none text-sm"
                    />
                    <button
                      onClick={() => englishTopic.trim() && setEnglishStarted(true)}
                      disabled={!englishTopic.trim()}
                      className="mt-3 w-full py-3 bg-indigo-600 text-white font-medium rounded-xl hover:bg-indigo-700 transition shadow-md disabled:opacity-50"
                    >
                      Start Practice
                    </button>
                  </div>
                  <p className="text-xs text-slate-400 mt-3">
                    You'll be asked to allow camera and microphone access.
                  </p>
                </div>
              ) : (
                <EnglishCall topic={englishTopic} onRestart={() => setEnglishStarted(false)} />
              )}
            </div>
          )}

          {activeTab === 'chatbot' && (
            <ChatThread
              messages={chatMessages}
              onSend={sendChatMessage}
              loading={chatLoading}
              placeholder="Ask anything about placements..."
              accent="bg-fuchsia-600"
              emptyState={
                <div className="flex flex-col items-center max-w-sm mx-auto">
                  <div className="w-20 h-20 mb-5 rounded-full bg-gradient-to-tr from-fuchsia-100 to-indigo-100 flex items-center justify-center shadow-inner text-fuchsia-500">
                    <Bot size={36} strokeWidth={1.5} />
                  </div>
                  <p className="font-medium text-slate-800 text-lg mb-2">MBA Placement Coach</p>
                  <p className="text-sm text-slate-500 leading-relaxed">
                    Consulting cases, MBA resume advice, company-specific roles, GD tips, and salary negotiation - fire away.
                  </p>
                </div>
              }
            />
          )}
        </div>
      </div>
    </div>
  )
}
