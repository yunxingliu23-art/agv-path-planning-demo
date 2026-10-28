"""具有固定随机种子、错开相位与短期方向预测的人员模型。"""
from dataclasses import dataclass
from config import DIRECTIONS

@dataclass
class Person:
    id: int
    x: int
    y: int
    direction: tuple[int,int]
    phase: int
    move_period: int = 2
    turning: bool = False

class PeopleSimulator:
    def __init__(self,grid,count,rng,agv_positions_provider,forbidden_cells=()):
        self.grid,self.rng,self.provider = grid,rng,agv_positions_provider
        self.forbidden = set(forbidden_cells)
        self.tick = 0
        self.reset(count)

    def reset(self,count):
        agvs = set(self.provider())
        available = [p for p in self.grid.free_cells() if p not in self.forbidden and p not in agvs]
        selected = self.rng.sample(available,min(count,len(available)))
        self.people = [Person(i,*p,self.rng.choice(DIRECTIONS),self.rng.randrange(2)) for i,p in enumerate(selected)]
        self.tick = 0

    def positions(self):
        return [(p.x,p.y) for p in self.people]

    def step(self):
        self.tick += 1
        occupied,agvs = set(self.positions()),set(self.provider())
        for p in self.people:
            if (self.tick+p.phase)%p.move_period:
                continue
            old = (p.x,p.y)
            candidates = [d for d in DIRECTIONS if self.grid.is_free(p.x+d[0],p.y+d[1]) and (p.x+d[0],p.y+d[1]) not in occupied|agvs|self.forbidden]
            reverse = (-p.direction[0],-p.direction[1])
            forward = [d for d in candidates if d != reverse]
            if not forward and not p.turning:
                p.turning = True
                continue
            options = forward or candidates
            if options:
                direction = p.direction if p.direction in options and self.rng.random()<.7 else self.rng.choice(options)
                p.direction = direction
                occupied.remove(old)
                p.x,p.y = p.x+direction[0],p.y+direction[1]
                occupied.add((p.x,p.y))
                p.turning = False

    def predicted(self,steps=3):
        predictions,agvs = {},set(self.provider())
        for p in self.people:
            cells = []
            for step in range(1,steps+1):
                cell = (p.x+p.direction[0]*step,p.y+p.direction[1]*step)
                if not self.grid.is_free(*cell) or cell in agvs|self.forbidden:
                    break
                cells.append(cell)
            predictions[p.id] = cells
        return predictions
