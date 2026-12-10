#!/usr/bin/env bash
# Test data for insights.yaml (plan-shino.md S67), run by scripts/e2e-mobile.sh:
#   setup     makes E2E067 (four closed classes, interaction, one released graded quiz) and E2E068 (no data)
#             for student4
#   teardown  removes both courses
# setup runs before the flow logs in, so student4 must already exist in SmartClass.
set -euo pipefail
cd "$(dirname "$0")/../../../backend"
USER_EMAIL=student4@example.com
API="${E2E_API_URL:-http://127.0.0.1:8000}"
case "${1:-}" in
  setup)    python scripts/e2e_student_insights.py setup --student "$USER_EMAIL" --api "$API" ;;
  teardown) python scripts/e2e_student_insights.py teardown ;;
  *) echo "Usage: $0 setup|teardown"; exit 2 ;;
esac
