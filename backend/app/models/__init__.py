# Import all models here in dependency order so SQLAlchemy's mapper
# has all classes registered before any query or migration runs.
from app.models.user import User, Student, Lecturer  # noqa: F401
from app.models.class_ import Course, ClassOccurrence, Enrollment  # noqa: F401
from app.models.face import FaceEmbedding  # noqa: F401
from app.models.consent import FaceConsent  # noqa: F401
from app.models.face_enrolment import FaceEnrolment, FaceEnrolmentImage  # noqa: F401
from app.models.camera import Camera  # noqa: F401
from app.models.session import AttendanceSession  # noqa: F401
from app.models.attendance import AttendanceRecord  # noqa: F401
from app.models.attendance_flag import AttendanceFlag, UnmatchedFace  # noqa: F401
from app.models.audit import AuditLog  # noqa: F401
from app.models.face_review import FaceReviewEntry  # noqa: F401
from app.models.knowledge import KbMaterial, KbChunk  # noqa: F401
from app.models.ai_chat import ChatSession, ChatMessage  # noqa: F401
from app.models.notification import Notification  # noqa: F401
from app.models.push_token import PushToken  # noqa: F401
from app.models.notification_preference import NotificationPreference  # noqa: F401
from app.models.moodle_snapshot import MoodleSnapshot  # noqa: F401
from app.models.announcement import Announcement  # noqa: F401
from app.models.interaction import InteractionSession, Question, QuestionVote  # noqa: F401
from app.models.quiz import Game, GamePlayer, Quiz, QuizAnswer, QuizAttempt, QuizQuestion  # noqa: F401
from app.models.analytics import Alert, EvalState, RuleSetting  # noqa: F401
