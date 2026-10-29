from grid_map import GridMap, DEFAULT_OBSTACLES, component, build_preset

def test_default_map():
    grid = GridMap()
    assert (grid.COLS,grid.ROWS) == (64,48)
    assert len(grid.blocked) == sum((c-a+1)*(d-b+1) for a,b,c,d in DEFAULT_OBSTACLES)
    assert len(component(grid,(1,1))) == 991
    assert (63,41) in component(grid,(1,1))
    # 顶部外边距和两条横向通道
    assert all(grid.is_free(x,y) for x in range(64) for y in (0,1,2,17,18,19,34,35))
    # 左侧外边距（左下大块从第 36 行开始贴左边界）
    assert all(grid.is_free(x,y) for x in range(2) for y in range(36))
    # 竖向通道
    assert all(grid.is_free(x,y) for x in range(26,29) for y in range(3,34))
    assert all(grid.is_free(x,y) for x in range(39,42) for y in range(20,34))
    assert all(grid.is_free(x,y) for x in range(49,52) for y in range(3,17))
    assert all(grid.is_free(x,y) for x in range(52,55) for y in range(20,34))
    # 右边界只在三个缺口处可走，B 在右下缺口
    assert all(grid.is_free(63,y) for y in list(range(0,3))+list(range(17,20))+list(range(34,45)))
    # 底部横带和左下大块把外圈切断
    assert all(not grid.is_free(x,45) for x in range(31,64))
    assert all(not grid.is_free(x,36) for x in range(0,31))

def test_presets():
    for name in ['dense','open']:
        assert (63,41) in component(build_preset(name),(1,1))

def test_neighbors_include_obstacles():
    grid = GridMap([])
    grid.set_blocked(2,1,True)
    assert grid.neighbors(1,1) == [(1,0),(2,1),(1,2),(0,1)]
