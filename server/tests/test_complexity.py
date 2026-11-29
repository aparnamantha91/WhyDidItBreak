import pytest

from server import complexity, history, judge, problems

L = [[3, 1, 2, 5, 4]]  # one list argument


def big_o(code, params=("nums",), sample=L, kinds=None, fn="f"):
    r = complexity.analyze(code, fn, list(params), sample, kinds)
    return r["time"], r["space"]


@pytest.mark.parametrize("code, time, space", [
    ("def f(nums):\n    t = 0\n    for x in nums:\n        t += x\n    return t\n", "O(n)", "O(1)"),
    ("def f(nums):\n    c = 0\n    for i in range(len(nums)):\n        for j in range(i + 1, len(nums)):\n"
     "            c += nums[i] < nums[j]\n    return c\n", "O(n²)", "O(1)"),
    ("def f(nums):\n    out = []\n    for x in nums:\n        if x not in out:\n            out.append(x)\n    return out\n",
     "O(n²)", "O(1)"),  # the returned list isn't extra space
    ("def f(nums):\n    seen = set()\n    for x in nums:\n        if x in seen:\n            return True\n"
     "        seen.add(x)\n    return False\n", "O(n)", "O(n)"),
    ("def f(nums):\n    s = sorted(nums)\n    return s[0]\n", "O(n log n)", "O(n)"),
    ("def f(nums, target):\n    lo, hi = 0, len(nums) - 1\n    while lo <= hi:\n        mid = (lo + hi) // 2\n"
     "        if nums[mid] < target:\n            lo = mid + 1\n        else:\n            hi = mid - 1\n    return lo\n",
     "O(log n)", "O(1)"),
    ("def f(nums):\n    l, r = 0, len(nums) - 1\n    while l < r:\n        nums[l], nums[r] = nums[r], nums[l]\n"
     "        l += 1\n        r -= 1\n    return nums\n", "O(n)", "O(1)"),
    ("def f(nums):\n    best = left = 0\n    seen = set()\n    for right in range(len(nums)):\n"
     "        while nums[right] in seen:\n            seen.discard(nums[left])\n            left += 1\n"
     "        seen.add(nums[right])\n        best = max(best, right - left + 1)\n    return best\n", "O(n)", "O(n)"),
])
def test_patterns(code, time, space):
    params = ("nums", "target") if "target" in code.split("\n")[0] else ("nums",)
    sample = [L[0], 3] if len(params) == 2 else L
    assert big_o(code, params, sample) == (time, space)


def test_recursion_kinds():
    fib = "def f(n):\n    if n < 2:\n        return n\n    return f(n - 1) + f(n - 2)\n"
    assert big_o(fib, ("n",), [10])[0] == "O(2ⁿ)"
    memo = "from functools import cache\n@cache\ndef f(n):\n    if n < 2:\n        return n\n    return f(n - 1) + f(n - 2)\n"
    assert big_o(memo, ("n",), [10]) == ("O(n)", "O(n)")
    depth = "def f(root):\n    if not root:\n        return 0\n    return 1 + max(f(root.left), f(root.right))\n"
    assert big_o(depth, ("root",), [[1, 2, 3]], {"root": "tree"}) == ("O(n)", "O(n)")


def test_grid_traversal_visits_each_cell_once():
    code = ("def f(grid):\n    def dfs(r, c):\n        if r < 0 or c < 0 or r >= len(grid) or c >= len(grid[0]) or grid[r][c] != 1:\n"
            "            return\n        grid[r][c] = 0\n        dfs(r + 1, c)\n        dfs(r - 1, c)\n        dfs(r, c + 1)\n"
            "        dfs(r, c - 1)\n    count = 0\n    for r in range(len(grid)):\n        for c in range(len(grid[0])):\n"
            "            if grid[r][c] == 1:\n                dfs(r, c)\n                count += 1\n    return count\n")
    t, s = big_o(code, ("grid",), [[[1, 0], [0, 1]]])
    assert t == "O(m·n)" and s == "O(m·n)"


def test_two_inputs_keep_their_own_sizes():
    p = problems.by_id("coin-change")
    r = complexity.analyze(p["solution"], p["fn"], p["params"], p["tests"][0], p.get("kinds"))
    assert r["time"] == "O(n·amount)" and r["legend"] == {"n": "len(coins)", "amount": "the value of amount"}


USER_DEDUPE = ("def dedupe_sorted(nums):\n    seen =set()\n    tbdel = []\n    for n in range(len(nums)):\n"
               "        if nums[n] in seen:\n            tbdel.append(n)\n        seen.add(nums[n])\n"
               "    for x in range(len(tbdel)-1, -1, -1):\n        del nums[tbdel[x]]\n\n    return nums\n")


def test_report_nudges_toward_the_faster_approach():
    p = problems.by_id("remove-duplicates-from-sorted-array")
    r = complexity.report(USER_DEDUPE, p)
    assert (r["time"], r["space"]) == ("O(n²)", "O(n)")
    assert any(x["line"] == 9 and "del" in x["text"] for x in r["reasons"])
    assert r["best"] == {"time": "O(n)", "space": "O(1)"} and not r["optimal"]
    assert r["advice"]["kind"] == "time" and r["advice"]["technique"] == "two pointers"
    assert "def " not in r["advice"]["tip"]  # a nudge, never code
    best = complexity.report(p["solution"], p)
    assert best["optimal"] and best["advice"] is None


def test_every_reference_solution_is_analysed():
    unsure = 0
    rows = [r for r in problems.catalog() if r["builtin"]]
    for row in rows:
        p = problems.by_id(row["id"])
        r = complexity.analyze(p["solution"], p["fn"], p["params"], p["tests"][0], p.get("kinds"))
        assert r and r["time"].startswith("O(")
        unsure += not r["confident"]
    assert unsure <= len(rows) // 4


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("WDIB_DATA_DIR", str(tmp_path))
    return tmp_path


def _submit(code, pid="two-sum"):
    p = problems.by_id(pid)
    res = judge.submit(code, p)
    info = history.describe_submit(res)
    cx = complexity.report(code, p) if info["status"] == "pass" else None
    return history.record_run(pid, "submit", code, info, complexity=cx)


BRUTE_TWO_SUM = ("def two_sum(nums, target):\n    for i in range(len(nums)):\n        for j in range(i + 1, len(nums)):\n"
                 "            if nums[i] + nums[j] == target:\n                return [i, j]\n    return []\n")


def test_each_accepted_submit_keeps_its_complexity(data_dir):
    p = problems.by_id("two-sum")  # a curriculum problem (the bank isn't loaded in a fresh test database)
    _submit("def two_sum(nums, target):\n    return [0, 0]\n")  # wrong: not accepted
    _submit(BRUTE_TWO_SUM)
    _submit(p["solution"])
    h = history.accepted_history(p["id"])
    assert [(e["time"], e["space"]) for e in h] == [("O(n²)", "O(1)"), ("O(n)", "O(n)")]
    assert h[1]["optimal"] is True and history.draft_info(p["id"])["history"] == h


def test_backfill_fills_old_accepted_submits(data_dir):
    p = problems.by_id("two-sum")
    info = history.describe_submit(judge.submit(p["solution"], p))
    history.record_run(p["id"], "submit", p["solution"], info)  # saved before complexity existed
    assert history.accepted_history(p["id"])[0]["time"] is None
    assert history.backfill_complexity() == 1
    assert history.accepted_history(p["id"])[0]["time"] == "O(n)"


def test_fixed_width_format_is_constant():
    code = ("def f(n):\n    bits = format(n, '032b')\n    out = 0\n    for i, b in enumerate(reversed(bits)):\n"
            "        if b == '1':\n            out += 2 ** i\n    return out\n")
    assert big_o(code, ("n",), [5]) == ("O(1)", "O(1)")


def test_reverse_bits_via_a_reversed_fixed_width_string():
    code = ("def reverse_bits(n):\n    newnum = 0\n    nbit = format(n, '032b')\n    rbit = nbit[::-1]\n\n"
            "    for i, x in enumerate(reversed(rbit)):\n        if x == \"1\":\n            newnum = newnum + 2**i\n\n"
            "    return newnum\n")
    assert big_o(code, ("n",), [5], fn="reverse_bits") == ("O(1)", "O(1)")
