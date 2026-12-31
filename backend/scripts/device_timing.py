"""Summarise the recognition times the server logged (NFR-13: 2 s or less, 95th percentile).

    python scripts/device_timing.py timing.csv
"""
import csv
import math
import sys


def summarise(rows: list[dict]) -> list[str]:
    lines = []
    for label, times in (
        ("Frames that wrote an attendance record", [float(r["ms"]) for r in rows if int(r["recorded"])]),
        ("All frames with a face", [float(r["ms"]) for r in rows]),
    ):
        if not times:
            lines.append(f"{label}: none")
            continue
        times.sort()
        p95 = times[math.ceil(0.95 * len(times)) - 1]
        lines.append(f"{label}: {len(times)}, average {sum(times) / len(times):.0f} ms, "
                     f"95th percentile {p95:.0f} ms, slowest {times[-1]:.0f} ms "
                     f"({'meets' if p95 <= 2000 else 'misses'} NFR-13)")
    return lines


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    with open(sys.argv[1], newline="", encoding="utf-8") as f:
        print("\n".join(summarise(list(csv.DictReader(f)))))
