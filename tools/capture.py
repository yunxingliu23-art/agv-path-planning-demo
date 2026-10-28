"""用真实应用状态生成六张验收截图，不依赖桌面显示。"""
import os
os.environ['SDL_VIDEODRIVER'] = 'dummy'
os.environ['SDL_AUDIODRIVER'] = 'dummy'
import sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import pygame
from ui.app import App, Mode, Phase
from algorithms.base import SearchEvent
from people import Person

def finish_search(app):
    for _ in range(30000):
        if app.phase != Phase.SEARCHING:
            return
        app.search_step()
    raise RuntimeError('搜索未在合理事件数内完成')

def tick(app):
    app.execution_step()
    while app.tick_job:
        app.advance_job()

def main():
    directory = ROOT/'screenshots'
    directory.mkdir(exist_ok=True)
    app = App()
    def save(name):
        app.draw()
        pygame.display.flip()
        path = directory/name
        pygame.image.save(app.screen,str(path))
        size = os.path.getsize(path)
        assert size>10240,(name,size)
        print(f'{name}: {size:,} 字节，合格')
    save('01_default_map.png')
    app.people_enabled.value = False
    app.set_algorithm('Dijkstra')
    app.start_run()
    while len(app.closed)<680:
        app.search_step()
    save('02_dijkstra_mid.png')
    app.set_algorithm('A*')
    app.start_run()
    finish_search(app)
    while app.phase != Phase.DONE:
        tick(app)
    save('03_astar_done.png')
    app.set_algorithm('D* Lite')
    app.start_run()
    finish_search(app)
    cell = app.path[10]
    app.people_enabled.value = True
    app.people_count.value = 1
    app.people.people = [Person(0,*cell,(0,1),0,1000)]
    old,new = app.dstar.update_dynamic({cell})
    app.consume_event(SearchEvent('replan',data={'old_path':old,'new_path':new,'reason':'人员进入前方路径','result':app.dstar.result}))
    save('04_dstarlite_replan.png')
    app.people_enabled.value = False
    app.set_mode(Mode.MULTI)
    app.start_run()
    for _ in range(35):
        tick(app)
    save('05_multi_agv_mid.png')
    app.open_comparison()
    while app.comparison_job:
        app.update()
    save('06_comparison.png')
    pygame.quit()
    print('已生成 6 张截图，全部大于 10 KB；目录：screenshots/')

if __name__=='__main__':
    main()
