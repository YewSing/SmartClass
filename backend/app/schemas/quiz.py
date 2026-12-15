"""Quiz settings and questions (FR-603–FR-606) — S40; draft review (FR-604) — S42; short-answer
scores (FR-616, FR-617) — S45; results (FR-618, FR-619) — S46."""
import unicodedata
from datetime import datetime
from typing import Annotated, Literal, Optional

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StrictBool, StrictInt, model_validator

from app.core.timezone import MYT
from app.models.quiz import (
    ANSWER_TEXT_MAX_CHARS,
    EXPLANATION_MAX_CHARS,
    FEEDBACK_MAX_CHARS,
    MAX_OPTIONS,
    MIN_OPTIONS,
    NICKNAME_MAX_CHARS,
    OPTION_MAX_CHARS,
    QUESTION_TEXT_MAX_CHARS,
    SOURCE_FILE_MAX_CHARS,
    SUGGESTED_ANSWER_MAX_CHARS,
    TIMER_LIMITS,
    TITLE_MAX_CHARS,
    TOPIC_MAX_CHARS,
)

QuizType = Literal["game", "graded"]
QuizStatus = Literal["draft", "published", "closed"]
TimerMode = Literal["question", "quiz"]
Release = Literal["manual", "on_close"]
SourceType = Literal["page", "slide", "section"]

_MAX_ID = 2**31 - 1


def _no_nul(v: str) -> str:
    if "\x00" in v:     # Postgres text can't hold it
        raise ValueError("Text contains an invalid character")
    return v.strip()


def _required(v: str) -> str:
    v = _no_nul(v)
    if not v:
        raise ValueError("Text can't be empty")
    return v


def _optional(v: Optional[str]) -> Optional[str]:
    return (_no_nul(v) or None) if v is not None else None


def _myt(v: Optional[datetime]) -> Optional[datetime]:
    """Times are stored as naive Malaysia time; one sent with an offset is converted."""
    if v is None or v.tzinfo is None:
        return v
    try:
        return v.astimezone(MYT).replace(tzinfo=None)
    except OverflowError:
        raise ValueError("Time is out of range") from None


Title = Annotated[str, Field(min_length=1, max_length=TITLE_MAX_CHARS), AfterValidator(_required)]
Moment = Annotated[Optional[datetime], AfterValidator(_myt)]
# the limit for the quiz's own timer mode is checked by the service (the mode may be stored)
Seconds = Annotated[int, Field(ge=min(lo for lo, _ in TIMER_LIMITS.values()),
                               le=max(hi for _, hi in TIMER_LIMITS.values()))]


class QuizCreate(BaseModel):
    """Unset settings get their defaults. A game quiz always ends up with a per-question timer."""
    model_config = ConfigDict(extra="forbid")
    course_id: int = Field(ge=1, le=_MAX_ID)
    title: Title
    type: QuizType
    timer_mode: TimerMode = None
    timer_seconds: Seconds = None
    opens_at: Moment = None
    closes_at: Moment = None
    shuffle: bool = None
    release: Release = None
    release_marks: bool = None
    release_answers: bool = None
    speed_bonus: bool = None


class QuizUpdate(BaseModel):
    """Only the given fields change. `null` clears `opens_at`/`closes_at` and is refused elsewhere
    (the None defaults only mean "not given")."""
    model_config = ConfigDict(extra="forbid")
    title: Title = None
    type: QuizType = None
    timer_mode: TimerMode = None
    timer_seconds: Seconds = None
    opens_at: Moment = None
    closes_at: Moment = None
    shuffle: bool = None
    release: Release = None
    release_marks: bool = None
    release_answers: bool = None
    speed_bonus: bool = None


class QuizCopyIn(BaseModel):
    """Copy a quiz into another course the lecturer teaches."""
    model_config = ConfigDict(extra="forbid")
    course_id: int = Field(ge=1, le=_MAX_ID)


DRAFT_PROMPT_MAX_CHARS = 2000
MAX_DRAFT_MATERIALS = 50
_MaterialId = Annotated[int, Field(ge=1, le=_MAX_ID)]


class QuizDraftIn(BaseModel):
    """FR-601: what the lecturer wants, in their own words. With `material_ids` the questions come
    from those materials only (Module 8's `material_id`s of the course)."""
    model_config = ConfigDict(extra="forbid")
    course_id: int = Field(ge=1, le=_MAX_ID)
    prompt: Annotated[str, Field(min_length=1, max_length=DRAFT_PROMPT_MAX_CHARS), AfterValidator(_required)]
    material_ids: Optional[Annotated[list[_MaterialId], Field(min_length=1, max_length=MAX_DRAFT_MATERIALS)]] = None


class AiScope(BaseModel):
    """What the AI may draft from, as the lecturer asked (FR-602): kept with the quiz, so that
    regenerating and refining (FR-604) follow it too."""
    only_material: bool = False
    material_ids: Optional[list[int]] = None        # None = every material of the course
    sections: list[str] = []                        # weeks or chapters named in the prompt


class QuestionIn(BaseModel):
    """A whole question, from the AI draft (S41) or the lecturer (S42). Approval is a separate
    step, never part of the content."""
    model_config = ConfigDict(extra="forbid")
    type: Literal["mcq", "short"]
    text: Annotated[str, Field(min_length=1, max_length=QUESTION_TEXT_MAX_CHARS), AfterValidator(_required)]
    options: Optional[list[Annotated[str, Field(max_length=OPTION_MAX_CHARS), AfterValidator(_required)]]] = None
    answer: Optional[StrictInt] = None                  # MCQ: index of the correct option
    suggested_answer: Annotated[Optional[str], Field(max_length=SUGGESTED_ANSWER_MAX_CHARS),
                                AfterValidator(_optional)] = None
    topic: Annotated[Optional[str], Field(max_length=TOPIC_MAX_CHARS), AfterValidator(_optional)] = None
    origin: Literal["from_material", "extended"] = "extended"
    source_file: Annotated[Optional[str], Field(max_length=SOURCE_FILE_MAX_CHARS),
                           AfterValidator(_optional)] = None
    source_type: Optional[SourceType] = None
    source_page: Optional[int] = Field(default=None, ge=1, le=_MAX_ID)
    explanation: Annotated[Optional[str], Field(max_length=EXPLANATION_MAX_CHARS),
                           AfterValidator(_optional)] = None

    @model_validator(mode="after")
    def _shape(self) -> "QuestionIn":
        if self.type == "mcq":
            if self.options is None or not MIN_OPTIONS <= len(self.options) <= MAX_OPTIONS:
                raise ValueError(f"A multiple-choice question needs {MIN_OPTIONS} to {MAX_OPTIONS} options")
            if len({o.casefold() for o in self.options}) != len(self.options):
                raise ValueError("Options must be different")
            if self.answer is None or not 0 <= self.answer < len(self.options):
                raise ValueError("The answer must be one of the options")
            if self.suggested_answer is not None:
                raise ValueError("A multiple-choice question has no suggested answer")
        else:
            if self.options is not None or self.answer is not None:
                raise ValueError("A short-answer question has no options")
            if self.suggested_answer is None:
                raise ValueError("A short-answer question needs a suggested answer")
        if self.origin == "from_material" and None in (self.source_file, self.source_type, self.source_page):
            raise ValueError("A question from the material must name its source file and page or slide")
        return self


_QuestionIds = Annotated[list[Annotated[int, Field(ge=1, le=_MAX_ID)]], Field(max_length=1000)]


class QuestionOrderIn(BaseModel):
    """Every question of the quiz, in the new order."""
    model_config = ConfigDict(extra="forbid")
    question_ids: _QuestionIds


class QuestionApprovalIn(BaseModel):
    """FR-604: the questions are named one by one, so one the lecturer hasn't seen is never approved."""
    model_config = ConfigDict(extra="forbid")
    question_ids: Annotated[_QuestionIds, Field(min_length=1)]
    approved: StrictBool


class QuestionRegenerateIn(BaseModel):
    """What the new question should be like, e.g. "easier"; without it, just a different one."""
    model_config = ConfigDict(extra="forbid")
    instruction: Annotated[Optional[str], Field(max_length=DRAFT_PROMPT_MAX_CHARS), AfterValidator(_optional)] = None


class QuizRefineIn(BaseModel):
    """What to change in the draft, e.g. "make question 3 harder". `material_ids`, when given, replaces the
    materials the AI may use from now on (an empty list: every material of the course)."""
    model_config = ConfigDict(extra="forbid")
    prompt: Annotated[str, Field(min_length=1, max_length=DRAFT_PROMPT_MAX_CHARS), AfterValidator(_required)]
    material_ids: Optional[Annotated[list[_MaterialId], Field(max_length=MAX_DRAFT_MATERIALS)]] = None


class QuestionOut(BaseModel):
    """Lecturer view: carries the answer, so it must never go to a student (NFR-41)."""
    model_config = ConfigDict(from_attributes=True)
    id: int
    position: int
    type: Literal["mcq", "short"]
    text: str
    options: Optional[list[str]]
    answer: Optional[int]
    suggested_answer: Optional[str]
    topic: Optional[str]
    origin: Literal["from_material", "extended"]
    source_file: Optional[str]
    source_type: Optional[SourceType]
    source_page: Optional[int]
    explanation: Optional[str]
    approved: bool


class QuizOut(BaseModel):
    id: int
    course_id: int
    course_code: str
    course_name: str
    title: str
    type: QuizType
    status: QuizStatus
    timer_mode: TimerMode
    timer_seconds: int
    opens_at: Optional[datetime]
    closes_at: Optional[datetime]
    shuffle: bool
    release: Release
    release_marks: bool
    release_answers: bool
    speed_bonus: bool
    question_count: int
    approved_count: int
    published_at: Optional[datetime]
    released_at: Optional[datetime]                 # results out since; null = not out
    created_at: datetime
    updated_at: datetime


class QuizDetailOut(QuizOut):
    questions: list[QuestionOut]


class QuizListOut(BaseModel):
    quizzes: list[QuizOut]


QuizCardState = Literal["upcoming", "open", "attempted", "closed"]


class QuizCardOut(BaseModel):
    """Student view of a published quiz (FR-607). Nothing of its questions may be added here: no
    texts, options, answers or marks (NFR-41)."""
    id: int
    course_id: int
    course_code: str
    course_name: str
    title: str
    type: QuizType
    state: QuizCardState
    timer_mode: TimerMode
    timer_seconds: int
    question_count: int                             # the published (approved) ones
    opens_at: Optional[datetime]
    closes_at: Optional[datetime]
    published_at: Optional[datetime]
    attempt_status: Optional[Literal["in_progress", "submitted"]]   # the student's own; null = none
    submitted_at: Optional[datetime]


class QuizCardListOut(BaseModel):
    quizzes: list[QuizCardOut]


# ── graded attempts (FR-607, FR-608) — S44 ───────────────────────────────────

class AnswerIn(BaseModel):
    """`option_index` (the option's own `index`) for a multiple-choice question, `text` for a short
    answer. Null or empty clears the answer."""
    model_config = ConfigDict(extra="forbid")
    option_index: Optional[StrictInt] = None
    text: Annotated[Optional[str], Field(max_length=ANSWER_TEXT_MAX_CHARS), AfterValidator(_optional)] = None


class NextQuestionIn(BaseModel):
    """The question the student is done with, so a repeated request never skips another one."""
    model_config = ConfigDict(extra="forbid")
    question_id: int = Field(ge=1, le=_MAX_ID)


class AttemptOptionOut(BaseModel):
    index: int                                      # send this back as `option_index`
    text: str


class AttemptQuestionOut(BaseModel):
    """Student view of a question in an attempt. Its answer, suggested answer, explanation, topic and
    source must never be added (NFR-41)."""
    id: int
    number: int                                     # 1-based, in this attempt's order
    type: Literal["mcq", "short"]
    text: str
    options: Optional[list[AttemptOptionOut]]       # in this attempt's order
    option_index: Optional[int]                     # the student's own saved answer
    answer_text: Optional[str]
    answered_at: Optional[datetime]


class AttemptOut(BaseModel):
    """The student's own attempt. `questions` holds what may be answered now: every question with a
    whole-quiz timer, only the current one with a timer per question, none once submitted."""
    quiz_id: int
    title: str
    course_code: str
    timer_mode: TimerMode
    timer_seconds: int
    status: Literal["in_progress", "submitted"]
    started_at: datetime
    ends_at: datetime                               # the attempt's final deadline
    submitted_at: Optional[datetime]
    auto_submitted: bool
    server_time: datetime
    remaining_seconds: float                        # of the attempt; 0 once submitted
    current_number: Optional[int]                   # per-question timer, in progress: which one is open
    question_ends_at: Optional[datetime]            # ...and its deadline
    question_remaining_seconds: Optional[float]
    question_count: int
    answered_count: int
    questions: list[AttemptQuestionOut]


# ── live games (FR-610–FR-612) — S48 ─────────────────────────────────────────

GamePhase = Literal["lobby", "question", "paused", "revealed", "skipped", "ended"]


class GameNumberIn(BaseModel):
    """The question meant (1-based), so a repeated request never hits the next one."""
    model_config = ConfigDict(extra="forbid")
    number: Annotated[int, Field(strict=True, ge=1, le=_MAX_ID)]


class GameAutoIn(BaseModel):
    """Turn going on by itself after each reveal on or off."""
    model_config = ConfigDict(extra="forbid")
    on: StrictBool


class GameReviewQuestionOut(BaseModel):
    """One question of a finished game, for the review (lecturer and players). The `my_*` fields are the
    student's own answer (null for the lecturer, or for a question they didn't answer)."""
    id: int
    number: int                                     # 1-based, in the game's order
    type: Literal["mcq", "short"]
    text: str
    options: Optional[list[AttemptOptionOut]]       # in the game's order
    correct_option_index: Optional[int]
    suggested_answer: Optional[str]
    explanation: Optional[str]
    played: bool                                    # false: the game ended before it was over
    option_counts: Optional[list[int]]              # mcq: how many chose each option, by option index
    answered_count: int
    correct_count: int
    incorrect_count: int
    my_option_index: Optional[int]
    my_answer_text: Optional[str]
    my_correct: Optional[bool]
    my_points: Optional[int]


class GameReviewOut(BaseModel):
    """Every question of a game, once it is over."""
    game_id: int
    quiz_id: int
    title: str
    course_code: str
    ended_at: datetime
    player_count: int
    my_points: Optional[int]                        # the student's total (null for the lecturer)
    questions: list[GameReviewQuestionOut]


class GameQuestionOut(BaseModel):
    """A question while it is played, for both roles (the lecturer's screen is on the projector). Its
    answer, suggested answer, explanation, topic and source must never be added (NFR-41): they are in
    `GameRevealOut`."""
    id: int
    number: int                                     # 1-based, in this game's order
    type: Literal["mcq", "short"]
    text: str
    options: Optional[list[AttemptOptionOut]]       # in this game's order


class GameRevealOut(BaseModel):
    """What everyone sees once a question is revealed (FR-611). No names, no texts of others."""
    correct_option_index: Optional[int]             # mcq
    suggested_answer: Optional[str]                 # short
    explanation: Optional[str]
    option_counts: Optional[list[int]]              # mcq: how many chose each option, by option index
    answered_count: int
    correct_count: int
    incorrect_count: int
    pending_count: int                              # short answers the AI hasn't graded yet


class GameOut(BaseModel):
    """The part of a game's state that everyone shares. `question` and `reveal` follow the phase; the one
    with the later `server_time` of two states is the newer."""
    game_id: int
    quiz_id: int
    title: str
    course_code: str
    phase: GamePhase
    timer_seconds: int
    speed_bonus: bool
    question_count: int
    current_number: Optional[int]                   # null in the lobby
    question_ends_at: Optional[datetime]            # counting down only
    remaining_seconds: Optional[float]              # counting down, or where it was paused
    server_time: datetime
    started_at: datetime
    ended_at: Optional[datetime]
    auto_advance: bool                              # goes on by itself after each reveal
    advance_at: Optional[datetime]                  # when it goes on (revealed or skipped, auto_advance on)
    advance_seconds: Optional[float]                # how long until then
    question: Optional[GameQuestionOut]             # question, paused, revealed
    reveal: Optional[GameRevealOut]                 # revealed


class GameLecturerOut(GameOut):
    role: Literal["lecturer"] = "lecturer"
    player_count: int
    answered_count: int                             # of the current question


class GameAnswerOut(BaseModel):
    """The student's own answer to the current question. The last three are null until it is revealed."""
    option_index: Optional[int]
    answer_text: Optional[str]
    pending: Optional[bool]                         # revealed, but the AI hasn't graded it yet
    correct: Optional[bool]
    points: Optional[int]


class GameStudentOut(GameOut):
    """Student view: nothing of other students, and no question before they joined."""
    role: Literal["student"] = "student"
    joined: bool
    points: int                                     # the student's own so far, revealed questions only
    answer: Optional[GameAnswerOut]


# ── leaderboards (FR-613) — S49 ──────────────────────────────────────

def _nickname(v: Optional[str]) -> Optional[str]:
    """Spaces collapsed; empty = none. No control or invisible characters (they'd fake an empty name)."""
    if v is None:
        return None
    if any(unicodedata.category(ch)[0] == "C" for ch in v):
        raise ValueError("The nickname contains an invalid character")
    v = " ".join(v.split())
    if len(v) > NICKNAME_MAX_CHARS:
        raise ValueError(f"A nickname has at most {NICKNAME_MAX_CHARS} characters")
    return v or None


class GameProfileIn(BaseModel):
    """Both fields are set every time (PUT)."""
    model_config = ConfigDict(extra="forbid")
    nickname: Annotated[Optional[str], Field(max_length=4 * NICKNAME_MAX_CHARS), AfterValidator(_nickname)]
    hidden: StrictBool


class GameProfileOut(BaseModel):
    nickname: Optional[str]
    hidden: bool
    shown_as: Optional[str]                         # what others see; null when hidden


class LeaderboardEntryOut(BaseModel):
    """One player. `name` is the nickname, else the account name; null (and `hidden`) for one who opted
    out, who still keeps their place in the ranking."""
    rank: int                                       # 1 = most points; ties share a rank (1, 2, 2, 4)
    name: Optional[str]
    hidden: bool
    points: int
    me: bool


class GameLeaderboardEntryOut(LeaderboardEntryOut):
    gained: int                                     # on question `number`


class GameLeaderboardOut(BaseModel):
    """A game's leaderboard after question `number` (null: nothing has been asked yet)."""
    game_id: int
    quiz_id: int
    phase: GamePhase
    number: Optional[int]
    question_count: int
    final: bool                                     # the game has ended
    player_count: int
    top: list[GameLeaderboardEntryOut]              # the first five
    mine: Optional[GameLeaderboardEntryOut]         # the student's own (their name even when hidden); null for a
                                                    # lecturer and a student who didn't join


class CourseLeaderboardEntryOut(LeaderboardEntryOut):
    games: int                                      # games of the course they joined


class CourseLeaderboardOut(BaseModel):
    """Points added up across the course's game quizzes, of the students enrolled now."""
    course_id: int
    course_code: str
    game_count: int                                 # games started in the course
    player_count: int
    top: list[CourseLeaderboardEntryOut]
    mine: Optional[CourseLeaderboardEntryOut]


# ── short-answer scores, for the lecturer (FR-616, FR-617) — S45 ─────────────

ShortAnswerState = Literal["pending", "flagged", "graded"]


class ScoreIn(BaseModel):
    """A short answer's new score, as a share of the question's mark, and why."""
    model_config = ConfigDict(extra="forbid")
    score: Annotated[float, Field(strict=True, ge=0, le=1, allow_inf_nan=False)]
    feedback: Annotated[str, Field(min_length=1, max_length=FEEDBACK_MAX_CHARS), AfterValidator(_required)]


class ShortAnswerOut(BaseModel):
    """Lecturer view of one student's short answer: never for a student (FR-618, NFR-41)."""
    id: int
    student_id: int
    student_name: str
    matric_no: str
    question_id: int
    question_text: str
    suggested_answer: str
    text: str
    state: ShortAnswerState
    score: Optional[float]                          # 0 to 1; null while pending
    correct: Optional[bool]
    graded_by: Optional[Literal["ai", "lecturer"]]
    graded_at: Optional[datetime]
    reason: Optional[str]                           # the AI's, kept when the lecturer changes the score
    confidence: Optional[float]
    feedback: Optional[str]                         # the lecturer's


class ShortAnswerListOut(BaseModel):
    """The counts are of the whole quiz, whatever `answers` was narrowed to."""
    pending_count: int
    flagged_count: int
    answers: list[ShortAnswerOut]


# ── results (FR-618, FR-619) — S46 ───────────────────────────────────────────

class QuizReleaseIn(BaseModel):
    """What students see from now on. Both false takes the results back."""
    model_config = ConfigDict(extra="forbid")
    marks: StrictBool
    answers: StrictBool


class QuizReleaseOut(BaseModel):
    release: Release
    marks_released: bool
    answers_released: bool
    released_at: Optional[datetime]
    can_release: bool                               # the quiz is closed


class MarksOut(BaseModel):
    score: float                                    # of the answers graded so far
    max_score: int                                  # one mark per question
    percent: float                                  # 0 to 100
    pending_count: int                              # answers still to be graded; 0 = the marks are complete


class QuestionSourceOut(BaseModel):
    """The course material a question draws on (FR-603), in the shape the app opens cited files with."""
    title: str
    location_type: Literal["page", "slide", "section"]
    open_page: int                                  # the page, slide or section number
    material_id: Optional[int]                      # null: the file can't be opened (removed or renamed since)
    file_url: Optional[str]                         # API path that streams the file; null with material_id


class StudentResultQuestionOut(BaseModel):
    """One question of a student's result, once the answers are released. `pending` to `feedback` are null
    unless the marks are released too: each of them gives the mark away."""
    id: int
    number: int                                     # 1-based; questions and options in the attempt's order
    type: Literal["mcq", "short"]
    text: str
    options: Optional[list[AttemptOptionOut]]
    option_index: Optional[int]                     # the student's own answer
    answer_text: Optional[str]
    correct_option_index: Optional[int]
    suggested_answer: Optional[str]
    explanation: Optional[str]
    pending: Optional[bool]
    score: Optional[float]                          # 0 to 1; null while pending
    correct: Optional[bool]
    reason: Optional[str]                           # the AI's
    feedback: Optional[str]                         # the lecturer's
    source: Optional[QuestionSourceOut] = None      # null: written by hand, or not from a material


class StudentResultOut(BaseModel):
    """The student's own result. `marks` and `questions` are null until that part is released (FR-618)."""
    quiz_id: int
    title: str
    course_code: str
    status: Literal["in_progress", "submitted"]
    submitted_at: Optional[datetime]
    auto_submitted: bool
    released_at: Optional[datetime]
    marks_released: bool
    answers_released: bool
    marks: Optional[MarksOut]
    questions: Optional[list[StudentResultQuestionOut]]


class LecturerAttemptQuestionOut(StudentResultQuestionOut):
    """One question of a student's attempt as the lecturer sees it: everything, always. For a
    short answer also its id (to change the score), state, who graded it and the AI's confidence."""
    answer_id: Optional[int]
    state: Optional[ShortAnswerState]               # short answers of a submitted attempt only
    graded_by: Optional[Literal["auto", "ai", "lecturer"]]
    confidence: Optional[float]


class LecturerAttemptOut(BaseModel):
    """One student's attempt with every question in the quiz's order. Scores only once submitted."""
    student_id: int
    student_name: str
    matric_no: str
    status: Literal["in_progress", "submitted"]
    started_at: datetime
    submitted_at: Optional[datetime]
    auto_submitted: bool
    marks: Optional[MarksOut]
    questions: list[LecturerAttemptQuestionOut]


class ScoreBandOut(BaseModel):
    """Submissions with `from_percent` <= percent < `to_percent` (the last band includes 100)."""
    from_percent: int
    to_percent: int
    count: int


class QuestionResultOut(BaseModel):
    """How the submitted attempts did on one question."""
    id: int
    number: int                                     # 1-based, in the quiz's order
    type: Literal["mcq", "short"]
    text: str
    topic: Optional[str]
    correct_count: int
    incorrect_count: int                            # answered, but wrong
    unanswered_count: int
    pending_count: int
    correct_rate: Optional[float]                   # 0 to 1, of all but the pending ones; null = none
    average_score: Optional[float]                  # 0 to 1, likewise
    option_counts: Optional[list[int]]              # multiple choice: how many chose each option


class SubmissionOut(BaseModel):
    """Lecturer view of one student's attempt, never for a student (FR-605)."""
    student_id: int
    student_name: str
    matric_no: str
    status: Literal["in_progress", "submitted"]
    started_at: datetime
    submitted_at: Optional[datetime]
    auto_submitted: bool
    marks: Optional[MarksOut]                       # null while in progress


class QuizResultsOut(QuizReleaseOut):
    """The average, highest, lowest and distribution are of the `graded_count` submissions without a
    pending answer (null or zero without any)."""
    quiz_id: int
    title: str
    status: QuizStatus
    question_count: int
    enrolled_count: int
    not_started_count: int
    in_progress_count: int
    submitted_count: int
    graded_count: int
    pending_answer_count: int
    average_score: Optional[float]
    average_percent: Optional[float]
    highest_score: Optional[float]
    lowest_score: Optional[float]
    distribution: list[ScoreBandOut]
    questions: list[QuestionResultOut]
    most_missed: list[int]                          # question ids, the lowest correct rate first
    submissions: list[SubmissionOut]                # by name
