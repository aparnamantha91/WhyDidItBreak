"""How often each problem is asked in interviews, so learners can focus within a level.

A problem's score adds up, over every company that asks it, that company's frequency (0-100) in its
most recent time window, weighted so recent asks count more. Problems on well-known curated lists
(Blind 75, Grind 169, NeetCode 150, LeetCode Top Interview 150) get a boost per list. Within each level
the top 10% are "must" do and the next 20% are "often" asked.
"""
from __future__ import annotations

import json
import math
from collections import Counter
from pathlib import Path

from . import db

LISTS_FILE = Path(__file__).parent / "data" / "curated_lists.json"
LIST_NAMES = {"blind75": "Blind 75", "grind169": "Grind 169", "neetcode150": "NeetCode 150",
              "top150": "LeetCode Top Interview 150"}
# a company's most recent window decides how much its ask counts ("all" is a roll-up of the others)
WEIGHT = {"30d": 3.0, "3m": 2.0, "6m": 1.5, "older": 0.5}
RECENT = ("30d", "3m", "6m")
# per curated list: about what a problem asked by a few companies recently scores
LIST_BOOST = 400.0
MUST, OFTEN = 0.10, 0.20  # shares of each level
TOP_PATTERNS = 6


def load_lists(path: Path = LISTS_FILE) -> dict[str, list[str]]:
    try:
        raw = json.loads(path.read_text())
    except (OSError, ValueError):
        return {}
    return {k: v for k, v in raw.items() if k in LIST_NAMES}


def company_stats(freq_rows) -> dict[str, dict]:
    """(slug, company, window, frequency) rows -> {slug: {score, companies, recent}}."""
    best: dict[tuple[str, str], float] = {}
    recent: dict[str, set[str]] = {}
    companies: dict[str, set[str]] = {}
    for slug, company, window, freq in freq_rows:
        w = WEIGHT.get(window)
        if w is None:
            continue
        key = (slug, company)
        best[key] = max(best.get(key, 0.0), w * (freq or 0))
        companies.setdefault(slug, set()).add(company)
        if window in RECENT:
            recent.setdefault(slug, set()).add(company)
    out: dict[str, dict] = {}
    for (slug, _), v in best.items():
        out.setdefault(slug, {"score": 0.0, "companies": len(companies[slug]),
                              "recent": len(recent.get(slug, ()))})["score"] += v
    return out


def rank(rows: list[dict], stats: dict[str, dict], lists: dict[str, list[str]]) -> dict:
    """Adds rank / tier / lists / asked_by / asked_recently to each catalog row (in place) and
    returns {level: [{topic, count}]}: the patterns most common among a level's must + often problems."""
    on = {}
    for name, slugs in lists.items():
        for s in slugs:
            on.setdefault(s, []).append(name)
    by_level: dict[str, list[dict]] = {}
    for r in rows:
        slug = r.get("lc")
        st = stats.get(slug, {}) if slug else {}
        r["lists"] = on.get(slug, []) if slug else []
        r["asked_by"] = st.get("companies", 0)
        r["asked_recently"] = st.get("recent", 0)
        r["_score"] = st.get("score", 0.0) + LIST_BOOST * len(r["lists"])
        by_level.setdefault(r["level"], []).append(r)
    patterns = {}
    for level, group in by_level.items():
        group.sort(key=lambda r: (-r["_score"], r["title"]))
        n_must, n_often = math.ceil(len(group) * MUST), math.ceil(len(group) * OFTEN)
        for k, r in enumerate(group):
            r["rank"] = k + 1
            asked = r["_score"] > 0
            r["tier"] = ("must" if k < n_must else "often" if k < n_must + n_often else None) if asked else None
        counts = Counter(r["topic"] for r in group if r["tier"] and r.get("topic"))
        patterns[level] = [{"topic": t, "count": c} for t, c in counts.most_common(TOP_PATTERNS)]
    for r in rows:
        del r["_score"]
    return patterns


def annotate(rows: list[dict]) -> dict:
    """rank() against the synced company data and the curated lists."""
    with db.connect() as conn:
        freq = conn.execute("SELECT problem_id, company, window, frequency FROM bank_companies").fetchall()
    return rank(rows, company_stats(tuple(f) for f in freq), load_lists())
