"""Recognition times for NFR-13: from the server receiving a face crop to the attendance record being written.

Off unless DEVICE_TIMING_LOG names a file. One CSV line per camera frame: time, session, crops, milliseconds and
whether the frame wrote an attendance record. No student, face or similarity is written.
"""
import csv
from datetime import datetime
from pathlib import Path

FIELDS = ["at", "session_id", "crops", "ms", "recorded"]


def write(path: str, at: datetime, session_id: int, crops: int, seconds: float, recorded: int) -> None:
    file = Path(path)
    new = not file.exists()
    with file.open("a", newline="", encoding="utf-8") as f:
        out = csv.writer(f)
        if new:
            out.writerow(FIELDS)
        out.writerow([at.isoformat(timespec="seconds"), session_id, crops, round(seconds * 1000, 1), recorded])
