"""固定四邻域栅格及三种可编辑地图。"""
import random
from collections import deque
from math import inf
from config import COLS, ROWS, DIRECTIONS, SEED

DEFAULT_OBSTACLES = [
    (5,5,19,16),    # 左上大块
    (5,22,19,31),   # 左中大块
    (5,33,24,42),   # 左下大块
    (25,5,45,16),   # 顶部中间宽块（照片里是一整块，不是两块）
    (25,22,32,31),  # 中左
    (25,33,32,42),  # 底左，与左下大块相邻
    (38,22,45,31),  # 中右
    (38,33,45,42),  # 底中
    (51,5,58,16),   # 右上
    (51,22,58,31),  # 右中
    (51,33,58,42),  # 右下
    (25,43,58,47),  # 底部横带
]

class GridMap:
    COLS, ROWS = COLS, ROWS

    def __init__(self, obstacles=None):
        self.blocked = set()
        self.revision = 0
        for x1,y1,x2,y2 in DEFAULT_OBSTACLES if obstacles is None else obstacles:
            self.blocked.update((x,y) for x in range(x1,x2+1) for y in range(y1,y2+1))

    def reset_default(self):
        self.blocked = GridMap().blocked
        self.revision += 1

    def clone(self):
        result = GridMap([])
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
    if name == 'teacher':
        return GridMap()
    if name == 'dense':
        grid = GridMap([(6+14*c,5+14*r,14+14*c,13+14*r) for c in range(4) for r in range(3)])
    elif name == 'open':
        seed = SEED
        while True:
            rng, grid = random.Random(seed), GridMap([])
            grid.blocked = {(x,y) for y in range(48) for x in range(64) if rng.random() < .15}
            grid.blocked.difference_update({(1,1),(60,37)})
            if (60,37) in component(grid,(1,1)):
                break
            seed += 1
    else:
        raise ValueError('未知地图预设')
    grid.blocked.difference_update({(1,1),(60,37)})
    assert (60,37) in component(grid,(1,1))
    return grid
