"""Estimate the Big-O time and space of a solution by reading its structure (no running).

It looks at loops (and what they iterate over), costly operations inside them (`x in list`, `del a[i]`,
`.pop(0)`, slicing, sorting...), recursion (linear, halving, tree, memoised, exhaustive) and the
containers the code builds. It is an estimate: unusual code can fool it, and `confident` says so.

Sizes are symbols: one list/string input is `n`; a grid is `m·n`; more inputs get `m`, `k`; integer inputs
keep their own name (`amount`). `legend` says what each symbol means.
"""
from __future__ import annotations

import ast
from dataclasses import dataclass, field
from functools import lru_cache

SUP = str.maketrans("0123456789", "⁰¹²³⁴⁵⁶⁷⁸⁹")
GRID_NAMES = {"grid", "matrix", "board", "mat", "image", "maze", "heights", "room", "rooms", "land"}
HASH_CTORS = {"set", "dict", "defaultdict", "Counter", "OrderedDict", "frozenset"}
SEQ_CTORS = {"list", "tuple", "sorted", "reversed", "deque"}


# ---------------------------------------------------------------- cost algebra: a sum of monomials

@dataclass(frozen=True)
class Mono:
    exp: bool = False  # 2^n (or worse)
    pw: tuple = ()  # ((symbol, power), ...)
    lg: tuple = ()  # ((symbol, power of log), ...)

    def powers(self):
        return dict(self.pw)

    def logs(self):
        return dict(self.lg)

    def rank(self):
        return (self.exp, sum(dict(self.pw).values()), sum(dict(self.lg).values()))

    def ge(self, o: "Mono") -> bool:
        """self grows at least as fast as o."""
        if self.exp != o.exp:
            return self.exp
        p, q, lp, lq = self.powers(), o.powers(), self.logs(), o.logs()
        return all((p.get(s, 0), lp.get(s, 0)) >= (q.get(s, 0), lq.get(s, 0)) for s in set(p) | set(q) | set(lp) | set(lq))


def _mono(exp=False, pw=None, lg=None) -> Mono:
    return Mono(exp, tuple(sorted((s, k) for s, k in (pw or {}).items() if k)),
                tuple(sorted((s, k) for s, k in (lg or {}).items() if k)))


@dataclass(frozen=True)
class Cost:
    terms: tuple = (Mono(),)

    @staticmethod
    def one():
        return Cost()

    @staticmethod
    def sym(s: str):
        return Cost((_mono(pw={s: 1}),))

    @staticmethod
    def log(s: str):
        return Cost((_mono(lg={s: 1}),))

    @staticmethod
    def expo():
        return Cost((_mono(exp=True),))

    def __mul__(self, o: "Cost") -> "Cost":
        out = []
        for a in self.terms:
            for b in o.terms:
                pa, pb, la, lb = a.powers(), b.powers(), a.logs(), b.logs()
                out.append(_mono(a.exp or b.exp, {s: pa.get(s, 0) + pb.get(s, 0) for s in set(pa) | set(pb)},
                                 {s: la.get(s, 0) + lb.get(s, 0) for s in set(la) | set(lb)}))
        return Cost(_norm(out))

    def __or__(self, o: "Cost") -> "Cost":  # max (keeps incomparable terms: O(n + m))
        return Cost(_norm(list(self.terms) + list(o.terms)))

    def rank(self):
        return max(t.rank() for t in self.terms)

    def is_one(self):
        return self.terms == (Mono(),)

    def show(self, main: str = "n") -> str:
        parts = [_show(t, main) for t in sorted(self.terms, key=lambda t: t.rank(), reverse=True)]
        return "O(" + " + ".join(parts) + ")"


def _norm(ms):
    keep = []
    for m in ms:
        if any(k.ge(m) for k in keep):
            continue
        keep = [k for k in keep if not m.ge(k)] + [m]
    return tuple(keep) or (Mono(),)


def _order(s):
    return ({"m": 0, "n": 1, "k": 2}.get(s, 3), s)


def _show(t: Mono, main: str) -> str:
    if t.exp:
        return f"2^{main}".replace("^" + main, "ⁿ" if main == "n" else f"^{main}")
    p, lg = t.powers(), t.logs()
    out = []
    for s in sorted(p, key=_order):
        out.append(s + (str(p[s]).translate(SUP) if p[s] > 1 else ""))
    s = "·".join(out)
    for x in sorted(lg, key=_order):
        s += (" " if s else "") + "log" + (str(lg[x]).translate(SUP) if lg[x] > 1 else "") + " " + x
    return s or "1"


# ---------------------------------------------------------------- what a value is

@dataclass
class Val:
    kind: str = "scalar"  # scalar | int | seq | str | hash | deque | heap | node | grid
    size: Cost = field(default_factory=Cost.one)  # length (containers) or magnitude (int)
    elem: "Val | None" = None  # element of a sequence (e.g. a grid's row)
    local: bool = False  # built by this code (counts toward space)
    fixed: bool = False  # its size is a known constant (not "unknown")


@dataclass
class Note:
    line: int
    text: str
    total: Cost


class Ctx:
    def __init__(self, env, main, funcs):
        self.env: dict[str, Val] = env
        self.main = main
        self.funcs: dict[str, ast.FunctionDef] = funcs
        self.mult = Cost.one()  # iterations of the enclosing loops
        self.notes: list[Note] = []
        self.space = Cost.one()
        self.confident = True
        self.returned: set[str] = set()
        self.helper_cache: dict[str, tuple[Cost, Cost, Cost, bool]] = {}  # name -> (per call, once, space, amortised)
        self.current: str | None = None

    def temp(self, size: Cost):
        """A temporary copy (sorted(x), x[a:b], list(x), ...): extra space while it lives."""
        self.space = self.space | size

    def note(self, node, text, cost: Cost):
        if not cost.is_one():
            self.notes.append(Note(getattr(node, "lineno", 0), text, self.mult * cost))

    def grow(self, v: Val, extra: Cost):
        v.size = v.size | (self.mult * extra)


# ---------------------------------------------------------------- params

def _param_vals(params, sample, kinds):
    env: dict[str, Val] = {}
    legend: dict[str, str] = {}
    letters = iter(["n", "m", "k", "p", "q"])
    sized = []
    for i, name in enumerate(params):
        arg = sample[i] if i < len(sample) else None
        kind = (kinds or {}).get(name)
        if kind in ("linked", "tree", "nary") or isinstance(arg, (list, str)):
            sized.append((name, arg, kind))
    grid_first = [s for s in sized if _is_grid(*s)]
    taken = {name for i, name in enumerate(params)
             if i < len(sample) and isinstance(sample[i], int) and not isinstance(sample[i], bool)}
    if grid_first:
        taken |= {"m", "n"}
    for name, arg, kind in sized:
        if _is_grid(name, arg, kind) and "grid" not in [v.kind for v in env.values()]:
            env[name] = Val("grid", Cost.sym("m"), Val("seq", Cost.sym("n")))
            legend["m"], legend["n"] = f"rows of {name}", f"columns of {name}"
            continue
        s = next(x for x in letters if x not in taken)
        taken.add(s)
        if kind in ("linked", "tree", "nary"):
            env[name] = Val("node", Cost.sym(s))
            legend[s] = f"nodes in {name}"
        elif isinstance(arg, str):
            env[name] = Val("str", Cost.sym(s))
            legend[s] = f"len({name})"
        else:
            if arg and isinstance(arg[0], str) and max(len(w) for w in arg) > 1:
                elem = Val("str", Cost.sym("k"))  # words: their length matters (sorting each word, ...)
                legend["k"] = f"length of each item in {name}"
                taken.add("k")
            elif arg and isinstance(arg[0], (list, tuple)):
                elem = Val("seq", Cost.one())
            else:
                elem = Val("scalar")
            env[name] = Val("seq", Cost.sym(s), elem)
            legend[s] = f"len({name})"
    for i, name in enumerate(params):
        if name in env:
            continue
        arg = sample[i] if i < len(sample) else None
        if isinstance(arg, int) and not isinstance(arg, bool):
            sym = name
            env[name] = Val("int", Cost.sym(sym))
            legend[sym] = f"the value of {name}"
        else:
            env[name] = Val("scalar")
    return env, legend


def _is_grid(name, arg, kind):
    if kind or not isinstance(arg, list) or not arg or not isinstance(arg[0], (list, str)):
        return False
    if name.lower() in GRID_NAMES:
        return True
    return isinstance(arg[0], list) and len(arg[0]) >= 4 and all(isinstance(r, list) and len(r) == len(arg[0]) for r in arg)


# ---------------------------------------------------------------- expressions

def _name(e):
    return e.id if isinstance(e, ast.Name) else None


def size_of(e, c: Ctx) -> Cost:
    """How big a number-valued expression can get (for range / while bounds)."""
    if isinstance(e, ast.Constant):
        return Cost.one()
    if isinstance(e, ast.Name):
        v = c.env.get(e.id)
        if v and v.kind in ("int",):
            return v.size
        return Cost.one()
    if isinstance(e, ast.Call) and _name(e.func) == "len" and e.args:
        return val(e.args[0], c).size
    if isinstance(e, ast.BinOp):
        a, b = size_of(e.left, c), size_of(e.right, c)
        if isinstance(e.op, ast.Mult):
            return a * b
        if isinstance(e.op, ast.Pow):
            return a * a if not a.is_one() else Cost.one()
        return a | b
    if isinstance(e, ast.UnaryOp):
        return size_of(e.operand, c)
    if isinstance(e, ast.Call) and _name(e.func) in ("max", "min", "abs", "int"):
        out = Cost.one()
        for a in e.args:
            out = out | size_of(a, c)
        return out
    return Cost.one()


def val(e, c: Ctx) -> Val:
    """What an expression produces (without counting its cost)."""
    if isinstance(e, ast.Name):
        return c.env.get(e.id, Val())
    if isinstance(e, (ast.List, ast.Tuple)):
        if any(isinstance(x, ast.Starred) for x in e.elts):
            out = Cost.one()
            for x in e.elts:
                out = out | (val(x.value, c).size if isinstance(x, ast.Starred) else Cost.one())
            return Val("seq", out, local=True)
        return Val("seq", Cost.one(), local=True)
    if isinstance(e, (ast.Set, ast.Dict)):
        return Val("hash", Cost.one(), local=True)
    if isinstance(e, ast.Constant) and isinstance(e.value, str):
        return Val("str", Cost.one())
    if isinstance(e, (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
        n = Cost.one()
        for g in e.generators:
            n = n * _iters(g.iter, c)[0]
        kind = "hash" if isinstance(e, (ast.SetComp, ast.DictComp)) else "seq"
        inner = val(e.elt, c) if isinstance(e, ast.ListComp) else None
        if inner is not None and inner.kind in ("seq", "str") and not inner.size.is_one():
            return Val("grid", n, Val("seq", inner.size), local=True)
        return Val(kind, n, local=True)
    if isinstance(e, ast.BinOp):
        a, b = val(e.left, c), val(e.right, c)
        if isinstance(e.op, ast.Mult) and (a.kind == "seq" or b.kind == "seq"):  # [0] * n
            seqv, k = (a, e.right) if a.kind == "seq" else (b, e.left)
            el = seqv.elem
            if isinstance(e.left, ast.List) and e.left.elts and isinstance(e.left.elts[0], ast.BinOp):
                el = val(e.left.elts[0], c)
            return Val("seq", size_of(k, c) | seqv.size, el, local=True)
        if isinstance(e.op, ast.Add) and (a.kind in ("seq", "str") or b.kind in ("seq", "str")):
            return Val(a.kind if a.kind in ("seq", "str") else b.kind, a.size | b.size, local=True)
        if a.kind == "int" or b.kind == "int":
            return Val("int", size_of(e, c))
        return Val()
    if isinstance(e, ast.Subscript):
        base = val(e.value, c)
        if isinstance(e.slice, ast.Slice):
            return Val(base.kind, base.size, base.elem, local=True, fixed=base.fixed)
        if base.kind == "grid" or (base.kind == "seq" and base.elem):
            return base.elem or Val()
        return Val()
    if isinstance(e, ast.Attribute):
        if e.attr in ("left", "right", "next", "children", "val") and val(e.value, c).kind == "node":
            return Val("node", val(e.value, c).size) if e.attr != "val" else Val()
        return Val()
    if isinstance(e, ast.Call):
        f = e.func
        fn = _name(f)
        a0 = val(e.args[0], c) if e.args else Val()
        if fn == "len":
            return Val("int", a0.size)
        if fn in HASH_CTORS:
            return Val("hash", a0.size if e.args else Cost.one(), local=True)
        if fn in SEQ_CTORS or fn in ("str", "bin", "format") and a0.kind != "int":
            return Val("deque" if fn == "deque" else ("str" if fn == "str" else "seq"), a0.size, a0.elem, local=True,
                       fixed=a0.fixed)
        if fn == "format" and len(e.args) > 1 and isinstance(e.args[1], ast.Constant) \
                and str(e.args[1].value)[:1].isdigit():
            return Val("str", Cost.one(), local=True, fixed=True)  # format(n, '032b'): always the same width
        if fn in ("bin", "format", "str") and a0.kind == "int":
            return Val("str", Cost.log(_first(a0.size)) if not a0.size.is_one() else Cost.one(), local=True)
        if fn == "range":
            return Val("seq", _iters(e, c)[0], Val("int", _iters(e, c)[0]))
        if fn in ("enumerate", "zip"):
            return Val("seq", a0.size, Val("seq", Cost.one()))
        if isinstance(f, ast.Attribute):
            owner = val(f.value, c)
            if f.attr in ("split", "copy", "keys", "values", "items", "lower", "upper", "strip", "replace"):
                return Val("seq" if f.attr != "lower" else owner.kind, owner.size, owner.elem, local=f.attr == "copy")
            if f.attr == "join":
                return Val("str", a0.size, local=True)
            if f.attr == "pop" and owner.elem:
                return owner.elem
        return Val()
    return Val()


def _first(cost: Cost) -> str:
    for t in cost.terms:
        for s, _ in t.pw:
            return s
        for s, _ in t.lg:
            return s
    return "n"


def _iters(it, c: Ctx) -> tuple[Cost, Val]:
    """How many times `for x in it` runs, and what x is."""
    if isinstance(it, ast.Call):
        fn = _name(it.func)
        if fn == "range":
            args = it.args
            n = Cost.one()
            for a in args[:2]:
                n = n | size_of(a, c)
            if len(args) == 3 and isinstance(args[2], ast.BinOp) and isinstance(args[2].op, ast.Mult):
                n = Cost.log(_first(n)) if not n.is_one() else n  # range(1, n, i*2) style doubling
            return n, Val("int", n)
        if fn in ("enumerate", "reversed", "sorted", "list", "set", "zip") and it.args:
            inner_n, inner_v = _iters(it.args[0], c)
            if fn in ("enumerate",):
                return inner_n, Val("seq", Cost.one(), None)
            return inner_n, inner_v
        if isinstance(it.func, ast.Attribute) and it.func.attr in ("items", "keys", "values"):
            return val(it.func.value, c).size, Val()
    v = val(it, c)
    if v.kind in ("seq", "str", "hash", "deque", "heap", "grid"):
        if v.size.is_one() and v.local and not v.fixed and not isinstance(it, (ast.List, ast.Tuple)):
            c.confident = False
            return Cost.sym(c.main), Val()
        return v.size, (v.elem or Val())
    if v.kind == "node":  # for child in node.children
        return v.size, Val("node", v.size)
    if isinstance(it, (ast.List, ast.Tuple)):
        return Cost.one(), Val()
    c.confident = False
    return Cost.sym(c.main), Val()


def cost(e, c: Ctx) -> Cost:
    """Time to evaluate an expression once (recording the costly parts)."""
    if e is None:
        return Cost.one()
    total = Cost.one()
    if isinstance(e, ast.Compare):
        total = cost(e.left, c)
        for op, right in zip(e.ops, e.comparators):
            total = total | cost(right, c)
            if isinstance(op, (ast.In, ast.NotIn)):
                rv = val(right, c)
                if rv.kind in ("seq", "str", "deque") and not rv.size.is_one():
                    label = ast.unparse(right)
                    c.note(e, f"`… in {label}` scans the whole {'string' if rv.kind == 'str' else 'list'}: "
                              f"{rv.size.show(c.main)} each time (a set would make it O(1))", rv.size)
                    total = total | rv.size
        return total
    if isinstance(e, ast.Call):
        for a in list(e.args) + [k.value for k in e.keywords]:
            total = total | cost(a, c)
        f = e.func
        fn = _name(f)
        a0 = val(e.args[0], c) if e.args else Val()
        if fn == "sorted" and e.args:
            n = a0.size if not isinstance(e.args[0], ast.GeneratorExp) else val(e.args[0], c).size
            k = n * Cost.log(_first(n)) if not n.is_one() else n
            c.temp(n)
            c.note(e, f"`sorted(…)` costs {k.show(c.main)}", k)
            return total | k
        if fn in ("sum", "min", "max", "any", "all", "list", "tuple", "set", "dict", "Counter", "deque",
                  "frozenset", "str") and e.args:
            if fn in ("min", "max") and len(e.args) > 1:
                return total
            n = a0.size
            if isinstance(e.args[0], (ast.GeneratorExp, ast.ListComp)):
                n = Cost.one()  # the comprehension's own cost was counted above
            if not n.is_one():
                if fn in ("list", "tuple", "set", "dict", "Counter", "deque", "frozenset", "str"):
                    c.temp(n)
                c.note(e, f"`{fn}(…)` walks all {n.show(c.main)} items", n)
            return total | n
        if fn in c.funcs:
            per_call, once, _space, _amort = helper(fn, c)
            return total | per_call
        if isinstance(f, ast.Attribute):
            total = total | cost(f.value, c)
            owner = val(f.value, c)
            m = f.attr
            if isinstance(f.value, ast.Name) and f.value.id in ("heapq",):
                heap = a0
                lg = Cost.log(_first(heap.size)) if not heap.size.is_one() else Cost.log(c.main)
                if m == "heapify":
                    return total | heap.size
                if m in ("heappush", "heappop", "heapreplace", "heappushpop"):
                    if e.args and isinstance(e.args[0], ast.Name) and m in ("heappush", "heappushpop"):
                        hv = c.env.setdefault(e.args[0].id, Val("heap", Cost.one(), local=True))
                        c.grow(hv, Cost.one())
                    return total | lg
                if m in ("nlargest", "nsmallest"):
                    n = val(e.args[1], c).size if len(e.args) > 1 else Cost.sym(c.main)
                    return total | (n * Cost.log(_first(n)))
            if isinstance(f.value, ast.Name) and f.value.id == "bisect":
                return total | Cost.log(c.main)
            if owner.kind in ("seq", "str", "hash", "deque", "heap") and isinstance(f.value, ast.Name):
                name = f.value.id
                if m in ("append", "add", "appendleft", "extend", "update", "insert", "setdefault"):
                    grow = val(e.args[0], c).size if m in ("extend", "update") and e.args else Cost.one()
                    c.grow(owner, grow)
                    if m == "insert" and e.args and not (isinstance(e.args[0], ast.Constant) and e.args[0].value == -1) \
                            and owner.kind == "seq":
                        c.note(e, f"`{name}.insert(…)` shifts every later item: {owner.size.show(c.main)} each time", owner.size)
                        return total | owner.size
                    return total | grow
                if m == "pop" and e.args and owner.kind == "seq" and not (
                        isinstance(e.args[0], ast.UnaryOp) or (isinstance(e.args[0], ast.Constant) and e.args[0].value == -1)):
                    c.note(e, f"`{name}.pop({ast.unparse(e.args[0])})` shifts the items after it: "
                              f"{owner.size.show(c.main)} each time (a deque pops the front in O(1))", owner.size)
                    return total | owner.size
                if m in ("index", "count", "remove") and owner.kind in ("seq", "str"):
                    c.note(e, f"`{name}.{m}(…)` scans the list: {owner.size.show(c.main)} each time", owner.size)
                    return total | owner.size
                if m == "sort":
                    k = owner.size * Cost.log(_first(owner.size)) if not owner.size.is_one() else owner.size
                    c.note(e, f"`{name}.sort()` costs {k.show(c.main)}", k)
                    return total | k
                if m in ("copy", "reverse", "split", "replace", "lower", "upper", "strip", "find", "startswith",
                         "endswith", "count") and not owner.size.is_one():
                    return total | owner.size
            if m == "join" and e.args:
                return total | val(e.args[0], c).size
        return total
    if isinstance(e, (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
        saved_env, saved_mult = dict(c.env), c.mult
        n = Cost.one()
        for g in e.generators:
            k, v = _iters(g.iter, c)
            total = total | cost(g.iter, c)
            _bind(g.target, v, c)
            n = n * k
        c.mult = c.mult * n
        inner = cost(e.elt, c) if not isinstance(e, ast.DictComp) else cost(e.key, c) | cost(e.value, c)
        for g in e.generators:
            for cond in g.ifs:
                inner = inner | cost(cond, c)
        c.mult, c.env = saved_mult, {**saved_env, **{k: v for k, v in c.env.items() if k in saved_env}}
        return total | (n * inner)
    if isinstance(e, ast.Subscript):
        total = cost(e.value, c) | cost(e.slice, c)
        base = val(e.value, c)
        if isinstance(e.slice, ast.Slice) and base.kind in ("seq", "str") and not base.size.is_one():
            c.temp(base.size)
            c.note(e, f"slicing `{ast.unparse(e)}` copies up to {base.size.show(c.main)} items", base.size)
            return total | base.size
        return total
    if isinstance(e, ast.BinOp):
        total = cost(e.left, c) | cost(e.right, c)
        v = val(e, c)
        if isinstance(e.op, (ast.Add, ast.Mult)) and v.kind in ("seq", "str") and not v.size.is_one():
            what = "joining" if isinstance(e.op, ast.Add) else "building"
            c.note(e, f"{what} `{ast.unparse(e)[:40]}` makes a new {'string' if v.kind == 'str' else 'list'} of "
                      f"{v.size.show(c.main)} items", v.size)
            return total | v.size
        return total
    for child in ast.iter_child_nodes(e):
        if isinstance(child, ast.expr):
            total = total | cost(child, c)
    return total


def _bind(target, v: Val, c: Ctx):
    if isinstance(target, ast.Name):
        c.env[target.id] = v
    elif isinstance(target, (ast.Tuple, ast.List)):
        for t in target.elts:
            _bind(t, Val("int", v.size) if v.kind == "int" else Val(), c)


# ---------------------------------------------------------------- statements

def block(stmts, c: Ctx) -> Cost:
    total = Cost.one()
    for s in stmts:
        total = total | stmt(s, c)
    return total


def _assigned(stmts) -> set[str]:
    out = set()
    for s in stmts:
        for n in ast.walk(s):
            if isinstance(n, (ast.Assign, ast.AnnAssign)):
                for t in (n.targets if isinstance(n, ast.Assign) else [n.target]):
                    out |= {x.id for x in ast.walk(t) if isinstance(x, ast.Name)}
    return out


def _amortised(w: ast.While, outer_body, c: Ctx) -> bool:
    """An inner while whose pointer (or stack) only moves forward across the outer loop: O(1) amortised."""
    test_names = {n.id for n in ast.walk(w.test) if isinstance(n, ast.Name)}
    if not test_names:
        return False
    # names reset (plain assignment) in the outer body, outside this while
    others = [s for s in outer_body if s is not w]
    reset = _assigned(others)
    moved = set()
    for n in ast.walk(w):
        if isinstance(n, ast.AugAssign) and isinstance(n.target, ast.Name):
            moved.add(n.target.id)
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr in ("pop", "popleft") \
                and isinstance(n.func.value, ast.Name):
            moved.add(n.func.value.id)
    pointers = (test_names & moved) - reset
    if pointers and all(p in c.env for p in pointers):
        return True
    forward = {n.target.id for n in ast.walk(w) if isinstance(n, ast.AugAssign) and isinstance(n.target, ast.Name)
               and isinstance(n.op, (ast.Add, ast.Sub)) and isinstance(n.value, ast.Constant)}
    shrinks = {n.func.value.id for n in ast.walk(w) if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
               and n.func.attr in ("discard", "remove", "pop", "popleft") and isinstance(n.func.value, ast.Name)}
    forward -= reset
    # sliding window: `while <window is bad>: drop nums[left]; left += 1` -- left never goes back, so across
    # the whole outer loop the inner one runs at most n times in total
    if forward and all(p in c.env for p in forward):
        return True
    return bool(shrinks & test_names) and not (shrinks & reset)


def _while_iters(w: ast.While, c: Ctx) -> Cost:
    names = {n.id for n in ast.walk(w.test) if isinstance(n, ast.Name)}
    halving = moving = False
    for n in ast.walk(w):
        if isinstance(n, ast.AugAssign) and isinstance(n.target, ast.Name) and n.target.id in names | {"lo", "hi", "left", "right", "l", "r"}:
            if isinstance(n.op, (ast.FloorDiv, ast.RShift, ast.Div)):
                halving = True
            elif isinstance(n.op, ast.Mult) or isinstance(n.op, ast.LShift):
                halving = True  # doubling up to a bound
            else:
                moving = True
        if isinstance(n, ast.Assign) and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name):
            t, v = n.targets[0].id, n.value
            if isinstance(v, ast.BinOp) and isinstance(v.op, (ast.FloorDiv, ast.RShift)) and t in names:
                halving = True
            if t in names and any(isinstance(x, ast.Name) and x.id == "mid" for x in ast.walk(v)):
                halving = True
            if t in names and isinstance(v, ast.Attribute) and v.attr in ("next", "left", "right"):
                moving = True
            if t in names and isinstance(v, ast.BinOp) and isinstance(v.op, (ast.Add, ast.Sub)):
                moving = True
    bound = Cost.one()
    for nm in names:
        v = c.env.get(nm)
        if v and v.kind in ("int",):
            bound = bound | v.size
        elif v and v.kind in ("seq", "deque", "heap", "hash", "node", "str", "grid"):
            bound = bound | (v.size if not v.size.is_one() else Cost.sym(c.main))
    for n in ast.walk(w.test):
        if isinstance(n, ast.Call) and _name(n.func) == "len" and n.args:
            bound = bound | val(n.args[0], c).size
    if bound.is_one():
        bound = Cost.sym(c.main)
        if not (moving or halving):
            c.confident = False
    if halving:
        return Cost.log(_first(bound))
    if not moving and not any(v and v.kind in ("seq", "deque", "heap", "node", "hash") for v in (c.env.get(x) for x in names)):
        c.confident = False
    return bound


GROW_METHODS = ("append", "add", "appendleft", "extend", "insert", "update", "setdefault")


def _pre_grow(body, n: Cost, c: Ctx):
    """Containers appended to in a loop body hold up to (iterations) items while the body runs."""
    for node in ast.walk(ast.Module(body=list(body), type_ignores=[])):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in GROW_METHODS \
                and isinstance(node.func.value, ast.Name):
            v = c.env.get(node.func.value.id)
            if v is not None and v.local:
                v.size = v.size | (c.mult * n)


def stmt(s, c: Ctx) -> Cost:
    if isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom, ast.Pass,
                      ast.Break, ast.Continue, ast.Global, ast.Nonlocal)):
        return Cost.one()
    if isinstance(s, ast.Return):
        if isinstance(s.value, ast.Name):
            c.returned.add(s.value.id)
        return cost(s.value, c)
    if isinstance(s, ast.Expr):
        return cost(s.value, c)
    if isinstance(s, (ast.Assign, ast.AnnAssign)):
        value = s.value
        if value is None:
            return Cost.one()
        k = cost(value, c)
        v = val(value, c)
        targets = s.targets if isinstance(s, ast.Assign) else [s.target]
        for t in targets:
            if isinstance(t, ast.Name):
                old = c.env.get(t.id)
                if old is not None and old.local and v.local and old.kind == v.kind and c.mult != Cost.one():
                    old.size = old.size | v.size
                else:
                    c.env[t.id] = Val(v.kind, v.size, v.elem, v.local, v.fixed)
                if v.local and v.kind in ("seq", "str", "hash", "deque", "grid", "heap"):
                    _track(t.id, c)
            elif isinstance(t, ast.Subscript):
                base = val(t.value, c)
                if base.kind == "hash":
                    c.grow(base, Cost.one())
                k = k | cost(t.slice, c)
            elif isinstance(t, (ast.Tuple, ast.List)):
                for x in t.elts:
                    if isinstance(x, ast.Name):
                        src = v if v.kind == "int" else Val("int", size_of(value, c)) if isinstance(value, ast.BinOp) else Val()
                        c.env.setdefault(x.id, src)
                        if isinstance(value, ast.Tuple):
                            idx = t.elts.index(x)
                            if idx < len(value.elts):
                                c.env[x.id] = val(value.elts[idx], c)
        return k
    if isinstance(s, ast.AugAssign):
        k = cost(s.value, c)
        if isinstance(s.target, ast.Name):
            cur = c.env.get(s.target.id)
            if cur and cur.kind in ("seq", "str") and isinstance(s.op, ast.Add):
                add = val(s.value, c).size
                c.grow(cur, add)
                if cur.kind == "str" or not add.is_one():
                    c.note(s, f"`{s.target.id} += …` builds a new {'string' if cur.kind == 'str' else 'list'} "
                              f"of up to {cur.size.show(c.main)} each time", cur.size)
                    return k | cur.size
        return k
    if isinstance(s, ast.Delete):
        k = Cost.one()
        for t in s.targets:
            if isinstance(t, ast.Subscript):
                base = val(t.value, c)
                if base.kind in ("seq", "deque") and not base.size.is_one():
                    sliced = isinstance(t.slice, ast.Slice)
                    if not sliced or c.mult != Cost.one():
                        c.note(s, f"`del {ast.unparse(t)}` shifts the rest of the list each time: "
                                  f"{base.size.show(c.main)} per delete", base.size)
                    k = k | base.size
        return k
    if isinstance(s, ast.If):
        return cost(s.test, c) | block(s.body, c) | block(s.orelse, c)
    if isinstance(s, (ast.For, ast.AsyncFor)):
        n, v = _iters(s.iter, c)
        k = cost(s.iter, c)
        _bind(s.target, v, c)
        if not n.is_one():
            c.note(s, f"the loop over `{ast.unparse(s.iter)[:40]}` runs {n.show(c.main)} times", n)
        _pre_grow(s.body, n, c)
        saved = c.mult
        c.mult = c.mult * n
        c._outer = getattr(c, "_outer", []) + [s.body]
        inner = block(s.body, c)
        c._outer.pop()
        c.mult = saved
        return k | (n * inner) | block(s.orelse, c)
    if isinstance(s, ast.While):
        outer = getattr(c, "_outer", [])
        amort = bool(outer) and _amortised(s, outer[-1], c)
        n = Cost.one() if amort else _while_iters(s, c)
        if amort:
            c.note(s, "the inner `while` only moves forward overall, so it adds O(1) per step (amortised)", Cost.one())
        elif not n.is_one():
            c.note(s, f"the `while {ast.unparse(s.test)[:40]}` loop runs about {n.show(c.main)} times", n)
        saved = c.mult
        c.mult = c.mult * n
        c._outer = outer + [s.body]
        inner = block(s.body, c) | cost(s.test, c)
        c._outer.pop()
        c.mult = saved
        return n * inner
    if isinstance(s, (ast.With, ast.AsyncWith)):
        return block(s.body, c)
    if isinstance(s, ast.Try):
        return block(s.body, c) | block(s.orelse, c) | block(s.finalbody, c)
    return Cost.one()


def _track(name, c: Ctx):
    c._tracked = getattr(c, "_tracked", set()) | {name}


# ---------------------------------------------------------------- functions and recursion

def _self_calls(fn: ast.FunctionDef):
    calls, in_loop = [], False
    for node in ast.walk(fn):
        if isinstance(node, ast.Call) and _name(node.func) == fn.name:
            calls.append(node)
    for loop in ast.walk(fn):
        if isinstance(loop, (ast.For, ast.While)):
            if any(isinstance(n, ast.Call) and _name(n.func) == fn.name for n in ast.walk(loop)):
                in_loop = True
    return calls, in_loop


def _memoised(fn: ast.FunctionDef) -> bool:
    for d in fn.decorator_list:
        names = {n.id if isinstance(n, ast.Name) else n.attr for n in ast.walk(d) if isinstance(n, (ast.Name, ast.Attribute))}
        if names & {"cache", "lru_cache"}:
            return True
    for n in ast.walk(fn):
        if isinstance(n, ast.Compare) and any(isinstance(o, ast.In) for o in n.ops):
            right = n.comparators[0]
            if isinstance(right, ast.Name) and right.id.lower() in ("memo", "cache", "dp", "seen_states", "computed"):
                return True
    return False


def _traversal(fn: ast.FunctionDef) -> bool:
    """dfs(r, c) style: guard on visited / bounds / cell value, then mark."""
    marks = False
    for n in ast.walk(fn):
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr == "add":
            marks = True
        if isinstance(n, ast.Assign) and any(isinstance(t, ast.Subscript) and isinstance(t.value, ast.Subscript)
                                            for t in n.targets):
            marks = True
        if isinstance(n, ast.Assign) and any(isinstance(t, ast.Subscript) for t in n.targets) and \
                isinstance(n.value, (ast.Constant,)) and n.value.value in (True, "#", 0, "0", 2, "X", "x", "V"):
            marks = True
    return marks


def _tree_calls(calls) -> bool:
    for call in calls:
        for a in call.args:
            if isinstance(a, ast.Attribute) and a.attr in ("left", "right", "next"):
                return True
            if isinstance(a, ast.Name) and a.id in ("child", "kid"):
                return True
    return False


def _halving(calls) -> bool:
    for call in calls:
        for a in call.args:
            for n in ast.walk(a):
                if isinstance(n, ast.BinOp) and isinstance(n.op, (ast.FloorDiv, ast.RShift)):
                    return True
                if isinstance(n, ast.Name) and n.id in ("mid", "m"):
                    return True
                if isinstance(n, ast.Subscript) and isinstance(n.slice, ast.Slice):
                    return True
    return False


def _varying_args(fn: ast.FunctionDef, calls) -> int:
    params = [a.arg for a in fn.args.args]
    vary = set()
    for call in calls:
        for i, a in enumerate(call.args):
            if not (isinstance(a, ast.Name) and i < len(params) and a.id == params[i]):
                vary.add(i)
    return max(1, len(vary))


def helper(name: str, c: Ctx) -> tuple[Cost, Cost, Cost, bool]:
    """(cost per call from a loop, total cost of one top-level call, extra space, amortised)."""
    if name in c.helper_cache:
        return c.helper_cache[name]
    if name == c.current:
        return Cost.one(), Cost.one(), Cost.one(), False
    fn = c.funcs[name]
    c.helper_cache[name] = (Cost.one(), Cost.one(), Cost.one(), False)  # guards mutual recursion
    total, space, amort = function_cost(fn, c)
    res = (Cost.one(), total, space, True) if amort else (total, total, space, False)
    c.helper_cache[name] = res
    return res


def function_cost(fn: ast.FunctionDef, c: Ctx) -> tuple[Cost, Cost, bool]:
    """(total time of one call, stack/extra space, is an amortised traversal)."""
    saved_cur, saved_mult = c.current, c.mult
    c.current, c.mult = fn.name, Cost.one()
    for a in fn.args.args:
        c.env.setdefault(a.arg, Val())
    body = block(fn.body, c)
    c.current, c.mult = saved_cur, saved_mult
    calls, in_loop = _self_calls(fn)
    main = Cost.sym(c.main)
    if not calls:
        return body, Cost.one(), False
    line = calls[0].lineno
    if _traversal(fn) and len(calls) >= 2 and not _tree_calls(calls):
        cells = Cost.one()
        for v in c.env.values():
            if v.kind == "grid":
                cells = cells | (v.size * (v.elem.size if v.elem else Cost.one()))
        cells = cells if not cells.is_one() else main
        c.note(calls[0], f"`{fn.name}` visits each cell/node once (it marks what it has seen)", cells * body)
        return cells * body, cells, True
    if _tree_calls(calls):
        nodes = next((v.size for v in c.env.values() if v.kind == "node"), main)
        c.note(calls[0], f"`{fn.name}` recurses once per node: {nodes.show(c.main)} calls", nodes * body)
        return nodes * body, nodes, False
    if _memoised(fn):
        states = main
        for _ in range(_varying_args(fn, calls) - 1):
            states = states * main
        c.note(calls[0], f"`{fn.name}` is memoised: about {states.show(c.main)} distinct calls", states * body)
        return states * body, states, False
    if in_loop or len(calls) >= 2:
        if _halving(calls) and not in_loop:
            k = main * Cost.log(c.main) if not body.is_one() else main
            c.note(calls[0], f"`{fn.name}` splits the input in halves (divide and conquer)", k)
            return k, Cost.log(c.main) | (main if not body.is_one() else Cost.one()), False
        c.note(calls[0], f"`{fn.name}` calls itself {'in a loop' if in_loop else f'{len(calls)} times'} "
                         f"without remembering results: the calls grow exponentially", Cost.expo())
        c.notes[-1].line = line
        return Cost.expo(), main, False
    depth = Cost.log(c.main) if _halving(calls) else main
    c.note(calls[0], f"`{fn.name}` recurses {depth.show(c.main)} levels deep", depth * body)
    return depth * body, depth, False


# ---------------------------------------------------------------- entry point

def analyze(code: str, fn_name: str, params: list[str], sample: list | None = None,
            kinds: dict | None = None) -> dict | None:
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return None
    funcs = {n.name: n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
    fn = funcs.get(fn_name)
    if fn is None:
        return None
    env, legend = _param_vals(params, sample or [], kinds)
    main = "n" if "n" in legend else next(iter(legend), "n")
    c = Ctx(env, main, funcs)
    try:
        time, stack, _ = function_cost(fn, c)
        for name in funcs:
            if name != fn_name and name in c.helper_cache:
                per, once, sp, amort = c.helper_cache[name]
                if amort:
                    time = time | once  # a traversal helper: all its calls together cover the input once
                stack = stack | sp
    except RecursionError:
        return None
    space = stack | c.space
    for name in getattr(c, "_tracked", set()):
        v = c.env.get(name)
        if v is None or name in c.returned or name in params:
            continue
        size = v.size * (v.elem.size if v.kind == "grid" and v.elem else Cost.one())
        space = space | size
    for v in c.env.values():  # heaps / containers grown via methods
        if v.local and v.kind == "heap":
            space = space | v.size
    dominant = time.rank()
    reasons = sorted({(n.line, n.text) for n in c.notes if n.total.rank() == dominant and n.line})
    if not reasons:
        reasons = sorted({(n.line, n.text) for n in c.notes if n.line})[-3:]
    used = {s for t in time.terms + space.terms for s, _ in t.pw + t.lg} | ({main} if any(t.exp for t in time.terms) else set())
    return {
        "time": time.show(main), "space": space.show(main),
        "time_rank": list(time.rank()), "space_rank": list(space.rank()),
        "reasons": [{"line": ln, "text": t} for ln, t in reasons[:4]],
        "legend": {s: d for s, d in legend.items() if s in used},
        "confident": c.confident,
    }


# ---------------------------------------------------------------- advice

TECHNIQUE_TIPS = {
    "two-pointers": "Two pointers: keep one index for where the next kept item goes and another scanning ahead (or "
                    "one at each end moving inward). Each item is looked at once, without deleting or re-scanning.",
    "sliding-window": "Sliding window: grow the window on the right, shrink it from the left only when it breaks the "
                      "rule. Both ends only move forward, so the whole scan is linear.",
    "hashmap": "Hash map / set: remember what you've seen (and where) so each lookup is O(1) instead of a scan.",
    "prefix-sum": "Prefix sums: precompute running totals once, then any range sum is a subtraction. Pair with a "
                  "hash map of earlier prefixes to count subarrays in one pass.",
    "binary-search": "Binary search: when the data (or the answer) is sorted/monotonic, halve the search range each "
                     "step instead of scanning: O(log n).",
    "stack": "Monotonic stack: keep a stack of items still waiting for an answer; each item is pushed and popped once.",
    "queue": "Queue: process items in arrival order with a deque, so taking from the front is O(1).",
    "heap": "Heap: keep only the k best (or the next smallest) items in a heap; each push/pop is O(log k).",
    "linked-list": "Pointers: walk the list once, re-linking nodes in place (slow/fast pointers find the middle or "
                   "a cycle) instead of copying values into a list.",
    "binary-tree": "Tree recursion: let each call return what its parent needs, so every node is visited once.",
    "tree": "Tree recursion: let each call return what its parent needs, so every node is visited once.",
    "bst": "BST order: in-order traversal is sorted, and comparing with the node's value tells you which side to "
           "search, so you can skip half the tree.",
    "bfs": "BFS: a queue of the current frontier plus a visited set reaches every node once.",
    "dfs": "DFS: mark nodes/cells as visited the first time, so each is explored once.",
    "graph": "Graph traversal: build an adjacency list once, then BFS/DFS with a visited set visits each edge once.",
    "topological-sort": "Topological sort: count incoming edges, start from nodes with none, and remove edges as you go.",
    "union-find": "Union-find: merge groups with path compression; each merge or lookup is nearly O(1).",
    "shortest-path": "Dijkstra: always expand the closest unvisited node using a heap.",
    "dp-memo": "Dynamic programming: each subproblem is solved once and remembered (memo or table), turning "
               "repeated recursion into one pass over the states.",
    "dp-grid": "Grid DP: each cell's answer comes from its neighbours above/left, filled in one pass.",
    "greedy": "Greedy: sort or scan once and make the locally best choice; prove nothing better is skipped.",
    "sorting": "Sort first: once the data is ordered, one linear pass usually finishes the job (O(n log n) total).",
    "bit-manipulation": "Bit tricks: shifts and masks (x & 1, x >> 1, x ^ y) work on the number directly, no strings needed.",
    "math": "Math: look for a formula or digit-by-digit arithmetic instead of building strings or lists.",
    "backtracking": "Backtracking: build one choice at a time and undo it; prune branches that can't work.",
    "trie": "Trie: share common prefixes in a tree of characters so each lookup costs the word's length.",
    "strings": "One pass over the string with counters or indices, without building new strings inside a loop.",
    "arrays": "One pass over the array with a few variables (running best, counts) usually beats nested loops.",
}
GENERIC_TIP = "Look for a way to touch each item a constant number of times: remember what you've seen instead of searching again."


@lru_cache(maxsize=4096)
def _reference(problem_id: str, solution: str, fn: str, params: tuple, sample: str, kinds: str):
    import json
    return analyze(solution, fn, list(params), json.loads(sample), json.loads(kinds))


def report(code: str, problem: dict) -> dict | None:
    """The user's complexity, the reference's, and a nudge when a faster approach exists (no code)."""
    import json
    sample = problem["tests"][0] if problem.get("tests") else []
    kinds = problem.get("kinds") or {}
    mine = analyze(code, problem["fn"], problem["params"], sample, kinds)
    if mine is None:
        return None
    best = _reference(problem["id"], problem.get("solution", ""), problem["fn"], tuple(problem["params"]),
                      json.dumps(sample), json.dumps(kinds)) if problem.get("solution") else None
    out = dict(mine)
    out["best"] = {"time": best["time"], "space": best["space"]} if best else None
    worse_time = best and mine["time_rank"] > best["time_rank"]
    worse_space = best and not worse_time and mine["time_rank"] == best["time_rank"] and mine["space_rank"] > best["space_rank"]
    if worse_time or worse_space:
        tip = TECHNIQUE_TIPS.get(problem.get("topic") or "", GENERIC_TIP)
        out["advice"] = {
            "kind": "time" if worse_time else "space",
            "target": f"{best['time']} time" + (f", {best['space']} space" if worse_space or best["space"] != mine["space"] else ""),
            "technique": (problem.get("topic") or "").replace("-", " ") or None,
            "tip": tip,
        }
    else:
        out["advice"] = None
    out["optimal"] = bool(best) and not worse_time and not worse_space
    return out
