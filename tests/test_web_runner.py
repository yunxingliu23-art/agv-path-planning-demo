"""Web 轨迹生成器的回归测试：不启动 HTTP 服务，直接测无头运行。"""
import web_runner as wr


def _default():
    boot = wr.bootstrap()
    grid = wr.build_grid(boot['blocked'], boot['cols'], boot['rows'])
    return boot, grid, tuple(boot['start']), tuple(boot['goal'])


def test_bootstrap():
    boot = wr.bootstrap()
    assert (boot['cols'], boot['rows']) == (64, 48)
    assert boot['start'] == [1, 1] and boot['goal'] == [63, 41]
    assert {'teacher', 'dense', 'open'} <= set(boot['presets'])
    assert {'对向冲突', '十字交叉', '同区域分流'} <= set(boot['scenarios'])
    assert boot['defaults']['people'] == 5


def test_single_algorithms_agree():
    boot, grid, start, goal = _default()
    people = {'enabled': False, 'count': 0, 'period': 2, 'seed': 4}
    costs = []
    for algorithm in ('dijkstra', 'astar', 'dstarlite'):
        trace = wr.run_single(grid, start, goal, algorithm, people)
        assert trace['ok'] and trace['search']['metrics']['found']
        assert trace['execution']['done']
        assert trace['search']['path'][0] == list(start)
        assert trace['search']['path'][-1] == list(goal)
        costs.append(trace['search']['metrics']['cost'])
    assert len(set(costs)) == 1


def test_dstarlite_replans_with_people():
    _, grid, start, goal = _default()
    trace = wr.run_single(
        grid, start, goal, 'dstarlite',
        {'enabled': True, 'count': 5, 'period': 2, 'seed': 4},
    )
    assert trace['execution']['metrics']['replans'] > 0
    assert trace['execution']['done']


def test_multi_crossing_is_conflict_free():
    boot, grid, _, _ = _default()
    trace = wr.run_multi(
        grid, boot['scenarios']['十字交叉'],
        {'enabled': False, 'count': 0, 'period': 2, 'seed': 1},
        False,
    )
    assert trace['multi']['done']
    assert trace['multi']['metrics']['arrived'] == 2
    assert not trace['multi']['conflicts']


def test_independent_mode_reports_conflict():
    boot, grid, _, _ = _default()
    trace = wr.run_multi(
        grid, boot['scenarios']['十字交叉'],
        {'enabled': False, 'count': 0, 'period': 2, 'seed': 1},
        True,
    )
    assert trace['multi']['stopped']
    assert trace['multi']['conflict_count'] > 0
    assert trace['multi']['conflicts']
    # 冲突 tick 必须被写进 ticks，前端才能播到冲突位置
    assert trace['multi']['ticks'][-1]['t'] == trace['multi']['conflicts'][0]['t']


def test_compare_costs_equal():
    _, grid, start, goal = _default()
    results = wr.compare(grid, start, goal)
    assert [item['algorithm'] for item in results] == ['Dijkstra', 'A*', 'D* Lite']
    assert len({item['cost'] for item in results}) == 1


def test_custom_small_map():
    grid = wr.build_grid([[8, 2], [8, 3], [8, 4], [8, 6], [8, 7]], 16, 12)
    trace = wr.run_single(
        grid, (1, 1), (14, 10), 'astar',
        {'enabled': False, 'count': 0, 'period': 2, 'seed': 1},
    )
    assert trace['ok'] and trace['search']['metrics']['found']
    assert trace['cols'] == 16 and trace['rows'] == 12
    assert trace['search']['path'][-1] == [14, 10]
