import random

from scripts.demo_quiz_questions import QUESTION_BANK, questions_for


def test_question_bank_covers_every_topic_used_by_demo_quizzes():
    seeded_topics = {
        "Black-box testing",
        "White-box testing",
        "Test levels",
        "Static testing",
        "Test management",
        "Architectural styles",
        "Design patterns",
        "Quality attributes",
        "UML modelling",
        "Sorting",
        "Graph algorithms",
        "Dynamic programming",
        "Greedy algorithms",
        "Complexity analysis",
        "Requirements engineering",
        "Software testing",
        "Agile methods",
        "Project management",
    }

    assert seeded_topics <= QUESTION_BANK.keys()


def test_questions_for_returns_distinct_mcqs_with_the_correct_answer_index():
    for topic, bank in QUESTION_BANK.items():
        generated = questions_for([topic], len(bank), random.Random(7))
        correct_by_text = {spec[0]: spec[1] for spec in bank}

        assert len({text for _, text, _, _, _ in generated}) == len(bank)
        for _, text, options, answer, explanation in generated:
            assert text.strip()
            assert len(options) == 4
            assert len(set(options)) == 4
            assert 0 <= answer < len(options)
            assert explanation.strip()
            assert options[answer] == correct_by_text[text]


def test_single_topic_seeded_quizzes_have_eight_distinct_questions():
    single_topic_quiz_topics = {
        "Static testing",
        "UML modelling",
        "Greedy algorithms",
        "Software testing",
    }

    for topic in single_topic_quiz_topics:
        generated = questions_for([topic], 8, random.Random(7))
        assert len({text for _, text, _, _, _ in generated}) == 8


def test_questions_for_fails_when_a_quiz_needs_more_unique_questions_than_the_bank():
    topic = "Architectural styles"

    try:
        questions_for([topic], len(QUESTION_BANK[topic]) + 1, random.Random(1))
    except ValueError as exc:
        assert "Not enough distinct" in str(exc)
    else:
        raise AssertionError("Expected an error instead of repeating demo questions.")
