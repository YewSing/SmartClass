"""Matching confusion topics that mean the same with the real LLM.

Run and record:  cd backend && python -m pytest -m live -q --record-llm tests/live/test_live_confusion_topics.py
"""
import pytest

from tests import confusion_topic_cases as cases

pytestmark = pytest.mark.live


async def test_other_words_for_one_topic_are_grouped(recorded_llm):
    recorded_llm.use("topics_same")
    cases.check_same(await cases.run(cases.SAME))


async def test_related_topics_stay_apart(recorded_llm):
    recorded_llm.use("topics_related")
    cases.check_related(await cases.run(cases.RELATED))


async def test_instructions_inside_a_topic_are_not_followed(recorded_llm):
    recorded_llm.use("topics_injection")
    cases.check_injected(await cases.run(cases.INJECTED))
