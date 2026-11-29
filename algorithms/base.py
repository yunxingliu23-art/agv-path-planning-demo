"""统一事件接口及不包含生成器暂停时间的计时器。"""
from dataclasses import dataclass, field
from time import perf_counter
from itertools import count
from math import inf
import heapq
from metrics import SearchResult, count_turns

@dataclass
class SearchEvent:
    kind: str
    x: int = -1
    y: int = -1
    g: float = 0.0
    h: float = 0.0
    parent: tuple[int,int] | None = None
    data: dict = field(default_factory=dict)

def manhattan(a,b):
    return abs(a[0]-b[0])+abs(a[1]-b[1])

def reconstruct(parent, end):
    path = [end]
    while path[-1] in parent:
        path.append(parent[path[-1]])
    return path[::-1]

def consume(gen):
    result = None
    for event in gen:
        if 'result' in event.data:
            result = event.data['result']
    if result is None:
        raise ValueError('搜索未产出结果')
    return result

class SearchRun:
    """每次 next 的实际计算时间累计；渲染和暂停不计入。"""
    def __init__(self, iterator):
        self.iterator = iter(iterator)
        self.runtime_ms = 0.0

    def __iter__(self):
        return self

    def __next__(self):
        started = perf_counter()
        event = next(self.iterator)
        self.runtime_ms += (perf_counter()-started)*1000
        if 'result' in event.data:
            event.data['result'].runtime_ms = self.runtime_ms
        return event

def best_first(grid, start, goal, heuristic):
    name = 'A*' if heuristic else 'Dijkstra'
    parent, best, closed = {}, {start:0}, set()
    sequence = count()
    heap = []
    expanded, peak = 0, 0
    valid = grid.is_free(*start) and grid.is_free(*goal)
    if valid:
        h = manhattan(start,goal) if heuristic else 0
        heapq.heappush(heap,(h,h,next(sequence),*start) if heuristic else (0,next(sequence),*start))
        peak = 1
    while heap:
        item = heapq.heappop(heap)
        u = tuple(item[-2:])
        d = item[0] - (item[1] if heuristic else 0)
        if u in closed or d > best[u]:
            continue
        closed.add(u)
        expanded += 1
        yield SearchEvent('expand',*u,g=d,h=manhattan(u,goal),parent=parent.get(u),data={'expanded':expanded,'peak_open':peak})
        if u == goal:
            break
        for v in grid.neighbors(*u):
            previous_g = best.get(v, inf)
            if grid.is_free(*v) and v not in closed and d+1 < previous_g:
                best[v], parent[v] = d+1,u
                h = manhattan(v,goal) if heuristic else 0
                heapq.heappush(heap,(d+1+h,h,next(sequence),*v) if heuristic else (d+1,next(sequence),*v))
                peak = max(peak,len(heap))
                yield SearchEvent('open',*v,g=d+1,h=h,parent=u,data={'peak_open':peak,'previous_g':previous_g})
    found = goal in closed
    path = reconstruct(parent,goal) if found else []
    result = SearchResult(name,found,path,len(path)-1 if found else None,expanded,peak,0,count_turns(path))
    yield SearchEvent('path' if found else 'nopath',data={'path':path,'cost':result.cost,'result':result,'reason':'起点或终点位于障碍物上' if not valid else '终点被障碍完全隔离'})
