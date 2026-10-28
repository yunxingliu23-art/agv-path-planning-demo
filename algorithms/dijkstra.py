"""单位边权 Dijkstra，堆中保留过期项并惰性删除。"""
from algorithms.base import best_first, SearchRun

def dijkstra(grid, start, goal):
    yield from SearchRun(best_first(grid,start,goal,False))
