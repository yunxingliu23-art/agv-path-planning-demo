"""可复现的连通随机地图与三种静态算法的批量对比。"""
import random
import csv
from statistics import mean
from pathlib import Path
from grid_map import GridMap, component
from config import SEED

def random_map(seed, density):
    rng, grid = random.Random(seed), GridMap([])
    grid.blocked = {(x,y) for y in range(1,47) for x in range(1,63) if rng.random() < density}
    remaining, largest = set(grid.free_cells()), set()
    while remaining:
        region = component(grid,min(remaining))
        remaining.difference_update(region)
        if len(region) > len(largest):
            largest = region
    return grid, sorted(largest)

def run_benchmark(output=None):
    from algorithms.base import consume
    from algorithms.dijkstra import dijkstra
    from algorithms.astar import astar
    from algorithms.dstarlite import dstarlite
    maps = [('standard',len(GridMap().blocked)/3072,GridMap(),sorted(component(GridMap(),(1,1))))]
    for i in range(20):
        density = [.3,.4,.5][i%3]
        grid,cells = random_map(SEED+i,density)
        maps.append((f'random_{i+1:02}',density,grid,cells))
    records = []
    rng = random.Random(SEED)
    for map_id,density,grid,cells in maps:
        for pair in range(5):
            start,goal = rng.sample(cells,2)
            results = [consume(algorithm(grid,start,goal)) for algorithm in (dijkstra,astar,dstarlite)]
            assert all(r.found for r in results)
            assert results[0].cost == results[1].cost == results[2].cost, (map_id,start,goal)
            for r in results:
                records.append(dict(map_id=map_id,pair_id=pair+1,density=density,algorithm=r.algorithm,found=r.found,cost=r.cost,expanded=r.expanded,peak_open=r.peak_open,runtime_ms=round(r.runtime_ms,4),turns=r.turns))
    output = Path(output) if output else Path(__file__).parent/'benchmark_results.csv'
    with output.open('w',newline='',encoding='utf-8-sig') as stream:
        writer = csv.DictWriter(stream,fieldnames=list(records[0]))
        writer.writeheader()
        writer.writerows(records)
    print('地图数：21；起终点组数：105；记录数：315')
    print('算法       平均扩展数    平均耗时(ms)    平均路径代价')
    for algorithm in ('Dijkstra','A*','D* Lite'):
        rows = [r for r in records if r['algorithm']==algorithm]
        print(f"{algorithm:<10} {mean(r['expanded'] for r in rows):>10.1f} {mean(r['runtime_ms'] for r in rows):>14.2f} {mean(r['cost'] for r in rows):>15.1f}")
    print('断言通过：105 组 Dijkstra / A* / D* Lite 路径代价完全一致')
    print(f'已输出：{output.name}')
    return records

if __name__ == '__main__':
    run_benchmark()
