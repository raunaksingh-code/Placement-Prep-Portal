from fastapi import APIRouter, Depends
from pydantic import BaseModel
from app.api.deps import get_current_user
from app.core.config import settings
from app.core.rate_limit import limit_by_user
from app.models.user import User

# Every AI Coach call spends Gemini quota. A long mock GD makes a call per AI
# turn, so the per-minute burst is generous; the hourly cap stops scripted abuse.
router = APIRouter(
    prefix="/api/ai",
    tags=["ai"],
    dependencies=[
        Depends(limit_by_user("ai-burst", 40, 60, "You're going a bit fast - please wait a minute and try again.")),
        Depends(limit_by_user("ai-hour", 400, 3600, "You've reached the AI Coach limit for this hour. Please try again later.")),
    ],
)


def _call_gemini(prompt: str, fallback: str) -> str:
    """Runs one Gemini turn; falls back to a fixed reply if no key is configured
    or the call fails, so the feature still demos without GEMINI_API_KEY set.

    The key is passed explicitly rather than left for the SDK to read from
    os.environ - locally it only lives in .env (read via pydantic-settings,
    which does not populate the process environment), though in production
    Render sets a real env var either way."""
    if not settings.GEMINI_API_KEY:
        return fallback
    try:
        from google import genai

        client = genai.Client(api_key=settings.GEMINI_API_KEY)
        response = client.models.generate_content(model="gemini-2.5-flash", contents=prompt)
        return (response.text or "").strip() or fallback
    except Exception:
        return fallback


class ChatMessage(BaseModel):
    role: str  # "user" or "ai"
    content: str


def _transcript(messages: list[ChatMessage], ai_label: str = "You") -> str:
    return "\n".join(f"{'Candidate' if m.role == 'user' else ai_label}: {m.content}" for m in messages)


class ATSRequest(BaseModel):
    resume_text: str
    job_description: str

class ATSResponse(BaseModel):
    score: int
    suggestions: list[str]
    feedback: str

class AnswerRequest(BaseModel):
    question: str
    draft_answer: str

class AnswerResponse(BaseModel):
    improved_answer: str
    feedback: str

@router.post("/ats-score", response_model=ATSResponse)
def get_ats_score(body: ATSRequest, current_user: User = Depends(get_current_user)):
    try:
        from google import genai
        client = genai.Client(api_key=settings.GEMINI_API_KEY)

        prompt = f"""
        You are an expert ATS (Applicant Tracking System) and Career Coach exclusively evaluating profiles for Business School graduates.
        Evaluate the following resume against the job description.

        Job Description:
        {body.job_description}

        Resume:
        {body.resume_text}

        Provide the response in the following strict format:
        Score: [0-100]
        Feedback: [A short paragraph of overall feedback]
        Suggestions:
        - [Suggestion 1]
        - [Suggestion 2]
        - [Suggestion 3]
        """
        response = client.models.generate_content(
            model='gemini-2.5-flash',
            contents=prompt,
        )
        text = response.text

        # Parse the response
        score = 70
        feedback = "Good, but could be better."
        suggestions = ["Add more metrics."]

        try:
            lines = text.split('\n')
            for i, line in enumerate(lines):
                if line.startswith("Score:"):
                    score = int(line.replace("Score:", "").strip())
                elif line.startswith("Feedback:"):
                    feedback = line.replace("Feedback:", "").strip()
                elif line.startswith("Suggestions:"):
                    suggestions = [s.replace("-", "").strip() for s in lines[i+1:] if s.strip().startswith("-")]
        except Exception as e:
            pass # fallback to defaults

        return ATSResponse(score=score, feedback=feedback, suggestions=suggestions)
    except Exception as e:
        # Fallback if no API key or error
        return ATSResponse(
            score=75,
            suggestions=["Add more quantifiable achievements", "Include relevant keywords from the JD"],
            feedback="Your resume is decent but lacks specific metrics. (Note: AI service is currently unavailable or misconfigured)"
        )

@router.post("/frame-answer", response_model=AnswerResponse)
def frame_answer(body: AnswerRequest, current_user: User = Depends(get_current_user)):
    try:
        from google import genai
        client = genai.Client(api_key=settings.GEMINI_API_KEY)

        prompt = f"""
        You are an expert Interview Coach for MBA candidates. The user (an MBA graduate) is asked the following question:
        Question: {body.question}

        Their draft answer is:
        {body.draft_answer}

        Please provide:
        1. An improved, professional, and well-structured version of their answer.
        2. Brief feedback on what was missing or how they can improve their delivery.

        Format your response exactly like this:
        Improved Answer: [Your improved answer here]
        Feedback: [Your feedback here]
        """
        response = client.models.generate_content(
            model='gemini-2.5-flash',
            contents=prompt,
        )
        text = response.text

        improved = "Your answer here..."
        feedback = "Good draft."
        try:
            if "Improved Answer:" in text and "Feedback:" in text:
                parts = text.split("Feedback:")
                improved = parts[0].replace("Improved Answer:", "").strip()
                feedback = parts[1].strip()
        except:
            pass

        return AnswerResponse(improved_answer=improved, feedback=feedback)
    except Exception as e:
        return AnswerResponse(
            improved_answer="I would approach this by organizing my thoughts using the STAR method. (Mock response)",
            feedback="Consider using the STAR method to structure your answer better. (Note: AI service is currently unavailable or misconfigured)"
        )


# --- Placement chatbot: open-ended Q&A, like ChatGPT scoped to placements ---

class ChatRequest(BaseModel):
    messages: list[ChatMessage]

class ChatResponse(BaseModel):
    reply: str

@router.post("/chat", response_model=ChatResponse)
def chat(body: ChatRequest, current_user: User = Depends(get_current_user)):
    prompt = f"""
    You are an elite, specialized Career Coach exclusively for Business School and MBA professionals on a campus placement portal. Your expertise spans entirely across MBA domains such as Finance, Marketing, Operations, Human Resources, Strategy, Consulting, and Product Management.
    
    CRITICAL INSTRUCTION: You MUST ONLY provide advice, examples, and perspectives tailored to MBA roles and business graduates. DO NOT provide advice or examples for pure engineering, software development, coding, or purely technical IT roles. If a student asks about a company, discuss roles like Business Analyst, Consultant, Management Trainee, Financial Analyst, or Product Manager, not Software Engineer.

    You can answer questions related to:
    - Case interviews, guesstimates, and behavioral rounds
    - MBA-specific resume building and CV formatting
    - Group discussions and leadership assessments
    - Specific companies and roles (from a business/management perspective)
    - Salary negotiation and career trajectories for MBAs

    Be clear, encouraging, and concrete. Keep answers focused—a few short paragraphs or a bullet list at most, unless the student asks for more depth.

    Conversation so far (Candidate is the student, You is you):
    {_transcript(body.messages)}

    Reply to the Candidate's latest message only, as "You". Do not repeat the "You:" prefix in
    your reply, just write the message itself.
    """
    reply = _call_gemini(
        prompt,
        "I'm here to help with anything placement-related! (Note: AI service is currently "
        "unavailable or misconfigured - ask an admin to set GEMINI_API_KEY.)",
    )
    return ChatResponse(reply=reply)


# --- Virtual mock interview: one question at a time, then a summary ---

class MockInterviewRequest(BaseModel):
    messages: list[ChatMessage]
    interview_type: str
    company: str | None = None
    jd: str | None = None
    cv: str | None = None
    role: str | None = None
    difficulty: str | None = "Medium"
    time_up: bool | None = False

class MockInterviewResponse(BaseModel):
    reply: str

@router.post("/mock-interview", response_model=MockInterviewResponse)
def mock_interview(body: MockInterviewRequest, current_user: User = Depends(get_current_user)):
    company_line = f" at {body.company}" if body.company else ""
    role_line = f" for the role of {body.role}" if body.role else ""
    difficulty_line = f" The questions should be of {body.difficulty.upper()} difficulty level." if body.difficulty else ""
    
    context_str = ""
    if body.jd:
        context_str += f"\n\nJob Description:\n{body.jd}"
    if body.cv:
        context_str += f"\n\nCandidate CV/Resume:\n{body.cv}"

    candidate_turns = sum(1 for m in body.messages if m.role == "user")

    if not body.messages:
        prompt = f"""
        You are an experienced, professional corporate interviewer conducting a {body.interview_type} interview{company_line}{role_line}
        for a Business School campus placement. Act exactly like a real human interviewer.
        
        IMPORTANT: Your questions must strictly align with the {body.interview_type} round.{difficulty_line} 
        For example, if it's an HR round, focus solely on behavioral, situational, and cultural fit questions. If it's a Technical round, focus on technical concepts, problem-solving, and role-specific skills.
        Make sure to cover the candidate's ENTIRE CV and background if provided, exploring different sections and not getting stuck on just one or two topics.
        
        Greet the candidate naturally in one short sentence, then ask your first question. Ask exactly ONE question. Keep it realistic, conversational, and concise, the way a real interviewer would open.{context_str}
        """
    else:
        wrap_up = body.time_up or candidate_turns >= 20
        if wrap_up:
            instruction = (
                'The candidate has answered enough questions, or the time is up. Do NOT ask '
                'another question - instead reply with a header "Interview Summary" followed by '
                'a short, structured review: Strengths (2-3 bullets), Areas to improve (2-3 '
                'bullets), and a Rating: X/10.'
            )
        else:
            instruction = (
                f"Act exactly like a real human interviewer. React naturally to the candidate's previous answer (e.g., 'That makes sense,' 'Interesting.'). "
                f"Then, ask exactly ONE next question. Do NOT repeat previous questions. "
                f"CRITICAL RULES FOR INTERVIEW FLOW:\n"
                f"1. A real interview evaluates the candidate across multiple dimensions. You MUST ask every type of question relevant to the {body.interview_type} round, the Job Description, and their CV.\n"
                f"2. DO NOT get stuck on a single topic or project for the entire duration. Limit yourself to a maximum of 1 or 2 follow-up questions on any single topic.\n"
                f"3. After a topic has been sufficiently discussed, smoothly transition to a completely NEW area (e.g., a different project from the CV, a core skill required in the JD, or a relevant behavioral/situational question).\n"
                f"4. Ensure the difficulty level matches {body.difficulty.upper() if body.difficulty else 'MEDIUM'}.\n"
                f"5. Keep your response conversational, concise, and professional without being robotic. Never answer on the candidate's behalf."
            )
        prompt = f"""
        You are an experienced, professional corporate interviewer conducting a {body.interview_type} interview{company_line}{role_line}
        for a Business School campus placement. Stay completely in character as the interviewer throughout.{context_str}

        Transcript so far:
        {_transcript(body.messages, ai_label="Interviewer")}

        {instruction}
        """

    reply = _call_gemini(
        prompt,
        "Tell me about yourself. (Note: AI service is currently unavailable or misconfigured - "
        "ask an admin to set GEMINI_API_KEY.)",
    )
    return MockInterviewResponse(reply=reply)


# --- Virtual group discussion: AI plays three other participants ---
#
# The aim is to feel like a real campus GD panel: ordinary B-school students
# making sensible, everyday-grounded points - not debaters inventing extreme
# claims. Each AI has a stable personality so the group feels like distinct
# people, and the flow follows the clock (opening -> body -> conclusion).

GD_PARTICIPANTS = {
    "Aisha": (
        "a structured, balanced thinker. She likes to frame the topic, define terms and "
        "split it into 2-3 angles (e.g. economic, social, individual). Calm and polite."
    ),
    "Rohan": (
        "practical and slightly sceptical. He brings ground-level, real-life examples "
        "(a small business, a family member, a news story everyone knows) and politely "
        "points out practical challenges. Never rude, never extreme."
    ),
    "Kabir": (
        "a consensus builder. He connects other people's points, gives credit by name "
        "(\"building on what Aisha said...\"), brings quieter people in, and suggests "
        "middle-ground solutions. Speaks a little less than the others."
    ),
}
GD_NAMES = list(GD_PARTICIPANTS)

GD_REALISM_RULES = """
How a real campus GD sounds - follow ALL of these:
- Speak like an articulate Indian MBA student in a placement GD: plain spoken English,
  short sentences, one clear idea per turn. No essay language, no buzzword salads,
  no bullet points, no markdown, no stage directions.
- Every point must be reasonable, mainstream and defensible. Do NOT make extreme,
  absolute, sensational or irrational claims ("AI will end all jobs by next year").
- Do NOT invent precise statistics, studies or quotes. Use only widely known facts or
  say things like "we have all seen..." / "for example, in many Indian cities...".
- React to what was actually said just before - agree, add, or politely disagree with
  a reason. Use phrases real participants use: "I'd like to add...", "I partly agree
  with you, but...", "Let's also look at...", "Coming back to the topic...".
- If the Candidate made a point, respond to it directly and fairly. Acknowledge good
  points; if it was weak or off-topic, gently steer back - never mock or lecture.
- Address the Candidate directly as "you" (e.g. "As you rightly said..."). Never call them
  "the candidate" or "the Candidate".
- Never speak for the Candidate, never evaluate them during the discussion, never
  mention that you are an AI or that this is practice.
- Keep each speaker to 1-3 sentences (about 25-55 words). Leave space for the Candidate.
"""


def _gd_transcript(messages: list[ChatMessage]) -> str:
    # AI turns already carry "Name:" prefixes, so keep them verbatim.
    out = []
    for m in messages:
        if m.role == "user":
            out.append(f"Candidate: {m.content}")
        else:
            out.append(m.content)
    return "\n".join(out)


def _gd_stage(elapsed: int, total: int) -> str:
    if total <= 0:
        return "body"
    frac = elapsed / total
    if frac < 0.15:
        return "opening"
    if frac >= 0.8:
        return "conclusion"
    return "body"


class MockGDRequest(BaseModel):
    messages: list[ChatMessage]
    topic: str
    duration_minutes: int | None = 10
    elapsed_seconds: int | None = 0
    candidate_passed: bool | None = False


class MockGDResponse(BaseModel):
    reply: str


def build_gd_turn_prompt(
    topic: str,
    duration_minutes: int | None,
    elapsed_seconds: int | None,
    transcript: str | None,
    candidate_passed: bool = False,
    human_names: list[str] | None = None,
) -> str:
    """Prompt for the AI panel's next turn. With human_names=None this is the
    solo practice GD (one human, labelled "Candidate"); with names it is a
    shared room where several real people take part under their own names."""
    personas = "\n".join(f"- {name}: {desc}" for name, desc in GD_PARTICIPANTS.items())
    total = max(1, (duration_minutes or 10)) * 60
    elapsed = max(0, elapsed_seconds or 0)
    remaining_min = max(0, round((total - elapsed) / 60))
    stage = _gd_stage(elapsed, total)

    if human_names:
        who = (
            f"three AI students and {len(human_names)} real human participant(s): "
            f"{', '.join(human_names)}. In the rules below, \"the Candidate\" means any "
            "of these humans. Address a human by first name, or as \"you\" when replying "
            "directly to the person who just spoke. Try to involve humans who have spoken "
            "less."
        )
        never = "Never write a line for any of the human participants."
        humans_label = "the human participants"
    else:
        who = 'three AI students and one real human (the "Candidate").'
        never = 'Never write a "Candidate:" line.'
        humans_label = "the Candidate"

    header = f"""
    You are simulating a real campus placement Group Discussion (GD) for MBA students.
    Topic: "{topic}"
    Total time: {total // 60} minutes. About {remaining_min} minute(s) remain.
    Participants: {who}
    {personas}
    {GD_REALISM_RULES}
    Output format: one line per speaker, each starting with the name and a colon, e.g.
    "Rohan: ...". Use only the names {", ".join(GD_NAMES)}. {never}
    """

    if not transcript:
        instruction = (
            "The GD has just started. Aisha opens: one sentence acknowledging the topic, "
            "then her framing of it and her initial stand (2-3 sentences total). Then ONE "
            "other participant adds a brief, different initial view (1-2 sentences). Stop "
            f"there so {humans_label} can enter the discussion."
        )
        transcript = "(nothing yet)"
    else:
        if stage == "opening":
            flow = (
                "We are in the opening phase: participants are still laying out their "
                "initial stands and the main dimensions of the topic."
            )
        elif stage == "conclusion":
            flow = (
                "We are near the end. Participants should start converging - summarising "
                "the key arguments from both sides and moving towards a balanced "
                "conclusion. Do not open new arguments. If nobody has summarised yet, "
                f"one participant may invite one of {humans_label} to summarise the discussion."
            )
        else:
            flow = (
                "We are in the main body: deepen the discussion with examples, "
                "counter-points and solutions. Bring in a new relevant angle if the "
                "discussion is going in circles."
            )

        if candidate_passed:
            turn = (
                f"{humans_label[0].upper() + humans_label[1:]} are listening right now. Continue the "
                "discussion between TWO of the AI participants, picking up from the last "
                f"point. Optionally the last speaker can briefly invite a view from {humans_label}."
            )
        else:
            turn = (
                "A human participant just spoke (the last line of the transcript). Have ONE "
                "AI participant (occasionally TWO) respond - usually the one whose point it "
                "relates to most. Rotate speakers so nobody dominates; avoid whoever spoke "
                "most recently unless directly addressed."
            )
        instruction = f"{flow}\n{turn}"

    return f"""
    {header}

    Transcript so far:
    {transcript}

    {instruction}
    """


GD_AI_FALLBACK = (
    "Aisha: I think this topic has a few angles worth exploring - the economic side, "
    "the social side, and what it means for us as individuals. What's your take?\n"
    "Kabir: Agreed, let's hear everyone's initial view first. "
    "(Note: AI service is currently unavailable or misconfigured - ask an admin to set "
    "GEMINI_API_KEY.)"
)


@router.post("/mock-gd", response_model=MockGDResponse)
def mock_gd(body: MockGDRequest, current_user: User = Depends(get_current_user)):
    prompt = build_gd_turn_prompt(
        body.topic,
        body.duration_minutes,
        body.elapsed_seconds,
        _gd_transcript(body.messages) if body.messages else None,
        bool(body.candidate_passed),
    )
    return MockGDResponse(reply=_call_gemini(prompt, GD_AI_FALLBACK))


# --- GD feedback: always returns a structured assessment ---

GD_PARAMETERS = [
    "Content & Knowledge",
    "Communication & Clarity",
    "Initiative & Leadership",
    "Listening & Engagement",
    "Structure & Logic",
]


class GDScore(BaseModel):
    name: str
    score: int  # 0-10
    comment: str


class MockGDFeedbackRequest(BaseModel):
    messages: list[ChatMessage]
    topic: str
    duration_minutes: int | None = 10
    elapsed_seconds: int | None = 0
    # Set in a shared room: the Candidate's real name, so the assessor knows
    # other named speakers in the transcript are fellow (human) participants.
    candidate_name: str | None = None


class MockGDFeedbackResponse(BaseModel):
    overall_rating: float
    verdict: str
    summary: str
    scores: list[GDScore]
    strengths: list[str]
    improvements: list[str]
    best_point: str | None = None
    model_conclusion: str
    contributions: int
    words_spoken: int
    share_of_discussion: int  # % of total words the Candidate spoke


def _gd_stats(messages: list[ChatMessage]) -> tuple[int, int, int]:
    user_msgs = [m for m in messages if m.role == "user"]
    user_words = sum(len(m.content.split()) for m in user_msgs)
    total_words = sum(len(m.content.split()) for m in messages) or 1
    return len(user_msgs), user_words, round(100 * user_words / total_words)


def _gd_fallback_feedback(body: MockGDFeedbackRequest) -> MockGDFeedbackResponse:
    """Heuristic feedback so the Candidate ALWAYS gets a report, even when the
    model call fails or returns something unparseable."""
    contributions, words, share = _gd_stats(body.messages)
    if contributions == 0:
        base = 2
        summary = "You didn't make any contribution during this discussion."
    else:
        base = 4 + min(3, contributions // 2) + (1 if 15 <= share <= 40 else 0)
        summary = (
            f"You made {contributions} contribution(s) totalling about {words} words "
            f"({share}% of the discussion)."
        )
    base = max(1, min(8, base))
    scores = [GDScore(name=n, score=base, comment="Estimated from participation only.") for n in GD_PARAMETERS]
    improvements = []
    if contributions < 3:
        improvements.append("Enter the discussion earlier and more often - aim for 4-6 meaningful entries in a 10-minute GD.")
    if share > 45:
        improvements.append("You spoke for a large share of the time - leave room for others and listen actively.")
    improvements.append("Support each point with a concrete, relatable example.")
    improvements.append("Offer to summarise the discussion at the end - it is a strong leadership signal.")
    return MockGDFeedbackResponse(
        overall_rating=float(base),
        verdict="Needs practice" if base < 5 else "Average" if base < 7 else "Good",
        summary=summary + " (Detailed AI feedback is unavailable right now, so this is a participation-based estimate.)",
        scores=scores,
        strengths=["You took part in the discussion."] if contributions else [],
        improvements=improvements,
        best_point=max((m.content for m in body.messages if m.role == "user"), key=len, default=None),
        model_conclusion="A balanced conclusion acknowledges both sides, highlights the strongest arguments raised, and proposes a practical middle path.",
        contributions=contributions,
        words_spoken=words,
        share_of_discussion=share,
    )


def _call_gemini_json(prompt: str) -> dict | None:
    if not settings.GEMINI_API_KEY:
        return None
    try:
        import json
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=settings.GEMINI_API_KEY)
        response = client.models.generate_content(
            model="gemini-2.5-flash",
            contents=prompt,
            config=types.GenerateContentConfig(response_mime_type="application/json"),
        )
        text = (response.text or "").strip()
        if text.startswith("```"):
            text = text.strip("`")
            text = text[text.find("{"):]
        return json.loads(text)
    except Exception:
        return None


@router.post("/mock-gd/feedback", response_model=MockGDFeedbackResponse)
def mock_gd_feedback(body: MockGDFeedbackRequest, current_user: User = Depends(get_current_user)):
    contributions, words, share = _gd_stats(body.messages)
    if contributions == 0:
        return _gd_fallback_feedback(body)

    minutes = round((body.elapsed_seconds or 0) / 60, 1)
    if body.candidate_name:
        others_line = (
            f"The Candidate's name is {body.candidate_name}; other speakers addressing "
            f'"{body.candidate_name}" are talking to the Candidate. Every other named speaker '
            "(the AI students Aisha, Rohan, Kabir and any other human) is a fellow "
            "participant - do not assess them."
        )
    else:
        others_line = "The other speakers (Aisha, Rohan, Kabir) are fellow participants - do not assess them."
    prompt = f"""
    You are an experienced placement-panel assessor who has evaluated hundreds of MBA
    Group Discussions. Assess ONLY the participant labelled "Candidate" in this GD.
    {others_line}

    Topic: "{body.topic}"
    Planned duration: {body.duration_minutes} minutes; actually ran about {minutes} minutes.
    Candidate stats: {contributions} contributions, ~{words} words, {share}% of all words spoken.

    Transcript:
    {_gd_transcript(body.messages)}

    Assess like a real panel: reward relevant content, examples, initiating, building on
    others, bringing the group back on track and summarising; penalise going off-topic,
    repetition, aggression, very low participation or dominating. Be honest but
    encouraging, and quote or paraphrase the Candidate's actual words as evidence.
    Write all feedback text in the second person, addressed to the Candidate ("You
    proposed...", "Try to..."), never "the candidate".
    Use the full 0-10 range realistically (5 = average campus performance).

    Return ONLY JSON with exactly these keys:
    {{
      "overall_rating": number 0-10 (one decimal),
      "verdict": one of "Strong - likely shortlisted", "Good", "Average", "Needs practice",
      "summary": 2-3 sentence overall assessment,
      "scores": [{", ".join(f'{{"name": "{n}", "score": 0-10 integer, "comment": one sentence}}' for n in GD_PARAMETERS)}],
      "strengths": 2-4 specific strings,
      "improvements": 2-4 specific, actionable strings,
      "best_point": the Candidate's strongest point, paraphrased (string),
      "model_conclusion": a 3-4 sentence model summary/conclusion the Candidate could have given
    }}
    """
    data = _call_gemini_json(prompt)
    if not data:
        return _gd_fallback_feedback(body)
    try:
        scores = [
            GDScore(name=str(s.get("name", "")), score=max(0, min(10, int(s.get("score", 0)))), comment=str(s.get("comment", "")))
            for s in data.get("scores", [])
        ] or _gd_fallback_feedback(body).scores
        return MockGDFeedbackResponse(
            overall_rating=max(0.0, min(10.0, float(data.get("overall_rating", 5)))),
            verdict=str(data.get("verdict", "Average")),
            summary=str(data.get("summary", "")),
            scores=scores,
            strengths=[str(x) for x in data.get("strengths", [])],
            improvements=[str(x) for x in data.get("improvements", [])],
            best_point=data.get("best_point") or None,
            model_conclusion=str(data.get("model_conclusion", "")),
            contributions=contributions,
            words_spoken=words,
            share_of_discussion=share,
        )
    except Exception:
        return _gd_fallback_feedback(body)


# --- English Practice: AI acts as a language partner ---

class EnglishPracticeRequest(BaseModel):
    messages: list[ChatMessage]
    topic: str
    time_up: bool | None = False

class EnglishPracticeResponse(BaseModel):
    reply: str

@router.post("/english-practice", response_model=EnglishPracticeResponse)
def english_practice(body: EnglishPracticeRequest, current_user: User = Depends(get_current_user)):
    candidate_turns = sum(1 for m in body.messages if m.role == "user")

    if not body.messages:
        prompt = f"""
        You are a friendly, encouraging English language partner helping a non-native speaker practice their conversational English.
        The topic for today's practice is: "{body.topic}".
        
        Start the conversation by greeting them warmly and asking an open-ended question about the topic to get them talking. Keep your sentences natural, relatively simple, and conversational.
        """
    else:
        wrap_up = body.time_up or candidate_turns >= 20
        if wrap_up:
            instruction = (
                'The user wants to end the practice session, or the time is up. '
                'Do NOT continue the conversation. Instead, reply with a header "English Practice Feedback" followed by a detailed review of their English: '
                '1. Grammar Corrections (point out specific mistakes and how to fix them). '
                '2. Vocabulary Suggestions (better words they could have used). '
                '3. Articulation & Fluency (overall assessment).'
            )
        else:
            instruction = (
                "Act as a natural conversational partner. Respond to the user's last message, and gently guide the conversation forward by asking a related question about the topic. "
                "Do NOT provide grammar corrections yet, unless they explicitly ask for it; just focus on having a natural flow. "
                "Keep your response concise (2-3 sentences max) so the user does most of the talking."
            )
        prompt = f"""
        You are a friendly English language practice partner. The topic is: "{body.topic}".

        Transcript so far:
        {_transcript(body.messages, ai_label="AI")}

        {instruction}
        """

    reply = _call_gemini(
        prompt,
        "Hello! Let's talk about our topic. (Note: AI service is currently unavailable or misconfigured - ask an admin to set GEMINI_API_KEY.)",
    )
    return EnglishPracticeResponse(reply=reply)
