import asyncio
import mimetypes
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.routers import auth, admin_users, admin_students, admin_courses, admin_moodle, admin_devices, device, classes, sessions, attendance, attendance_flags, attendance_stats, audit, face_review, assistant, student_face, face_verification, class_schedule, notifications, push_tokens, notification_preferences, announcements, dashboard, interaction, quizzes, quiz_games, student_quizzes, analytics, open_link
from app.services.analytics.alerts import alert_loop as analytics_alert_loop
from app.services.attendance_flags import unmatched_face_cleanup_loop
from app.services.notifications.announcements import announcement_moodle_loop
from app.services.dashboard.moodle_snapshot import snapshot_live_loop, snapshot_refresh_loop
from app.services.notifications.reminders import reminders_loop
from app.services.interaction.sessions import interaction_sweep_loop
from app.services.notifications.retention import retention_loop as notification_retention_loop
from app.services.game.engine import game_sweep_loop
from app.services.quiz_grading import quiz_grading_loop
from app.services.quiz_release import quiz_release_loop
from app.services.quiz_timer import quiz_sweep_loop
from app.services.attendance_moodle_sync import attendance_moodle_sync_loop
from app.services.attendance_service import low_attendance_monitor
from app.services.kb.sync import kb_sync_loop
from app.services.moodle_sync import moodle_sync_loop
from app.services.session_schedule import session_scheduler_loop
from app.websocket import router as ws_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        from insightface.app import FaceAnalysis
        from app.core.config import settings
        fa = FaceAnalysis(name=settings.INSIGHTFACE_MODEL, providers=["CPUExecutionProvider"])
        fa.prepare(ctx_id=-1, det_size=(640, 640))
        app.state.face_app = fa
        print(f"InsightFace model '{settings.INSIGHTFACE_MODEL}' loaded.")
    except ImportError:
        app.state.face_app = None
        print("WARNING: insightface not installed — face endpoints will return 503.")

    try:
        from app.services.kb.embedder import warm_up
        await asyncio.to_thread(warm_up)
        print("Knowledge base embedding model loaded.")
    except Exception as exc:
        print(f"WARNING: embedding model not loaded ({exc}) - assistant search will load it on first use.")

    tasks = [asyncio.create_task(low_attendance_monitor()), asyncio.create_task(kb_sync_loop()),
             asyncio.create_task(moodle_sync_loop()), asyncio.create_task(session_scheduler_loop()),
             asyncio.create_task(attendance_moodle_sync_loop()), asyncio.create_task(unmatched_face_cleanup_loop()),
             asyncio.create_task(notification_retention_loop()),
             asyncio.create_task(announcement_moodle_loop()),
             asyncio.create_task(snapshot_refresh_loop()),
             asyncio.create_task(snapshot_live_loop()),
             asyncio.create_task(reminders_loop()),
             asyncio.create_task(interaction_sweep_loop()),
             asyncio.create_task(quiz_sweep_loop()),
             asyncio.create_task(game_sweep_loop()),
             asyncio.create_task(quiz_grading_loop()),
             asyncio.create_task(quiz_release_loop()),
             asyncio.create_task(analytics_alert_loop())]
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        for task in tasks:
            try:
                await task
            except asyncio.CancelledError:
                pass


app = FastAPI(title="SmartClass API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:5174",
        "http://localhost:5175",
        "http://localhost:8081",
        "http://localhost:8082",
        "http://localhost:8092",  # lecturer app on Expo web in the Playwright E2E
        "http://localhost:8093",  # ...second worktree's Playwright E2E (E2E_WEB_PORT)
        "http://localhost:19006",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(admin_users.router)
app.include_router(admin_students.router)
app.include_router(admin_courses.router)
app.include_router(admin_moodle.router)
app.include_router(admin_devices.router)
app.include_router(device.router)
app.include_router(classes.router)
app.include_router(class_schedule.router)
app.include_router(sessions.router)
app.include_router(attendance.router)
app.include_router(attendance_flags.router)
app.include_router(attendance_stats.router)
app.include_router(ws_router.router)
app.include_router(audit.router)
app.include_router(face_review.router)
app.include_router(assistant.router)
app.include_router(student_face.router)
app.include_router(face_verification.router)
app.include_router(notifications.router)
app.include_router(push_tokens.router)
app.include_router(notification_preferences.router)
app.include_router(announcements.router)
app.include_router(announcements.courses_router)
app.include_router(dashboard.router)
app.include_router(interaction.router)
app.include_router(quizzes.router)
app.include_router(quiz_games.router)
app.include_router(student_quizzes.router)
app.include_router(analytics.router)
app.include_router(open_link.router)

# pdf.js for the student app's in-app PDF viewer (FR-809). It's a public library with no course data.
mimetypes.add_type("text/javascript", ".js")   # Windows can map .js to text/plain, which blocks the worker
app.mount("/static/pdfjs", StaticFiles(directory=Path(__file__).parent / "static" / "pdfjs"), name="pdfjs")


@app.get("/health")
async def health():
    return {"status": "ok"}
