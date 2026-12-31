














from tests.cases.support.quiz_crud import URL

from tests.cases.support.quiz_crud import call

from tests.cases.support.quiz_questions import ids


def about(*numbers, **over) -> dict:
    return {"questions": list(numbers), "topics": [], "sections": [], "only_material": None, **over}


def changes(*items) -> dict:
    return {"changes": list(items)}


def replace(number, question) -> dict:
    return {"action": "replace", "number": number, "question": question}


def drop(number) -> dict:
    return {"action": "remove", "number": number}


def new(question) -> dict:
    return {"action": "add", "question": question}


async def regenerate(c, quiz, number, expect=200, **body):
    url = f"{URL}/{quiz['id']}/questions/{ids(quiz)[number - 1]}/regenerate"
    return await call(c, "POST", url, expect, json=body)


async def refine_(c, quiz, expect=200, prompt="Make question 1 harder", **body):
    return await call(c, "POST", f"{URL}/{quiz['id']}/refine", expect, json={"prompt": prompt, **body})


async def undo(c, quiz, expect=200):
    return await call(c, "POST", f"{URL}/{quiz['id']}/ai-undo", expect)
