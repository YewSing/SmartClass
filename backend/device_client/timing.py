"""How fast this device works (NFR-14: face detection at 5 frames per second or more on the Pi).

Only durations and counts are kept, in memory, and printed when a session's capture ends.
"""
import math


def p95(values: list[float]) -> float:
    """The 95th percentile (nearest rank)."""
    ordered = sorted(values)
    return ordered[math.ceil(0.95 * len(ordered)) - 1]


class Timing:
    def __init__(self) -> None:
        self.started: list[float] = []   # when each analysed frame was taken up, in seconds
        self.detect: list[float] = []    # face detection per frame, in seconds
        self.send: list[float] = []      # POST /device/faces round trip, in seconds

    def summary(self, fps_limit: float) -> list[str]:
        n = len(self.started)
        if n < 2 or self.started[-1] <= self.started[0]:
            return ["[timing] not enough frames to measure"]
        seconds = self.started[-1] - self.started[0]
        lines = [f"[timing] frames analysed: {n} in {seconds:.1f} s = {(n - 1) / seconds:.1f} fps "
                 f"(--fps limit {fps_limit:g}; NFR-14 needs 5)"]
        for label, values in (("face detection", self.detect), ("send + server reply", self.send)):
            if values:
                mean = sum(values) / len(values)
                lines.append(f"[timing] {label}: average {mean * 1000:.0f} ms, "
                             f"95th percentile {p95(values) * 1000:.0f} ms ({len(values)} times)")
        return lines
