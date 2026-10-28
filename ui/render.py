"""字体缓存与地图静态层。"""
from functools import lru_cache
from pathlib import Path
import pygame
from config import *

CJK_FONTS = [r'C:\Windows\Fonts\msyh.ttc', r'C:\Windows\Fonts\msyhbd.ttc', r'C:\Windows\Fonts\simhei.ttf', r'C:\Windows\Fonts\simsun.ttc']
MONO_FONTS = [r'C:\Windows\Fonts\consola.ttf']

@lru_cache(None)
def load_font(size, mono=False):
    for path in (MONO_FONTS if mono else CJK_FONTS):
        if Path(path).exists():
            return pygame.font.Font(path, size)
    print('警告：未找到指定中文字体，尝试系统字体')
    return pygame.font.SysFont('microsoftyahei', size)

def label(surface, text, pos, size=14, color=COLOR_TEXT):
    surface.blit(load_font(size).render(str(text), True, color), pos)

def center(cell):
    return (MAP_ORIGIN[0]+cell[0]*CELL+5, MAP_ORIGIN[1]+cell[1]*CELL+5)

def cell_rect(cell):
    return pygame.Rect(MAP_ORIGIN[0]+cell[0]*CELL+1, MAP_ORIGIN[1]+cell[1]*CELL+1, 9, 9)

def lerp(a, b, t):
    return tuple(round(x+(y-x)*t) for x,y in zip(a,b))

def static_map(grid):
    surface = pygame.Surface(WINDOW)
    surface.fill(COLOR_BG)
    pygame.draw.rect(surface,COLOR_ROAD,(*MAP_ORIGIN,640,480))
    for cell in grid.blocked:
        pygame.draw.rect(surface,COLOR_OBSTACLE,(*center(cell),1,1))
        pygame.draw.rect(surface,COLOR_OBSTACLE,(20+10*cell[0],70+10*cell[1],10,10))
    for x in range(65):
        pygame.draw.line(surface,COLOR_GRID_5 if x%5==0 else COLOR_GRID,(20+10*x,70),(20+10*x,550))
    for y in range(49):
        pygame.draw.line(surface,COLOR_GRID_5 if y%5==0 else COLOR_GRID,(20,70+10*y),(660,70+10*y))
    for x in range(0,64,5):
        label(surface,x+1,(20+x*10,55),10)
    for y in range(0,48,5):
        label(surface,y+1,(1,70+y*10),10)
    label(surface,'车间栅格 · 64 列 × 48 行', (20,20),22)
    for i,(name,color) in enumerate(zip(['道路','障碍','已扩展','待扩展','路径','人员','冲突'],[COLOR_ROAD,COLOR_OBSTACLE,COLOR_CLOSED_LO,COLOR_OPEN,COLOR_PATH,COLOR_PERSON,COLOR_CONFLICT])):
        pygame.draw.rect(surface,color,(20+i*91,563,12,12))
        label(surface,name,(37+i*91,559),13)
    return surface
