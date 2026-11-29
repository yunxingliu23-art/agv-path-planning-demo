"""多车起终点全部使用内部 (x,y) 坐标。"""
from dataclasses import dataclass
from config import COLOR_AGV, DEFAULT_GOAL_CELL

@dataclass
class AGVSpec:
    id: int
    color: tuple[int,int,int]
    start: tuple[int,int]
    goal: tuple[int,int]

def make_specs(pairs):
    return [AGVSpec(i,COLOR_AGV[i],start,goal) for i,(start,goal) in enumerate(pairs)]

def opposing():
    return make_specs([((2,15),(61,15)),((61,15),(2,15))])

def crossing():
    return make_specs([((13,15),(45,15)),((25,3),(25,27))])

def branching():
    return make_specs([((1,1),(30,28)),((1,3),(50,28)),((3,1),DEFAULT_GOAL_CELL)])

SCENARIOS = {'对向冲突':opposing,'十字交叉':crossing,'同区域分流':branching}
