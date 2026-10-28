from grid_map import GridMap, DEFAULT_OBSTACLES, component, build_preset

def test_default_map():
    grid = GridMap()
    assert (grid.COLS,grid.ROWS) == (64,48)
    assert len(grid.blocked) == sum((c-a+1)*(d-b+1) for a,b,c,d in DEFAULT_OBSTACLES)
    assert len(component(grid,(1,1))) == 1544
    assert (60,37) in component(grid,(1,1))
    assert all(grid.is_free(x,y) for x in range(64) for y in list(range(17,22))+[32])
    assert all(grid.is_free(x,y) for x in range(20,25) for y in range(33))
    assert all(grid.is_free(x,y) for x in range(33,38) for y in range(17,43))
    assert all(grid.is_free(x,y) for x in range(46,51) for y in range(43))
    assert all(grid.is_free(x,y) for x in range(59,64) for y in range(48))
    assert all(grid.is_free(x,y) for x in range(25) for y in range(43,48))

def test_presets():
    for name in ['dense','open']:
        assert (60,37) in component(build_preset(name),(1,1))

def test_neighbors_include_obstacles():
    grid = GridMap([])
    grid.set_blocked(2,1,True)
    assert grid.neighbors(1,1) == [(1,0),(2,1),(1,2),(0,1)]
