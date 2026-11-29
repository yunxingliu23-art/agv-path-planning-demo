"""滚动窗口时空 A*、动态优先级及安全预约表。"""
from dataclasses import dataclass, field
from itertools import count, combinations
from math import inf
import heapq
from algorithms.base import SearchEvent, manhattan, reconstruct
from algorithms.astar import astar
from config import WHCA_WINDOW
from metrics import MultiAgentResult

@dataclass
class ReservationTable:
    vertex: dict = field(default_factory=dict)
    edge: dict = field(default_factory=dict)
    goals: dict = field(default_factory=dict)

    def reserve(self,agent,path,start_t,window):
        padded = path + [path[-1]]*(window-len(path))
        for offset,cell in enumerate(padded):
            self.vertex[(*cell,start_t+offset)] = agent
            if offset:
                self.edge[(*padded[offset-1],*cell,start_t+offset)] = agent

    def remove_agent(self,agent):
        self.vertex = {key:owner for key,owner in self.vertex.items() if owner != agent}
        self.edge = {key:owner for key,owner in self.edge.items() if owner != agent}

    def blocker(self, agent, u, v, t):
        owners = (
            ('vertex', self.vertex.get((*v, t))),
            ('edge', self.edge.get((*u, *v, t))),
            ('swap', self.edge.get((*v, *u, t))),
            ('goal', self.goals.get(v)),
        )
        return next(((kind, owner) for kind, owner in owners if owner is not None and owner != agent), None)

    def conflicts(self, agent, u, v, t):
        return self.blocker(agent, u, v, t) is not None

def detect_conflicts(previous,current):
    conflicts = []
    for a,b in combinations(current,2):
        if current[a] == current[b]:
            conflicts.append({'kind':'vertex','agents':(a,b),'cells':[current[a]]})
        elif current[a] == previous[b] and current[b] == previous[a]:
            conflicts.append({'kind':'edge','agents':(a,b),'cells':[current[a],current[b]]})
    return conflicts

class WHCAStar:
    def __init__(self,grid,agents,window=WHCA_WINDOW,people=None,independent=False,trace=False):
        if not 1 <= len(agents) <= 5:
            raise ValueError('AGV 数量必须在 1–5 之间')
        if len({a.goal for a in agents}) != len(agents):
            raise ValueError('多台 AGV 的终点不能重复')
        if len({a.start for a in agents}) != len(agents):
            raise ValueError('多台 AGV 的起点不能完全相同')
        if any(not grid.is_free(*p) for a in agents for p in (a.start,a.goal)):
            raise ValueError('起点/终点不能位于障碍物上')
        self.grid,self.agents,self.window,self.people = grid,{a.id:a for a in agents},window,people
        self.independent = independent
        self.positions = {a.id:a.start for a in agents}
        self.positions_history = [self.positions.copy()]
        self.priority = list(self.positions)
        self.arrival = {a.id:0 for a in agents if a.start==a.goal}
        self.tick,self.waits,self.windows,self.conflicts_resolved = 0,0,0,0
        self.wait_count = {a.id:0 for a in agents}
        self.stalled,self.rotated,self.stopped = 0,False,False
        self.message,self.conflicts,self.conflict_count = '',[],0
        self.table,self.plans,self.independent_paths = ReservationTable(),{},{}
        self.trace = trace
        self.planning_frame = None

    @property
    def done(self):
        return len(self.arrival) == len(self.agents)

    @property
    def result(self):
        return MultiAgentResult(len(self.agents),len(self.arrival),max(self.arrival.values(),default=0) if self.done else self.tick,sum(self.arrival.values())+self.tick*(len(self.agents)-len(self.arrival)),self.waits,self.windows,self.conflicts_resolved)

    def static_search(self,start,goal):
        result = None
        for event in astar(self.grid,start,goal):
            if 'result' in event.data:
                result = event.data['result']
            yield SearchEvent('expand',data={'internal':True})
        return result

    def space_time_search(self,agent,people,predictions,report=None):
        start,goal = self.positions[agent],self.agents[agent].goal
        sequence = count()
        first = (*start,self.tick)
        heap = [(manhattan(start,goal),manhattan(start,goal),next(sequence),first)]
        seen,parent = {first},{}
        best,best_h = None,inf
        end_t = self.tick+self.window-1
        while heap:
            score,h,_,state = heapq.heappop(heap)
            u,t = state[:2],state[2]
            if report is not None:
                report['expanded'] += 1
                report['last'] = {'cell': u, 't': t, 'g': t-self.tick, 'h': h, 'f': score}
            yield SearchEvent('expand',*u,data={'internal':True})
            if u == goal and all(not self.table.conflicts(agent,u,u,future) for future in range(t+1,end_t+1)):
                best = state
                break
            if t == end_t:
                if h < best_h:
                    best,best_h = state,h
                # 堆按 f 排序，终层的第一个就是最小 h；所有未弹出节点的 f 不会更小。
                break
            for v in [u]+self.grid.neighbors(*u):
                if not self.grid.is_free(*v) or v in people or (t==self.tick and v in predictions):
                    continue
                blocker = self.table.blocker(agent, u, v, t+1)
                if blocker is not None:
                    self.conflicts_resolved += 1
                    if report is not None:
                        report['rejected'] += 1
                        if report['example'] is None:
                            kind, owner = blocker
                            report['example'] = {'from': u, 'to': v, 't': t+1, 'kind': kind, 'owner': owner}
                    continue
                nxt = (*v,t+1)
                if nxt in seen:
                    continue
                seen.add(nxt)
                parent[nxt] = state
                distance = manhattan(v,goal)
                heapq.heappush(heap,(t+1-self.tick+distance,distance,next(sequence),nxt))
        if best is None:
            return [start]*self.window
        return [state[:2] for state in reconstruct(parent,best)]

    def tick_events(self):
        if self.done or self.stopped:
            return
        if self.people:
            self.people.step()
        people = set(self.people.positions()) if self.people else set()
        predictions = {p for path in self.people.predicted(1).values() for p in path} if self.people else set()
        active = [agent for agent in self.priority if agent not in self.arrival]
        previous = self.positions.copy()
        if self.independent:
            for agent in active:
                if agent not in self.independent_paths:
                    result = yield from self.static_search(self.positions[agent],self.agents[agent].goal)
                    self.independent_paths[agent] = result.path
                path = self.independent_paths[agent]
                if len(path)>1 and path[1] not in people:
                    self.positions[agent] = path[1]
                    self.independent_paths[agent] = path[1:]
        else:
            lengths = {}
            for agent in active:
                result = yield from self.static_search(self.positions[agent],self.agents[agent].goal)
                lengths[agent] = result.cost if result.found else inf
            # 稳定插入排序，只有超过两步的差距才交换。
            for i in range(1,len(active)):
                j = i
                while j>0 and lengths[active[j]]>lengths[active[j-1]]+2:
                    active[j],active[j-1] = active[j-1],active[j]
                    j -= 1
            promoted = [a for a in active if self.wait_count[a]>=8]
            active = promoted+[a for a in active if a not in promoted]
            for agent in promoted:
                self.wait_count[agent] = 0
            if self.stalled>=12:
                if self.rotated:
                    self.stopped,self.message = True,'检测到死锁，已停止'
                    return
                active = active[1:]+active[:1]
                self.rotated,self.stalled = True,0
                self.wait_count = dict.fromkeys(self.wait_count,0)
            self.priority = active+[a for a in self.priority if a in self.arrival]
            self.table = ReservationTable(goals={self.agents[a].goal:a for a in self.arrival})
            # 为尚未规划的车辆保留原地等待，保证低优先级永远存在安全后备动作。
            for agent,pos in self.positions.items():
                self.table.reserve(agent,[pos],self.tick,self.window)
            self.plans = {}
            reports = {}
            for agent in active:
                self.table.remove_agent(agent)
                report = {'expanded': 0, 'rejected': 0, 'example': None} if self.trace else None
                path = yield from self.space_time_search(agent,people,predictions,report)
                if report is not None:
                    reports[agent] = report
                self.plans[agent] = path+[path[-1]]*(self.window-len(path))
                self.table.reserve(agent,path,self.tick,self.window)
            if self.trace:
                self.planning_frame = {
                    'start_t': self.tick, 'window': self.window, 'order': active.copy(), 'reports': reports,
                    'reservations': {agent: self.plans.get(agent, [pos]*self.window) for agent,pos in self.positions.items()},
                }
            for agent in active:
                self.positions[agent] = self.plans[agent][1]
            self.windows += 1
        self.tick += 1
        self.conflicts = detect_conflicts(previous,self.positions)
        self.conflict_count += len(self.conflicts)
        self.positions_history.append(self.positions.copy())
        if self.conflicts:
            self.stopped = True
            self.message = '独立规划检测到冲突' if self.independent else '协同规划安全校验失败，已停止'
        for conflict in self.conflicts:
            yield SearchEvent('conflict',data=conflict)
        if self.conflicts:
            return
        for agent in active:
            waiting = self.positions[agent] == previous[agent]
            self.wait_count[agent] = self.wait_count[agent]+1 if waiting else 0
            self.waits += int(waiting)
            if self.positions[agent] == self.agents[agent].goal:
                self.arrival[agent] = self.tick
        if all(self.positions[a]==previous[a] for a in active):
            self.stalled += 1
        else:
            self.stalled,self.rotated = 0,False
        yield SearchEvent('tick',data={'positions':self.positions.copy()})
        if self.done:
            yield SearchEvent('done',data={'result':self.result})
        elif self.tick>=500:
            self.stopped,self.message = True,'检测到死锁，已停止'

    def step(self):
        events = list(self.tick_events())
        if self.conflicts and not self.independent:
            raise AssertionError('协同算法产生冲突')
        return events
