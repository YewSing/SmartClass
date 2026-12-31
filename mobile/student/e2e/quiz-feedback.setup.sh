#!/usr/bin/env bash
# Test data for quiz-feedback.yaml, run by scripts/e2e-mobile.sh:
#   setup     makes course E2E051 for student4 with indexed notes and a released quiz the student got wrong
#   teardown  removes the course, its quiz and its notes
# setup runs before the flow logs in, so student4 must already exist in SmartClass.
set -euo pipefail
cd "$(dirname "$0")/../../../backend"
case "${1:-}" in
  setup) python scripts/e2e_quiz_feedback.py setup --student student4@example.com --api "${E2E_API_URL:-http://127.0.0.1:8000}" ;;
  teardown) python scripts/e2e_quiz_feedback.py teardown ;;
  *) echo "Usage: $0 setup|teardown"; exit 2 ;;
esac
