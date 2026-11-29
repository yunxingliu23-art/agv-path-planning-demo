"""无头窗口、控件事件、状态转换和人员安全的回归检查。"""
import os
os.environ['SDL_VIDEODRIVER'] = 'dummy'
os.environ['SDL_AUDIODRIVER'] = 'dummy'
import pygame
import pytest
from ui.app import App, Mode, Phase, parse_coord
from algorithms.base import SearchEvent, manhattan
from people import Person

@pytest.fixture
def app():
    instance = App()
    yield instance
    pygame.quit()

def finish_search(app):
    for _ in range(20000):
        if app.phase != Phase.SEARCHING:
            break
        app.search_step()
    assert app.phase != Phase.SEARCHING

def finish_tick(app):
    app.execution_step()
    while app.tick_job:
        app.advance_job()

def test_ui_smoke(app):
    app.run(30)
    for name in ['Dijkstra','A*','D* Lite']:
        app.set_algorithm(name)
        app.start_run()
        app.run(5)
    app.set_mode(Mode.MULTI)
    app.start_run()
    app.run(5)
    app.open_comparison()
    app.run(5)
    while app.comparison_job:
        app.update()
    costs = [r.cost for r in app.comparison]
    assert len(costs)==3 and len(set(costs))==1 and costs[0]>0
    app.open_explanation()
    for index in range(4):
        app.info_tabs.active = index
        app.run(5)
    app.handle_event(pygame.event.Event(pygame.QUIT))
    assert not app.running

@pytest.mark.parametrize('text',['(2,2)','2,2','2 2','（2，2）'])
def test_coordinate_formats(text):
    assert parse_coord(text)==(1,1)

def test_play_pause_step_speed(app):
    app.people_enabled.value = False
    app.start_run()
    app.pause()
    assert not app.closed
    app.single_step()
    assert len(app.closed)==1 and app.phase==Phase.PAUSED
    app.start_run()
    finish_search(app)
    app.exec_speed.value = 6
    app.update(.1)
    assert app.position==app.start
    app.update(.1)
    assert manhattan(app.position,app.start)==1
    app.pause()
    pos = app.position
    app.update(1)
    assert app.position==pos
    app.single_step()
    assert manhattan(pos,app.position)==1 and app.phase==Phase.PAUSED

def test_invalid_input_focus_edit(app):
    original = app.start_input.text
    app.start_input.text = '99,1'
    app.commit_input(app.start_input)
    assert app.start_input.text==original and '超出范围' in app.toast.text
    app.set_edit('paint')
    app.map_event(pygame.event.Event(pygame.MOUSEBUTTONDOWN,pos=(35,85),button=1))
    assert app.grid.is_free(*app.start)
    app.map_event(pygame.event.Event(pygame.MOUSEBUTTONDOWN,pos=(55,105),button=1))
    assert not app.grid.is_free(3,3)
    app.map_event(pygame.event.Event(pygame.MOUSEBUTTONDOWN,pos=(55,105),button=3))
    assert app.grid.is_free(3,3)
    app.handle_event(pygame.event.Event(pygame.MOUSEBUTTONDOWN,pos=app.start_input.rect.center,button=1))
    app.handle_event(pygame.event.Event(pygame.MOUSEBUTTONDOWN,pos=app.goal_input.rect.center,button=1))
    assert app.goal_input.focused and not app.start_input.focused
    app.handle_event(pygame.event.Event(pygame.KEYDOWN,key=pygame.K_ESCAPE,mod=0,unicode=''))
    assert app.focused is None

def test_dstarlite_person_replan_and_complete(app):
    app.people_enabled.value = False
    app.set_algorithm('D* Lite')
    app.start_run()
    finish_search(app)
    cell = app.path[10]
    app.people.people = [Person(0,*cell,(0,1),0,2)]
    finish_tick(app)
    assert app.dstar.replans >= 1 and cell not in app.path
    assert app.position not in app.people.positions()
    for _ in range(200):
        if app.phase==Phase.DONE:
            break
        finish_tick(app)
        assert app.position not in app.people.positions()
    assert app.phase==Phase.DONE

def test_multi_ui_arrives_and_conflict_pause(app):
    app.people_enabled.value = False
    app.set_mode(Mode.MULTI)
    app.start_run()
    for _ in range(300):
        if app.phase==Phase.DONE:
            break
        finish_tick(app)
    assert app.phase==Phase.DONE and app.multi.result.arrived==3
    app.load_scenario('十字交叉')
    app.independent.value = True
    app.start_run()
    for _ in range(50):
        finish_tick(app)
        if app.conflicts:
            break
    assert app.phase==Phase.PAUSED and app.conflicts

def test_modal_pauses_and_remains_paused(app):
    app.start_run()
    app.open_comparison()
    while app.comparison_job:
        app.update()
    assert len(app.comparison)==3
    app.handle_event(pygame.event.Event(pygame.KEYDOWN,key=pygame.K_ESCAPE,mod=0,unicode=''))
    assert app.modal is None and app.phase==Phase.PAUSED

def test_distant_people_do_not_force_repairs(app):
    app.people_enabled.value = False
    app.set_algorithm('D* Lite')
    app.start_run()
    app.people.people = [Person(0,62,40,(0,1),0,2)]
    app.dstar.blocked = {(62,40)}
    finish_search(app)
    for _ in range(10):
        finish_tick(app)
    assert app.dstar.replans==0

def test_conflict_cannot_resume_without_reset(app):
    app.people_enabled.value = False
    app.set_mode(Mode.MULTI)
    app.load_scenario('十字交叉')
    app.independent.value = True
    app.start_run()
    for _ in range(50):
        finish_tick(app)
        if app.conflicts:
            break
    assert app.multi.stopped
    app.start_run()
    assert app.phase==Phase.PAUSED
    app.single_step()
    assert app.phase==Phase.PAUSED
