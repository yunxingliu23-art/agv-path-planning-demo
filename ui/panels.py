"""算法说明与静态对比模态窗。"""
import pygame
from ui.render import label, load_font

REFERENCES = [
    'E. W. Dijkstra, "A note on two problems in connexion with graphs," Numerische Mathematik, 1:269–271, 1959.',
    'P. E. Hart, N. J. Nilsson, B. Raphael, "A Formal Basis for the Heuristic Determination of Minimum Cost Paths," IEEE Trans. Systems Science and Cybernetics, 4(2):100–107, 1968.',
    'S. Koenig, M. Likhachev, "D* Lite," AAAI-02, pp. 476–483, 2002; journal version IEEE T-RO, 21(3):354–363, 2005.',
    'D. Silver, "Cooperative Pathfinding," AIIDE 2005, pp. 117–122.',
    'G. Sharon, R. Stern, A. Felner, N. R. Sturtevant, "Conflict-Based Search for Optimal Multi-Agent Pathfinding," Artificial Intelligence, 219:40–66, 2015.',
    'J. Li, W. Ruml, S. Koenig, "EECBS: A Bounded-Suboptimal Search for Multi-Agent Path Finding," AAAI 2021.',
    'J. Li, Z. Chen, D. Harabor, P. J. Stuckey, S. Koenig, "MAPF-LNS2: Fast Repairing for Multi-Agent Path Finding via Large Neighborhood Search," AAAI 2022.',
    'K. Okumura, "LaCAM: Search-Based Algorithm for Quick Multi-Agent Pathfinding," AAAI 2023.',
]

EXPLANATIONS = [
    {
        'principles':['每次扩展起点累计代价最小的节点。','四邻域、单位代价，首次有效弹出的节点距离最优。','过期堆项惰性丢弃；父指针用于回溯路径。','没有启发信息，适合作为代价正确性的基线。'],
        'code':['dist[start] = 0; push(start, 0)','while heap:','  d, u = pop_min()','  if d > dist[u]: continue','  emit_expand(u)','  if u == goal: break','  for v in neighbors(u):','    if free(v) and d + 1 < dist[v]:','      dist[v] = d + 1; parent[v] = u','      push(v, dist[v])','return reconstruct(parent, goal)'],
        'complexity':'时间 O((V+E) log V)，空间 O(V+E)。','reference':0,
    },
    {
        'principles':['优先级 f=g+h，h 是到目标的曼哈顿距离。','四邻域单位代价下 h 一致，因此首次弹出即为最优。','f 相同优先较小 h，再按插入顺序破平局。','路径代价与 Dijkstra 相等；通常扩展更少，但峰值 open 未必更小。'],
        'code':['g[start] = 0; push(start, h(start))','while heap:','  f, h, u = pop_min()','  if u in closed: continue','  closed.add(u); emit_expand(u)','  if u == goal: break','  for v in neighbors(u):','    if free(v) and g[u] + 1 < g[v]:','      g[v] = g[u] + 1; parent[v] = u','      push(v, g[v] + h(v), h(v))','return reconstruct(parent, goal)'],
        'complexity':'最坏时间 O((V+E) log V)，空间 O(V+E)。','reference':1,
    },
    {
        'principles':['从终点 B 向起点 A 反向搜索，维护 g 与一步前瞻值 rhs。','只有不一致顶点进入队列；代价变化时复用已计算的距离。','先更新 km 与 s_last，再修改障碍和邻居 rhs。','人员沿当前方向预测 3 步，在前方 12 格内提前避让。','下一格距人员不超过一格则等待；重规划至少间隔 2 tick。'],
        'code':['rhs[goal] = 0; push(goal, key(goal))','while top_key() < key(start) or rhs[start] != g[start]:','  old_key, u = pop_min()','  if old_key < key(u): push(u, key(u))','  elif g[u] > rhs[u]:','    g[u] = rhs[u]; update(predecessors(u))','  else:','    g[u] = INF; update(predecessors(u) + [u])','if edge_costs_changed:','  km += h(last, start); last = start','  update(changed_vertices); repair()','move_to(argmin(c(start,v) + g[v]))'],
        'complexity':'首次规划与 A* 同阶；修复只处理受影响的不一致节点，最坏仍可能接近重算。','reference':2,
    },
    {
        'principles':['时空状态 (x,y,t)，动作包含等待及四邻域移动。','顶点预约阻止同格，正反向边预约阻止交换碰撞。','窗口 W=16，每 tick 重规划并同时执行第一步。','按单机路径长度排序，差值大于 2 才交换；连续等待者提升优先级。','未规划车辆保留原地预约，已到达车辆永久占用终点。','连续等待时轮换优先级；超过 500 tick 停止并提示死锁。'],
        'code':['while not all_arrived and tick < 500:','  move_people()','  order = priority_with_hysteresis()','  reserve_current_and_wait_positions()','  for agent in order:','    remove_own_wait_reservations(agent)','    path = space_time_astar(agent, W=16)','    reserve_vertices_and_edges(path)','  positions = execute_first_step_simultaneously()','  assert no_vertex_or_edge_conflicts()','  update_arrivals_waits_and_metrics()','  tick += 1'],
        'complexity':'每窗口约 O(k·W·V log(W·V))，空间 O(k·W·V)；属于快速次优方法，不保证完备。','reference':3,
    },
]

def wrap(text,font,width):
    lines,current = [],''
    for character in text:
        if font.size(current+character)[0]>width:
            lines.append(current)
            current = ''
        current += character
    return lines+[current]

def modal_rect(kind):
    return pygame.Rect(150,180,900,420) if kind=='comparison' else pygame.Rect(220,130,760,560)

def draw_modal(app):
    overlay = pygame.Surface(app.screen.get_size(),pygame.SRCALPHA)
    overlay.fill((25,35,50,145))
    app.screen.blit(overlay,(0,0))
    rect = modal_rect(app.modal)
    pygame.draw.rect(app.screen,(255,255,255),rect,border_radius=12)
    label(app.screen,'静态算法对比（忽略人员）' if app.modal=='comparison' else '算法原理与工程改进',(rect.x+24,rect.y+18),22)
    label(app.screen,'Esc / 点击窗外关闭 · 关闭后保持暂停',(rect.x+24,rect.bottom-30),12,(100,100,100))
    if app.modal=='comparison':
        columns = [rect.x+24,rect.x+156,rect.x+238,rect.x+334,rect.x+458,rect.x+598,rect.x+744]
        for x,title in zip(columns,['算法','找到','代价','扩展节点','峰值 open','耗时(ms)','转弯']):
            label(app.screen,title,(x,rect.y+76),14)
        for i,result in enumerate(app.comparison):
            values = [result.algorithm,'是' if result.found else '否','—' if result.cost is None else f'{result.cost:.1f}',f'{result.expanded:.1f}',f'{result.peak_open:.1f}',f'{result.runtime_ms:.1f}',f'{result.turns:.1f}']
            pygame.draw.line(app.screen,(225,230,237),(rect.x+24,rect.y+108+i*35),(rect.right-24,rect.y+108+i*35))
            for x,value in zip(columns,values):
                label(app.screen,value,(x,rect.y+113+i*35),14)
        if app.comparison_job:
            label(app.screen,'正在分帧计算，请稍候…',(rect.x+24,rect.y+225),14)
        elif app.multi:
            r = app.multi.result
            title = '独立规划（对照）' if app.independent.value else 'WHCA* 本次运行'
            label(app.screen,title,(rect.x+24,rect.y+245),17)
            if app.independent.value:
                rows = [('冲突次数','已到达','是否全部到达'),(str(app.multi.conflict_count),f'{r.arrived}/{r.total}','是' if app.multi.done else '否')]
            else:
                rows = [('AGV数','已到达','工期','SOC','等待步数','窗口数','冲突化解'),tuple(str(v) for v in (r.total,r.arrived,r.makespan,r.soc,r.waits,r.windows,r.conflicts_resolved))]
            for j,row in enumerate(rows):
                for i,value in enumerate(row):
                    label(app.screen,value,(rect.x+24+i*120,rect.y+280+j*28),14)
        return
    app.info_tabs.draw(app.screen,load_font(14))
    data = EXPLANATIONS[app.info_tabs.active]
    content = [('原理',False)]+[(f'• {text}',False) for text in data['principles']]
    content += [('伪代码',False)]+[(text,True) for text in data['code']]
    content += [('复杂度',False),(data['complexity'],False),('出处',False),(REFERENCES[data['reference']],False)]
    content += [('本项目定位',False),('这是经典算法的场景工程改进，不是提出新算法。CBS 以冲突约束分支求最优解；EECBS 提供有界次优搜索；MAPF-LNS2 以大邻域修复解决冲突；LaCAM 面向快速多智能体寻路。本项目强调可解释、可交互和小规模演示，未与这些方法做性能实验，不能宣称优于它们。',False)]
    content += [('延伸阅读',False)]+[(ref,False) for ref in REFERENCES[4:]]
    clip = pygame.Rect(rect.x+24,rect.y+108,rect.w-48,rect.h-152)
    original = app.screen.get_clip()
    app.screen.set_clip(clip)
    y = clip.y-app.info_scroll
    total = 0
    for text,mono in content:
        font = load_font(11,True) if mono else load_font(14)
        for line in wrap(text,font,clip.w-12):
            height = 18 if mono else 23
            app.screen.blit(font.render(line,True,(40,48,60)),(clip.x,y))
            y += height
            total += height
    app.info_max_scroll = max(0,total-clip.h)
    app.info_scroll = min(app.info_scroll,app.info_max_scroll)
    app.screen.set_clip(original)
    if app.info_max_scroll:
        label(app.screen,'滚轮阅读更多 ↓',(rect.right-150,rect.bottom-30),12)
