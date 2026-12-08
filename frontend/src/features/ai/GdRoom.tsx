import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Flag, Hand, Link2, Loader2, LogOut, Mic, Play, Send, Share2, SkipForward, Users } from 'lucide-react'
import { api, getToken, wsUrl } from '../../lib/api'
import type { ChatMessage, GdFeedback } from '../../lib/types'
import VideoStage, { type RemotePeer } from './VideoStage'
import { FeedbackCard, PARTICIPANTS, VOICE_PROFILE, formatTime, parseSpeakerLines, type Segment } from './GdCall'
import { cancelSpeech, createRecognizer, isSpeechRecognitionSupported, speak } from './useSpeech'

// Public STUN servers let two browsers find a direct route to each other.
// There is no TURN relay, so a few very strict networks may not get video;
// the discussion itself still works because it goes through our server.
const ICE_SERVERS: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }]

interface RoomMessage {
  id: string
  kind: 'ai' | 'human'
  name: string
  text: string
  peer_id?: string
  user_id?: number
}

interface RoomPeer {
  id: string
  name: string
  user_id: number
}

interface RoomState {
  id: string
  topic: string
  duration_minutes: number
  status: 'lobby' | 'live' | 'ended'
  started_at: number | null
  server_now: number
  host_peer_id: string | null
  messages: RoomMessage[]
  peers: RoomPeer[]
}

type Status = 'connecting' | 'lobby' | 'live' | 'ended' | 'error'

export function gdShareLink(roomId: string) {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '')
  return `${window.location.origin}${base}/ai-coach?gd=${roomId}`
}

interface GdRoomProps {
  roomId: string
  onLeave: () => void
}

export default function GdRoom({ roomId, onLeave }: GdRoomProps) {
  const [status, setStatus] = useState<Status>('connecting')
  const [error, setError] = useState('')
  const [topic, setTopic] = useState('')
  const [duration, setDuration] = useState(10)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [myPeerId, setMyPeerId] = useState<string | null>(null)
  const [hostPeerId, setHostPeerId] = useState<string | null>(null)
  const [peers, setPeers] = useState<RoomPeer[]>([])
  const [streams, setStreams] = useState<Record<string, MediaStream>>({})
  const [connections, setConnections] = useState<Record<string, RemotePeer['connection']>>({})
  const [speakingPeers, setSpeakingPeers] = useState<Set<string>>(new Set())
  const [messages, setMessages] = useState<RoomMessage[]>([])
  const [aiSpeakingId, setAiSpeakingId] = useState<string | null>(null)
  const [caption, setCaption] = useState('')
  const [listening, setListening] = useState(false)
  const [liveTranscript, setLiveTranscript] = useState('')
  const [typed, setTyped] = useState('')
  const [cameraOn, setCameraOn] = useState(true)
  const [micOn, setMicOn] = useState(true)
  const [mediaError, setMediaError] = useState<string | null>(null)
  const [timeLeft, setTimeLeft] = useState(0)
  const [copied, setCopied] = useState(false)
  const [feedback, setFeedback] = useState<GdFeedback | null>(null)
  const [feedbackState, setFeedbackState] = useState<'idle' | 'loading' | 'error'>('idle')
  const [showTranscript, setShowTranscript] = useState(false)

  const wsRef = useRef<WebSocket | null>(null)
  const localStreamRef = useRef<MediaStream | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const pcsRef = useRef(new Map<string, RTCPeerConnection>())
  const pendingIceRef = useRef(new Map<string, RTCIceCandidateInit[]>())
  const myPeerIdRef = useRef<string | null>(null)
  const messagesRef = useRef<RoomMessage[]>([])
  const peersRef = useRef<RoomPeer[]>([])
  const clockOffsetRef = useRef(0)
  const ttsQueueRef = useRef<Segment[]>([])
  const ttsRunningRef = useRef(false)
  const listeningRef = useRef(false)
  const micOnRef = useRef(true)
  const transcriptRef = useRef('')
  const recognizerRef = useRef<ReturnType<typeof createRecognizer>>(null)
  const durationRef = useRef(10)
  const topicRef = useRef('')
  const startedAtRef = useRef<number | null>(null)
  // Resolves once the camera/mic prompt is answered (either way), so video
  // calls carry our tracks - while joining the room itself doesn't wait on it.
  const mediaReadyRef = useRef<Promise<void>>(Promise.resolve())

  const send = (payload: object) => {
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload))
  }

  // Outgoing mic is muted while this device plays the AI voices (unless you
  // are actively speaking) so friends don't hear the AI twice through your mic.
  const syncMicTrack = () => {
    const live = micOnRef.current && (listeningRef.current || !ttsRunningRef.current)
    localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = live))
  }

  // --- AI voices -------------------------------------------------------------

  const stopAiVoices = () => {
    ttsQueueRef.current = []
    cancelSpeech()
  }

  const playAi = async (text: string) => {
    ttsQueueRef.current.push(...parseSpeakerLines(text))
    if (ttsRunningRef.current) return
    ttsRunningRef.current = true
    syncMicTrack()
    while (ttsQueueRef.current.length) {
      const seg = ttsQueueRef.current.shift()!
      setAiSpeakingId(seg.speakerId)
      setCaption(`${seg.speakerId[0].toUpperCase()}${seg.speakerId.slice(1)}: ${seg.text}`)
      await speak(seg.text, VOICE_PROFILE[seg.speakerId] ?? {})
    }
    setAiSpeakingId(null)
    ttsRunningRef.current = false
    syncMicTrack()
  }

  // --- WebRTC ----------------------------------------------------------------

  const getPc = (peerId: string) => {
    let pc = pcsRef.current.get(peerId)
    if (pc) return pc
    pc = new RTCPeerConnection({ iceServers: ICE_SERVERS })
    localStreamRef.current?.getTracks().forEach((t) => pc!.addTrack(t, localStreamRef.current!))
    pc.onicecandidate = (e) => {
      if (e.candidate) send({ type: 'signal', to: peerId, data: { candidate: e.candidate.toJSON() } })
    }
    pc.onconnectionstatechange = () => {
      const st = pc!.connectionState
      const value = st === 'connected' ? 'connected' : st === 'failed' ? 'failed' : 'connecting'
      setConnections((prev) => ({ ...prev, [peerId]: value }))
    }
    pc.ontrack = (e) => {
      const stream = e.streams[0] ?? new MediaStream([e.track])
      setStreams((prev) => ({ ...prev, [peerId]: stream }))
    }
    pcsRef.current.set(peerId, pc)
    return pc
  }

  const closePc = (peerId: string) => {
    pcsRef.current.get(peerId)?.close()
    pcsRef.current.delete(peerId)
    pendingIceRef.current.delete(peerId)
    setStreams((prev) => {
      const next = { ...prev }
      delete next[peerId]
      return next
    })
  }

  const callPeer = async (peerId: string) => {
    await mediaReadyRef.current
    const pc = getPc(peerId)
    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    send({ type: 'signal', to: peerId, data: { sdp: pc.localDescription } })
  }

  const flushIce = async (peerId: string, pc: RTCPeerConnection) => {
    for (const c of pendingIceRef.current.get(peerId) ?? []) await pc.addIceCandidate(c).catch(() => {})
    pendingIceRef.current.delete(peerId)
  }

  const handleSignal = async (from: string, data: { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }) => {
    if (data.sdp) {
      await mediaReadyRef.current
      const pc = getPc(from)
      await pc.setRemoteDescription(data.sdp)
      await flushIce(from, pc)
      if (data.sdp.type === 'offer') {
        const answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)
        send({ type: 'signal', to: from, data: { sdp: pc.localDescription } })
      }
    } else if (data.candidate) {
      const pc = pcsRef.current.get(from)
      if (pc?.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {})
      else pendingIceRef.current.set(from, [...(pendingIceRef.current.get(from) ?? []), data.candidate])
    }
  }

  // --- Room state --------------------------------------------------------------

  const applyRoom = (room: RoomState) => {
    clockOffsetRef.current = room.server_now - Date.now()
    setTopic(room.topic)
    topicRef.current = room.topic
    setDuration(room.duration_minutes)
    durationRef.current = room.duration_minutes
    setStartedAt(room.started_at)
    startedAtRef.current = room.started_at
    setHostPeerId(room.host_peer_id)
    messagesRef.current = room.messages
    setMessages(room.messages)
    peersRef.current = room.peers
    setPeers(room.peers)
    setStatus(room.status)
  }

  const elapsedSeconds = () =>
    startedAtRef.current ? Math.max(0, Math.round((Date.now() + clockOffsetRef.current - startedAtRef.current) / 1000)) : 0

  const fetchFeedback = async () => {
    const me = myPeerIdRef.current
    const myName = peersRef.current.find((p) => p.id === me)?.name
    const history: ChatMessage[] = messagesRef.current.map((m) =>
      m.kind === 'human' && m.peer_id === me
        ? { role: 'user', content: m.text }
        : { role: 'ai', content: m.kind === 'ai' ? m.text : `${m.name}: ${m.text}` },
    )
    setFeedbackState('loading')
    try {
      const res = await api<GdFeedback>('/api/ai/mock-gd/feedback', {
        method: 'POST',
        body: JSON.stringify({
          messages: history,
          topic: topicRef.current,
          duration_minutes: durationRef.current,
          elapsed_seconds: Math.min(durationRef.current * 60, elapsedSeconds()),
          candidate_name: myName,
        }),
      })
      setFeedback(res)
      setFeedbackState('idle')
    } catch {
      setFeedbackState('error')
    }
  }

  const stopListening = (submit: boolean) => {
    recognizerRef.current?.stop()
    recognizerRef.current = null
    listeningRef.current = false
    setListening(false)
    const text = transcriptRef.current.trim()
    transcriptRef.current = ''
    setLiveTranscript('')
    send({ type: 'speaking', on: false })
    if (submit && text) send({ type: 'point', text })
    syncMicTrack()
  }

  useEffect(() => {
    let cancelled = false
    let ping: ReturnType<typeof setInterval> | undefined

    const connect = () => {
      const ws = new WebSocket(wsUrl(`/api/gd-rooms/${roomId}/ws`))
      wsRef.current = ws
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'auth', token: getToken() }))
        ping = setInterval(() => send({ type: 'ping' }), 25000)
      }
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data)
        switch (msg.type) {
          case 'welcome': {
            myPeerIdRef.current = msg.peer_id
            setMyPeerId(msg.peer_id)
            applyRoom(msg.room)
            // Newcomers call everyone already in the room; they answer.
            for (const p of msg.room.peers as RoomPeer[]) if (p.id !== msg.peer_id) callPeer(p.id).catch(() => {})
            break
          }
          case 'peer-joined':
            peersRef.current = [...peersRef.current.filter((p) => p.id !== msg.peer.id), msg.peer]
            setPeers(peersRef.current)
            setHostPeerId(msg.host_peer_id)
            break
          case 'peer-left':
            peersRef.current = peersRef.current.filter((p) => p.id !== msg.peer_id)
            setPeers(peersRef.current)
            setHostPeerId(msg.host_peer_id)
            setSpeakingPeers((prev) => {
              const next = new Set(prev)
              next.delete(msg.peer_id)
              return next
            })
            closePc(msg.peer_id)
            break
          case 'signal':
            handleSignal(msg.from, msg.data).catch(() => {})
            break
          case 'state':
            applyRoom(msg.room)
            break
          case 'message': {
            const m = msg.message as RoomMessage
            messagesRef.current = [...messagesRef.current, m]
            setMessages(messagesRef.current)
            if (m.kind === 'ai') playAi(m.text)
            else if (m.peer_id !== myPeerIdRef.current) setCaption(`${m.name}: ${m.text}`)
            break
          }
          case 'speaking':
            setSpeakingPeers((prev) => {
              const next = new Set(prev)
              if (msg.on) next.add(msg.peer_id)
              else next.delete(msg.peer_id)
              return next
            })
            // Like a real GD, the AI panel gives way when a person cuts in.
            if (msg.on) stopAiVoices()
            break
          case 'ended':
            applyRoom(msg.room)
            stopAiVoices()
            if (listeningRef.current) stopListening(false)
            setCaption('The discussion has ended.')
            fetchFeedback()
            break
          case 'error':
            setError(msg.detail)
            setStatus('error')
            break
        }
      }
      ws.onclose = () => {
        if (ping) clearInterval(ping)
        if (!cancelled) setStatus((s) => (s === 'ended' || s === 'error' ? s : 'error'))
        if (!cancelled) setError((e) => e || 'Lost connection to the GD room. Rejoin to continue.')
      }
    }

    const media = navigator.mediaDevices
    mediaReadyRef.current = (media
      ? media
          .getUserMedia({ video: true, audio: { echoCancellation: true, noiseSuppression: true } })
          .catch(() => media.getUserMedia({ audio: { echoCancellation: true }, video: false }))
      : Promise.reject(new Error('no media devices'))
    )
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        localStreamRef.current = stream
        if (videoRef.current) videoRef.current.srcObject = stream
        if (!stream.getVideoTracks().length) setCameraOn(false)
      })
      .catch(() => {
        setCameraOn(false)
        setMediaError('Camera and microphone access were blocked - friends won’t see or hear you, but you can still type your points.')
      })
    connect()

    return () => {
      cancelled = true
      if (ping) clearInterval(ping)
      wsRef.current?.close()
      wsRef.current = null
      pcsRef.current.forEach((pc) => pc.close())
      pcsRef.current.clear()
      localStreamRef.current?.getTracks().forEach((t) => t.stop())
      localStreamRef.current = null
      recognizerRef.current?.stop()
      ttsQueueRef.current = []
      cancelSpeech()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId])

  // Clock, from the server's start time so every device shows the same time.
  useEffect(() => {
    if (status !== 'live' || !startedAt) return
    const tick = () => setTimeLeft(Math.max(0, durationRef.current * 60 - elapsedSeconds()))
    tick()
    const t = setInterval(tick, 500)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, startedAt])

  // --- Actions -------------------------------------------------------------------

  const startListening = () => {
    if (!isSpeechRecognitionSupported()) return
    stopAiVoices()
    transcriptRef.current = ''
    setLiveTranscript('')
    const rec = createRecognizer(
      (t) => {
        transcriptRef.current = t
        setLiveTranscript(t)
      },
      () => {},
    )
    if (!rec) return
    recognizerRef.current = rec
    rec.start()
    listeningRef.current = true
    setListening(true)
    syncMicTrack()
    send({ type: 'speaking', on: true })
  }

  const sendTyped = () => {
    const text = typed.trim()
    if (!text) return
    stopAiVoices()
    send({ type: 'point', text })
    setTyped('')
  }

  const toggleCamera = () => {
    const tracks = localStreamRef.current?.getVideoTracks() ?? []
    if (!tracks.length) return
    tracks.forEach((t) => (t.enabled = !cameraOn))
    setCameraOn(!cameraOn)
  }

  const toggleMic = () => {
    micOnRef.current = !micOn
    setMicOn(!micOn)
    syncMicTrack()
  }

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(gdShareLink(roomId))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Copy this link and send it to your friends:', gdShareLink(roomId))
    }
  }

  const shareLink = async () => {
    const url = gdShareLink(roomId)
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Join my Group Discussion', text: `Join my GD practice on "${topic}"`, url })
        return
      } catch {
        /* user closed the share sheet */
      }
    }
    copyLink()
  }

  // --- Render ----------------------------------------------------------------------

  const isHost = !!myPeerId && hostPeerId === myPeerId
  const speechSupported = isSpeechRecognitionSupported()
  const hostName = peers.find((p) => p.id === hostPeerId)?.name
  const remotePeers: RemotePeer[] = peers
    .filter((p) => p.id !== myPeerId)
    .map((p) => ({ id: p.id, name: p.name, stream: streams[p.id] ?? null, speaking: speakingPeers.has(p.id), isHost: p.id === hostPeerId, connection: connections[p.id] }))
  const myPoints = messages.filter((m) => m.kind === 'human' && m.peer_id === myPeerId).length

  if (status === 'error') {
    return (
      <div className="max-w-md mx-auto text-center py-10">
        <p className="text-slate-700 mb-4">{error || 'Something went wrong with this GD room.'}</p>
        <button onClick={onLeave} className="px-4 py-2 rounded-xl bg-cyan-600 text-white text-sm font-medium hover:bg-cyan-700">
          Back to Virtual GD
        </button>
      </div>
    )
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 text-sm font-medium text-slate-700 min-w-0">
          <span className="truncate">{topic || 'Group Discussion'}</span>
          {status === 'live' && (
            <span
              className={`shrink-0 px-2 py-0.5 rounded-full text-xs font-semibold tabular-nums ${
                timeLeft <= 60 ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {formatTime(timeLeft)} / {duration}:00
            </span>
          )}
          <span className="shrink-0 flex items-center gap-1 text-xs text-slate-500">
            <Users size={12} />
            {peers.length}
          </span>
        </div>
        <div className="flex items-center gap-3">
          {status !== 'ended' && (
            <button onClick={copyLink} className="flex items-center gap-1.5 text-xs font-semibold text-cyan-700 hover:text-cyan-900">
              {copied ? <Check size={13} /> : <Link2 size={13} />}
              {copied ? 'Copied' : 'Copy invite link'}
            </button>
          )}
          {status === 'live' && isHost && (
            <button onClick={() => send({ type: 'end' })} className="flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:text-red-700">
              <Flag size={13} />
              End GD for everyone
            </button>
          )}
          <button onClick={onLeave} className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800">
            <LogOut size={13} />
            Leave
          </button>
        </div>
      </div>

      {status === 'lobby' && (
        <div className="mb-4 rounded-2xl border border-cyan-200 bg-cyan-50 p-4 sm:p-5">
          <p className="text-sm font-semibold text-cyan-900 mb-1">
            {isHost ? 'Invite your friends' : `Waiting for ${hostName ?? 'the host'} to start the GD`}
          </p>
          <p className="text-xs text-cyan-800 mb-3">
            Anyone with this link can join from their own phone or laptop after signing in (up to 6 people). Aisha,
            Rohan and Kabir join as AI participants once the GD starts. Duration: {duration} minutes.
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              readOnly
              value={gdShareLink(roomId)}
              onFocus={(e) => e.target.select()}
              aria-label="Invite link"
              className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-cyan-200 bg-white text-xs text-slate-700"
            />
            <div className="flex gap-2">
              <button onClick={copyLink} className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-cyan-300 text-cyan-800 text-xs font-semibold hover:bg-cyan-100">
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button onClick={shareLink} className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-cyan-300 text-cyan-800 text-xs font-semibold hover:bg-cyan-100">
                <Share2 size={14} />
                Share
              </button>
              {isHost && (
                <button onClick={() => send({ type: 'start' })} className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-600 text-white text-xs font-semibold hover:bg-cyan-700">
                  <Play size={14} />
                  Start GD ({peers.length} {peers.length === 1 ? 'person' : 'people'})
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <VideoStage
        participants={PARTICIPANTS}
        speakingId={aiSpeakingId}
        userVideoRef={videoRef}
        cameraOn={cameraOn}
        micOn={micOn}
        listening={listening}
        onToggleCamera={toggleCamera}
        onToggleMic={toggleMic}
        caption={listening ? liveTranscript || 'Listening...' : caption}
        remotePeers={remotePeers}
        userLabel={isHost ? 'You · Host' : 'You'}
      />

      {mediaError && <p className="text-xs text-amber-600 mt-2">{mediaError}</p>}

      <div className="mt-4 flex flex-col items-center gap-3">
        {status === 'connecting' && (
          <p className="flex items-center gap-2 text-sm text-slate-500">
            <Loader2 size={14} className="animate-spin" />
            Joining the room...
          </p>
        )}

        {status === 'live' && (
          <>
            <p className="text-xs text-slate-400 text-center">
              Your contributions: {myPoints} · Jump in any time - the AI panel stops when someone starts speaking.
            </p>
            {speechSupported && !listening && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  onClick={startListening}
                  className="flex items-center gap-2 px-6 py-3 rounded-full bg-cyan-600 text-white font-medium shadow-md hover:bg-cyan-700 transition"
                >
                  {aiSpeakingId ? <Hand size={18} /> : <Mic size={18} />}
                  {aiSpeakingId ? 'Interrupt & speak' : 'Tap to speak'}
                </button>
                <button
                  onClick={() => send({ type: 'pass' })}
                  className="flex items-center gap-2 px-4 py-3 rounded-full border border-slate-300 text-slate-600 text-sm font-medium hover:bg-slate-50 transition"
                >
                  <SkipForward size={16} />
                  Let the group continue
                </button>
              </div>
            )}
            {listening && (
              <button
                onClick={() => stopListening(true)}
                className="flex items-center gap-2 px-6 py-3 rounded-full bg-red-500 text-white font-medium shadow-md hover:bg-red-600 transition animate-pulse"
              >
                <Mic size={18} />
                Done speaking
              </button>
            )}
            {!listening && (
              <div className="flex items-center gap-2 w-full max-w-md">
                <input
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') sendTyped()
                  }}
                  placeholder={speechSupported ? 'Or type your point instead...' : 'Type your point (voice-to-text needs Chrome or Edge)...'}
                  className="flex-1 px-4 py-2 rounded-full border border-slate-300 focus:ring-2 focus:ring-cyan-500 outline-none text-sm"
                />
                <button
                  onClick={sendTyped}
                  disabled={!typed.trim()}
                  aria-label="Send point"
                  className="w-9 h-9 flex items-center justify-center rounded-full bg-cyan-600 text-white disabled:opacity-40"
                >
                  <Send size={14} />
                </button>
              </div>
            )}
            {!speechSupported && (
              <button onClick={() => send({ type: 'pass' })} className="text-xs font-medium text-slate-500 hover:text-slate-800">
                Let the group continue
              </button>
            )}
          </>
        )}

        {status === 'ended' && feedbackState === 'loading' && (
          <div className="flex items-center gap-2 text-sm text-slate-600 py-4">
            <Loader2 size={16} className="animate-spin" />
            The panel is evaluating your performance...
          </div>
        )}
        {status === 'ended' && feedbackState === 'error' && (
          <div className="w-full max-w-lg bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700 flex items-center justify-between gap-3">
            Couldn't load your feedback.
            <button onClick={fetchFeedback} className="font-semibold underline">
              Try again
            </button>
          </div>
        )}
        {status === 'ended' && feedback && <FeedbackCard feedback={feedback} />}

        {status === 'ended' && messages.length > 0 && (
          <div className="w-full max-w-2xl">
            <button onClick={() => setShowTranscript((v) => !v)} className="text-xs font-semibold text-slate-500 hover:text-slate-800">
              {showTranscript ? 'Hide transcript' : 'Show full transcript'}
            </button>
            {showTranscript && (
              <div className="mt-2 max-h-80 overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-sm">
                {messages.map((m) =>
                  m.kind === 'human' ? (
                    <p key={m.id} className={m.peer_id === myPeerId ? 'text-cyan-800' : 'text-emerald-800'}>
                      <span className="font-semibold">{m.peer_id === myPeerId ? 'You' : m.name}:</span> {m.text}
                    </p>
                  ) : (
                    <p key={m.id} className="text-slate-700 whitespace-pre-wrap">
                      {m.text}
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
