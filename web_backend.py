"""Web 演示后端：复用 Python 算法，返回前端可回放的轨迹。"""
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import web_runner
from config import DEFAULT_GOAL_CELL, DEFAULT_START_CELL, SEED

WEB_DIR = Path(__file__).resolve().parent / 'web'

app = FastAPI(title='AGV 路径规划 Web 演示', docs_url='/api/docs', redoc_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=['*'],
    allow_methods=['*'],
    allow_headers=['*'],
)


class PeopleCfg(BaseModel):
    enabled: bool = True
    count: int = 5
    period: int = 2
    seed: int = SEED


class AgentCfg(BaseModel):
    start: list[int]
    goal: list[int]


class RunReq(BaseModel):
    mode: str = 'single'
    algorithm: str = 'astar'
    cols: int = 64
    rows: int = 48
    blocked: list[list[int]] = Field(default_factory=list)
    start: list[int] = Field(default_factory=lambda: list(DEFAULT_START_CELL))
    goal: list[int] = Field(default_factory=lambda: list(DEFAULT_GOAL_CELL))
    people: PeopleCfg = Field(default_factory=PeopleCfg)
    agents: list[AgentCfg] = Field(default_factory=list)
    independent: bool = False


class CompareReq(BaseModel):
    cols: int = 64
    rows: int = 48
    blocked: list[list[int]] = Field(default_factory=list)
    start: list[int] = Field(default_factory=lambda: list(DEFAULT_START_CELL))
    goal: list[int] = Field(default_factory=lambda: list(DEFAULT_GOAL_CELL))


@app.get('/api/health')
def health():
    return {'ok': True}


@app.get('/api/bootstrap')
def bootstrap():
    return web_runner.bootstrap()


@app.post('/api/run')
def run(req: RunReq):
    try:
        grid = web_runner.build_grid(req.blocked, req.cols, req.rows)
        people = req.people.model_dump()
        if req.mode == 'multi':
            agents = [{'start': a.start, 'goal': a.goal} for a in req.agents]
            return web_runner.run_multi(grid, agents, people, req.independent)
        return web_runner.run_single(
            grid, tuple(req.start), tuple(req.goal), req.algorithm, people
        )
    except ValueError as error:
        return JSONResponse({'ok': False, 'error': str(error)}, status_code=400)
    except Exception as error:  # 让前端拿到可读错误，而不是 500 页面
        return JSONResponse({'ok': False, 'error': f'内部错误：{error}'}, status_code=500)


@app.post('/api/compare')
def compare(req: CompareReq):
    try:
        grid = web_runner.build_grid(req.blocked, req.cols, req.rows)
        return {'ok': True, 'results': web_runner.compare(grid, tuple(req.start), tuple(req.goal))}
    except ValueError as error:
        return JSONResponse({'ok': False, 'error': str(error)}, status_code=400)


class WebAssets(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        asset = Path(path)
        if asset.suffix.lower() in ('', '.html', '.js', '.css') and asset.parts[:2] != ('3d', 'vendor'):
            response.headers['Cache-Control'] = 'no-cache'
        return response


app.mount('/', WebAssets(directory=WEB_DIR, html=True), name='web')
