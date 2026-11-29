"""S49: game and course leaderboards, nicknames and opting out (FR-613, FR-614, FR-605)."""
import pytest
from sqlalchemy import delete

from app.core.database import AsyncSessionLocal
from app.models.class_ import Enrollment
from app.models.quiz import GamePlayer
from tests.shino_helpers import build_shino_class
from tests.test_quiz_attempts import SEC, quiz_ids, quiz_with
from tests.test_quiz_crud import call, count, create, graded
from tests.test_quiz_games import _fixed, choose, game_quiz, host, join, start  # noqa: F401 (_fixed: fixture)
from tests.test_quiz_publish import MINE, clock  # noqa: F401 (clock: fixture)

db = pytest.mark.db

PROFILE = "/student/me/game-profile"


@pytest.fixture
async def big_class():
    return await build_shino_class(n_students=7)


async def board(c, quiz, i=None, expect=200, number=None, **kw):
    """The game's leaderboard: the lecturer's, or student i's."""
    params = {"number": number} if number is not None else {}
    if i is None:
        return await call(c, "GET", f"/lecturer/quizzes/{quiz['id']}/game/leaderboard", expect, params=params, **kw)
    return await call(c, "GET", f"{MINE}/{quiz['id']}/game/leaderboard", expect, params=params,
                      uid=c.student_user_ids[i], role="student", **kw)


async def course_board(c, i=None, expect=200, course_id=None, **kw):
    course_id = course_id or c.course_id
    if i is None:
        return await call(c, "GET", f"/lecturer/courses/{course_id}/game-leaderboard", expect, **kw)
    return await call(c, "GET", f"/student/me/courses/{course_id}/game-leaderboard", expect,
                      uid=c.student_user_ids[i], role="student", **kw)


async def profile(c, i, body=None, expect=200, **kw):
    kw = {"uid": c.student_user_ids[i], "role": "student", **kw}
    if body is None:
        return await call(c, "GET", PROFILE, expect, **kw)
    return await call(c, "PUT", PROFILE, expect, json=body, **kw)


def name(i):
    return f"Shino Student {i + 1}"


def rows(out):
    return [(e["rank"], e["name"], e["points"]) for e in out["top"]]


async def asked(c, quiz, number, choices, clock, after=0):      # noqa: F811
    """Release question `number`, let the given students choose (option 2 is right) `after` seconds in, reveal."""
    question = (await quiz_ids(quiz["id"]))[number - 1]
    await host(c, quiz, "release", number)
    clock.now += after * SEC
    for i, option in choices.items():
        await choose(c, quiz, question, option, i)
    await host(c, quiz, "reveal", number)


async def a_game(c, players=4, **kw):
    quiz = await game_quiz(c, **kw)
    await start(c, quiz)
    for i in range(players):
        await join(c, quiz, i)
    return quiz


# ── a game's leaderboard ─────────────────────────────────────────────────────

@db
async def test_ranked_by_points_with_shared_ranks_and_own_place(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz = await a_game(c)
    question = (await quiz_ids(quiz["id"]))[0]
    await host(c, quiz, "release", 1)
    await choose(c, quiz, question, 2, 0)            # right, all the time left: 200
    clock.now += 10 * SEC
    await choose(c, quiz, question, 2, 1)            # right, half the time left: 150
    await choose(c, quiz, question, 0, 2)            # wrong; student 3 doesn't answer
    await host(c, quiz, "reveal", 1)
    out = await board(c, quiz)
    assert {k: v for k, v in out.items() if k not in ("top", "game_id")} == {
        "quiz_id": quiz["id"], "phase": "revealed", "number": 1, "question_count": 3, "final": False,
        "player_count": 4, "mine": None}
    assert out["top"] == [
        {"rank": 1, "name": name(0), "hidden": False, "points": 200, "gained": 200, "me": False},
        {"rank": 2, "name": name(1), "hidden": False, "points": 150, "gained": 150, "me": False},
        {"rank": 3, "name": name(2), "hidden": False, "points": 0, "gained": 0, "me": False},
        {"rank": 3, "name": name(3), "hidden": False, "points": 0, "gained": 0, "me": False}]
    mine = await board(c, quiz, 3)
    assert mine["top"][3]["me"] is True and mine["top"][0]["me"] is False
    assert mine["mine"] == {"rank": 3, "name": name(3), "hidden": False, "points": 0, "gained": 0, "me": True}


@db
async def test_after_each_question_and_for_an_earlier_one(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz = await a_game(c, players=2)
    await asked(c, quiz, 1, {0: 2, 1: 0}, clock)
    await asked(c, quiz, 2, {0: 0, 1: 2}, clock)
    await asked(c, quiz, 3, {1: 2}, clock, after=5)    # 100 + 75
    out = await board(c, quiz, 0)
    assert out["number"] == 3
    assert [(e["rank"], e["name"], e["points"], e["gained"]) for e in out["top"]] == [
        (1, name(1), 375, 175), (2, name(0), 200, 0)]
    assert out["mine"]["rank"] == 2
    one = await board(c, quiz, 0, number=1)
    assert [(e["name"], e["points"], e["gained"]) for e in one["top"]] == [(name(0), 200, 200), (name(1), 0, 0)]
    assert one["mine"]["rank"] == 1
    two = await board(c, quiz, number=2)
    assert rows(two) == [(1, name(0), 200), (1, name(1), 200)]


@db
async def test_a_running_question_counts_for_nothing_yet(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz = await a_game(c, players=2)
    await asked(c, quiz, 1, {0: 2}, clock)
    second = (await quiz_ids(quiz["id"]))[1]
    await host(c, quiz, "release", 2)
    await choose(c, quiz, second, 2, 1)
    out = await board(c, quiz, 1)
    assert (out["phase"], out["number"]) == ("question", 1)
    assert rows(out) == [(1, name(0), 200), (2, name(1), 0)]
    for number in (2, 3):
        assert "isn't over" in (await board(c, quiz, number=number, expect=422))["detail"]
    assert "no such question" in (await board(c, quiz, number=4, expect=422))["detail"]
    await host(c, quiz, "pause", 2)
    assert (await board(c, quiz))["number"] == 1
    await host(c, quiz, "skip", 2)
    skipped = await board(c, quiz)
    assert (skipped["number"], rows(skipped)) == (2, [(1, name(0), 200), (2, name(1), 0)])
    assert skipped["top"][0]["gained"] == 0


@db
async def test_a_question_whose_time_ran_out_is_counted(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz = await a_game(c, players=1)
    question = (await quiz_ids(quiz["id"]))[0]
    await host(c, quiz, "release", 1)
    await choose(c, quiz, question, 2, 0)
    clock.now += 21 * SEC                              # nobody revealed it: the board does
    out = await board(c, quiz, 0)
    assert (out["phase"], out["number"], out["mine"]["points"]) == ("revealed", 1, 200)


@db
async def test_the_lobby_and_the_end(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz = await a_game(c, players=2)
    lobby = await board(c, quiz)
    assert (lobby["phase"], lobby["number"], lobby["player_count"]) == ("lobby", None, 2)
    assert rows(lobby) == [(1, name(0), 0), (1, name(1), 0)]
    await asked(c, quiz, 1, {1: 2}, clock)
    second = (await quiz_ids(quiz["id"]))[1]
    await host(c, quiz, "release", 2)
    await choose(c, quiz, second, 2, 0)
    await host(c, quiz, "end")                         # question 2 was still running: it counts for nothing
    final = await board(c, quiz, 0)
    assert (final["phase"], final["final"], final["number"]) == ("ended", True, 1)
    assert rows(final) == [(1, name(1), 200), (2, name(0), 0)]
    assert "isn't over" in (await board(c, quiz, number=2, expect=422))["detail"]


@db
async def test_ended_after_a_reveal_or_a_skip_counts_that_question(shino_class, clock):     # noqa: F811
    c = shino_class
    revealed = await a_game(c, players=1)
    await asked(c, revealed, 1, {0: 2}, clock)
    await host(c, revealed, "end")
    assert ((await board(c, revealed))["number"], (await board(c, revealed))["top"][0]["gained"]) == (1, 200)
    skipped = await a_game(c, players=1)
    await asked(c, skipped, 1, {0: 2}, clock)
    await host(c, skipped, "release", 2)
    await host(c, skipped, "skip", 2)
    await host(c, skipped, "end")
    out = await board(c, skipped, 0)
    assert (out["number"], out["mine"]["points"], out["mine"]["gained"]) == (2, 200, 0)
    paused = await a_game(c, players=1)
    await host(c, paused, "release", 1)
    await host(c, paused, "pause", 1)
    await host(c, paused, "end")
    assert (await board(c, paused))["number"] is None


@db
async def test_top_five_only_and_the_own_place_below(big_class, clock):     # noqa: F811
    c = big_class
    quiz = await a_game(c, players=7)
    question = (await quiz_ids(quiz["id"]))[0]
    await host(c, quiz, "release", 1)
    for i in range(7):                                 # earlier = more points: 0 first, 6 last
        await choose(c, quiz, question, 2, i)
        clock.now += 2 * SEC
    await host(c, quiz, "reveal", 1)
    out = await board(c, quiz, 6)
    assert [e["name"] for e in out["top"]] == [name(i) for i in range(5)]
    assert [e["rank"] for e in out["top"]] == [1, 2, 3, 4, 5]
    assert out["player_count"] == 7
    assert (out["mine"]["rank"], out["mine"]["name"], out["mine"]["points"]) == (7, name(6), 140)


@db
async def test_a_student_who_didnt_join_has_no_place(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz = await a_game(c, players=1)
    out = await board(c, quiz, 2)
    assert out["mine"] is None and out["player_count"] == 1


# ── nicknames and opting out ─────────────────────────────────────────────────

@db
async def test_nickname_and_opting_out(shino_class, clock):     # noqa: F811
    c = shino_class
    assert await profile(c, 0) == {"nickname": None, "hidden": False, "shown_as": name(0)}
    assert await profile(c, 0, {"nickname": "  Fast   Fox ", "hidden": False}) == {
        "nickname": "Fast Fox", "hidden": False, "shown_as": "Fast Fox"}
    assert await profile(c, 1, {"nickname": "Ghost", "hidden": True}) == {
        "nickname": "Ghost", "hidden": True, "shown_as": None}
    assert await profile(c, 1) == {"nickname": "Ghost", "hidden": True, "shown_as": None}
    quiz = await a_game(c, players=3)
    await asked(c, quiz, 1, {1: 2, 0: 2, 2: 0}, clock)
    for who in (None, 0, 2):                            # the lecturer's screen is on the projector too
        out = await board(c, quiz, who)
        assert [(e["rank"], e["name"], e["hidden"]) for e in out["top"]] == [
            (1, "Fast Fox", False), (1, None, True), (3, name(2), False)]
        assert "Ghost" not in str(out) and name(1) not in str(out)
    own = await board(c, quiz, 1)
    assert own["top"][1] == {"rank": 1, "name": "Ghost", "hidden": True, "points": 200, "gained": 200, "me": True}
    assert own["mine"] == own["top"][1]
    # changing it shows on past boards too; an empty nickname is the account name again
    assert (await profile(c, 0, {"nickname": "", "hidden": False}))["shown_as"] == name(0)
    await profile(c, 1, {"nickname": None, "hidden": False})
    assert [e["name"] for e in (await board(c, quiz))["top"]] == [name(0), name(1), name(2)]
    assert await count(GamePlayer) == 2


@pytest.mark.parametrize("body", [
    {"nickname": "x" * 25, "hidden": False},
    {"nickname": "bad​name", "hidden": False},
    {"nickname": "nul\x00", "hidden": False},
    {"nickname": "ok", "hidden": "yes"},
    {"nickname": "ok"},
    {"nickname": "ok", "hidden": False, "name": "x"},
])
@db
async def test_nicknames_are_checked(shino_class, body):
    await profile(shino_class, 0, body, expect=422)
    assert await count(GamePlayer) == 0


@db
async def test_the_longest_nickname(shino_class):
    out = await profile(shino_class, 0, {"nickname": "é" * 24, "hidden": False})
    assert out["nickname"] == "é" * 24


@db
async def test_only_students_have_a_profile(shino_class):
    c = shino_class
    await call(c, "GET", PROFILE, 403)
    await call(c, "PUT", PROFILE, 403, json={"nickname": "Lec", "hidden": False})


# ── no leaderboard for graded quizzes; access ────────────────────────────────

@db
async def test_graded_quizzes_have_no_leaderboard(shino_class):
    c = shino_class
    draft = await create(c, graded(c))
    assert "no leaderboard" in (await board(c, draft, expect=404))["detail"]
    marks = await quiz_with(c)
    assert "no leaderboard" in (await board(c, marks, expect=404))["detail"]
    assert "no leaderboard" in (await board(c, marks, 0, expect=404))["detail"]


@db
async def test_not_before_the_start(shino_class):
    c = shino_class
    quiz = await game_quiz(c)
    assert "hasn't started" in (await board(c, quiz, expect=404))["detail"]
    assert "hasn't started" in (await board(c, quiz, 0, expect=404))["detail"]


@db
async def test_access(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz = await a_game(c, players=1)
    for who in ({"uid": c.other_lecturer_user_id}, {"uid": c.outsider_user_id, "role": "student"}):
        role = who.get("role", "lecturer")
        path = (f"/lecturer/quizzes/{quiz['id']}/game/leaderboard" if role == "lecturer"
                else f"{MINE}/{quiz['id']}/game/leaderboard")
        await call(c, "GET", path, 403, **who)
        course = (f"/lecturer/courses/{c.course_id}/game-leaderboard" if role == "lecturer"
                  else f"/student/me/courses/{c.course_id}/game-leaderboard")
        await call(c, "GET", course, 403, **who)
    # the wrong role, and unknown ids (no probing)
    await call(c, "GET", f"{MINE}/{quiz['id']}/game/leaderboard", 403)
    await call(c, "GET", f"/lecturer/quizzes/{quiz['id']}/game/leaderboard", 403,
               uid=c.student_user_ids[0], role="student")
    await board(c, {"id": 999999}, expect=403)
    await board(c, {"id": 999999}, 0, expect=403)
    await course_board(c, course_id=999999, expect=403)
    await course_board(c, 0, course_id=999999, expect=403)


# ── the course's leaderboard ─────────────────────────────────────────────────

@db
async def test_the_course_adds_up_its_games(shino_class, clock):     # noqa: F811
    c = shino_class
    empty = await course_board(c)
    assert empty == {"course_id": c.course_id, "course_code": "SH101", "game_count": 0, "player_count": 0,
                     "top": [], "mine": None}
    first = await a_game(c, players=3)
    await asked(c, first, 1, {0: 2, 1: 2, 2: 0}, clock, after=10)     # 150 each for 0 and 1
    await host(c, first, "end")
    second = await game_quiz(c, speed_bonus=False)
    await start(c, second)
    await join(c, second, 1)
    await join(c, second, 3)
    await asked(c, second, 1, {1: 2, 3: 2}, clock)                     # 100 each, no speed bonus
    await game_quiz(c)                                                 # never started: not counted
    out = await course_board(c, 1)
    assert (out["game_count"], out["player_count"]) == (2, 4)
    assert [(e["rank"], e["name"], e["points"], e["games"]) for e in out["top"]] == [
        (1, name(1), 250, 2), (2, name(0), 150, 1), (3, name(3), 100, 1), (4, name(2), 0, 1)]
    assert out["mine"] == {"rank": 1, "name": name(1), "hidden": False, "points": 250, "me": True, "games": 2}
    assert (await course_board(c))["mine"] is None
    assert (await course_board(c, 3))["mine"]["rank"] == 3


@db
async def test_the_course_board_is_of_the_course_and_its_students_now(shino_class, clock):     # noqa: F811
    c = shino_class
    quiz = await a_game(c, players=2)
    await asked(c, quiz, 1, {0: 2, 1: 2}, clock)
    async with AsyncSessionLocal() as s:                               # student 1 leaves the course
        await s.execute(delete(Enrollment).where(Enrollment.student_id == c.student_ids[0]))
        await s.commit()
    out = await course_board(c)
    assert [e["name"] for e in out["top"]] == [name(1)]
    await course_board(c, 0, expect=403)
    # the other course's lecturer sees an empty board of their own course
    other = await call(c, "GET", f"/lecturer/courses/{c.course_id + 1}/game-leaderboard", 200,   # SH202
                       uid=c.other_lecturer_user_id)
    assert (other["course_code"], other["top"]) == ("SH202", [])


@db
async def test_opting_out_hides_on_the_course_board_too(shino_class, clock):     # noqa: F811
    c = shino_class
    await profile(c, 0, {"nickname": "Fox", "hidden": True})
    quiz = await a_game(c, players=2)
    await asked(c, quiz, 1, {0: 2}, clock)
    out = await course_board(c, 1)
    assert [(e["rank"], e["name"], e["hidden"]) for e in out["top"]] == [(1, None, True), (2, name(1), False)]
    assert "Fox" not in str(out)
    assert (await course_board(c, 0))["mine"]["name"] == "Fox"
