"""不依赖第三方 UI 库的轻量控件。焦点由 App 统一分配。"""
import pygame
from config import COLOR_TEXT, COLOR_BORDER, COLOR_OK, COLOR_ERR

class Button:
    def __init__(self, rect, text, callback=None):
        self.rect, self.text, self.callback = pygame.Rect(rect), text, callback
        self.enabled, self.active = True, False

    def handle_event(self,event):
        if self.enabled and event.type == pygame.MOUSEBUTTONDOWN and event.button == 1 and self.rect.collidepoint(event.pos):
            if self.callback:
                self.callback()
            return True
        return False

    def draw(self,surface,font):
        hover = self.rect.collidepoint(pygame.mouse.get_pos())
        color = (207,226,244) if self.active else ((230,239,248) if hover else (247,249,252))
        pygame.draw.rect(surface,color if self.enabled else (230,230,230),self.rect,border_radius=5)
        pygame.draw.rect(surface,(60,116,169) if self.active else COLOR_BORDER,self.rect,1,border_radius=5)
        text = font.render(self.text,True,COLOR_TEXT if self.enabled else (150,150,150))
        surface.blit(text,text.get_rect(center=self.rect.center))

class TextInput:
    def __init__(self,rect,text='',max_len=16):
        self.rect, self.text = pygame.Rect(rect),text
        self.focused, self.max_len, self.selected = False,max_len,False
        self.original, self.committed = text,text

    def focus(self):
        self.focused, self.original = True,self.text

    def handle_event(self,event):
        if self.focused and event.type == pygame.KEYDOWN:
            if event.key == pygame.K_ESCAPE:
                self.text, self.focused = self.original,False
            elif event.key == pygame.K_RETURN:
                self.focused = False
            elif event.key == pygame.K_a and event.mod & pygame.KMOD_CTRL:
                self.selected = True
            elif event.key == pygame.K_BACKSPACE:
                self.text = '' if self.selected else self.text[:-1]
                self.selected = False
            elif event.unicode and event.unicode.isprintable():
                self.text = ('' if self.selected else self.text) + event.unicode
                self.text = self.text[:self.max_len]
                self.selected = False
            return True
        return False

    def draw(self,surface,font):
        pygame.draw.rect(surface,(223,236,251) if self.selected and self.focused else (255,255,255),self.rect,border_radius=3)
        pygame.draw.rect(surface,(55,126,184) if self.focused else COLOR_BORDER,self.rect,2 if self.focused else 1,border_radius=3)
        previous = surface.get_clip()
        surface.set_clip(self.rect.inflate(-6,-2))
        surface.blit(font.render(self.text,True,COLOR_TEXT),(self.rect.x+4,self.rect.y+4))
        surface.set_clip(previous)

class Slider:
    def __init__(self,rect,minimum,maximum,value,label,integer=True,callback=None):
        self.rect = pygame.Rect(rect)
        self.min,self.max,self.value,self.label = minimum,maximum,value,label
        self.integer,self.callback,self.dragging = integer,callback,False

    def handle_event(self,event):
        if event.type == pygame.MOUSEBUTTONDOWN and event.button == 1 and self.rect.collidepoint(event.pos):
            self.dragging = True
        if event.type == pygame.MOUSEBUTTONUP and event.button == 1:
            self.dragging = False
        if self.dragging and event.type in (pygame.MOUSEMOTION,pygame.MOUSEBUTTONDOWN):
            value = self.min+(self.max-self.min)*max(0,min(1,(event.pos[0]-self.rect.x)/self.rect.w))
            value = round(value) if self.integer else value
            if value != self.value:
                self.value = value
                if self.callback:
                    self.callback()
            return True
        return False

    def draw(self,surface,font):
        surface.blit(font.render(f'{self.label}  {self.value}',True,COLOR_TEXT),(self.rect.x,self.rect.y-4))
        y = self.rect.bottom-5
        pygame.draw.line(surface,COLOR_BORDER,(self.rect.x,y),(self.rect.right,y),3)
        x = self.rect.x+int((self.value-self.min)/(self.max-self.min)*self.rect.w)
        pygame.draw.circle(surface,(55,126,184),(x,y),5)

class Toggle(Button):
    def __init__(self,rect,label,value=False,callback=None):
        super().__init__(rect,label,callback)
        self.label,self.value = label,value

    def handle_event(self,event):
        if self.enabled and event.type == pygame.MOUSEBUTTONDOWN and event.button == 1 and self.rect.collidepoint(event.pos):
            self.value = not self.value
            if self.callback:
                self.callback()
            return True
        return False

    def draw(self,surface,font):
        self.text = ('■ ' if self.value else '□ ')+self.label
        self.active = self.value
        super().draw(surface,font)

class Tabs:
    def __init__(self,rect,labels,callback=None):
        self.rect,self.labels,self.active,self.callback = pygame.Rect(rect),labels,0,callback

    def handle_event(self,event):
        if event.type == pygame.MOUSEBUTTONDOWN and event.button == 1 and self.rect.collidepoint(event.pos):
            self.active = min(len(self.labels)-1,(event.pos[0]-self.rect.x)*len(self.labels)//self.rect.w)
            if self.callback:
                self.callback()
            return True
        return False

    def draw(self,surface,font):
        for i,text in enumerate(self.labels):
            button = Button((self.rect.x+i*self.rect.w//len(self.labels),self.rect.y,self.rect.w//len(self.labels)-4,self.rect.h),text)
            button.active = i == self.active
            button.draw(surface,font)

class Toast:
    def __init__(self):
        self.text,self.color,self.expire_at = '',COLOR_OK,0
        self.rect = pygame.Rect(20,638,640,42)

    def show(self,text,error=False):
        self.text,self.color,self.expire_at = text,COLOR_ERR if error else COLOR_OK,pygame.time.get_ticks()+2000

    def handle_event(self,event):
        return False

    def draw(self,surface,font):
        if pygame.time.get_ticks()<self.expire_at:
            surface.blit(font.render(self.text,True,self.color),self.rect.topleft)
