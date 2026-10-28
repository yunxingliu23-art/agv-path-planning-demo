"""搜索与多车指标，所有路径长度均以移动步数计。"""
from dataclasses import dataclass

@dataclass
class SearchResult:
    algorithm: str
    found: bool
    path: list[tuple[int,int]]
    cost: float | None
    expanded: int
    peak_open: int
    runtime_ms: float
    turns: int
    replans: int = 0

@dataclass
class MultiAgentResult:
    total: int
    arrived: int
    makespan: int
    soc: int
    waits: int
    windows: int
    conflicts_resolved: int

def count_turns(path):
    directions = [(b[0]-a[0],b[1]-a[1]) for a,b in zip(path,path[1:])]
    return sum(a != b for a,b in zip(directions,directions[1:]))
