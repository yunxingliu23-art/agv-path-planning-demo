"""桌面应用状态机、输入校验与逐帧动画。"""
import re
import random
from enum import Enum, auto
from time import perf_counter
import pygame
from config import *
from grid_map import GridMap, build_preset
from algorithms.astar import astar
from algorithms.dijkstra import dijkstra
from algorithms.dstarlite import DStarLite
from algorithms.base import manhattan, SearchEvent
from people import PeopleSimulator
from scenarios import AGVSpec, SCENARIOS, branching
from algorithms.whca_star import WHCAStar
from ui.panels import draw_modal, modal_rect
from ui.render import static_map, label, center, cell_rect, lerp, load_font
from ui.widgets import Button, TextInput, Slider, Toggle, Toast, Tabs

class Mode(Enum):
    SINGLE = auto()
    MULTI = auto()

class Phase(Enum):
    IDLE = auto()
    SEARCHING = auto()
    EXECUTING = auto()
    DONE = auto()
    NO_PATH = auto()
    PAUSED = auto()

PHASE_TEXT = {Phase.IDLE:'待开始',Phase.SEARCHING:'搜索中',Phase.EXECUTING:'执行中',Phase.DONE:'已完成',Phase.NO_PATH:'无可行路径',Phase.PAUSED:'已暂停'}

def display_coord(cell):
    return f'{cell[1]+1},{cell[0]+1}'

def parse_coord(text):
    text = text.strip().translate(str.maketrans('（），','(),'))
    if text.startswith('(') or text.endswith(')'):
        if not (text.startswith('(') and text.endswith(')')):
            raise ValueError('坐标格式错误：括号必须成对')
        text = text[1:-1].strip()
    match = re.fullmatch(r'(\d+)(?:\s*,\s*|\s+)(\d+)',text)
    if not match:
        raise ValueError('坐标格式错误，请输入“行,列”')
    row,col = map(int,match.groups())
    if not (1 <= row <= ROWS and 1 <= col <= COLS):
        raise ValueError('坐标超出范围：行 1–48，列 1–64')
    return col-1,row-1

class App:
    def __init__(self):
        # pygame.quit 后缓存中的字体指向已释放的 SDL 资源，重启必须清空。
        load_font.cache_clear()
        pygame.init()
        self.screen = pygame.display.set_mode(WINDOW)
        pygame.display.set_caption('AGV 栅格路径规划与多车协同演示系统')
        self.grid,self.preset,self.running = GridMap(),'teacher',True
        self.mode,self.algorithm = Mode.SINGLE,'A*'
        self.start,self.goal = DEFAULT_START_CELL,DEFAULT_GOAL_CELL
        self.edit_mode,self.modal,self.focused = None,None,None
        self.comparison,self.comparison_job = [],None
        self.info_scroll,self.info_max_scroll = 0,0
        self.info_tabs = Tabs((244,194,712,32),['Dijkstra','A*','D* Lite','WHCA*'],self.reset_scroll)
        self.seed,self.people_period = SEED,2
        self.toast = Toast()
        self.widgets,self.inputs,self.buttons = [],[],{}
        self.make_widgets()
        self.reset_run()

    def button(self,key,rect,text,callback):
        widget = Button(rect,text,callback)
        self.buttons[key] = widget
        self.widgets.append(widget)
        return widget

    def make_widgets(self):
        self.button('single',(680,56,240,32),'单 AGV',lambda:self.set_mode(Mode.SINGLE))
        self.button('multi',(936,56,244,32),'多 AGV',lambda:self.set_mode(Mode.MULTI))
        for i,name in enumerate(['Dijkstra','A*','D* Lite','WHCA*']):
            self.button(name,(680+i%2*256,96+i//2*40,240,32),name,lambda n=name:self.set_algorithm(n))
        self.start_input = TextInput((816,180,140,30),'2,2')
        self.goal_input = TextInput((816,216,140,30),display_coord(DEFAULT_GOAL_CELL))
        self.inputs = [self.start_input,self.goal_input]
        for key,y,text in [('start',180,'点击设置起点'),('goal',216,'点击设置终点')]:
            self.button(key,(968,y,212,30),text,lambda k=key:self.set_edit(k))
        for i,(key,text,callback) in enumerate([
            ('paint','画障碍',lambda:self.set_edit('paint')),('erase','擦除',lambda:self.set_edit('erase')),
            ('restore','恢复默认',lambda:self.change_map('teacher')),('preset','预设：老师',self.cycle_map)]):
            self.button(key,(680+i*126,260,118,30),text,callback)
        for i,(key,text,callback) in enumerate([
            ('start_run','开始',self.start_run),('pause','暂停',self.pause),
            ('step','单步',self.single_step),('reset','重置',self.reset_run)]):
            self.button(key,(680+i*126,545,118,32),text,callback)
        self.search_speed = Slider((680,585,500,27),1,500,60,'搜索速度（事件/帧）')
        self.exec_speed = Slider((680,618,500,27),1,20,6,'执行速度（格/秒）')
        self.tree = Toggle((680,690,158,26),'显示搜索树',True)
        self.safety = Toggle((850,690,158,26),'显示安全圈',True)
        self.reservations = Toggle((1020,690,160,26),'显示预约表',True)
        self.widgets.extend([self.search_speed,self.exec_speed,self.tree,self.safety,self.reservations])
        self.people_count = Slider((944,303,226,28),0,20,5,'人员数量',callback=self.reset_run)
        self.people_enabled = Toggle((944,339,106,26),'人员启用',True,self.reset_run)
        self.button('people_speed',(1058,339,116,26),'速度：正常',self.cycle_people_speed)
        self.button('people_shuffle',(944,371,230,27),'换一批人员',self.shuffle_people)
        self.replan_pause = Toggle((680,725,240,26),'重规划停顿 0.4 秒',True)
        self.widgets.extend([self.people_count,self.people_enabled,self.replan_pause])
        self.button('compare',(680,650,240,32),'对比表',self.open_comparison)
        self.button('explain',(936,650,244,32),'算法说明',self.open_explanation)
        self.independent = Toggle((684,300,232,25),'独立规划（对照）',False,self.reset_run)
        self.agv_rows,self.multi_widgets = [],[]
        self.set_rows(branching())

    def set_rows(self,agents):
        self.agv_rows = [(TextInput((710,352+i*28,78,25),display_coord(a.start)),TextInput((796,352+i*28,78,25),display_coord(a.goal))) for i,a in enumerate(agents)]
        self.rebuild_multi_widgets()
        if self.mode==Mode.MULTI:
            self.sync_first_agent()

    def sync_first_agent(self):
        if self.agv_rows:
            for top,row in zip(self.inputs,self.agv_rows[0]):
                top.text = top.committed = row.text

    def reset_scroll(self):
        self.info_scroll = 0

    def open_explanation(self):
        self.pause()
        self.modal,self.comparison_job,self.info_scroll = 'explanation',None,0

    def open_comparison(self):
        try:
            if self.mode==Mode.MULTI:
                agent = self.get_specs()[0]
                start,goal = agent.start,agent.goal
            else:
                self.validate_single()
                start,goal = self.start,self.goal
            self.pause()
            self.modal,self.comparison = 'comparison',[]
            def compute():
                for gen in [dijkstra(self.grid,start,goal),astar(self.grid,start,goal),DStarLite(self.grid,start,goal).initial_plan()]:
                    for event in gen:
                        if 'result' in event.data:
                            self.comparison.append(event.data['result'])
                        yield event
            self.comparison_job = compute()
        except ValueError as error:
            self.toast.show(str(error),True)

    def rebuild_multi_widgets(self):
        self.multi_widgets = [self.independent]
        for i,(start,goal) in enumerate(self.agv_rows):
            start.rect.y = goal.rect.y = 352+i*28
            self.multi_widgets.append(Button((883,352+i*28,29,25),'删',lambda index=i:self.delete_agv(index)))
        self.add_button = Button((684,498,66,29),'添加',self.add_agv)
        self.add_button.enabled = len(self.agv_rows)<5
        self.multi_widgets.append(self.add_button)
        for i,(name,short) in enumerate([('对向冲突','对向'),('十字交叉','交叉'),('同区域分流','分流')]):
            self.multi_widgets.append(Button((754+i*55,498,51,29),short,lambda n=name:self.load_scenario(n)))

    def load_scenario(self,name):
        self.set_rows(SCENARIOS[name]())
        self.focused = None
        self.reset_run()

    def add_agv(self):
        if len(self.agv_rows)<5:
            self.agv_rows.append((TextInput((710,0,78,25)),TextInput((796,0,78,25))))
            self.rebuild_multi_widgets()
            self.reset_run()

    def delete_agv(self,index):
        if len(self.agv_rows)>1:
            self.agv_rows.pop(index)
            self.focused = None
            self.rebuild_multi_widgets()
            self.reset_run()
        else:
            self.toast.show('至少保留一台 AGV',True)

    def get_specs(self):
        return [AGVSpec(i,COLOR_AGV[i],parse_coord(a.text),parse_coord(b.text)) for i,(a,b) in enumerate(self.agv_rows)]

    def visible_inputs(self):
        return self.inputs + ([w for pair in self.agv_rows for w in pair] if self.mode==Mode.MULTI else [])

    def visible_widgets(self):
        return self.widgets + (self.multi_widgets if self.mode==Mode.MULTI else [])

    def cycle_people_speed(self):
        self.people_period = {2:1,1:3,3:2}[self.people_period]
        self.buttons['people_speed'].text = '速度：'+{1:'快',2:'正常',3:'慢'}[self.people_period]
        self.reset_run()

    def shuffle_people(self):
        self.seed += 1
        self.reset_run()

    def agv_positions(self):
        if self.mode==Mode.MULTI:
            if self.multi:
                return list(self.multi.positions.values())
            return [a.start for a in self.safe_specs()]
        return [self.position]

    def safe_specs(self):
        try:
            return self.get_specs()
        except ValueError:
            return []

    def rebuild_people(self):
        forbidden = {self.start,self.goal}
        if self.mode == Mode.MULTI:
            forbidden.update(p for a in self.safe_specs() for p in (a.start,a.goal))
        self.people = PeopleSimulator(self.grid,self.people_count.value if self.people_enabled.value else 0,random.Random(self.seed),self.agv_positions,forbidden)
        for person in self.people.people:
            person.move_period = self.people_period
            person.phase %= self.people_period

    def set_mode(self,mode):
        self.mode = mode
        self.algorithm = 'A*' if mode == Mode.SINGLE else 'WHCA*'
        self.tree.value = True
        if mode==Mode.MULTI:
            self.sync_first_agent()
        self.focused = None
        for widget in self.visible_inputs():
            widget.focused = False
        self.reset_run()

    def set_algorithm(self,name):
        if (name=='WHCA*') != (self.mode==Mode.MULTI):
            return
        self.algorithm = name
        self.tree.value = name != 'D* Lite'
        self.reset_run()

    def set_edit(self,mode):
        self.edit_mode = None if self.edit_mode == mode else mode

    def change_map(self,name):
        self.grid,self.preset = build_preset(name),name
        self.reset_run()

    def cycle_map(self):
        names = ['teacher','dense','open']
        self.change_map(names[(names.index(self.preset)+1)%3])

    def reset_run(self):
        self.phase,self.saved_phase = Phase.IDLE,Phase.IDLE
        self.closed,self.opened,self.parents = [],set(),{}
        self.current,self.result,self.search = None,None,None
        self.path,self.old_path = [],[]
        self.position,self.path_index = self.start,0
        self.expanded,self.peak_open,self.tick,self.acc = 0,0,0,0.0
        self.replan_at,self.hold_until = -10000,0
        self.message = '点击开始；坐标使用（行,列），从 1 开始'
        self.static = static_map(self.grid)
        self.dstar,self.tick_job,self.last_replan_tick = None,None,-2
        self.multi,self.conflicts = None,[]
        self.step_pending = False
        self.rebuild_people()

    def validate_single(self):
        start,goal = parse_coord(self.start_input.text),parse_coord(self.goal_input.text)
        if not self.grid.is_free(*start) or not self.grid.is_free(*goal):
            raise ValueError('起点/终点不能位于障碍物上')
        self.start,self.goal = start,goal

    def commit_input(self,widget):
        if widget.text == widget.committed:
            return
        try:
            if widget in (self.start_input,self.goal_input):
                self.validate_single()
                if self.mode==Mode.MULTI and self.agv_rows:
                    index = self.inputs.index(widget)
                    row = self.agv_rows[0][index]
                    row.text = row.committed = widget.text
            else:
                cell = parse_coord(widget.text)
                if not self.grid.is_free(*cell):
                    raise ValueError('起点/终点不能位于障碍物上')
            widget.committed = widget.text
            if self.mode==Mode.MULTI and self.agv_rows and widget in self.agv_rows[0]:
                self.sync_first_agent()
            self.reset_run()
        except ValueError as error:
            widget.text = widget.committed
            self.toast.show(str(error),True)

    def start_run(self):
        if self.phase == Phase.PAUSED:
            if self.multi and self.multi.stopped:
                self.toast.show('本次演示已停止，请重置后再开始',True)
                return
            self.phase = self.saved_phase
            return
        if self.phase in (Phase.SEARCHING,Phase.EXECUTING):
            return
        try:
            if self.mode == Mode.MULTI:
                agents = self.get_specs()
                self.reset_run()
                self.multi = WHCAStar(self.grid,agents,people=self.people,independent=self.independent.value)
                self.phase = Phase.DONE if self.multi.done else Phase.EXECUTING
                self.message = '独立规划仅用于展示冲突' if self.independent.value else '窗口 16 · 动态优先级 · 顶点与边预约'
                return
            self.validate_single()
            self.reset_run()
            if self.algorithm == 'D* Lite':
                self.dstar = DStarLite(self.grid,self.start,self.goal)
                self.dstar.blocked = set(self.people.positions())
                self.search = self.dstar.initial_plan()
                self.message = '反向搜索（B→A）'
            else:
                self.search = (dijkstra if self.algorithm=='Dijkstra' else astar)(self.grid,self.start,self.goal)
            self.phase = Phase.SEARCHING
            if self.start==self.goal:
                self.message = '起点与终点相同'
        except ValueError as error:
            self.toast.show(str(error),True)

    def pause(self):
        if self.phase in (Phase.SEARCHING,Phase.EXECUTING):
            self.saved_phase,self.phase = self.phase,Phase.PAUSED
            self.acc = 0

    def toggle_pause(self):
        if self.phase == Phase.PAUSED:
            self.start_run()
        else:
            self.pause()

    def consume_event(self,event):
        cell = (event.x,event.y)
        if event.data.get('internal'):
            return
        if event.kind == 'conflict':
            self.tick = self.multi.tick
            self.conflicts.append(event.data)
            kind = '顶点' if event.data['kind']=='vertex' else '边交换'
            ids = '、'.join(str(a+1) for a in event.data['agents'])
            self.message = f'{kind}冲突：AGV {ids}；已暂停'
            self.toast.show(self.message,True)
            self.pause()
            return
        if event.kind == 'tick':
            self.tick = self.multi.tick
            return
        if event.kind == 'done':
            self.phase = Phase.DONE
            return
        if event.kind == 'expand' and event.data.get('repair'):
            return
        if event.kind == 'replan':
            self.old_path,self.path = event.data['old_path'],event.data['new_path']
            self.path_index,self.result = 0,event.data['result']
            self.replan_at = pygame.time.get_ticks()
            self.hold_until = self.replan_at+(400 if self.replan_pause.value else 0)
            self.message = f'重规划 #{self.dstar.replans}：'+event.data['reason']
            return
        if event.kind == 'expand':
            self.closed.append(cell)
            self.opened.discard(cell)
            self.current = cell
            self.expanded = event.data.get('expanded',len(self.closed))
        elif event.kind == 'open':
            self.opened.add(cell)
        if event.parent is not None:
            self.parents[cell] = event.parent
        self.peak_open = max(self.peak_open,event.data.get('peak_open',0))
        if event.kind in ('path','nopath'):
            self.path,self.result = event.data['path'],event.data['result']
            self.peak_open = self.result.peak_open
            self.current = None
            self.phase = Phase.EXECUTING if self.result.found else Phase.NO_PATH
            if not self.result.found:
                self.message = '未找到路径：'+event.data.get('reason','终点被障碍完全隔离')
            elif len(self.path)==1:
                self.phase = Phase.DONE

    def search_step(self):
        if self.search:
            event = next(self.search,None)
            if event:
                self.consume_event(event)

    def execution_step(self):
        if self.tick_job:
            self.advance_job()
            return
        self.tick_job = self.multi.tick_events() if self.multi else self.single_tick()
        self.advance_job()

    def advance_job(self):
        deadline = perf_counter()+.008
        while self.tick_job and perf_counter()<deadline:
            event = next(self.tick_job,None)
            if event is None:
                self.tick_job = None
                if self.multi and self.multi.stopped and not self.conflicts:
                    self.phase,self.message = Phase.NO_PATH,self.multi.message
                    self.toast.show(self.message,True)
            else:
                self.consume_event(event)
                if event.kind=='conflict' and self.phase == Phase.PAUSED:
                    self.tick_job = None
                    break

    def single_tick(self):
        self.tick += 1
        self.people.step()
        if self.dstar:
            remaining = self.dstar.extract_path()
            actual = set(self.people.positions())
            future = {p for cells in self.people.predicted().values() for p in cells}
            blocked = actual | (future & set(remaining[1:13]))
            imminent = len(remaining)>1 and remaining[1] in actual
            changed = blocked != self.dstar.blocked
            prefix = set(remaining[1:13])
            neighborhood = prefix | {v for cell in prefix for v in self.grid.neighbors(*cell)}
            released_nearby = (self.dstar.blocked-blocked) & neighborhood
            relevant = bool(blocked & prefix or released_nearby or not remaining)
            if changed and (relevant or imminent) and self.tick-self.last_replan_tick >= 2:
                self.last_replan_tick = self.tick
                yield from self.dstar.dynamic_events(blocked,'前方被占' if imminent else '人员进入前方路径')
                remaining = self.dstar.extract_path()
            if not remaining:
                yield SearchEvent('nopath',data={'path':[],'result':self.dstar.make_result([]),'reason':'动态障碍暂时封闭通道'})
                return
            if len(remaining)>1 and any(manhattan(remaining[1],p)<=1 for p in actual):
                self.message = '安全等待：前方人员距离不足一格'
                return
            if len(remaining)>1:
                self.dstar.s_start,self.position = remaining[1],remaining[1]
                self.path,self.path_index = remaining[1:],0
                yield SearchEvent('move',*self.position,data={'agent':0})
            if self.position == self.goal:
                self.phase = Phase.DONE
                yield SearchEvent('done',data={'result':self.result})
            return
        if self.path_index+1 < len(self.path):
            if self.path[self.path_index+1] in self.people.positions():
                self.message = '人员占据下一格，等待通行'
                return
            self.path_index += 1
            self.position = self.path[self.path_index]
        if self.position == self.goal:
            self.phase = Phase.DONE

    def single_step(self):
        if self.multi and self.multi.stopped:
            self.toast.show('本次演示已停止，请重置后再单步',True)
            return
        if self.phase == Phase.IDLE:
            self.start_run()
        if self.phase == Phase.PAUSED:
            self.phase = self.saved_phase
        if self.phase == Phase.SEARCHING:
            self.search_step()
        elif self.phase == Phase.EXECUTING:
            self.execution_step()
            self.step_pending = self.tick_job is not None
        self.pause()

    def update(self,dt=1/60):
        if self.modal:
            deadline = perf_counter()+.008
            while self.comparison_job and perf_counter()<deadline:
                if next(self.comparison_job,None) is None:
                    self.comparison_job = None
            return
        if self.phase==Phase.PAUSED and self.step_pending:
            self.advance_job()
            if self.phase==Phase.EXECUTING:
                self.pause()
            if not self.tick_job:
                self.step_pending = False
            return
        if self.phase == Phase.SEARCHING:
            deadline = perf_counter()+.008
            for _ in range(self.search_speed.value):
                self.search_step()
                if self.phase != Phase.SEARCHING or perf_counter()>deadline:
                    break
        elif self.phase == Phase.EXECUTING and pygame.time.get_ticks()>=self.hold_until:
            if self.tick_job:
                self.advance_job()
                return
            self.acc += dt*self.exec_speed.value
            while self.acc>=1 and self.phase==Phase.EXECUTING:
                self.acc -= 1
                self.execution_step()
                if self.tick_job or pygame.time.get_ticks()<self.hold_until:
                    break

    def map_event(self,event):
        if not hasattr(event,'pos') or not pygame.Rect(20,70,640,480).collidepoint(event.pos):
            return
        down = event.type == pygame.MOUSEBUTTONDOWN
        drag = event.type == pygame.MOUSEMOTION and any(event.buttons)
        if not (down or drag) or not self.edit_mode:
            return
        cell = ((event.pos[0]-20)//10,(event.pos[1]-70)//10)
        left = event.button==1 if down else event.buttons[0]
        right = event.button==3 if down else event.buttons[2]
        if self.edit_mode in ('start','goal') and down and left:
            if not self.grid.is_free(*cell):
                self.toast.show('起点/终点不能位于障碍物上',True)
                return
            widget = self.start_input if self.edit_mode=='start' else self.goal_input
            widget.text = display_coord(cell)
            self.commit_input(widget)
            self.edit_mode = None
        elif self.edit_mode in ('paint','erase') and (left or right):
            blocked = self.edit_mode=='paint' and not right
            protected = {self.start,self.goal,self.position}|set(self.agv_positions())|{p for a in self.safe_specs() for p in (a.start,a.goal)}
            if blocked and cell in protected:
                self.toast.show('不能在起点、终点或 AGV 当前格画障碍',True)
                return
            self.grid.set_blocked(*cell,blocked)
            self.reset_run()

    def handle_event(self,event):
        if event.type == pygame.QUIT:
            self.running = False
            return
        if self.modal:
            if (event.type==pygame.KEYDOWN and event.key==pygame.K_ESCAPE) or (event.type==pygame.MOUSEBUTTONDOWN and not modal_rect(self.modal).collidepoint(event.pos)):
                self.modal,self.comparison_job = None,None
            elif self.modal=='explanation':
                self.info_tabs.handle_event(event)
                if event.type==pygame.MOUSEWHEEL:
                    self.info_scroll = max(0,min(self.info_max_scroll,self.info_scroll-event.y*48))
            return
        if event.type == pygame.KEYDOWN and self.focused:
            widget = self.focused
            widget.handle_event(event)
            if not widget.focused:
                self.commit_input(widget)
                self.focused = None
            return
        if event.type == pygame.MOUSEBUTTONDOWN:
            selected = next((w for w in self.visible_inputs() if w.rect.collidepoint(event.pos)),None)
            if self.focused and self.focused != selected:
                self.focused.focused = False
                self.commit_input(self.focused)
            self.focused = selected
            if selected:
                selected.focus()
                return
        if event.type == pygame.KEYDOWN:
            if event.key == pygame.K_SPACE:
                self.toggle_pause()
            elif event.key in (pygame.K_n,pygame.K_RIGHT):
                self.single_step()
            elif event.key == pygame.K_r:
                self.reset_run()
            elif event.key in (pygame.K_1,pygame.K_2,pygame.K_3,pygame.K_4):
                self.set_algorithm(['Dijkstra','A*','D* Lite','WHCA*'][event.key-pygame.K_1])
        for widget in list(self.visible_widgets()):
            if widget.handle_event(event):
                return
        self.map_event(event)

    def draw_map(self):
        self.screen.blit(self.static,(0,0))
        for cell in self.opened:
            pygame.draw.rect(self.screen,COLOR_OPEN,cell_rect(cell))
        for i,cell in enumerate(self.closed):
            pygame.draw.rect(self.screen,lerp(COLOR_CLOSED_LO,COLOR_CLOSED_HI,min(1,i/1000)),cell_rect(cell))
        if self.tree.value:
            for cell in self.closed:
                if cell in self.parents:
                    source,target = center(self.parents[cell]),center(cell)
                    dx,dy = cell[0]-self.parents[cell][0],cell[1]-self.parents[cell][1]
                    pygame.draw.line(self.screen,(100,100,100),source,target,1)
                    pygame.draw.lines(self.screen,(100,100,100),False,[(target[0]-3*dx+2*dy,target[1]-3*dy-2*dx),target,(target[0]-3*dx-2*dy,target[1]-3*dy+2*dx)],1)
        if len(self.path)>1:
            pygame.draw.lines(self.screen,COLOR_PATH,False,[center(p) for p in self.path],3)
        if self.safety.value and self.mode==Mode.SINGLE:
            pygame.draw.circle(self.screen,(235,242,255),center(self.position),15,1)
        markers = [(self.start,'A',COLOR_START),(self.goal,'B',COLOR_GOAL)] if self.mode==Mode.SINGLE else [(a.goal,str(a.id+1),a.color) for a in self.safe_specs()]
        for cell,text,color in markers:
            pygame.draw.circle(self.screen,color,center(cell),6)
            label(self.screen,text,(center(cell)[0]-4,center(cell)[1]-8),12,(255,255,255))
        if self.mode==Mode.SINGLE:
            pygame.draw.circle(self.screen,COLOR_AGV[0],center(self.position),4)
        else:
            positions = self.multi.positions if self.multi else {a.id:a.start for a in self.safe_specs()}
            for agent,pos in positions.items():
                if self.safety.value:
                    pygame.draw.circle(self.screen,COLOR_AGV[agent],center(pos),15,1)
                pygame.draw.circle(self.screen,COLOR_AGV[agent],center(pos),4)
                label(self.screen,agent+1,(center(pos)[0]+4,center(pos)[1]-12),11)
            if self.multi and self.reservations.value:
                for (x,y,t),agent in self.multi.table.vertex.items():
                    if self.multi.tick<t<=self.multi.tick+3:
                        pygame.draw.rect(self.screen,COLOR_AGV[agent],cell_rect((x,y)).inflate(-2,-2),1)
        for person in self.people.people:
            p = center((person.x,person.y))
            pygame.draw.circle(self.screen,(90,45,65),p,4)
            pygame.draw.circle(self.screen,COLOR_PERSON,p,3)
            pygame.draw.line(self.screen,(90,45,65),p,(p[0]+person.direction[0]*6,p[1]+person.direction[1]*6))
        age = pygame.time.get_ticks()-self.replan_at
        if age<500 and len(self.old_path)>1:
            pygame.draw.lines(self.screen,(145,145,145),False,[center(p) for p in self.old_path],2)
        if age<800 and len(self.path)>1:
            pygame.draw.lines(self.screen,COLOR_REPLAN,False,[center(p) for p in self.path],3)
        if self.current:
            pygame.draw.rect(self.screen,COLOR_CURRENT,cell_rect(self.current))
            pygame.draw.rect(self.screen,COLOR_CURRENT_BD,cell_rect(self.current),2)
        if pygame.time.get_ticks()%200<100:
            for conflict in self.conflicts:
                for cell in conflict['cells']:
                    x,y = center(cell)
                    pygame.draw.circle(self.screen,COLOR_CONFLICT,(x,y),14,2)
                    pygame.draw.line(self.screen,COLOR_CONFLICT,(x-8,y-8),(x+8,y+8),3)
                    pygame.draw.line(self.screen,COLOR_CONFLICT,(x-8,y+8),(x+8,y-8),3)

    def draw_panels(self):
        label(self.screen,'AGV 路径规划与协同演示',(680,20),24)
        label(self.screen,'起点（行,列）' if self.mode==Mode.SINGLE else '车1起点（行,列）',(680,184),13)
        label(self.screen,'终点（行,列）' if self.mode==Mode.SINGLE else '车1终点（行,列）',(680,220),13)
        self.buttons['single'].active = self.mode==Mode.SINGLE
        self.buttons['multi'].active = self.mode==Mode.MULTI
        self.buttons['preset'].text = '预设：'+{'teacher':'老师','dense':'密集','open':'开阔'}[self.preset]
        for name in ['Dijkstra','A*','D* Lite','WHCA*']:
            self.buttons[name].enabled = (name=='WHCA*') == (self.mode==Mode.MULTI)
            self.buttons[name].active = name==self.algorithm
        for name in ['start','goal','paint','erase']:
            self.buttons[name].active = name==self.edit_mode
        self.buttons['pause'].enabled = self.phase in (Phase.SEARCHING,Phase.EXECUTING)
        self.exec_speed.label = '多车速度（tick/秒）' if self.mode==Mode.MULTI else '执行速度（格/秒）'
        for widget in self.visible_widgets():
            widget.draw(self.screen,load_font(13))
        for widget in self.visible_inputs():
            widget.draw(self.screen,load_font(14))
        if self.mode==Mode.SINGLE:
            label(self.screen,'场景说明',(696,308),18)
            for i,text in enumerate(['蓝色道路 / 红色货架','上、右、下、左四邻域','默认 A → B：102 步','Dijkstra：逐层扩展','A*：曼哈顿启发搜索','中文测试：智能制造']):
                label(self.screen,text,(696,344+i*26),14)
        else:
            label(self.screen,'车    起点(行,列)    终点(行,列)',(684,330),12)
            for i,_ in enumerate(self.agv_rows):
                pygame.draw.rect(self.screen,COLOR_AGV[i],(686,360+i*28,13,13))
        rows = [f'扩展节点：{self.expanded}    峰值 open：{self.peak_open}']
        if self.result:
            rows += [f'路径长度：{self.result.cost}    转弯：{self.result.turns}',f'计算耗时：{self.result.runtime_ms:.1f} ms']
        if self.dstar:
            rows += [f'重规划 #{self.dstar.replans}',f'修复扩展 #{self.dstar.repair_expanded}']
        if self.mode==Mode.MULTI:
            rows = [f'AGV 数：{len(self.agv_rows)}    当前 tick：{self.tick}']
            if self.multi:
                result = self.multi.result
                rows += [f'已到达：{result.arrived}/{result.total}    工期：{result.makespan}',f'SOC：{result.soc}    等待：{result.waits}',f'窗口：{result.windows}    化解：{result.conflicts_resolved}']
                if self.independent.value:
                    rows += [f'冲突次数：{self.multi.conflict_count}  全到达：'+('是' if self.multi.done else '否')]
        for i,text in enumerate(rows):
            label(self.screen,text,(944,410+i*24),13)
        mode = '单 AGV' if self.mode==Mode.SINGLE else '多 AGV'
        arrived = f' | 已到达 {len(self.multi.arrival)}/{len(self.agv_rows)}' if self.multi else ''
        label(self.screen,f'{mode} | {self.algorithm} | {PHASE_TEXT[self.phase]} | tick {self.tick}'+arrived,(20,597),15)
        label(self.screen,self.message,(20,620),13)
        label(self.screen,'空格：暂停/继续    N / →：单步    R：重置    1–4：算法',(20,700),14)
        self.toast.draw(self.screen,load_font(14))

    def draw(self):
        self.draw_map()
        self.draw_panels()
        if self.modal:
            draw_modal(self)

    def run(self,frames=None):
        clock,count = pygame.time.Clock(),0
        while self.running and (frames is None or count<frames):
            dt = min(.1,clock.tick(60)/1000)
            for event in pygame.event.get():
                self.handle_event(event)
            self.update(dt)
            self.draw()
            pygame.display.flip()
            count += 1
