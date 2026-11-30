"""无头运行四种算法，生成 Web 前端可回放的轨迹。

坐标约定：本模块内部一律使用 (x, y)，0-based；Web 前端负责和
(行, 列) 1-based 的显示坐标互转。
"""
from __future__ import annotations

import random
from math import isfinite

from config import COLOR_AGV, DEFAULT_GOAL, DEFAULT_START, SEED
from grid_map import GridMap, build_preset
from algorithms.astar import astar
from algorithms.dijkstra import dijkstra
from algorithms.dstarlite import DStarLite
from algorithms.base import manhattan
from algorithms.whca_star import WHCAStar
from people import PeopleSimulator
from scenarios import AGVSpec, SCENARIOS

ALGORITHM_NAMES = {
    'dijkstra': 'Dijkstra',
    'astar': 'A*',
    'dstarlite': 'D* Lite',
    'whca': 'WHCA*',
    'independent': '独立 A*（对照）',
}
MAX_SINGLE_TICKS = 1200
MAX_MULTI_TICKS = 500
WEB_DEMO_SEED = 4


def display_to_internal(cell):
    """(行, 列) 1-based -> (x, y) 0-based。"""
    return int(cell[1]) - 1, int(cell[0]) - 1


def internal_to_display(cell):
    return int(cell[1]) + 1, int(cell[0]) + 1


def build_grid(blocked, cols=64, rows=48):
    grid = GridMap([], cols, rows)
    grid.blocked = {(int(x), int(y)) for x, y in blocked
                    if 0 <= int(x) < cols and 0 <= int(y) < rows}
    return grid


def result_dict(result):
    return {
        'algorithm': result.algorithm,
        'found': bool(result.found),
        'cost': result.cost if result.cost is None or isfinite(result.cost) else None,
        'expanded': result.expanded,
        'peak_open': result.peak_open,
        'runtime_ms': round(result.runtime_ms, 3) if isfinite(result.runtime_ms) else None,
        'turns': result.turns,
        'replans': result.replans,
    }


def event_dict(event):
    data = event.data or {}
    item = {
        'kind': event.kind,
        'x': event.x,
        'y': event.y,
        'g': event.g if isfinite(event.g) else None,
        'h': event.h if isfinite(event.h) else None,
        'parent': list(event.parent) if event.parent is not None else None,
    }
    for key in ('expanded', 'peak_open', 'repair', 'km'):
        if key in data:
            item[key] = data[key]
    if 'key' in data:
        item['key'] = [part if isfinite(part) else None for part in data['key']]
    for key in ('previous_g', 'rhs'):
        if key in data:
            item[key] = data[key] if isfinite(data[key]) else None
    if event.kind in ('path', 'nopath'):
        item['path'] = [list(p) for p in data.get('path', [])]
        item['cost'] = data.get('cost')
        item['reason'] = data.get('reason')
    elif event.kind == 'replan':
        item['old_path'] = [list(p) for p in data.get('old_path', [])]
        item['new_path'] = [list(p) for p in data.get('new_path', [])]
        item['reason'] = data.get('reason')
        item['added'] = data.get('added', [])
        item['removed'] = data.get('removed', [])
    elif event.kind == 'move':
        item['agent'] = data.get('agent', 0)
    elif event.kind == 'tick':
        item['positions'] = {str(k): list(v) for k, v in data.get('positions', {}).items()}
    elif event.kind == 'conflict':
        item['conflict_kind'] = data.get('kind')
        item['agents'] = list(data.get('agents', ()))
        item['cells'] = [list(c) for c in data.get('cells', [])]
    return item


def _make_people(grid, cfg, provider, forbidden):
    enabled = bool(cfg.get('enabled', True))
    count = max(0, min(20, int(cfg.get('count', 5)))) if enabled else 0
    period = max(1, min(3, int(cfg.get('period', 2))))
    seed = int(cfg.get('seed', SEED))
    sim = PeopleSimulator(grid, count, random.Random(seed), provider, forbidden)
    for person in sim.people:
        person.move_period = period
        person.phase %= period
    return sim


def _people_cells(people):
    return [list(p) for p in people.positions()]


def _collect_search(gen):
    events, result = [], None
    for event in gen:
        events.append(event_dict(event))
        if 'result' in event.data:
            result = event.data['result']
    if result is None:
        raise ValueError('算法没有产出结果')
    return events, result


def run_single(grid, start, goal, algorithm, people_cfg):
    if not grid.is_free(*start):
        raise ValueError('起点不能位于障碍物上')
    if not grid.is_free(*goal):
        raise ValueError('终点不能位于障碍物上')

    holder = {'pos': start}
    forbidden = {start, goal}
    people = _make_people(grid, people_cfg, lambda: [holder['pos']], forbidden)
    initial_people = _people_cells(people)

    dstar = None
    if algorithm == 'dstarlite':
        dstar = DStarLite(grid, start, goal)
        dstar.blocked = set(people.positions())
        events, result = _collect_search(dstar.initial_plan())
    elif algorithm == 'dijkstra':
        events, result = _collect_search(dijkstra(grid, start, goal))
    elif algorithm == 'astar':
        events, result = _collect_search(astar(grid, start, goal))
    else:
        raise ValueError('单 AGV 模式只支持 Dijkstra、A*、D* Lite')

    initial_result = result
    initial_path = [list(p) for p in (result.path or [start])]
    ticks = [{
        't': 0,
        'position': list(start),
        'people': initial_people,
        'path': initial_path,
        'replans': 0,
        'waiting': False,
    }]
    replans = []
    exec_events = []
    position = start
    done = bool(result.found and start == goal)
    final_result = result

    if result.found and algorithm in ('dijkstra', 'astar'):
        path, index = list(result.path), 0
        for tick in range(1, MAX_SINGLE_TICKS + 1):
            people.step()
            current_people = _people_cells(people)
            if index + 1 >= len(path):
                done = position == goal
                break
            nxt = path[index + 1]
            if nxt in {tuple(p) for p in current_people}:
                ticks.append({
                    't': tick, 'position': list(position), 'people': current_people,
                    'path': [list(p) for p in path[index:]], 'replans': 0, 'waiting': True,
                })
                continue
            index += 1
            position = path[index]
            holder['pos'] = position
            ticks.append({
                't': tick, 'position': list(position), 'people': current_people,
                'path': [list(p) for p in path[index:]], 'replans': 0, 'waiting': False,
            })
            if position == goal:
                done = True
                break
    elif result.found and algorithm == 'dstarlite':
        last_replan_tick = -2
        for tick in range(1, MAX_SINGLE_TICKS + 1):
            people.step()
            current_people = _people_cells(people)
            actual = {tuple(p) for p in current_people}
            remaining = dstar.extract_path()
            future = {p for cells in people.predicted().values() for p in cells}
            blocked = actual | (future & set(remaining[1:13]))
            imminent = len(remaining) > 1 and remaining[1] in actual
            changed = blocked != dstar.blocked
            prefix = set(remaining[1:13])
            neighborhood = prefix | {v for cell in prefix for v in grid.neighbors(*cell)}
            released_nearby = (dstar.blocked - blocked) & neighborhood
            relevant = bool(blocked & prefix or released_nearby or not remaining)
            if changed and (relevant or imminent) and tick - last_replan_tick >= 2:
                last_replan_tick = tick
                reason = '前方被占' if imminent else '人员进入前方路径'
                for event in dstar.dynamic_events(blocked, reason):
                    item = event_dict(event)
                    item['t'] = tick
                    exec_events.append(item)
                    if event.kind == 'replan':
                        replans.append({
                            't': tick,
                            'old_path': item.get('old_path', []),
                            'new_path': item.get('new_path', []),
                            'reason': reason,
                            'added': item['added'],
                            'removed': item['removed'],
                            'km': item['km'],
                        })
                remaining = dstar.extract_path()
            if not remaining:
                ticks.append({
                    't': tick, 'position': list(position), 'people': current_people,
                    'path': [], 'replans': dstar.replans, 'waiting': False, 'no_path': True,
                })
                break
            if len(remaining) > 1 and any(manhattan(remaining[1], p) <= 1 for p in actual):
                ticks.append({
                    't': tick, 'position': list(position), 'people': current_people,
                    'path': [list(p) for p in remaining], 'replans': dstar.replans, 'waiting': True,
                })
                continue
            if len(remaining) > 1:
                position = remaining[1]
                dstar.s_start = position
                holder['pos'] = position
                ticks.append({
                    't': tick, 'position': list(position), 'people': current_people,
                    'path': [list(p) for p in remaining[1:]], 'replans': dstar.replans,
                    'waiting': False,
                })
            if position == goal:
                done = True
                break
        final_result = dstar.make_result(dstar.extract_path())

    return {
        'ok': True,
        'mode': 'single',
        'algorithm': ALGORITHM_NAMES.get(algorithm, algorithm),
        'algorithm_key': algorithm,
        'cols': grid.COLS,
        'rows': grid.ROWS,
        'blocked': [[x, y] for x, y in sorted(grid.blocked)],
        'start': list(start),
        'goal': list(goal),
        'search': {
            'events': events,
            'path': [list(p) for p in (initial_result.path or [])],
            'metrics': result_dict(initial_result),
        },
        'execution': {
            'ticks': ticks,
            'replans': replans,
            'events': exec_events,
            'done': done,
            'metrics': result_dict(final_result),
        },
        'multi': None,
    }


def run_multi(grid, agent_specs, people_cfg, independent=False):
    if not agent_specs:
        raise ValueError('至少需要一台 AGV')
    if len(agent_specs) > 5:
        raise ValueError('最多支持 5 台 AGV')
    agents = []
    for index, spec in enumerate(agent_specs):
        start = tuple(spec['start'])
        goal = tuple(spec['goal'])
        agents.append(AGVSpec(index, COLOR_AGV[index % len(COLOR_AGV)], start, goal))
    if len({a.goal for a in agents}) != len(agents):
        raise ValueError('多台 AGV 的终点不能重复')
    if len({a.start for a in agents}) != len(agents):
        raise ValueError('多台 AGV 的起点不能完全相同')
    if any(not grid.is_free(*p) for a in agents for p in (a.start, a.goal)):
        raise ValueError('起点/终点不能位于障碍物上')

    planner = WHCAStar(grid, agents, people=None, independent=independent, trace=not independent)
    people = None
    if people_cfg.get('enabled', True):
        forbidden = {p for a in agents for p in (a.start, a.goal)}
        people = _make_people(
            grid, people_cfg,
            lambda: list(planner.positions.values()),
            forbidden,
        )
        planner.people = people

    ticks = [{
        't': 0,
        'positions': {str(k): list(v) for k, v in planner.positions.items()},
        'people': _people_cells(people) if people else [],
        'arrived': len(planner.arrival),
        'waits': 0,
    }]
    conflicts = []
    conflict_tick = None
    for _ in range(MAX_MULTI_TICKS):
        if planner.done or planner.stopped:
            break
        for event in planner.tick_events():
            if event.kind == 'tick':
                ticks.append({
                    't': planner.tick,
                    'positions': {str(k): list(v) for k, v in event.data['positions'].items()},
                    'people': _people_cells(people) if people else [],
                    'arrived': len(planner.arrival),
                    'waits': planner.waits,
                    'planning': planner.planning_frame,
                })
            elif event.kind == 'conflict':
                conflicts.append({
                    't': planner.tick,
                    'kind': event.data['kind'],
                    'agents': list(event.data['agents']),
                    'cells': [list(c) for c in event.data['cells']],
                })
                # 冲突 tick 不会产出 tick 事件；补一帧，前端才能播到冲突位置。
                if conflict_tick != planner.tick:
                    conflict_tick = planner.tick
                    ticks.append({
                        't': planner.tick,
                        'positions': {str(k): list(v) for k, v in planner.positions.items()},
                        'people': _people_cells(people) if people else [],
                        'arrived': len(planner.arrival),
                        'waits': planner.waits,
                        'planning': planner.planning_frame,
                    })

    result = planner.result
    return {
        'ok': True,
        'mode': 'multi',
        'algorithm': ALGORITHM_NAMES['independent' if independent else 'whca'],
        'algorithm_key': 'independent' if independent else 'whca',
        'cols': grid.COLS,
        'rows': grid.ROWS,
        'blocked': [[x, y] for x, y in sorted(grid.blocked)],
        'agents': [{
            'id': a.id,
            'color': '#%02x%02x%02x' % a.color,
            'start': list(a.start),
            'goal': list(a.goal),
        } for a in agents],
        'search': None,
        'execution': None,
        'multi': {
            'ticks': ticks,
            'conflicts': conflicts,
            'conflict_count': planner.conflict_count,
            'metrics': {
                'total': result.total,
                'arrived': result.arrived,
                'makespan': result.makespan,
                'soc': result.soc,
                'waits': result.waits,
                'windows': result.windows,
                'conflicts_resolved': result.conflicts_resolved,
            },
            'done': planner.done,
            'stopped': planner.stopped,
            'message': planner.message,
        },
    }


def compare(grid, start, goal):
    if not grid.is_free(*start) or not grid.is_free(*goal):
        raise ValueError('起点/终点不能位于障碍物上')
    results = []
    for gen in (dijkstra(grid, start, goal), astar(grid, start, goal),
                DStarLite(grid, start, goal).initial_plan()):
        result = None
        for event in gen:
            if 'result' in event.data:
                result = event.data['result']
        if result is None:
            raise ValueError('对比计算没有产出结果')
        results.append(result_dict(result))
    return results


def bootstrap():
    default = GridMap()
    presets = {}
    for name in ('standard', 'dense', 'open'):
        preset = build_preset(name)
        presets[name] = {
            'cols': preset.COLS,
            'rows': preset.ROWS,
            'blocked': [[x, y] for x, y in sorted(preset.blocked)],
        }
    scenarios = {}
    for name, factory in SCENARIOS.items():
        scenarios[name] = [{'start': list(a.start), 'goal': list(a.goal)} for a in factory()]
    return {
        'cols': default.COLS,
        'rows': default.ROWS,
        'blocked': [[x, y] for x, y in sorted(default.blocked)],
        'start': list(display_to_internal(DEFAULT_START)),
        'goal': list(display_to_internal(DEFAULT_GOAL)),
        'presets': presets,
        'scenarios': scenarios,
        'defaults': {'people': 5, 'period': 2, 'seed': WEB_DEMO_SEED},
        'colors': {
            'agv': ['#%02x%02x%02x' % c for c in COLOR_AGV],
        },
    }
