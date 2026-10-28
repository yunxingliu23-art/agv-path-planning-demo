"""曼哈顿启发、一致启发函数、按较小 h 破平局。"""
from algorithms.base import best_first, SearchRun

def astar(grid, start, goal):
    yield from SearchRun(best_first(grid,start,goal,True))
