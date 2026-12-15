#!/usr/bin/env bash
# Test data for quiz-game.yaml (plan-shino.md S52), run by scripts/e2e-mobile.sh:
#   setup     makes course E2E052 for student4, publishes the 3-question game quiz through the lecturer
#             API, and starts the actor (it starts the game, waits for student4 to join, releases each
#             question, waits for the answer, reveals it, and ends the game after the last one)
#   teardown  removes the course and its quizzes
# setup runs before the flow logs in, so student4 must already exist in SmartClass.
set -euo pipefail
cd "$(dirname "$0")/../../../backend"
USER_EMAIL=student4@example.com
API="${E2E_API_URL:-http://127.0.0.1:8000}"
case "${1:-}" in
  setup)
    python scripts/e2e_game.py setup-student --student "$USER_EMAIL" --api "$API"
    actor_log="$(python -c 'import tempfile;print(tempfile.gettempdir())')/smartclass-e2e-game-actor.log"
    nohup python scripts/e2e_game.py actor --api "$API" > "$actor_log" 2>&1 &
    echo "actor running in the background; log: $actor_log"
    ;;
  teardown) python scripts/e2e_game.py teardown-student ;;
  *) echo "Usage: $0 setup|teardown"; exit 2 ;;
esac
