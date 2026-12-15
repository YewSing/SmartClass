"""At-risk rules (FR-708) on one student's indicators — S61 (defaults only).

Pure: no DB. `evaluate(indicators)` returns the rules a student meets now, each with the numbers
behind it. Every rule skips an indicator that is "not enough data" (FR-706).

- (a) `attendance_rate`: attendance rate below `min_attendance` percent.
- (b) `consecutive_absences`: at least `consecutive_absences` absences in a row up to the latest session.
- (c) `declining_scores`: the last `declining_quizzes` complete graded scores each lower than the one before.
- (d) `participation_drop`: the average participation of the last `recent_sessions` counted sessions is
  lower than the average of the sessions before them by more than `participation_drop` (a share, 0-1);
  needs at least one earlier session with participation above 0.

Defaults come from the settings (`ANALYTICS_RISK_*`); a course's own thresholds and on/off choices (FR-709) are
loaded by `rule_settings.for_course` (S63). A rule that is off (`enabled`) is never evaluated.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from app.core.config import settings
from app.services.analytics.indicators import StudentIndicators

__all__ = ["RULES", "RuleSettings", "RuleHit", "evaluate"]

Rule = Literal["attendance_rate", "consecutive_absences", "declining_scores", "participation_drop"]
RULES: tuple[Rule, ...] = ("attendance_rate", "consecutive_absences", "declining_scores", "participation_drop")


@dataclass(frozen=True)
class RuleSettings:
    min_attendance: float
    consecutive_absences: int
    declining_quizzes: int
    participation_drop: float
    recent_sessions: int
    enabled: frozenset[Rule] = frozenset(RULES)      # rules that are on (FR-709)

    @classmethod
    def from_settings(cls) -> RuleSettings:
        return cls(min_attendance=settings.ANALYTICS_RISK_MIN_ATTENDANCE,
                   consecutive_absences=settings.ANALYTICS_RISK_CONSECUTIVE_ABSENCES,
                   declining_quizzes=settings.ANALYTICS_RISK_DECLINING_QUIZZES,
                   participation_drop=settings.ANALYTICS_RISK_PARTICIPATION_DROP,
                   recent_sessions=settings.ANALYTICS_RISK_RECENT_SESSIONS)


@dataclass(frozen=True)
class RuleHit:
    rule: Rule
    value: float                 # the student's figure
    threshold: float             # the rule's threshold it was checked against
    detail: str                  # plain-language evidence for the lecturer


def _avg(xs: list[int]) -> float:
    return sum(xs) / len(xs)


def evaluate(ind: StudentIndicators, rs: RuleSettings | None = None) -> tuple[RuleHit, ...]:
    rs = rs or RuleSettings.from_settings()
    hits: list[RuleHit] = []
    on = rs.enabled

    a = ind.attendance
    if "attendance_rate" in on and a.enough_data and a.rate is not None and a.rate < rs.min_attendance:
        hits.append(RuleHit("attendance_rate", a.rate, rs.min_attendance,
                            f"Attendance {a.rate:g}% over {a.counted_sessions} sessions "
                            f"(minimum {rs.min_attendance:g}%)"))
    if "consecutive_absences" in on and a.enough_data and a.consecutive_absences >= rs.consecutive_absences:
        hits.append(RuleHit("consecutive_absences", a.consecutive_absences, rs.consecutive_absences,
                            f"Absent from the last {a.consecutive_absences} sessions in a row"))

    g = ind.graded
    if "declining_scores" in on and g.enough_data and g.declining_run >= rs.declining_quizzes:
        done = [p.percent for p in g.scores if p.complete][-g.declining_run:]
        hits.append(RuleHit("declining_scores", g.declining_run, rs.declining_quizzes,
                            "Graded-quiz scores falling: " + " → ".join(f"{x:g}%" for x in done)))

    p = ind.participation
    series = [s.participation for s in p.by_session]
    if ("participation_drop" in on and p.enough_data and rs.recent_sessions > 0
            and len(series) > rs.recent_sessions):
        earlier, recent = series[:-rs.recent_sessions], series[-rs.recent_sessions:]
        before, now = _avg(earlier), _avg(recent)
        if before > 0:
            drop = 1 - now / before
            if drop > rs.participation_drop:
                hits.append(RuleHit("participation_drop", round(drop, 2), rs.participation_drop,
                                    f"Participation {now:.2f} per session in the last {len(recent)} sessions, "
                                    f"down from {before:.2f} before ({drop:.0%} drop)"))
    return tuple(hits)
