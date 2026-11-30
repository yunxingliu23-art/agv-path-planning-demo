"""固定四邻域栅格及三种可编辑地图。"""
import random
from collections import deque
from math import inf
from config import COLS, ROWS, DIRECTIONS, SEED, DEFAULT_GOAL_CELL

DEFAULT_OBSTACLES = [
    (4, 4, 23, 13),
    (27, 4, 45, 13),
    (49, 0, 63, 13),
    (4, 17, 23, 26),
    (27, 17, 36, 26),
    (39, 17, 48, 26),
    (52, 17, 60, 26),
    (0, 30, 23, 43),
    (27, 30, 36, 40),
    (40, 30, 48, 40),
    (52, 30, 60, 40),
    (0, 44, 60, 47),
]

class GridMap:
    COLS, ROWS = COLS, ROWS

    def __init__(self, obstacles=None, cols=None, rows=None):
        self.COLS = COLS if cols is None else int(cols)
        self.ROWS = ROWS if rows is None else int(rows)
        self.blocked = set()
        self.revision = 0
        for x1,y1,x2,y2 in DEFAULT_OBSTACLES if obstacles is None else obstacles:
            self.blocked.update((x,y) for x in range(x1,x2+1) for y in range(y1,y2+1)
                                if 0<=x<self.COLS and 0<=y<self.ROWS)

    def reset_default(self):
        default = GridMap()
        self.COLS, self.ROWS = default.COLS, default.ROWS
        self.blocked = default.blocked
        self.revision += 1

    def clone(self):
        result = GridMap([], self.COLS, self.ROWS)
        result.blocked = self.blocked.copy()
        return result

    def in_bounds(self, x, y):
        return 0 <= x < self.COLS and 0 <= y < self.ROWS

    def is_free(self, x, y):
        return self.in_bounds(x,y) and (x,y) not in self.blocked

    def set_blocked(self, x, y, blocked):
        if self.in_bounds(x,y):
            if blocked:
                self.blocked.add((x,y))
            else:
                self.blocked.discard((x,y))
            self.revision += 1

    def neighbors(self, x, y):
        return [(x+dx,y+dy) for dx,dy in DIRECTIONS if self.in_bounds(x+dx,y+dy)]

    def edge_cost(self, u, v):
        return 1 if self.is_free(*u) and self.is_free(*v) and sum(abs(a-b) for a,b in zip(u,v)) == 1 else inf

    def free_cells(self):
        return [(x,y) for y in range(self.ROWS) for x in range(self.COLS) if self.is_free(x,y)]

def component(grid, start):
    if not grid.is_free(*start):
        return set()
    seen, queue = {start}, deque([start])
    while queue:
        for v in grid.neighbors(*queue.popleft()):
            if v not in seen and grid.is_free(*v):
                seen.add(v)
                queue.append(v)
    return seen

def build_preset(name):
    if name == 'standard':
        return GridMap()
    if name == 'dense':
        grid = GridMap([(6+14*c,5+14*r,14+14*c,13+14*r) for c in range(4) for r in range(3)])
    elif name == 'open':
        seed = SEED
        while True:
            rng, grid = random.Random(seed), GridMap([])
            grid.blocked = {(x,y) for y in range(48) for x in range(64) if rng.random() < .15}
            grid.blocked.difference_update({(1,1),DEFAULT_GOAL_CELL})
            if DEFAULT_GOAL_CELL in component(grid,(1,1)):
                break
            seed += 1
    else:
        raise ValueError('未知地图预设')
    grid.blocked.difference_update({(1,1),DEFAULT_GOAL_CELL})
    assert DEFAULT_GOAL_CELL in component(grid,(1,1))
    return grid
