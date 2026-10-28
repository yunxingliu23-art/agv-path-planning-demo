"""多车起终点全部使用内部 (x,y) 坐标。"""
from dataclasses import dataclass
from config import COLOR_AGV

@dataclass
class AGVSpec:
    id: int
    color: tuple[int,int,int]
    start: tuple[int,int]
    goal: tuple[int,int]

def make_specs(pairs):
    return [AGVSpec(i,COLOR_AGV[i],start,goal) for i,(start,goal) in enumerate(pairs)]

def opposing():
    return make_specs([((2,19),(61,19)),((61,19),(2,19))])

def crossing():
    return make_specs([((7,19),(45,19)),((22,4),(22,32))])

def branching():
    return make_specs([((1,1),(30,32)),((1,3),(50,32)),((3,1),(61,42))])

SCENARIOS = {'对向冲突':opposing,'十字交叉':crossing,'同区域分流':branching}
