import random
import pytest
from algorithms.astar import astar
from algorithms.dijkstra import dijkstra
from algorithms.base import consume, manhattan
from grid_map import GridMap
from config import DEFAULT_GOAL_CELL, DEFAULT_START_CELL
from benchmark import random_map

def assert_path(grid, result, start, goal):
    assert result.found and result.path[0] == start and result.path[-1] == goal
    assert result.cost == len(result.path)-1
    assert all(grid.is_free(*p) for p in result.path)
    assert all(manhattan(a,b)==1 for a,b in zip(result.path,result.path[1:]))

@pytest.mark.parametrize('seed',range(30))
def test_dijkstra_astar_equal_cost(seed):
    grid,cells = random_map(seed,[.3,.4,.5][seed%3])
    rng = random.Random(seed)
    for _ in range(5):
        start,goal = rng.sample(cells,2)
        a,d = consume(astar(grid,start,goal)),consume(dijkstra(grid,start,goal))
        assert a.cost == d.cost
        assert_path(grid,a,start,goal)
        assert_path(grid,d,start,goal)

def test_path_valid():
    for algorithm in [astar,dijkstra]:
        grid = GridMap()
        assert_path(grid, consume(algorithm(grid, DEFAULT_START_CELL, DEFAULT_GOAL_CELL)), DEFAULT_START_CELL, DEFAULT_GOAL_CELL)

def test_no_path():
    grid = GridMap([])
    for p in grid.neighbors(20,20):
        grid.set_blocked(*p,True)
    for algorithm in [astar,dijkstra]:
        r = consume(algorithm(grid,(1,1),(20,20)))
        assert not r.found and r.expanded > 0

def test_same_and_blocked():
    for algorithm in [astar,dijkstra]:
        assert consume(algorithm(GridMap(),(1,1),(1,1))).cost == 0
        assert not consume(algorithm(GridMap(),(5,5),(1,1))).found

from algorithms.dstarlite import DStarLite, dstarlite
from people import PeopleSimulator

@pytest.mark.parametrize('seed',range(8))
def test_dstarlite_initial_equals_astar(seed):
    grid,cells = random_map(seed,.3)
    start,goal = random.Random(seed).sample(cells,2)
    result = consume(dstarlite(grid,start,goal))
    assert result.cost == consume(astar(grid,start,goal)).cost
    assert_path(grid,result,start,goal)

def test_dstarlite_dynamic_replan():
    grid = GridMap()
    planner = DStarLite(grid, DEFAULT_START_CELL, DEFAULT_GOAL_CELL)
    result = consume(planner.initial_plan())
    blocked = result.path[10]
    _,path = planner.update_dynamic({blocked})
    modified = grid.clone()
    modified.set_blocked(*blocked,True)
    assert blocked not in path
    assert len(path)-1 == consume(astar(modified,planner.s_start,planner.s_goal)).cost
    assert planner.replans == 1
    assert planner.expanded == result.expanded
    planner.s_start = path[8]
    _,path = planner.update_dynamic(set())
    assert planner.km > 0
    assert len(path)-1 == consume(astar(grid,planner.s_start,planner.s_goal)).cost

def test_people_never_overlap():
    grid = GridMap()
    agvs = {DEFAULT_START_CELL, DEFAULT_GOAL_CELL}
    sim = PeopleSimulator(grid,20,random.Random(8),lambda:agvs,agvs)
    for _ in range(500):
        sim.step()
        positions = sim.positions()
        assert len(positions) == len(set(positions))
        assert all(grid.is_free(*p) and p not in agvs for p in positions)

from algorithms.whca_star import WHCAStar, detect_conflicts
from scenarios import crossing, opposing, branching

@pytest.mark.parametrize('scenario',[crossing,opposing,branching])
def test_whca_no_conflict(scenario):
    planner = WHCAStar(GridMap(),scenario())
    while not planner.done and not planner.stopped:
        planner.step()
    assert planner.done, (planner.message,planner.positions)
    for old,new in zip(planner.positions_history,planner.positions_history[1:]):
        assert not detect_conflicts(old,new)
        assert all(manhattan(old[a],new[a])<=1 for a in old)
    assert planner.result.soc == sum(planner.arrival.values())
    assert planner.result.makespan == max(planner.arrival.values())

def test_whca_duplicate_goal_rejected():
    agents = crossing()
    agents[1].goal = agents[0].goal
    with pytest.raises(ValueError,match='终点不能重复'):
        WHCAStar(GridMap(),agents)

def test_independent_conflict():
    planner = WHCAStar(GridMap(),crossing(),independent=True)
    for _ in range(40):
        planner.step()
        if planner.stopped:
            break
    assert planner.conflict_count>0
    assert planner.conflicts[0]['kind']=='vertex'

@pytest.mark.parametrize('seed',range(6))
def test_dynamic_repeated_moving_start(seed):
    grid,cells = random_map(100+seed,.3)
    rng = random.Random(seed)
    start,goal = rng.sample(cells,2)
    planner = DStarLite(grid,start,goal)
    consume(planner.initial_plan())
    blocked = set()
    for _ in range(12):
        path = planner.extract_path()
        if len(path)>5:
            planner.s_start = path[1]
            blocked = {path[rng.randrange(3,len(path)-1)]}
        else:
            blocked = set()
        _,path = planner.update_dynamic(blocked)
        modified = grid.clone()
        modified.blocked.update(blocked)
        expected = consume(astar(modified,planner.s_start,goal))
        assert bool(path)==expected.found
        if path:
            assert len(path)-1==expected.cost
            assert all(p not in blocked for p in path)

@pytest.mark.parametrize('seed',range(5))
def test_multi_people_safety(seed):
    grid = GridMap()
    specs = branching()
    planner = WHCAStar(grid,specs)
    people = PeopleSimulator(grid,5,random.Random(seed),lambda:list(planner.positions.values()),{p for a in specs for p in (a.start,a.goal)})
    planner.people = people
    while not planner.done and not planner.stopped:
        planner.step()
        assert not set(planner.positions.values()) & set(people.positions())
    assert planner.done
