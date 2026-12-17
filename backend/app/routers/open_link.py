"""The page an email link opens (FR-211).

Mail apps only make http(s) addresses clickable, so an email can't link into the phone app directly. This
page hands the link over to the app (`smartclass-student://` or `smartclass-lecturer://`). On a computer, a
lecturer's link goes on to the lecturer app in the browser when `LECTURER_WEB_URL` is set. The page shows
nothing of the notification, so it needs no sign-in; the app asks for one when needed.
"""
from html import escape
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Query, status
from fastapi.responses import HTMLResponse

from app.core.config import settings
from app.services.notifications.registry import UnsafeLink, check_link

router = APIRouter(tags=["notifications"])

_PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Open SmartClass</title>
<style>
body {{ font-family: system-ui, sans-serif; margin: 0; min-height: 100vh; display: grid; place-items: center;
  background: #f5f7fb; color: #1f2937 }}
main {{ text-align: center; padding: 24px; max-width: 340px }}
a {{ display: block; margin-top: 12px; padding: 14px 20px; border-radius: 10px; text-decoration: none;
  border: 1px solid #1B6EF3; color: #1B6EF3 }}
a.main {{ background: #1B6EF3; color: #fff }}
p {{ color: #4b5563; line-height: 1.5 }}
</style></head>
<body><main>
<h1>SmartClass</h1>
<p>This opens in the SmartClass {name} app on your phone. If nothing happens, tap the button.</p>
<a class="main" id="app" href="{app_url}">Open in SmartClass</a>
{web}
</main>
<script>
var phone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent), web = document.getElementById('web');
if (phone) location.href = document.getElementById('app').href;
else if (web) location.replace(web.href);
</script>
</body></html>"""


@router.get("/open/{app}", response_class=HTMLResponse)
async def open_link(app: Literal["student", "lecturer"], to: str = Query("/notifications")):
    """Open the app-relative path `to` in the student or lecturer app. 404 for anything else."""
    try:
        link = check_link(to)
    except UnsafeLink as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Link not found") from exc
    web = ""
    base = settings.LECTURER_WEB_URL.strip().rstrip("/")
    if app == "lecturer" and base:
        web = f'<a id="web" href="{escape(base)}/?link={quote(link, safe="/")}">Open in this browser</a>'
    return HTMLResponse(_PAGE.format(name=app, app_url=escape(f"smartclass-{app}:/{link}"), web=web),
                        headers={"Cache-Control": "no-store"})
