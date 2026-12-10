"""Live game quizzes (FR-610–FR-612) — S48.

Lecturers of the quiz's course run the game, students enrolled in it play (403 for everyone else). Every
request answers with the caller's own state of the game; the websocket pushes the same.
"""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, WebSocket, WebSocketDisconnect, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal, get_db, run_after_commit
from app.core.deps import require_role
from app.models.user import User
from app.routers.interaction import ws_user
from app.schemas.quiz import (
    AnswerIn,
    CourseLeaderboardOut,
    GameAutoIn,
    GameLeaderboardOut,
    GameLecturerOut,
    GameNumberIn,
    GameProfileIn,
    GameProfileOut,
    GameReviewOut,
    GameStudentOut,
)
from app.services.game import leaderboard, live, play, review

router = APIRouter(tags=["quizzes"])

_lecturer = require_role("lecturer")
_student = require_role("student")

LECTURER = "/lecturer/quizzes/{quiz_id}/game"
STUDENT = "/student/me/quizzes/{quiz_id}/game"


# ── the lecturer ─────────────────────────────────────────────────────────────

@router.post(LECTURER, response_model=GameLecturerOut)
async def start_game(quiz_id: int, response: Response, db: AsyncSession = Depends(get_db),
                     actor: User = Depends(_lecturer)):
    """Start the game (201) and notify the course's students, or go on with the running one (200). 409 when
    the quiz isn't open, or its game has been played."""
    out, new = await play.start(db, actor, quiz_id)
    response.status_code = status.HTTP_201_CREATED if new else status.HTTP_200_OK
    return out


@router.get(LECTURER, response_model=GameLecturerOut)
async def read_game(quiz_id: int, db: AsyncSession = Depends(get_db), actor: User = Depends(_lecturer)):
    """The game as it is now (404 when it hasn't started)."""
    return await play.lecturer_state(db, actor, quiz_id)


@router.post(LECTURER + "/release", response_model=GameLecturerOut)
async def release_question(quiz_id: int, body: GameNumberIn, db: AsyncSession = Depends(get_db),
                           actor: User = Depends(_lecturer)):
    """Ask the next question and start its countdown."""
    return await play.release(db, actor, quiz_id, body.number)


@router.post(LECTURER + "/reveal", response_model=GameLecturerOut)
async def reveal_question(quiz_id: int, body: GameNumberIn, db: AsyncSession = Depends(get_db),
                          actor: User = Depends(_lecturer)):
    """End the current question's time early. When the time runs out, it is revealed by itself."""
    return await play.reveal(db, actor, quiz_id, body.number)


@router.post(LECTURER + "/pause", response_model=GameLecturerOut)
async def pause_question(quiz_id: int, body: GameNumberIn, db: AsyncSession = Depends(get_db),
                         actor: User = Depends(_lecturer)):
    """Stop the countdown of the current question."""
    return await play.pause(db, actor, quiz_id, body.number)


@router.post(LECTURER + "/resume", response_model=GameLecturerOut)
async def resume_question(quiz_id: int, body: GameNumberIn, db: AsyncSession = Depends(get_db),
                          actor: User = Depends(_lecturer)):
    """Go on with the time that was left."""
    return await play.resume(db, actor, quiz_id, body.number)


@router.post(LECTURER + "/skip", response_model=GameLecturerOut)
async def skip_question(quiz_id: int, body: GameNumberIn, db: AsyncSession = Depends(get_db),
                        actor: User = Depends(_lecturer)):
    """Drop the current question: no reveal, no points."""
    return await play.skip(db, actor, quiz_id, body.number)


@router.post(LECTURER + "/auto", response_model=GameLecturerOut)
async def auto_advance(quiz_id: int, body: GameAutoIn, db: AsyncSession = Depends(get_db),
                       actor: User = Depends(_lecturer)):
    """Go on by itself a few seconds after each reveal (the next question, or the end after the last)."""
    return await play.set_auto(db, actor, quiz_id, body.on)


@router.get(LECTURER + "/review", response_model=GameReviewOut)
async def lecturer_review(quiz_id: int, db: AsyncSession = Depends(get_db), actor: User = Depends(_lecturer)):
    """Every question of the finished game with its answer and how the class answered (409 before the end)."""
    return await review.lecturer_review(db, actor, quiz_id)


@router.post(LECTURER + "/end", response_model=GameLecturerOut)
async def end_game(quiz_id: int, db: AsyncSession = Depends(get_db), actor: User = Depends(_lecturer)):
    """End the game and close the quiz. A question still running counts for nothing."""
    return await play.end(db, actor, quiz_id)


# ── the student ──────────────────────────────────────────────────────────────

@router.get(STUDENT + "/review", response_model=GameReviewOut)
async def student_review(quiz_id: int, db: AsyncSession = Depends(get_db), actor: User = Depends(_student)):
    """Every question of the finished game with the right answer and the student's own (409 before the end)."""
    return await review.student_review(db, actor, quiz_id)


@router.get(STUDENT, response_model=GameStudentOut)
async def my_game(quiz_id: int, db: AsyncSession = Depends(get_db), actor: User = Depends(_student)):
    """The game as it is now (404 when it hasn't started); no question before joining."""
    return await play.student_state(db, actor, quiz_id)


@router.post(STUDENT + "/join", response_model=GameStudentOut)
async def join_game(quiz_id: int, db: AsyncSession = Depends(get_db), actor: User = Depends(_student)):
    """Join, at the current question when it is already running. 409 once it is over."""
    return await play.join(db, actor, quiz_id)


@router.put(STUDENT + "/answers/{question_id}", response_model=GameStudentOut)
async def answer_question(quiz_id: int, question_id: int, body: AnswerIn, db: AsyncSession = Depends(get_db),
                          actor: User = Depends(_student)):
    """Answer the current question: once, while its time runs (409 otherwise)."""
    return await play.answer(db, actor, quiz_id, question_id, body)


# ── leaderboards (FR-613, FR-614) — S49 ──────────────────────────────────────

_Number = Query(None, ge=1, le=10_000, description="After this question (default: the last one that is over)")


@router.get(LECTURER + "/leaderboard", response_model=GameLeaderboardOut)
async def game_leaderboard(quiz_id: int, number: Optional[int] = _Number, db: AsyncSession = Depends(get_db),
                           actor: User = Depends(_lecturer)):
    """Top five after a question (404 for a graded quiz, and before the start)."""
    return await leaderboard.lecturer_game_board(db, actor, quiz_id, number)


@router.get(STUDENT + "/leaderboard", response_model=GameLeaderboardOut)
async def my_game_leaderboard(quiz_id: int, number: Optional[int] = _Number, db: AsyncSession = Depends(get_db),
                              actor: User = Depends(_student)):
    """Top five after a question and the student's own place (404 for a graded quiz, and before the start)."""
    return await leaderboard.student_game_board(db, actor, quiz_id, number)


@router.get("/lecturer/courses/{course_id}/game-leaderboard", response_model=CourseLeaderboardOut)
async def course_leaderboard(course_id: int, db: AsyncSession = Depends(get_db), actor: User = Depends(_lecturer)):
    """Points across the course's games, of the students enrolled now."""
    return await leaderboard.lecturer_course_board(db, actor, course_id)


@router.get("/student/me/courses/{course_id}/game-leaderboard", response_model=CourseLeaderboardOut)
async def my_course_leaderboard(course_id: int, db: AsyncSession = Depends(get_db),
                                actor: User = Depends(_student)):
    return await leaderboard.student_course_board(db, actor, course_id)


@router.get("/student/me/game-profile", response_model=GameProfileOut)
async def my_game_profile(db: AsyncSession = Depends(get_db), actor: User = Depends(_student)):
    """How the student is shown on leaderboards."""
    return await leaderboard.read_profile(db, actor)


@router.put("/student/me/game-profile", response_model=GameProfileOut)
async def set_my_game_profile(body: GameProfileIn, db: AsyncSession = Depends(get_db),
                              actor: User = Depends(_student)):
    """A nickname (null: the account name) and whether to be left off leaderboards."""
    return await leaderboard.set_profile(db, actor, body)


# ── live ─────────────────────────────────────────────────────────────────────

@router.websocket("/quizzes/{quiz_id}/game/ws")
async def game_ws(quiz_id: int, websocket: WebSocket, token: Optional[str] = Query(None)):
    """The game's state, live. `?token=<access JWT>` of a lecturer of the course or an enrolled student;
    anyone else, a bad token and a game that hasn't started: closed with 1008. See `services/game/live.py`.
    Client text is ignored; answers go through the REST endpoints."""
    await websocket.accept()
    game_id = student_id = None
    async with AsyncSessionLocal() as db:
        actor = await ws_user(db, token)
        if actor is not None:
            try:
                game_id, student_id = await play.viewer(db, actor, quiz_id)
                await db.commit()
                await run_after_commit(db)
            except HTTPException:
                pass
    if game_id is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return
    conn = live.Conn(websocket, student_id)
    live.add(game_id, conn)
    try:
        await live.send(game_id, only=conn)
        while True:            # the server drives every message
            await websocket.receive_text()
    except (WebSocketDisconnect, RuntimeError):     # RuntimeError: closed by us (a send that stalled)
        pass
    finally:
        live.remove(game_id, conn)
