"""D* Lite：反向增量搜索、惰性优先队列及动态边代价修复。"""
from collections import defaultdict
from math import inf
from time import perf_counter
import heapq
from algorithms.base import SearchEvent, SearchRun, manhattan, consume
from metrics import SearchResult, count_turns

class DStarLite:
    def __init__(self,grid,start,goal):
        self.grid,self.s_start,self.s_goal,self.s_last = grid,start,goal,start
        self.km = 0.0
        self.g,self.rhs = defaultdict(lambda:inf),defaultdict(lambda:inf)
        self.U,self.in_queue,self.blocked = [],{},set()
        self.replans,self.repair_expanded,self.expanded,self.peak_open = 0,0,0,0
        self.runtime_ms,self.initialized = 0.0,False
        self.result = None

    def calculate_key(self,s):
        value = min(self.g[s],self.rhs[s])
        # 按原论文，km 只作用于第一关键字；第二项保持局部代价。
        return value+manhattan(self.s_start,s)+self.km,value

    def insert(self,u):
        key = self.calculate_key(u)
        self.in_queue[u] = key
        heapq.heappush(self.U,(*key,u))
        if not self.initialized:
            self.peak_open = max(self.peak_open,len(self.U))

    def top_key(self):
        while self.U and self.in_queue.get(self.U[0][2]) != self.U[0][:2]:
            heapq.heappop(self.U)
        return self.U[0][:2] if self.U else (inf,inf)

    def edge_cost(self,u,v):
        if u in self.blocked or v in self.blocked:
            return inf
        return self.grid.edge_cost(u,v)

    def update_vertex(self,u):
        if u == self.s_goal:
            self.rhs[u] = 0 if self.grid.is_free(*u) and u not in self.blocked else inf
        else:
            self.rhs[u] = min((self.edge_cost(u,v)+self.g[v] for v in self.grid.neighbors(*u)),default=inf)
        self.in_queue.pop(u,None)
        if self.g[u] != self.rhs[u]:
            self.insert(u)

    def compute_events(self):
        while self.top_key() < self.calculate_key(self.s_start) or self.rhs[self.s_start] != self.g[self.s_start]:
            if not self.U:
                break
            k1,k2,u = heapq.heappop(self.U)
            self.in_queue.pop(u,None)
            if (k1,k2) < self.calculate_key(u):
                self.insert(u)
                continue
            previous_g, rhs = self.g[u], self.rhs[u]
            if self.g[u] > self.rhs[u]:
                self.g[u] = self.rhs[u]
                affected = self.grid.neighbors(*u)
            else:
                self.g[u] = inf
                affected = self.grid.neighbors(*u)+[u]
            for p in affected:
                self.update_vertex(p)
            if self.initialized:
                self.repair_expanded += 1
            else:
                self.expanded += 1
            yield SearchEvent('expand', *u, g=self.g[u], data={
                'expanded': self.expanded, 'peak_open': self.peak_open, 'repair': self.initialized,
                'previous_g': previous_g, 'rhs': rhs, 'key': (k1, k2), 'km': self.km,
            })

    def extract_path(self):
        if not self.grid.is_free(*self.s_start) or self.s_start in self.blocked or self.g[self.s_start] == inf:
            return []
        path,seen = [self.s_start],{self.s_start}
        while path[-1] != self.s_goal:
            u = path[-1]
            v = min(self.grid.neighbors(*u),key=lambda p:self.edge_cost(u,p)+self.g[p],default=None)
            if v is None or v in seen or self.edge_cost(u,v)+self.g[v] == inf:
                return []
            path.append(v)
            seen.add(v)
        return path

    def make_result(self,path):
        return SearchResult('D* Lite',bool(path),path,len(path)-1 if path else None,self.expanded,self.peak_open,self.runtime_ms,count_turns(path),self.replans)

    def initial_plan(self):
        def events():
            if self.grid.is_free(*self.s_goal) and self.s_goal not in self.blocked:
                self.rhs[self.s_goal] = 0
                self.insert(self.s_goal)
            yield from self.compute_events()
            self.initialized = True
            path = self.extract_path()
            self.result = self.make_result(path)
            yield SearchEvent('path' if path else 'nopath',data={'path':path,'cost':self.result.cost,'result':self.result,'reason':'终点被障碍完全隔离'})
        run = SearchRun(events())
        for event in run:
            self.runtime_ms = run.runtime_ms
            yield event

    def block(self,cell):
        self.blocked.add(cell)
        self.g[cell] = self.rhs[cell] = inf
        self.in_queue.pop(cell,None)
        for v in self.grid.neighbors(*cell):
            self.update_vertex(v)

    def unblock(self,cell):
        self.blocked.discard(cell)
        for v in self.grid.neighbors(*cell)+[cell]:
            self.update_vertex(v)

    def dynamic_events(self,new_blocked,reason='人员进入前方路径'):
        old_path = self.extract_path()
        new_blocked = set(new_blocked)
        if new_blocked == self.blocked:
            return
        # 必须先更新 km，再改变边，保证 UpdateVertex 使用新的键。
        started = perf_counter()
        self.km += manhattan(self.s_last,self.s_start)
        self.s_last = self.s_start
        added,removed = new_blocked-self.blocked,self.blocked-new_blocked
        for cell in sorted(added):
            self.block(cell)
        for cell in sorted(removed):
            self.unblock(cell)
        self.runtime_ms += (perf_counter()-started)*1000
        run = SearchRun(self.compute_events())
        yield from run
        self.runtime_ms += run.runtime_ms
        self.replans += 1
        path = self.extract_path()
        self.result = self.make_result(path)
        yield SearchEvent('replan', data={
            'old_path': old_path, 'new_path': path, 'reason': reason, 'result': self.result,
            'added': sorted(added), 'removed': sorted(removed), 'km': self.km,
        })

    def update_dynamic(self,new_blocked):
        old_path = self.extract_path()
        for _ in self.dynamic_events(new_blocked):
            continue
        return old_path,self.extract_path()

    def compute_shortest_path(self):
        started = perf_counter()
        for _ in self.compute_events():
            continue
        self.runtime_ms += (perf_counter()-started)*1000

    def move(self):
        path = self.extract_path()
        if not path:
            yield SearchEvent('nopath',data={'reason':'前方无可行路径'})
            return
        if len(path)>1:
            self.s_start = path[1]
            yield SearchEvent('move',*self.s_start,data={'agent':0})
        if self.s_start == self.s_goal:
            yield SearchEvent('done',data={'result':self.result})

def dstarlite(grid,start,goal):
    yield from DStarLite(grid,start,goal).initial_plan()
