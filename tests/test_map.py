from grid_map import GridMap, DEFAULT_OBSTACLES, component, build_preset
from config import DEFAULT_GOAL_CELL, DEFAULT_START_CELL

def test_default_map():
    grid = GridMap()
    assert (grid.COLS,grid.ROWS) == (64,48)
    assert len(grid.blocked) == sum((c-a+1)*(d-b+1) for a,b,c,d in DEFAULT_OBSTACLES)
    assert len(grid.blocked) == 1978
    region = component(grid, DEFAULT_START_CELL)
    assert DEFAULT_GOAL_CELL in region
    assert len(region) == len(grid.free_cells()) == 1094
    assert all(grid.is_free(x, y) for x in range(64) for y in (*range(14, 17), *range(27, 30)))
    assert all(grid.is_free(x, y) for x in range(24, 27) for y in range(44))
    assert all(grid.is_free(x, y) for x in range(61, 64) for y in range(14, 48))
    assert all(not grid.is_free(x, y) for x in range(49, 64) for y in range(14))
    assert all(not grid.is_free(x, y) for x in range(24) for y in range(30, 48))
    assert all(not grid.is_free(x, y) for x in range(61) for y in range(44, 48))

def test_presets():
    for name in ['dense','open']:
        assert DEFAULT_GOAL_CELL in component(build_preset(name), DEFAULT_START_CELL)

def test_neighbors_include_obstacles():
    grid = GridMap([])
    grid.set_blocked(2,1,True)
    assert grid.neighbors(1,1) == [(1,0),(2,1),(1,2),(0,1)]
