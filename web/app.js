/* AGV 路径规划 Web 演示：地图编辑、轨迹回放、指标与对比。 */
(() => {
  'use strict';

  const COLORS = {
    road: '#5B9BD5',
    obstacle: '#BA713A',
    grid: 'rgba(255,255,255,0.16)',
    grid5: 'rgba(255,255,255,0.36)',
    closedLo: [255, 242, 204],
    closedHi: [246, 178, 107],
    open: 'rgba(162,232,224,0.88)',
    current: 'rgba(255,255,255,0.92)',
    currentBorder: '#dc2828',
    path: '#1E6B1E',
    start: '#00B050',
    goal: '#7030A0',
    person: '#F06292',
    conflict: '#FF0000',
    replan: '#FF8C00',
    agv: ['#E41A1C', '#377EB8', '#4DAF4A', '#984EA3', '#FF7F00'],
  };

  const PHASE_TEXT = {
    idle: '待开始',
    search: '搜索中',
    exec: '执行中',
    done: '已完成',
    nopath: '无可行路径',
    stopped: '已停止',
  };

  const S = {
    cols: 64,
    rows: 48,
    cell: 14,
    blocked: new Set(),
    start: [1, 1],
    goal: [62, 42],
    defaultEndpoints: null,
    mode: 'single',
    algorithm: 'astar',
    tool: 'browse',
    people: { enabled: true, count: 5, period: 2, seed: 20261028 },
    agents: [],
    independent: false,
    presets: {},
    scenarios: {},
    trace: null,
    phase: 'idle',
    searchEvents: [],
    searchIndex: 0,
    ticks: [],
    tickIndex: 0,
    closed: [],
    open: new Set(),
    parents: new Map(),
    current: null,
    path: [],
    peopleCells: [],
    position: null,
    replans: 0,
    expanded: 0,
    peakOpen: 0,
    trail: [],
    multiPositions: {},
    multiTrail: new Map(),
    conflicts: [],
    activeConflicts: [],
    replanFlash: null,
    playing: false,
    acc: 0,
    lastTs: 0,
    dragging: false,
    lastPaint: '',
    showTree: false,
    showSafety: true,
    showTrail: true,
    toastTimer: null,
  };

  const $ = (selector) => document.querySelector(selector);
  const canvas = $('#map');
  const canvasWrap = canvas.closest('.canvas-wrap');
  const canvasScroll = $('.canvas-scroll');
  const ctx = canvas.getContext('2d');
  let staticCanvas = null;
  let runRequest = null;
  let mapScale = 1;

  const keyOf = (x, y) => `${x},${y}`;
  const parseKey = (key) => key.split(',').map(Number);
  const display = (cell) => `${cell[1] + 1},${cell[0] + 1}`;
  const free = (cell) => {
    const [x, y] = cell;
    return x >= 0 && x < S.cols && y >= 0 && y < S.rows && !S.blocked.has(keyOf(x, y));
  };
  const fmt = (value, digits = 1) => {
    if (value === null || value === undefined) return '—';
    if (typeof value !== 'number') return String(value);
    return Number.isInteger(value) ? String(value) : value.toFixed(digits);
  };

  function parseCoord(text) {
    let value = String(text).trim().replace(/[（），]/g, (ch) => ({ '（': '(', '）': ')', '，': ',' }[ch]));
    if (value.startsWith('(') || value.endsWith(')')) {
      if (!(value.startsWith('(') && value.endsWith(')'))) throw new Error('括号必须成对');
      value = value.slice(1, -1).trim();
    }
    const match = value.match(/^(\d+)(?:\s*,\s*|\s+)(\d+)$/);
    if (!match) throw new Error('请输入“行,列”，例如 2,2');
    const row = Number(match[1]);
    const col = Number(match[2]);
    if (row < 1 || row > S.rows || col < 1 || col > S.cols) {
      throw new Error(`坐标超出范围：行 1–${S.rows}，列 1–${S.cols}`);
    }
    return [col - 1, row - 1];
  }

  function showToast(text, isError = false) {
    const toast = $('#toast');
    toast.textContent = text;
    toast.classList.toggle('error', Boolean(isError));
    toast.classList.add('show');
    clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(() => toast.classList.remove('show'), 2400);
  }

  function setStatus(text) {
    $('#status-text').textContent = text;
  }

  function algorithmLabel() {
    if (S.mode === 'multi') return S.independent ? '独立 A*（对照）' : 'WHCA*';
    return { dijkstra: 'Dijkstra', astar: 'A*', dstarlite: 'D* Lite' }[S.algorithm] || 'A*';
  }

  function updateStatus() {
    const mode = S.mode === 'single' ? '单 AGV' : '多 AGV';
    const tick = S.mode === 'multi' || S.phase === 'exec' ? ` · tick ${S.currentTick}` : '';
    setStatus(`${mode} · ${algorithmLabel()} · ${PHASE_TEXT[S.phase] || S.phase}${tick}`);
    $('#btn-pause').textContent = S.playing ? '⏸ 暂停' : '▶ 继续';
    const finished = ['done', 'nopath', 'stopped'].includes(S.phase);
    $('#btn-pause').disabled = !S.trace || finished;
    $('#btn-step').disabled = !S.trace || finished;
    $('#map-hint').textContent = S.tool === 'browse'
      ? (mapScale > 1 ? '已放大地图，可滚动查看，点比例按钮恢复适配。' : '提示：选择“设起点/设终点”后点击地图；选择“画障碍”后可拖动绘制')
      : S.tool === 'start' ? '点击地图设置起点'
        : S.tool === 'goal' ? '点击地图设置终点'
          : S.tool === 'paint' ? '左键拖动绘制障碍，右键擦除'
            : '左键/右键拖动擦除障碍';
  }

  function updateInputs() {
    $('#start-input').value = display(S.start);
    $('#goal-input').value = display(S.goal);
    $('#people-count').value = S.people.count;
    $('#people-count-label').textContent = `${S.people.count} 人`;
    $('#people-enabled').checked = S.people.enabled;
    $('#people-period').value = String(S.people.period);
    $('#map-meta').textContent = `${S.cols} 列 × ${S.rows} 行`;
    $('#subtitle').textContent = `${S.cols} × ${S.rows} 栅格 · 照片比例通道`;
    $('#independent').checked = S.independent;
  }

  function updateAlgoTabs() {
    document.querySelectorAll('#algo-tabs button').forEach((button) => {
      const algo = button.dataset.algo;
      const isMulti = algo === 'whca';
      button.disabled = S.mode === 'multi' ? !isMulti : isMulti;
      button.classList.toggle('active', algo === S.algorithm);
    });
  }

  function updateToolButtons() {
    document.querySelectorAll('[data-tool]').forEach((button) => {
      button.classList.toggle('active', button.dataset.tool === S.tool);
    });
    canvas.classList.toggle('painting', S.tool === 'paint' || S.tool === 'erase');
  }

  // ---------- Canvas ----------
  function setMapScale(nextScale) {
    const scale = Math.max(1, Math.min(nextScale, 3));
    if (scale === mapScale) return;
    const viewport = canvasScroll.getBoundingClientRect();
    const before = canvas.getBoundingClientRect();
    const centerX = viewport.left + canvasScroll.clientWidth / 2;
    const centerY = viewport.top + canvasScroll.clientHeight / 2;
    const fractionX = (centerX - before.left) / before.width;
    const fractionY = (centerY - before.top) / before.height;
    mapScale = scale;
    canvasWrap.style.setProperty('--map-scale', scale);
    canvasWrap.classList.toggle('zoomed', scale > 1);
    const after = canvas.getBoundingClientRect();
    canvasScroll.scrollLeft += after.left + after.width * fractionX - viewport.left - canvasScroll.clientWidth / 2;
    canvasScroll.scrollTop += after.top + after.height * fractionY - viewport.top - canvasScroll.clientHeight / 2;
    $('#btn-map-zoom-out').disabled = scale === 1;
    $('#btn-map-zoom-in').disabled = scale === 3;
    $('#btn-map-fit').textContent = scale === 1 ? '适配' : Math.round(scale * 100) + '%';
    updateStatus();
  }

  function resizeCanvas() {
    const maxWidth = 1040;
    const maxHeight = 720;
    S.cell = Math.max(7, Math.min(16, Math.floor(maxWidth / S.cols), Math.floor(maxHeight / S.rows)));
    canvasWrap.style.setProperty('--map-ratio', S.cols / S.rows);
    syncCanvasPixels(true);
  }

  function syncCanvasPixels(mapChanged = false) {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const scale = Math.min(window.devicePixelRatio || 1, 2, 4096 / Math.max(width, height));
    const pixelWidth = Math.max(1, Math.round(width * scale));
    const pixelHeight = Math.max(1, Math.round(height * scale));
    if (!mapChanged && canvas.width === pixelWidth && canvas.height === pixelHeight) return;
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    ctx.setTransform(pixelWidth / (S.cols * S.cell), 0, 0, pixelHeight / (S.rows * S.cell), 0, 0);
    buildStatic();
  }

  function buildStatic() {
    staticCanvas ??= document.createElement('canvas');
    const c = staticCanvas;
    c.width = canvas.width;
    c.height = canvas.height;
    const g = c.getContext('2d');
    const width = S.cols * S.cell;
    const height = S.rows * S.cell;
    g.setTransform(c.width / width, 0, 0, c.height / height, 0, 0);
    g.fillStyle = COLORS.road;
    g.fillRect(0, 0, width, height);

    for (let x = 0; x <= S.cols; x += 1) {
      g.strokeStyle = x % 5 === 0 ? COLORS.grid5 : COLORS.grid;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x * S.cell + 0.5, 0);
      g.lineTo(x * S.cell + 0.5, height);
      g.stroke();
    }
    for (let y = 0; y <= S.rows; y += 1) {
      g.strokeStyle = y % 5 === 0 ? COLORS.grid5 : COLORS.grid;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, y * S.cell + 0.5);
      g.lineTo(width, y * S.cell + 0.5);
      g.stroke();
    }

    for (const key of S.blocked) {
      const [x, y] = parseKey(key);
      g.fillStyle = COLORS.obstacle;
      g.fillRect(x * S.cell, y * S.cell, S.cell, S.cell);
      g.strokeStyle = 'rgba(0,0,0,0.12)';
      g.strokeRect(x * S.cell + 0.5, y * S.cell + 0.5, S.cell - 1, S.cell - 1);
    }
  }

  function lerp(a, b, t) {
    return Math.round(a + (b - a) * t);
  }

  function drawPath(path, color, width) {
    if (!path || path.length < 2) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    path.forEach(([x, y], index) => {
      const px = (x + 0.5) * S.cell;
      const py = (y + 0.5) * S.cell;
      if (index === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }

  function drawMarker([x, y], text, color) {
    const cx = (x + 0.5) * S.cell;
    const cy = (y + 0.5) * S.cell;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, S.cell * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = `700 ${Math.max(9, S.cell * 0.62)}px "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy + 0.5);
  }

  function drawPeople(cells) {
    for (const [x, y] of cells || []) {
      const cx = (x + 0.5) * S.cell;
      const cy = (y + 0.5) * S.cell;
      ctx.fillStyle = COLORS.person;
      ctx.beginPath();
      ctx.arc(cx, cy, S.cell * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(90,45,65,0.8)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  function hexAlpha(hex, alpha) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  function multiAgents() {
    if (S.trace && S.trace.mode === 'multi' && S.trace.agents) return S.trace.agents;
    return S.agents.map((agent, index) => ({
      id: index,
      color: COLORS.agv[index % COLORS.agv.length],
      start: agent.start,
      goal: agent.goal,
    }));
  }

  function draw() {
    const width = S.cols * S.cell;
    const height = S.rows * S.cell;
    ctx.clearRect(0, 0, width, height);
    if (staticCanvas) ctx.drawImage(staticCanvas, 0, 0, width, height);
    if (S.mode === 'single') drawSingle();
    else drawMulti();
    if (window.algorithmLens.holdingDemo(S)) {
      const [x, y] = S.demo.focus;
      ctx.beginPath();
      ctx.arc((x + 0.5) * S.cell, (y + 0.5) * S.cell, S.cell * 0.72, 0, Math.PI * 2);
      ctx.strokeStyle = '#fff0a8';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }

  function drawSingle() {
    for (const key of S.open) {
      const [x, y] = parseKey(key);
      ctx.fillStyle = COLORS.open;
      ctx.fillRect(x * S.cell, y * S.cell, S.cell, S.cell);
    }

    const scale = Math.max(1, Math.min(1000, S.closed.length));
    S.closed.forEach(([x, y], index) => {
      const t = Math.min(1, index / scale);
      ctx.fillStyle = `rgb(${lerp(COLORS.closedLo[0], COLORS.closedHi[0], t)},${lerp(COLORS.closedLo[1], COLORS.closedHi[1], t)},${lerp(COLORS.closedLo[2], COLORS.closedHi[2], t)})`;
      ctx.fillRect(x * S.cell, y * S.cell, S.cell, S.cell);
    });

    if (S.showTree) {
      ctx.strokeStyle = 'rgba(70,80,95,0.42)';
      ctx.lineWidth = 1;
      for (const [key, parent] of S.parents) {
        const [x, y] = parseKey(key);
        ctx.beginPath();
        ctx.moveTo((parent[0] + 0.5) * S.cell, (parent[1] + 0.5) * S.cell);
        ctx.lineTo((x + 0.5) * S.cell, (y + 0.5) * S.cell);
        ctx.stroke();
      }
    }

    if (S.replanFlash && (S.timelineHold || performance.now() < S.replanFlash.until || window.algorithmLens.holdingDemo(S))) {
      drawPath(S.replanFlash.oldPath, 'rgba(120,120,120,0.7)', 2);
      drawPath(S.replanFlash.newPath, COLORS.replan, 4);
    }

    drawPath(S.path, COLORS.path, 3);
    drawMarker(S.start, 'A', COLORS.start);
    drawMarker(S.goal, 'B', COLORS.goal);
    drawPeople(S.peopleCells);

    if (S.showTrail && S.trail.length > 1) {
      ctx.strokeStyle = 'rgba(228,26,28,0.28)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      S.trail.forEach(([x, y], index) => {
        const px = (x + 0.5) * S.cell;
        const py = (y + 0.5) * S.cell;
        if (index === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    const position = S.position || S.start;
    if (position) {
      const [x, y] = position;
      if (S.showSafety) {
        ctx.strokeStyle = 'rgba(37,99,235,0.32)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc((x + 0.5) * S.cell, (y + 0.5) * S.cell, S.cell * 1.05, 0, Math.PI * 2);
        ctx.stroke();
      }
      const atEndpoint = [S.start, S.goal].some(([col, row]) => col === x && row === y);
      if (!atEndpoint) {
        ctx.fillStyle = COLORS.agv[0];
        ctx.beginPath();
        ctx.arc((x + 0.5) * S.cell, (y + 0.5) * S.cell, S.cell * 0.34, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (S.current) {
      const [x, y] = S.current;
      ctx.fillStyle = COLORS.current;
      ctx.fillRect(x * S.cell, y * S.cell, S.cell, S.cell);
      ctx.strokeStyle = COLORS.currentBorder;
      ctx.lineWidth = 2;
      ctx.strokeRect(x * S.cell + 1, y * S.cell + 1, S.cell - 2, S.cell - 2);
    }
  }

  function drawMulti() {
    const agents = multiAgents();
    for (const agent of agents) {
      const [gx, gy] = agent.goal;
      const color = agent.color || COLORS.agv[agent.id % COLORS.agv.length];
      ctx.fillStyle = hexAlpha(color, 0.9);
      ctx.beginPath();
      ctx.arc((gx + 0.5) * S.cell, (gy + 0.5) * S.cell, S.cell * 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${Math.max(8, S.cell * 0.52)}px "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(agent.id + 1), (gx + 0.5) * S.cell, (gy + 0.5) * S.cell + 0.5);
    }

    if (S.showTrail) {
      for (const [id, trail] of S.multiTrail) {
        if (trail.length < 2) continue;
        const color = COLORS.agv[id % COLORS.agv.length];
        ctx.strokeStyle = hexAlpha(color, 0.3);
        ctx.lineWidth = 2;
        ctx.beginPath();
        trail.forEach(([x, y], index) => {
          const px = (x + 0.5) * S.cell;
          const py = (y + 0.5) * S.cell;
          if (index === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      }
    }

    drawPeople(S.peopleCells);

    const positions = Object.keys(S.multiPositions).length
      ? S.multiPositions
      : Object.fromEntries(agents.map((agent) => [String(agent.id), agent.start]));
    for (const [idText, position] of Object.entries(positions)) {
      const id = Number(idText);
      const [x, y] = position;
      const color = COLORS.agv[id % COLORS.agv.length];
      if (S.showSafety) {
        ctx.strokeStyle = hexAlpha(color, 0.35);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc((x + 0.5) * S.cell, (y + 0.5) * S.cell, S.cell * 1.05, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc((x + 0.5) * S.cell, (y + 0.5) * S.cell, S.cell * 0.36, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${Math.max(8, S.cell * 0.48)}px "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(id + 1), (x + 0.5) * S.cell, (y + 0.5) * S.cell + 0.5);
    }

    for (const conflict of S.activeConflicts) {
      for (const [x, y] of conflict.cells) {
        const cx = (x + 0.5) * S.cell;
        const cy = (y + 0.5) * S.cell;
        ctx.strokeStyle = COLORS.conflict;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, S.cell * 1.15, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - S.cell * 0.5, cy - S.cell * 0.5);
        ctx.lineTo(cx + S.cell * 0.5, cy + S.cell * 0.5);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - S.cell * 0.5, cy + S.cell * 0.5);
        ctx.lineTo(cx + S.cell * 0.5, cy - S.cell * 0.5);
        ctx.stroke();
      }
    }
  }

  // ---------- Playback ----------
  function resetPlayback() {
    runRequest?.abort();
    S.timelineHold = false;
    S.demo = null;
    S.trace = null;
    S.phase = 'idle';
    S.playing = false;
    S.acc = 0;
    S.searchEvents = [];
    S.searchIndex = 0;
    S.ticks = [];
    S.tickIndex = 0;
    S.closed = [];
    S.open.clear();
    S.parents.clear();
    S.current = null;
    S.path = [];
    S.peopleCells = [];
    S.position = S.mode === 'single' ? S.start : null;
    S.replans = 0;
    S.expanded = 0;
    S.peakOpen = 0;
    S.arrived = 0;
    S.waits = 0;
    S.currentTick = 0;
    S.trail = [];
    S.multiPositions = {};
    S.multiTrail = new Map();
    S.conflicts = [];
    S.activeConflicts = [];
    S.replanFlash = null;
    renderMetrics();
    updateStatus();
    updateTimeline();
  }

  function loadTrace(data, demo) {
    S.timelineHold = false;
    S.trace = data;
    S.demo = demo;
    S.searchEvents = data.search ? data.search.events : [];
    S.searchIndex = 0;
    S.ticks = data.mode === 'multi' ? data.multi.ticks : data.execution.ticks;
    S.tickIndex = 0;
    S.closed = [];
    S.open.clear();
    S.parents.clear();
    S.current = null;
    S.path = [];
    S.peopleCells = S.ticks[0] ? (S.ticks[0].people || []) : [];
    S.position = data.mode === 'single' ? data.start : null;
    S.replans = 0;
    S.expanded = 0;
    S.peakOpen = 0;
    S.arrived = 0;
    S.waits = 0;
    S.currentTick = 0;
    S.trail = [];
    S.multiPositions = data.mode === 'multi' && S.ticks[0] ? (S.ticks[0].positions || {}) : {};
    S.multiTrail = new Map();
    S.conflicts = data.mode === 'multi' ? (data.multi.conflicts || []) : [];
    S.activeConflicts = [];
    S.replanFlash = null;
    S.acc = 0;
    S.playing = true;
    S.phase = data.mode === 'multi' ? 'exec' : (S.searchEvents.length ? 'search' : 'exec');
    if (data.mode === 'multi' && data.multi.stopped && !S.ticks.length) {
      S.phase = 'stopped';
      S.playing = false;
      showToast(data.multi.message || '运行已停止', true);
    }
    updateStatus();
    renderMetrics();
    updateTimeline();
  }

  function applySearchEvent(event, silent = false) {
    if (event.kind === 'expand') {
      const key = keyOf(event.x, event.y);
      S.closed.push([event.x, event.y]);
      S.open.delete(key);
      S.current = [event.x, event.y];
      if (event.parent) S.parents.set(key, event.parent);
      if (event.expanded !== undefined) S.expanded = event.expanded;
      if (event.peak_open !== undefined) S.peakOpen = event.peak_open;
    } else if (event.kind === 'open') {
      const key = keyOf(event.x, event.y);
      S.open.add(key);
      if (event.parent) S.parents.set(key, event.parent);
      if (event.peak_open !== undefined) S.peakOpen = event.peak_open;
    } else if (event.kind === 'path') {
      S.path = event.path || [];
      S.current = null;
      S.phase = 'exec';
      S.acc = 0;
    } else if (event.kind === 'nopath') {
      S.path = [];
      S.current = null;
      S.phase = 'nopath';
      S.playing = false;
      if (!silent) showToast(event.reason || '未找到路径', true);
    }
  }

  function applyTick(tick, seeking = false) {
    if (!seeking && S.timelineHold) {
      S.timelineHold = false;
      S.replanFlash = null;
    }
    S.currentTick = tick.t;
    if (S.mode === 'single') {
      S.position = tick.position || S.position;
      S.peopleCells = tick.people || [];
      if (tick.path) S.path = tick.path;
      if (tick.replans !== undefined) S.replans = tick.replans;
      if (!seeking && S.showTrail && S.position) {
        const last = S.trail[S.trail.length - 1];
        if (!last || last[0] !== S.position[0] || last[1] !== S.position[1]) {
          S.trail.push([...S.position]);
          if (S.trail.length > 240) S.trail.shift();
        }
      }
      if (tick.no_path) {
        S.phase = 'nopath';
        S.playing = false;
        if (!seeking) showToast('动态障碍暂时封闭通道', true);
      }
      if (S.trace && S.trace.execution && S.trace.execution.replans) {
        const replan = S.trace.execution.replans.find((item) => item.t === tick.t);
        if (replan) {
          S.replanFlash = {
            oldPath: replan.old_path,
            newPath: replan.new_path,
            until: performance.now() + 900,
          };
          if (!seeking) showToast(`重规划：${replan.reason}`, false);
        }
      }
      if (S.position && S.position[0] === S.goal[0] && S.position[1] === S.goal[1]) {
        S.phase = 'done';
        S.playing = false;
      }
    } else {
      S.multiPositions = tick.positions || {};
      S.peopleCells = tick.people || [];
      S.arrived = tick.arrived;
      S.waits = tick.waits;
      if (!seeking && S.showTrail) {
        for (const [idText, position] of Object.entries(S.multiPositions)) {
          const id = Number(idText);
          if (!S.multiTrail.has(id)) S.multiTrail.set(id, []);
          const trail = S.multiTrail.get(id);
          const last = trail[trail.length - 1];
          if (!last || last[0] !== position[0] || last[1] !== position[1]) {
            trail.push([...position]);
            if (trail.length > 240) trail.shift();
          }
        }
      }
      S.activeConflicts = S.conflicts.filter((conflict) => conflict.t === tick.t);
      if (S.activeConflicts.length) {
        S.phase = 'stopped';
        S.playing = false;
        if (!seeking) showToast('检测到冲突，已暂停', true);
      }
    }
    if (!seeking) window.algorithmLens.pauseAtDemo(S);
  }

  function finishRun(silent = false) {
    if (S.mode === 'multi') {
      const multi = S.trace.multi;
      if (multi.stopped) {
        S.phase = 'stopped';
        if (!S.activeConflicts.length && S.conflicts.length) S.activeConflicts = S.conflicts;
        if (!silent) showToast(multi.message || '运行已停止', true);
      } else {
        S.phase = 'done';
      }
    } else if (S.phase !== 'nopath') {
      S.phase = 'done';
    }
    S.playing = false;
    updateStatus();
  }

  function update(dt) {
    if (!S.playing || !S.trace) return;
    if (S.phase === 'search') {
      const speed = Number($('#search-speed').value);
      S.acc += dt * speed;
      let guard = 0;
      while (S.acc >= 1 && S.searchIndex < S.searchEvents.length && guard < 5000) {
        S.acc -= 1;
        applySearchEvent(S.searchEvents[S.searchIndex]);
        S.searchIndex += 1;
        guard += 1;
        if (S.phase !== 'search') break;
      }
      if (S.searchIndex >= S.searchEvents.length && S.phase === 'search') {
        S.phase = 'exec';
        S.acc = 0;
      }
    } else if (S.phase === 'exec') {
      const speed = Number($('#exec-speed').value);
      S.acc += dt * speed;
      let guard = 0;
      while (S.acc >= 1 && S.tickIndex < S.ticks.length && guard < 500) {
        applyTick(S.ticks[S.tickIndex]);
        S.tickIndex += 1;
        S.acc -= 1;
        guard += 1;
        if (!S.playing || S.phase !== 'exec') break;
      }
      if (S.tickIndex >= S.ticks.length && S.phase === 'exec') {
        finishRun();
      }
    }
    updateStatus();
    renderMetrics();
    updateTimeline();
  }

  function step() {
    if (!S.trace) return;
    S.playing = false;
    if (S.phase === 'search' && S.searchIndex < S.searchEvents.length) {
      applySearchEvent(S.searchEvents[S.searchIndex]);
      S.searchIndex += 1;
    } else if (S.phase === 'exec' && S.tickIndex < S.ticks.length) {
      applyTick(S.ticks[S.tickIndex]);
      S.tickIndex += 1;
      if (S.tickIndex >= S.ticks.length) finishRun();
    }
    updateStatus();
    renderMetrics();
    updateTimeline();
  }

  function togglePause() {
    if (!S.trace) return;
    if (['done', 'nopath', 'stopped'].includes(S.phase)) return;
    S.playing = !S.playing;
    S.acc = 0;
    updateStatus();
    updateTimeline();
  }

  function updateTimeline() {
    window.algorithmLens.update(S);
    window.replayTimeline.render(S);
  }

  function seekTimeline({ search, ticks }) {
    S.playing = false;
    S.acc = 0;
    S.timelineHold = true;
    $('#toast').classList.remove('show');
    window.algorithmLens.followTimeline();
    if (search !== S.searchIndex) {
      S.closed = [];
      S.open.clear();
      S.parents.clear();
      S.current = null;
      S.expanded = 0;
      S.peakOpen = 0;
      for (let index = 0; index < search; index += 1) applySearchEvent(S.searchEvents[index], true);
    }
    S.searchIndex = search;
    S.tickIndex = ticks;
    S.phase = search < S.searchEvents.length ? 'search' : (S.searchEvents.at(-1)?.kind === 'nopath' ? 'nopath' : 'exec');
    S.position = S.mode === 'single' ? S.trace.start : null;
    S.peopleCells = S.ticks[0]?.people || [];
    S.path = S.phase === 'exec' ? (S.trace.search?.path || []) : [];
    S.replans = 0;
    S.arrived = 0;
    S.waits = 0;
    S.currentTick = 0;
    const trails = window.replayTimeline.trails(S.ticks, ticks, 240);
    S.trail = S.mode === 'single' ? (trails.get(0) || []) : [];
    S.multiPositions = S.ticks[0]?.positions || {};
    S.multiTrail = trails;
    S.activeConflicts = [];
    S.replanFlash = null;
    if (ticks) applyTick(S.ticks[ticks - 1], true);
    if (S.demo) S.demo.held = ticks > 0 && S.currentTick >= S.demo.tick;
    if (S.phase === 'exec' && ticks >= S.ticks.length) finishRun(true);
    updateStatus();
    renderMetrics();
    updateTimeline();
  }

  // ---------- Metrics ----------
  function renderMetrics() {
    const box = $('#metrics');
    if (!S.trace) {
      box.innerHTML = '<p class="muted">点击“运行”后显示指标</p>';
      return;
    }
    if (S.mode === 'single') {
      const search = S.trace.search ? S.trace.search.metrics : {};
      box.innerHTML = `
        <div class="metric"><span>路径代价</span><strong>${fmt(search.cost)}</strong></div>
        <div class="metric"><span>扩展节点</span><strong>${fmt(S.expanded)}</strong></div>
        <div class="metric"><span>峰值 open</span><strong>${fmt(S.peakOpen)}</strong></div>
        <div class="metric"><span>搜索耗时</span><strong>${fmt(search.runtime_ms)}<small>ms</small></strong></div>
        <div class="metric"><span>转弯</span><strong>${fmt(search.turns)}</strong></div>
        <div class="metric"><span>重规划</span><strong>${fmt(S.replans)}</strong></div>`;
    } else {
      const multi = S.trace.multi ? S.trace.multi.metrics : {};
      box.innerHTML = `
        <div class="metric"><span>已到达</span><strong>${fmt(S.arrived ?? multi.arrived)}/${fmt(multi.total)}</strong></div>
        <div class="metric"><span>工期</span><strong>${fmt(multi.makespan)}</strong></div>
        <div class="metric"><span>SOC</span><strong>${fmt(multi.soc)}</strong></div>
        <div class="metric"><span>等待</span><strong>${fmt(S.waits ?? multi.waits)}</strong></div>
        <div class="metric"><span>冲突化解</span><strong>${fmt(multi.conflicts_resolved)}</strong></div>
        <div class="metric"><span>窗口</span><strong>${fmt(multi.windows)}</strong></div>`;
    }
  }

  // ---------- Run ----------
  function playDemo(key) {
    if (!window.algorithmLens.configureDemo(S, key)) return;
    $('#preset-select').value = 'standard';
    setMode(S.mode);
    resizeCanvas();
    updateInputs();
    setTool('browse');
    run(key);
  }

  async function run(demoKey) {
    if (S.mode === 'multi' && S.agents.length === 0) {
      showToast('请先添加至少一台 AGV', true);
      return;
    }
    resetPlayback();
    const request = new AbortController();
    runRequest = request;
    const body = {
      mode: S.mode,
      algorithm: S.algorithm,
      cols: S.cols,
      rows: S.rows,
      blocked: [...S.blocked].map(parseKey),
      start: S.start,
      goal: S.goal,
      people: { ...S.people },
      agents: S.agents.map((agent) => ({ start: agent.start, goal: agent.goal })),
      independent: S.independent,
    };
    setStatus('计算中…');
    try {
      const response = await fetch('/api/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: request.signal,
      });
      const data = await response.json();
      if (!data.ok) {
        showToast(data.error || '运行失败', true);
        setStatus('待开始');
        return;
      }
      if (request.signal.aborted) return;
      const demo = demoKey ? window.algorithmLens.demoMoment(data, demoKey) : null;
      loadTrace(data, demo);
      if (demoKey && !demo) showToast('这个轨迹没有出现可暂停的演示关键帧', true);
    } catch (error) {
      if (request.signal.aborted) return;
      console.error(error);
      showToast('无法连接后端，请确认服务已启动', true);
      setStatus('待开始');
    } finally {
      if (runRequest === request) runRequest = null;
    }
  }

  // ---------- Compare ----------
  async function compare() {
    let start = S.start;
    let goal = S.goal;
    if (S.mode === 'multi') {
      if (!S.agents.length) {
        showToast('请先添加 AGV', true);
        return;
      }
      start = S.agents[0].start;
      goal = S.agents[0].goal;
    }
    try {
      const response = await fetch('/api/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cols: S.cols,
          rows: S.rows,
          blocked: [...S.blocked].map(parseKey),
          start,
          goal,
        }),
      });
      const data = await response.json();
      if (!data.ok) {
        showToast(data.error || '对比失败', true);
        return;
      }
      renderComparison(data.results);
      openModal('modal-compare');
    } catch (error) {
      console.error(error);
      showToast('无法连接后端，请确认服务已启动', true);
    }
  }

  function renderComparison(results) {
    const maxExpanded = Math.max(1, ...results.map((item) => item.expanded));
    const rows = results.map((item) => `
      <tr>
        <td><b>${item.algorithm}</b></td>
        <td>${item.found ? '是' : '否'}</td>
        <td>${fmt(item.cost)}</td>
        <td>${item.expanded}</td>
        <td>${item.peak_open}</td>
        <td>${item.runtime_ms.toFixed(2)}</td>
        <td>${item.turns}</td>
      </tr>`).join('');
    const bars = results.map((item) => `
      <div class="bar-row">
        <span>${item.algorithm}</span>
        <div class="bar"><i style="width:${Math.max(2, item.expanded / maxExpanded * 100).toFixed(1)}%"></i></div>
        <b>${item.expanded}</b>
      </div>`).join('');
    $('#compare-body').innerHTML = `
      <table>
        <thead><tr><th>算法</th><th>找到</th><th>代价</th><th>扩展节点</th><th>峰值 open</th><th>耗时(ms)</th><th>转弯</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <h3 style="margin:18px 0 6px;font-size:14px">扩展节点对比</h3>
      ${bars}
      <p class="hint">同一地图、同一组起终点；D* Lite 只统计静态初始规划，不含人员。多 AGV 模式下使用第一台车的起终点。</p>`;
  }

  // ---------- Info ----------
  function renderInfo() {
    $('#info-body').innerHTML = `
      <div class="info-grid">
        <div class="info-card">
          <h3>Dijkstra</h3>
          <p>逐层扩展距离最近的节点，单位代价下保证最优。</p>
          <ul>
            <li>复杂度：O((V+E) log V)</li>
            <li>优点：稳定、可解释</li>
            <li>缺点：无启发，扩展节点多</li>
          </ul>
          <p class="hint">E. W. Dijkstra, Numerische Mathematik, 1959.</p>
        </div>
        <div class="info-card">
          <h3>A*</h3>
          <p><code>f = g + h</code>，用曼哈顿距离估计剩余代价；启发一致时保证最优。</p>
          <ul>
            <li>最坏：O((V+E) log V)</li>
            <li>优点：比 Dijkstra 扩展少得多</li>
            <li>缺点：需要合适启发函数</li>
          </ul>
          <p class="hint">Hart, Nilsson, Raphael, IEEE Trans. SSC, 1968.</p>
        </div>
        <div class="info-card">
          <h3>D* Lite</h3>
          <p>从终点向起点反向增量搜索，维护 <code>g/rhs</code>；障碍变化时只修复受影响区域。</p>
          <ul>
            <li>首次规划与 A* 同阶</li>
            <li>动态修复通常远小于重算</li>
            <li>本项目加入人员 3 步预测和 1 格安全距离</li>
          </ul>
          <p class="hint">Koenig &amp; Likhachev, AAAI-02 / IEEE T-RO 2005.</p>
        </div>
        <div class="info-card">
          <h3>WHCA*</h3>
          <p>时空 A* + 预约表 + 滚动窗口 16；每个 tick 重新规划并执行第一步。</p>
          <ul>
            <li>解耦式协同，次优但快</li>
            <li>顶点/边冲突都进预约表</li>
            <li>本项目加入动态优先级和死锁回退</li>
          </ul>
          <p class="hint">Silver, AIIDE 2005.</p>
        </div>
      </div>
      <div class="refs">
        <b>参考文献：</b>
        Dijkstra 1959；Hart/Nilsson/Raphael 1968；Koenig &amp; Likhachev, AAAI-02, pp. 476–483；
        Silver, AIIDE 2005, pp. 117–122；Sharon et al., Artificial Intelligence 219:40–66, 2015；
        Li et al., EECBS, AAAI 2021；Li et al., MAPF-LNS2, AAAI 2022；Okumura, LaCAM, AAAI 2023。
        <br><br>
        本项目不是提出新算法，而是在经典算法上做面向场景的工程改进；演示时可把改进点和 SOTA 做定位对比。
      </div>`;
  }

  // ---------- Modal ----------
  function openModal(id) {
    $('#' + id).hidden = false;
  }

  function closeModal(id) {
    $('#' + id).hidden = true;
  }

  // ---------- Map editing ----------
  function canvasCell(event) {
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor((event.clientX - rect.left) / rect.width * S.cols);
    const y = Math.floor((event.clientY - rect.top) / rect.height * S.rows);
    return [Math.max(0, Math.min(S.cols - 1, x)), Math.max(0, Math.min(S.rows - 1, y))];
  }

  function isProtected([x, y]) {
    if (x === S.start[0] && y === S.start[1]) return true;
    if (x === S.goal[0] && y === S.goal[1]) return true;
    return S.agents.some((agent) =>
      (agent.start && agent.start[0] === x && agent.start[1] === y) ||
      (agent.goal && agent.goal[0] === x && agent.goal[1] === y));
  }

  function setBlocked(x, y, value) {
    if (value && isProtected([x, y])) {
      showToast('不能在起点、终点或 AGV 起终点上画障碍', true);
      return false;
    }
    const key = keyOf(x, y);
    if (value) S.blocked.add(key);
    else S.blocked.delete(key);
    buildStatic();
    resetPlayback();
    return true;
  }

  function setEndpoint(which, x, y) {
    if (!free([x, y])) {
      showToast('起点/终点不能位于障碍物上', true);
      return;
    }
    S[which] = [x, y];
    if (which === 'start') $('#start-input').value = display(S.start);
    else $('#goal-input').value = display(S.goal);
    setTool('browse');
    resetPlayback();
  }

  function setTool(tool) {
    S.tool = tool;
    updateToolButtons();
    updateStatus();
  }

  function onPointerDown(event) {
    event.preventDefault();
    const [x, y] = canvasCell(event);
    if (event.button === 2 || S.tool === 'erase') {
      setBlocked(x, y, false);
      S.dragging = true;
      S.lastPaint = keyOf(x, y);
      return;
    }
    if (S.tool === 'start') {
      setEndpoint('start', x, y);
      return;
    }
    if (S.tool === 'goal') {
      setEndpoint('goal', x, y);
      return;
    }
    if (S.tool === 'paint') {
      setBlocked(x, y, true);
      S.dragging = true;
      S.lastPaint = keyOf(x, y);
      return;
    }
    S.dragging = false;
  }

  function onPointerMove(event) {
    if (!S.dragging) return;
    if (S.tool !== 'paint' && S.tool !== 'erase') return;
    const [x, y] = canvasCell(event);
    const key = keyOf(x, y);
    if (key === S.lastPaint) return;
    S.lastPaint = key;
    setBlocked(x, y, S.tool === 'paint');
  }

  function onPointerUp() {
    S.dragging = false;
    S.lastPaint = '';
  }

  // ---------- Endpoints / AGV rows ----------
  function applyEndpointInput(which, input) {
    try {
      const cell = parseCoord(input.value);
      if (!free(cell)) throw new Error('起点/终点不能位于障碍物上');
      S[which] = cell;
      input.value = display(cell);
      resetPlayback();
    } catch (error) {
      input.value = display(S[which]);
      showToast(error.message, true);
    }
  }

  function renderAgvRows() {
    const box = $('#agv-rows');
    box.innerHTML = S.agents.map((agent, index) => `
      <div class="agv-row" data-index="${index}">
        <i class="sw" style="background:${COLORS.agv[index % COLORS.agv.length]}"></i>
        <input data-k="start" value="${agent.start ? display(agent.start) : ''}" inputmode="numeric">
        <input data-k="goal" value="${agent.goal ? display(agent.goal) : ''}" inputmode="numeric">
        <button data-del="${index}" ${S.agents.length <= 1 ? 'disabled' : ''}>删</button>
      </div>`).join('');
    $('#btn-add-agv').disabled = S.agents.length >= 5;
  }

  function onAgentChange(event) {
    const input = event.target.closest('input[data-k]');
    if (!input) return;
    const row = input.closest('.agv-row');
    const index = Number(row.dataset.index);
    const field = input.dataset.k;
    const agent = S.agents[index];
    try {
      const cell = parseCoord(input.value);
      if (!free(cell)) throw new Error('起点/终点不能位于障碍物上');
      agent[field] = cell;
      input.value = display(cell);
      resetPlayback();
    } catch (error) {
      input.value = agent[field] ? display(agent[field]) : '';
      showToast(error.message, true);
    }
  }

  function onAgentClick(event) {
    const button = event.target.closest('button[data-del]');
    if (!button || button.disabled) return;
    const index = Number(button.dataset.del);
    if (S.agents.length <= 1) {
      showToast('至少保留一台 AGV', true);
      return;
    }
    S.agents.splice(index, 1);
    renderAgvRows();
    resetPlayback();
  }

  function loadScenario(name) {
    const specs = S.scenarios[name];
    if (!specs) return;
    S.agents = specs.map((agent) => ({ start: [...agent.start], goal: [...agent.goal] }));
    renderAgvRows();
    resetPlayback();
  }

  // ---------- Map presets / import / export ----------
  function findFree(reverse = false) {
    const ys = [...Array(S.rows).keys()];
    const xs = [...Array(S.cols).keys()];
    if (reverse) {
      ys.reverse();
      xs.reverse();
    }
    for (const y of ys) {
      for (const x of xs) {
        if (free([x, y])) return [x, y];
      }
    }
    return [0, 0];
  }

  function loadPreset(name) {
    const preset = S.presets[name];
    if (!preset) return;
    S.cols = preset.cols;
    S.rows = preset.rows;
    S.blocked = new Set(preset.blocked.map(([x, y]) => keyOf(x, y)));
    const { start, goal } = S.defaultEndpoints;
    const defaultStart = free(start) ? [...start] : findFree();
    const defaultGoal = free(goal) ? [...goal] : findFree(true);
    S.start = defaultStart;
    S.goal = defaultGoal;
    if (!S.agents.length || S.agents.some((agent) => !free(agent.start) || !free(agent.goal))) {
      S.agents = [{ start: [...S.start], goal: [...S.goal] }];
    }
    resizeCanvas();
    updateInputs();
    renderAgvRows();
    resetPlayback();
  }

  function exportMap() {
    const data = {
      cols: S.cols,
      rows: S.rows,
      blocked: [...S.blocked].map(parseKey).sort((a, b) => a[1] - b[1] || a[0] - b[0]),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'agv-map.json';
    link.click();
    URL.revokeObjectURL(link.href);
    showToast('地图已导出');
  }

  async function importMap(file) {
    try {
      const data = JSON.parse(await file.text());
      if (!Number.isInteger(data.cols) || !Number.isInteger(data.rows) || !Array.isArray(data.blocked)) {
        throw new Error('地图格式应为 {cols, rows, blocked:[[x,y],...]}');
      }
      if (data.cols < 8 || data.cols > 200 || data.rows < 8 || data.rows > 200) {
        throw new Error('地图尺寸需在 8–200 之间');
      }
      S.cols = data.cols;
      S.rows = data.rows;
      S.blocked = new Set(data.blocked
        .filter((cell) => Array.isArray(cell) && cell.length === 2)
        .map(([x, y]) => keyOf(Number(x), Number(y))));
      S.start = free([1, 1]) ? [1, 1] : findFree();
      S.goal = free([S.cols - 1, S.rows - 1]) ? [S.cols - 1, S.rows - 1] : findFree(true);
      S.agents = [{ start: [...S.start], goal: [...S.goal] }];
      resizeCanvas();
      updateInputs();
      renderAgvRows();
      resetPlayback();
      showToast('地图已导入');
    } catch (error) {
      showToast(error.message || '导入失败', true);
    }
  }

  // ---------- Mode / algorithm ----------
  function setMode(mode) {
    S.mode = mode;
    document.querySelectorAll('#mode-tabs button').forEach((button) => {
      button.classList.toggle('active', button.dataset.mode === mode);
    });
    if (mode === 'multi') {
      S.algorithm = 'whca';
      if (!S.agents.length) S.agents = [{ start: [...S.start], goal: [...S.goal] }];
      $('#card-agv').hidden = false;
    } else {
      if (S.algorithm === 'whca') S.algorithm = 'astar';
      $('#card-agv').hidden = true;
    }
    updateAlgoTabs();
    renderAgvRows();
    resetPlayback();
  }

  function setAlgorithm(algorithm) {
    if (S.mode === 'multi' && algorithm !== 'whca') return;
    if (S.mode === 'single' && algorithm === 'whca') return;
    S.algorithm = algorithm;
    updateAlgoTabs();
    resetPlayback();
  }

  // ---------- Bootstrap / events ----------
  async function bootstrap() {
    const response = await fetch('/api/bootstrap');
    if (!response.ok) throw new Error('后端未启动');
    const data = await response.json();
    S.cols = data.cols;
    S.rows = data.rows;
    S.blocked = new Set(data.blocked.map(([x, y]) => keyOf(x, y)));
    S.start = data.start;
    S.goal = data.goal;
    S.defaultEndpoints = { start: [...data.start], goal: [...data.goal] };
    S.presets = data.presets;
    S.scenarios = data.scenarios;
    S.people.count = data.defaults.people;
    S.people.seed = data.defaults.seed;
    S.demoPeople = { ...S.people };
    const branching = data.scenarios['同区域分流'];
    S.agents = branching
      ? branching.map((agent) => ({ start: [...agent.start], goal: [...agent.goal] }))
      : [{ start: [...S.start], goal: [...S.goal] }];
    updateInputs();
    renderAgvRows();
    resizeCanvas();
    updateAlgoTabs();
    updateToolButtons();
    resetPlayback();
  }

  function bindEvents() {
    document.querySelectorAll('#mode-tabs button').forEach((button) => {
      button.addEventListener('click', () => setMode(button.dataset.mode));
    });
    document.querySelectorAll('#algo-tabs button').forEach((button) => {
      button.addEventListener('click', () => setAlgorithm(button.dataset.algo));
    });
    document.querySelectorAll('[data-tool]').forEach((button) => {
      button.addEventListener('click', () => setTool(button.dataset.tool));
    });
    document.querySelectorAll('[data-scenario]').forEach((button) => {
      button.addEventListener('click', () => loadScenario(button.dataset.scenario));
    });
    document.querySelectorAll('[data-close]').forEach((button) => {
      button.addEventListener('click', () => closeModal(button.dataset.close));
    });

    $('#btn-run').addEventListener('click', () => run());
    document.querySelectorAll('[data-demo]').forEach((button) => {
      button.addEventListener('click', () => playDemo(button.dataset.demo));
    });
    $('#btn-pause').addEventListener('click', togglePause);
    $('#btn-step').addEventListener('click', step);
    $('#btn-reset').addEventListener('click', resetPlayback);
    $('#btn-map-zoom-out').addEventListener('click', () => setMapScale(mapScale - 0.25));
    $('#btn-map-fit').addEventListener('click', () => setMapScale(1));
    $('#btn-map-zoom-in').addEventListener('click', () => setMapScale(mapScale + 0.25));
    canvasScroll.addEventListener('wheel', (event) => {
      if (!(event.ctrlKey || event.metaKey) || !event.deltaY) return;
      event.preventDefault();
      setMapScale(mapScale + (event.deltaY < 0 ? 0.25 : -0.25));
    }, { passive: false });
    $('#btn-compare').addEventListener('click', compare);
    $('#btn-info').addEventListener('click', () => {
      renderInfo();
      openModal('modal-info');
    });
    $('#btn-fullscreen').addEventListener('click', () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen();
      else document.exitFullscreen();
    });
    $('#btn-3d').addEventListener('click', () => {
      const payload = {
        cols: S.cols,
        rows: S.rows,
        blocked: [...S.blocked].map(parseKey),
        start: S.start,
        goal: S.goal,
        people: { ...S.people },
        agents: S.agents.map((agent) => ({ start: agent.start, goal: agent.goal })),
        mode: S.mode,
        algorithm: S.algorithm,
        independent: S.independent,
      };
      try {
        sessionStorage.setItem('agv3d', JSON.stringify(payload));
      } catch (error) {
        console.warn('写入 3D 地图数据失败', error);
      }
      window.location.href = '/3d/?from=2d';
    });

    $('#btn-set-start').addEventListener('click', () => setTool('start'));
    $('#btn-set-goal').addEventListener('click', () => setTool('goal'));
    $('#start-input').addEventListener('change', (event) => applyEndpointInput('start', event.target));
    $('#goal-input').addEventListener('change', (event) => applyEndpointInput('goal', event.target));

    $('#people-enabled').addEventListener('change', (event) => {
      S.people.enabled = event.target.checked;
      resetPlayback();
    });
    $('#people-count').addEventListener('input', (event) => {
      S.people.count = Number(event.target.value);
      $('#people-count-label').textContent = `${S.people.count} 人`;
      resetPlayback();
    });
    $('#people-period').addEventListener('change', (event) => {
      S.people.period = Number(event.target.value);
      resetPlayback();
    });
    $('#btn-shuffle').addEventListener('click', () => {
      S.people.seed += 1;
      resetPlayback();
      showToast('已换一批人员');
    });

    $('#btn-add-agv').addEventListener('click', () => {
      if (S.agents.length >= 5) return;
      S.agents.push({ start: [...S.start], goal: [...S.goal] });
      renderAgvRows();
      resetPlayback();
    });
    $('#agv-rows').addEventListener('change', onAgentChange);
    $('#agv-rows').addEventListener('click', onAgentClick);
    $('#independent').addEventListener('change', (event) => {
      S.independent = event.target.checked;
      resetPlayback();
    });

    $('#preset-select').addEventListener('change', (event) => loadPreset(event.target.value));
    $('#btn-export').addEventListener('click', exportMap);
    $('#btn-import').addEventListener('click', () => $('#file-input').click());
    $('#file-input').addEventListener('change', (event) => {
      const file = event.target.files[0];
      if (file) importMap(file);
      event.target.value = '';
    });

    $('#search-speed').addEventListener('input', (event) => {
      $('#search-speed-label').textContent = `${event.target.value} /秒`;
    });
    $('#exec-speed').addEventListener('input', (event) => {
      $('#exec-speed-label').textContent = `${event.target.value} /秒`;
    });
    window.replayTimeline.bind(S, seekTimeline);

    $('#show-tree').addEventListener('change', (event) => { S.showTree = event.target.checked; });
    $('#show-safety').addEventListener('change', (event) => { S.showSafety = event.target.checked; });
    $('#show-trail').addEventListener('change', (event) => { S.showTrail = event.target.checked; });

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());

    document.querySelectorAll('.modal').forEach((modal) => {
      modal.addEventListener('click', (event) => {
        if (event.target === modal) modal.hidden = true;
      });
    });

    document.addEventListener('keydown', (event) => {
      const tag = (event.target.tagName || '').toLowerCase();
      const editing = tag === 'input' || tag === 'select' || tag === 'textarea';
      if (event.key === 'Escape') {
        document.querySelectorAll('.modal').forEach((modal) => { modal.hidden = true; });
        return;
      }
      if (editing || event.target.closest('.algorithm-lens') ||
          (event.code === 'Space' && event.target.closest('button, a, summary'))) return;
      if (event.code === 'Space') {
        event.preventDefault();
        togglePause();
      } else if (event.key === 'n' || event.key === 'N' || event.key === 'ArrowRight') {
        event.preventDefault();
        step();
      } else if (event.key === 'r' || event.key === 'R') {
        resetPlayback();
      } else if (['1', '2', '3', '4'].includes(event.key)) {
        const algo = ['dijkstra', 'astar', 'dstarlite', 'whca'][Number(event.key) - 1];
        setAlgorithm(algo);
      }
    });
  }

  function loop(timestamp) {
    const dt = Math.min(0.1, (timestamp - S.lastTs) / 1000 || 0);
    S.lastTs = timestamp;
    update(dt);
    draw();
    requestAnimationFrame(loop);
  }

  async function init() {
    bindEvents();
    new ResizeObserver(() => syncCanvasPixels()).observe(canvas);
    window.addEventListener('resize', () => syncCanvasPixels());
    try {
      await bootstrap();
    } catch (error) {
      console.error(error);
      showToast('无法加载后端数据，请确认服务已启动', true);
    }
    S.lastTs = performance.now();
    requestAnimationFrame(loop);
  }

  document.addEventListener('DOMContentLoaded', init);
  // 调试/自动化验收入口；不参与业务逻辑。
  window.__agv = { S, draw, resetPlayback, run, updateTimeline };
})();
