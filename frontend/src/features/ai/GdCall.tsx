import { useEffect, useRef, useState } from 'react'
import { Flag, Hand, Loader2, Mic, RotateCcw, Send, SkipForward } from 'lucide-react'
import { api } from '../../lib/api'
import type { ChatMessage, ChatReply, GdFeedback } from '../../lib/types'
import VideoStage, { type AiParticipant } from './VideoStage'
import { cancelSpeech, isSpeechRecognitionSupported, createRecognizer, speak, type VoiceProfile } from './useSpeech'

export const PARTICIPANTS: AiParticipant[] = [
  { id: 'aisha', name: 'Aisha', gradient: 'from-pink-500 to-rose-600' },
  { id: 'rohan', name: 'Rohan', gradient: 'from-blue-500 to-indigo-600' },
  { id: 'kabir', name: 'Kabir', gradient: 'from-amber-500 to-orange-600' },
]

// Voice hints are tried in order; Indian-English voices first where the OS has them.
export const VOICE_PROFILE: Record<string, VoiceProfile> = {
  aisha: { pitch: 1.1, rate: 1, nameHints: ['heera', 'neerja', 'zira', 'samantha', 'google uk english female'] },
  rohan: { pitch: 0.9, rate: 1, nameHints: ['ravi', 'prabhat', 'david', 'google uk english male'] },
  kabir: { pitch: 0.8, rate: 0.95, nameHints: ['mark', 'daniel', 'google us english', 'alex', 'ravi'] },
}

const NAME_PATTERN = /^[*_\s]*(Aisha|Rohan|Kabir|Candidate)[*_\s]*:[*_\s]*(.*)$/i

export interface Segment {
  speakerId: string
  text: string
}

export function parseSpeakerLines(text: string): Segment[] {
  const lines = text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
  const segments: Segment[] = []
  let current: Segment | null = null
  for (const line of lines) {
    const match = line.match(NAME_PATTERN)
    if (match) {
      if (current) segments.push(current)
      current = { speakerId: match[1].toLowerCase(), text: match[2] }
    } else if (current) {
      current.text += ' ' + line
    } else {
      current = { speakerId: 'aisha', text: line }
    }
  }
  if (current) segments.push(current)
  // The model must never speak for the human; drop any such line defensively.
  return segments
    .filter((s) => s.speakerId !== 'candidate')
    .map((s) => ({ ...s, text: s.text.replace(/[*_#]/g, '').trim() }))
    .filter((s) => s.text)
}

export function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}

interface GdCallProps {
  topic: string
  durationMinutes: number
  onRestart: () => void
}

type Phase = 'connecting' | 'ai-speaking' | 'your-turn' | 'listening' | 'thinking' | 'evaluating' | 'ended'

export default function GdCall({ topic, durationMinutes, onRestart }: GdCallProps) {
  const totalSeconds = Math.max(1, durationMinutes) * 60
  const [phase, setPhase] = useState<Phase>('connecting')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [caption, setCaption] = useState('')
  const [speakingId, setSpeakingId] = useState<string | null>(null)
  const [liveTranscript, setLiveTranscript] = useState('')
  const [cameraOn, setCameraOn] = useState(true)
  const [micOn, setMicOn] = useState(true)
  const [feedback, setFeedback] = useState<GdFeedback | null>(null)
  const [feedbackError, setFeedbackError] = useState(false)
  const [typedAnswer, setTypedAnswer] = useState('')
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [timeLeft, setTimeLeft] = useState(totalSeconds)
  const [showTranscript, setShowTranscript] = useState(false)

  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const recognizerRef = useRef<ReturnType<typeof createRecognizer>>(null)
  const startedRef = useRef(false)
  const endedRef = useRef(false)
  const messagesRef = useRef<ChatMessage[]>([])
  const liveTranscriptRef = useRef('')
  const startTimeRef = useRef<number | null>(null)
  // Bumped whenever the candidate interrupts, so a speech loop already in
  // progress knows to stop instead of carrying on with the next speaker.
  const speechRunRef = useRef(0)

  const updateMessages = (next: ChatMessage[]) => {
    messagesRef.current = next
    setMessages(next)
  }

  const elapsedSeconds = () =>
    startTimeRef.current ? Math.round((Date.now() - startTimeRef.current) / 1000) : 0

  useEffect(() => {
    let cancelled = false
    // React StrictMode runs mount -> cleanup -> mount; the cleanup marks the
    // call ended, so clear that again for the real mount.
    endedRef.current = false
    navigator.mediaDevices
      ?.getUserMedia({ video: true, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) videoRef.current.srcObject = stream
      })
      .catch(() => setCameraError('Camera access was denied - you can still join the discussion by voice or text.'))
      .finally(() => {
        if (!cancelled) beginGd()
      })
    return () => {
      cancelled = true
      endedRef.current = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      cancelSpeech()
      recognizerRef.current?.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // GD clock: starts once the discussion opens and ends the GD at zero.
  const clockRunning = phase !== 'connecting' && phase !== 'evaluating' && phase !== 'ended'
  useEffect(() => {
    if (!clockRunning) return
    const timer = setInterval(() => {
      const left = Math.max(0, totalSeconds - elapsedSeconds())
      setTimeLeft(left)
      if (left <= 0) {
        clearInterval(timer)
        endGd()
      }
    }, 500)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clockRunning])

  const speakSegments = async (segments: Segment[]) => {
    const run = ++speechRunRef.current
    for (const seg of segments) {
      if (endedRef.current || run !== speechRunRef.current) return false
      setSpeakingId(seg.speakerId)
      setCaption(`${seg.speakerId[0].toUpperCase()}${seg.speakerId.slice(1)}: ${seg.text}`)
      await speak(seg.text, VOICE_PROFILE[seg.speakerId] ?? {})
    }
    setSpeakingId(null)
    return run === speechRunRef.current
  }

  const requestGroupTurn = async (history: ChatMessage[], candidatePassed = false) => {
    const res = await api<ChatReply>('/api/ai/mock-gd', {
      method: 'POST',
      body: JSON.stringify({
        messages: history,
        topic,
        duration_minutes: durationMinutes,
        elapsed_seconds: elapsedSeconds(),
        candidate_passed: candidatePassed,
      }),
    })
    if (endedRef.current) return
    const segments = parseSpeakerLines(res.reply)
    const aiText = segments.map((s) => `${s.speakerId[0].toUpperCase()}${s.speakerId.slice(1)}: ${s.text}`).join('\n')
    updateMessages([...messagesRef.current, { role: 'ai', content: aiText }])
    setPhase('ai-speaking')
    const finished = await speakSegments(segments)
    if (!endedRef.current && finished) setPhase('your-turn')
  }

  const beginGd = async () => {
    if (startedRef.current) return
    startedRef.current = true
    startTimeRef.current = Date.now()
    setPhase('thinking')
    try {
      await requestGroupTurn([])
    } catch {
      if (!endedRef.current) setPhase('your-turn')
    }
  }

  const startListening = () => {
    if (!isSpeechRecognitionSupported()) return
    // Speaking while the group is talking = interrupting, as in a real GD.
    speechRunRef.current++
    cancelSpeech()
    setSpeakingId(null)
    setLiveTranscript('')
    liveTranscriptRef.current = ''
    const rec = createRecognizer(
      (transcript) => {
        liveTranscriptRef.current = transcript
        setLiveTranscript(transcript)
      },
      () => {},
    )
    if (!rec) return
    recognizerRef.current = rec
    rec.start()
    setPhase('listening')
  }

  const stopListeningAndSend = () => {
    recognizerRef.current?.stop()
    recognizerRef.current = null
    const answer = liveTranscriptRef.current.trim()
    setLiveTranscript('')
    liveTranscriptRef.current = ''
    if (answer) submitPoint(answer)
    else setPhase('your-turn')
  }

  const submitPoint = async (text: string) => {
    if (endedRef.current) return
    speechRunRef.current++
    cancelSpeech()
    setCaption(`You: ${text}`)
    setSpeakingId(null)
    setPhase('thinking')
    const next: ChatMessage[] = [...messagesRef.current, { role: 'user', content: text }]
    updateMessages(next)
    try {
      await requestGroupTurn(next)
    } catch {
      if (!endedRef.current) setPhase('your-turn')
    }
  }

  const passTurn = async () => {
    setPhase('thinking')
    try {
      await requestGroupTurn(messagesRef.current, true)
    } catch {
      if (!endedRef.current) setPhase('your-turn')
    }
  }

  const fetchFeedback = async () => {
    setFeedbackError(false)
    setPhase('evaluating')
    try {
      const res = await api<GdFeedback>('/api/ai/mock-gd/feedback', {
        method: 'POST',
        body: JSON.stringify({
          messages: messagesRef.current,
          topic,
          duration_minutes: durationMinutes,
          elapsed_seconds: Math.min(totalSeconds, elapsedSeconds()),
        }),
      })
      setFeedback(res)
    } catch {
      setFeedbackError(true)
    }
    setPhase('ended')
  }

  const endGd = () => {
    if (endedRef.current) return
    endedRef.current = true
    speechRunRef.current++
    cancelSpeech()
    setSpeakingId(null)
    // Keep whatever the candidate was saying when the clock ran out.
    recognizerRef.current?.stop()
    recognizerRef.current = null
    const pending = liveTranscriptRef.current.trim()
    if (pending) updateMessages([...messagesRef.current, { role: 'user', content: pending }])
    liveTranscriptRef.current = ''
    setLiveTranscript('')
    setCaption('The discussion has ended.')
    fetchFeedback()
  }

  const toggleCamera = () => {
    const stream = streamRef.current
    if (!stream) return
    stream.getVideoTracks().forEach((t) => (t.enabled = !cameraOn))
    setCameraOn(!cameraOn)
  }

  const sendTyped = () => {
    if (!typedAnswer.trim()) return
    submitPoint(typedAnswer.trim())
    setTypedAnswer('')
  }

  const speechSupported = isSpeechRecognitionSupported()
  const inDiscussion = phase !== 'connecting' && phase !== 'evaluating' && phase !== 'ended'
  const canSpeak = phase === 'your-turn' || phase === 'ai-speaking'
  const yourContributions = messages.filter((m) => m.role === 'user').length

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 text-sm font-medium text-slate-700 min-w-0">
          <span className="truncate">{topic}</span>
          <span
            className={`shrink-0 px-2 py-0.5 rounded-full text-xs font-semibold tabular-nums ${
              timeLeft <= 60 ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-700'
            }`}
          >
            {formatTime(timeLeft)} / {durationMinutes}:00
          </span>
        </div>
        <div className="flex items-center gap-3">
          {inDiscussion && (
            <button
              onClick={endGd}
              className="flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:text-red-700"
            >
              <Flag size={13} />
              End GD & get feedback
            </button>
          )}
          <button onClick={onRestart} className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800">
            <RotateCcw size={13} />
            Restart
          </button>
        </div>
      </div>

      <VideoStage
        participants={PARTICIPANTS}
        speakingId={speakingId}
        userVideoRef={videoRef}
        cameraOn={cameraOn}
        micOn={micOn}
        listening={phase === 'listening'}
        onToggleCamera={toggleCamera}
        onToggleMic={() => setMicOn((v) => !v)}
        caption={phase === 'listening' ? liveTranscript || 'Listening...' : caption}
      />

      {cameraError && <p className="text-xs text-amber-600 mt-2">{cameraError}</p>}

      <div className="mt-4 flex flex-col items-center gap-3">
        {phase === 'connecting' && <p className="text-sm text-slate-500">Connecting...</p>}
        {phase === 'thinking' && <p className="text-sm text-slate-500">The group is thinking...</p>}
        {inDiscussion && (
          <p className="text-xs text-slate-400">
            Your contributions: {yourContributions} · Like a real GD, you can jump in while others are speaking.
          </p>
        )}

        {canSpeak && speechSupported && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              onClick={startListening}
              className="flex items-center gap-2 px-6 py-3 rounded-full bg-cyan-600 text-white font-medium shadow-md hover:bg-cyan-700 transition"
            >
              {phase === 'ai-speaking' ? <Hand size={18} /> : <Mic size={18} />}
              {phase === 'ai-speaking' ? 'Interrupt & speak' : 'Tap to speak'}
            </button>
            {phase === 'your-turn' && (
              <button
                onClick={passTurn}
                className="flex items-center gap-2 px-4 py-3 rounded-full border border-slate-300 text-slate-600 text-sm font-medium hover:bg-slate-50 transition"
              >
                <SkipForward size={16} />
                Let the group continue
              </button>
            )}
          </div>
        )}
        {phase === 'listening' && (
          <button
            onClick={stopListeningAndSend}
            className="flex items-center gap-2 px-6 py-3 rounded-full bg-red-500 text-white font-medium shadow-md hover:bg-red-600 transition animate-pulse"
          >
            <Mic size={18} />
            Done speaking
          </button>
        )}

        {canSpeak && (
          <div className="flex items-center gap-2 w-full max-w-md">
            <input
              value={typedAnswer}
              onChange={(e) => setTypedAnswer(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') sendTyped()
              }}
              placeholder={speechSupported ? 'Or type your point instead...' : 'Type your point (voice input not supported in this browser)...'}
              className="flex-1 px-4 py-2 rounded-full border border-slate-300 focus:ring-2 focus:ring-cyan-500 outline-none text-sm"
            />
            <button
              onClick={sendTyped}
              disabled={!typedAnswer.trim()}
              aria-label="Send point"
              className="w-9 h-9 flex items-center justify-center rounded-full bg-cyan-600 text-white disabled:opacity-40"
            >
              <Send size={14} />
            </button>
          </div>
        )}
        {canSpeak && !speechSupported && phase === 'your-turn' && (
          <button onClick={passTurn} className="text-xs font-medium text-slate-500 hover:text-slate-800">
            Let the group continue
          </button>
        )}

        {phase === 'evaluating' && (
          <div className="flex items-center gap-2 text-sm text-slate-600 py-4">
            <Loader2 size={16} className="animate-spin" />
            The panel is evaluating your performance...
          </div>
        )}

        {phase === 'ended' && feedbackError && (
          <div className="w-full max-w-lg bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700 flex items-center justify-between gap-3">
            Couldn't load your feedback.
            <button onClick={fetchFeedback} className="font-semibold underline">
              Try again
            </button>
          </div>
        )}

        {phase === 'ended' && feedback && <FeedbackCard feedback={feedback} />}

        {phase === 'ended' && messages.length > 0 && (
          <div className="w-full max-w-2xl">
            <button
              onClick={() => setShowTranscript((v) => !v)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800"
            >
              {showTranscript ? 'Hide transcript' : 'Show full transcript'}
            </button>
            {showTranscript && (
              <div className="mt-2 max-h-80 overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-sm">
                {messages.map((m, i) =>
                  m.role === 'user' ? (
                    <p key={i} className="text-cyan-800">
                      <span className="font-semibold">You:</span> {m.content}
                    </p>
                  ) : (
                    <p key={i} className="text-slate-700 whitespace-pre-wrap">
                      {m.content}
                    </p>
                  ),
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export function scoreColor(score: number) {
  if (score >= 7) return 'bg-emerald-500'
  if (score >= 5) return 'bg-amber-500'
  return 'bg-red-500'
}

export function FeedbackCard({ feedback }: { feedback: GdFeedback }) {
  return (
    <div className="w-full max-w-2xl bg-white border border-cyan-200 rounded-2xl p-5 sm:p-6 mt-2 shadow-sm text-left">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
        <div>
          <h3 className="font-semibold text-slate-900 text-lg">GD Assessment</h3>
          <p className="text-sm text-cyan-700 font-medium">{feedback.verdict}</p>
        </div>
        <div className="text-right">
          <div className="text-3xl font-bold text-slate-900 tabular-nums">
            {feedback.overall_rating.toFixed(1)}
            <span className="text-base font-medium text-slate-400">/10</span>
          </div>
          <p className="text-xs text-slate-500">
            {feedback.contributions} {feedback.contributions === 1 ? 'contribution' : 'contributions'} · {feedback.words_spoken} words · {feedback.share_of_discussion}% airtime
          </p>
        </div>
      </div>

      {feedback.summary && <p className="text-sm text-slate-700 leading-relaxed mb-5">{feedback.summary}</p>}

      <div className="space-y-3 mb-5">
        {feedback.scores.map((s) => (
          <div key={s.name}>
            <div className="flex justify-between text-sm mb-1">
              <span className="font-medium text-slate-800">{s.name}</span>
              <span className="tabular-nums text-slate-600">{s.score}/10</span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div className={`h-full rounded-full ${scoreColor(s.score)}`} style={{ width: `${s.score * 10}%` }} />
            </div>
            {s.comment && <p className="text-xs text-slate-500 mt-1">{s.comment}</p>}
          </div>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 mb-5">
        {feedback.strengths.length > 0 && (
          <div>
            <h4 className="text-sm font-semibold text-emerald-700 mb-1.5">Strengths</h4>
            <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
              {feedback.strengths.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </div>
        )}
        {feedback.improvements.length > 0 && (
          <div>
            <h4 className="text-sm font-semibold text-amber-700 mb-1.5">Areas to improve</h4>
            <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
              {feedback.improvements.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {feedback.best_point && (
        <div className="mb-4">
          <h4 className="text-sm font-semibold text-slate-800 mb-1">Your strongest point</h4>
          <p className="text-sm text-slate-600 italic">"{feedback.best_point}"</p>
        </div>
      )}
      {feedback.model_conclusion && (
        <div className="rounded-xl bg-cyan-50 border border-cyan-100 p-4">
          <h4 className="text-sm font-semibold text-cyan-900 mb-1">How you could have concluded</h4>
          <p className="text-sm text-cyan-800 leading-relaxed">{feedback.model_conclusion}</p>
        </div>
      )}
    </div>
  )
}
