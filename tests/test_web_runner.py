"""Web 轨迹生成器的回归测试：不启动 HTTP 服务，直接测无头运行。"""
import json

import web_runner as wr


def _default():
    boot = wr.bootstrap()
    grid = wr.build_grid(boot['blocked'], boot['cols'], boot['rows'])
    return boot, grid, tuple(boot['start']), tuple(boot['goal'])


def test_bootstrap():
    boot = wr.bootstrap()
    assert (boot['cols'], boot['rows']) == (64, 48)
    assert boot['start'] == [1, 1] and boot['goal'] == [62, 42]
    assert boot['presets']['standard']['blocked'] == boot['blocked']
    assert {'standard', 'dense', 'open'} <= set(boot['presets'])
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
    assert costs == [102, 102, 102]


def test_dstarlite_replans_with_people():
    boot, grid, start, goal = _default()
    trace = wr.run_single(
        grid, start, goal, 'dstarlite',
        {'enabled': True, 'count': boot['defaults']['people'],
         'period': boot['defaults']['period'], 'seed': boot['defaults']['seed']},
    )
    assert trace['execution']['metrics']['replans'] > 0
    assert trace['execution']['done']


def test_search_trace_exposes_queue_calculation_and_repairs():
    _, grid, start, goal = _default()
    for algorithm in ('dijkstra', 'astar'):
        trace = wr.run_single(grid, start, goal, algorithm, {'enabled': False})
        expand, opened = trace['search']['events'][:2]
        assert (expand['kind'], expand['g']) == ('expand', 0)
        assert (opened['kind'], opened['g'], opened['parent']) == ('open', 1, list(start))
        assert opened['previous_g'] is None
        if algorithm == 'astar':
            assert opened['h'] == wr.manhattan((opened['x'], opened['y']), goal)

    trace = wr.run_single(grid, start, goal, 'dstarlite', {'seed': 4})
    first = trace['search']['events'][0]
    assert (first['x'], first['y']) == goal
    assert (first['previous_g'], first['rhs'], first['g'], first['km']) == (None, 0, 0, 0)
    assert first['key'] == [wr.manhattan(start, goal), 0]
    repairs = trace['execution']['replans']
    assert repairs and all(item['added'] or item['removed'] for item in repairs)
    assert all('rhs' in item for item in trace['execution']['events'] if item['kind'] == 'expand')
    json.dumps(trace, allow_nan=False)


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


def test_whca_trace_reports_real_window_reservations():
    boot, grid, _, _ = _default()
    trace = wr.run_multi(grid, boot['scenarios']['十字交叉'], {'enabled': False})
    frames = trace['multi']['ticks'][1:]
    assert frames
    rejected = 0
    for tick in frames:
        plan = tick['planning']
        assert plan['start_t'] + 1 == tick['t']
        for agent, path in plan['reservations'].items():
            assert len(path) == plan['window']
            assert list(path[1]) == tick['positions'][str(agent)]
        for report in plan['reports'].values():
            last = report['last']
            assert last['g'] == last['t'] - plan['start_t']
            assert last['f'] == last['g'] + last['h']
            rejected += report['rejected']
    assert rejected == trace['multi']['metrics']['conflicts_resolved'] > 0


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
