from server import demand, problems


def _rows(n, level="Intermediate"):
    return [{"id": f"p{k}", "lc": f"p{k}", "title": f"P{k:02}", "level": level, "topic": "hashmap"} for k in range(n)]


def test_recent_asks_count_more():
    stats = demand.company_stats([
        ("old", "A", "older", 100), ("old", "B", "older", 100),  # 2 companies, long ago
        ("new", "A", "30d", 60),  # 1 company, this month
        ("new", "A", "older", 100),  # the same company's older ask doesn't add up again
        ("x", "A", "all", 100),  # the roll-up window is ignored
    ])
    assert stats["new"]["score"] > stats["old"]["score"]
    assert stats["new"] == {"score": 180.0, "companies": 1, "recent": 1}
    assert stats["old"]["recent"] == 0
    assert "x" not in stats


def test_tiers_split_each_level_and_lists_boost():
    rows = _rows(20) + _rows(10, "Beginner")
    for k, r in enumerate(rows[20:], 20):  # distinct ids for the second level
        r["id"] = r["lc"] = f"b{k}"
    stats = {r["lc"]: {"score": float(100 - k), "companies": 1, "recent": 1} for k, r in enumerate(rows)}
    lists = {"blind75": ["p19"]}  # the least asked Intermediate problem, but on a curated list
    patterns = demand.rank(rows, stats, lists)
    mid = sorted((r for r in rows if r["level"] == "Intermediate"), key=lambda r: r["rank"])
    assert mid[0]["id"] == "p19" and mid[0]["lists"] == ["blind75"]
    assert [r["tier"] for r in mid].count("must") == 2  # 10% of 20
    assert [r["tier"] for r in mid].count("often") == 4  # 20% of 20
    beg = [r for r in rows if r["level"] == "Beginner"]
    assert sorted(r["rank"] for r in beg) == list(range(1, 11))  # ranked within its own level
    assert patterns["Intermediate"] == [{"topic": "hashmap", "count": 6}]


def test_never_asked_problems_get_no_tier():
    rows = _rows(3)
    demand.rank(rows, {}, {})
    assert all(r["tier"] is None and r["asked_by"] == 0 for r in rows)


def test_builtin_problems_rank_through_their_leetcode_slug():
    rows = [r for r in problems.catalog() if r["builtin"] and r["lc"]][:1]
    stats = {rows[0]["lc"]: {"score": 500.0, "companies": 9, "recent": 3}}
    demand.rank(rows, stats, demand.load_lists())
    assert rows[0]["tier"] == "must" and rows[0]["asked_by"] == 9


def test_curated_lists_file():
    lists = demand.load_lists()
    assert {k: len(v) for k, v in lists.items()} == {"blind75": 75, "grind169": 169, "neetcode150": 150,
                                                     "top150": 150}
    assert all(len(v) == len(set(v)) for v in lists.values())
