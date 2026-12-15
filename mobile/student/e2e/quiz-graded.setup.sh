#!/usr/bin/env bash
# Test data for quiz-graded.yaml (plan-shino.md S51), run by scripts/e2e-mobile.sh:
#   setup     makes course E2E051 for student4, publishes a 2-minute graded quiz and an upcoming one
#             through the lecturer API, and starts the actor (once the attempt is submitted it scores
#             the short answer, closes the quiz and releases marks and answers)
#   teardown  removes the course and its quizzes
# setup runs before the flow logs in, so student4 must already exist in SmartClass.
set -euo pipefail
cd "$(dirname "$0")/../../../backend"
USER_EMAIL=student4@example.com
API="${E2E_API_URL:-http://127.0.0.1:8000}"
case "${1:-}" in
  setup)
    python scripts/e2e_student_quiz.py setup --student "$USER_EMAIL" --api "$API"
    actor_log="$(python -c 'import tempfile;print(tempfile.gettempdir())')/smartclass-e2e-student-quiz-actor.log"
    nohup python scripts/e2e_student_quiz.py actor --api "$API" > "$actor_log" 2>&1 &
    echo "actor running in the background; log: $actor_log"
    ;;
  teardown) python scripts/e2e_student_quiz.py teardown ;;
  *) echo "Usage: $0 setup|teardown"; exit 2 ;;
esac
