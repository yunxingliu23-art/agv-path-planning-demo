(() => {
  'use strict';

  const panel = document.querySelector('#algorithm-lens');
  const rules = {
    dijkstra: ['Dijkstra', '按 g 最小出队。对相邻可通行格计算 g′ = g + 1，发现更小的代价就更新父节点并入队。'],
    astar: ['A*', '按 f = g + h 最小出队。g 是已走代价，h 是到终点的曼哈顿距离。f 相同时优先 h 较小的格。'],
    dstarlite: ['D* Lite', '从终点反向传播。rhs = min(c(u,v) + g(v))。仅将 g ≠ rhs 的格放入队列，按键 (min(g,rhs) + h + km, min(g,rhs)) 排序。'],
    whca: ['WHCA*', '按车队优先级搜索 (行, 列, tick)。g 为窗口内步数，h 为到终点的曼哈顿距离。检查格占用和换位，只执行预约的第一步。未规划车辆先保留原地占位。'],
    independent: ['独立 A*', '每台车各自搜索，随后同时执行。此模式用于对照，检测到冲突时暂停。'],
  };
  const reservations = { vertex: '同一格同一时刻', edge: '同向边已占用', swap: '对向换位', goal: '终点已被停驻车辆占用' };

  panel.innerHTML = `
    <summary>算法计算过程</summary>
    <div class="lens-rule" data-view="rule"></div>
    <div class="lens-toolbar"><strong data-view="phase"></strong><button type="button" data-slow>慢放</button></div>
    <div class="lens-data" data-view="data"></div>
    <div class="lens-controls" hidden>
      <label><span data-view="range"></span><input type="range" min="0" value="0"></label>
      <label data-agent-field hidden>查看车辆 <select></select></label>
      <label data-repair-field hidden>修复记录 <select><option value="">跟随最近一次</option></select></label>
    </div>
    <div data-view="detail"></div>
    <canvas width="300" height="112" role="img" hidden></canvas>
    <p class="lens-legend" data-view="legend" hidden></p>
  `;

  const view = (name) => panel.querySelector('[data-view="' + name + '"]');
  const slider = panel.querySelector('input[type="range"]');
  const controls = panel.querySelector('.lens-controls');
  const agentField = panel.querySelector('[data-agent-field]');
  const agentPicker = agentField.querySelector('select');
  const repairField = panel.querySelector('[data-repair-field]');
  const repairPicker = repairField.querySelector('select');
  const map = panel.querySelector('canvas');
  const paint = map.getContext('2d');
  const baseMap = document.createElement('canvas');
  baseMap.width = map.width;
  baseMap.height = map.height;
  let snapshot, trace, signature, frame, repair;
  let repairFrames = new Map();
  let windowOffset = 1;
  let selectedAgent = '';

  const coord = (cell) => cell ? '(' + (cell[1] + 1) + ', ' + (cell[0] + 1) + ')' : '—';
  const cost = (value) => value === null ? '∞' : value ?? '—';
  const vehicle = (id) => 'AGV ' + (Number(id) + 1);
  const cellOf = (event) => [event.x, event.y];

  function showValues(target, pairs) {
    target.replaceChildren(...pairs.map(([label, value]) => {
      const row = document.createElement('div');
      row.className = 'lens-value';
      const key = document.createElement('span');
      const data = document.createElement('strong');
      key.textContent = label;
      data.textContent = value;
      row.append(key, data);
      return row;
    }));
  }

  function fitGrid(data) {
    const cell = Math.min((map.width - 10) / data.cols, (map.height - 10) / data.rows);
    return { cell, left: (map.width - data.cols * cell) / 2, top: (map.height - data.rows * cell) / 2 };
  }

  function tile(context, grid, [x, y], color) {
    context.fillStyle = color;
    context.fillRect(grid.left + x * grid.cell, grid.top + y * grid.cell, grid.cell, grid.cell);
  }

  function route(grid, cells, color) {
    if (!cells.length) return;
    paint.beginPath();
    for (const [x, y] of cells) paint.lineTo(grid.left + (x + 0.5) * grid.cell, grid.top + (y + 0.5) * grid.cell);
    paint.strokeStyle = color;
    paint.lineWidth = Math.max(1.7, grid.cell * 0.48);
    paint.lineJoin = paint.lineCap = 'round';
    paint.stroke();
  }

  function drawBase(data) {
    const grid = fitGrid(data);
    const ctx = baseMap.getContext('2d');
    ctx.fillStyle = '#0b1726';
    ctx.fillRect(0, 0, map.width, map.height);
    ctx.fillStyle = '#396288';
    ctx.fillRect(grid.left, grid.top, data.cols * grid.cell, data.rows * grid.cell);
    for (const cell of data.blocked) tile(ctx, grid, cell, '#243b53');
  }

  function dot(grid, cell, color) {
    if (!cell) return;
    const [x, y] = cell;
    paint.beginPath();
    paint.arc(grid.left + (x + 0.5) * grid.cell, grid.top + (y + 0.5) * grid.cell, Math.max(2.7, grid.cell * 0.38), 0, Math.PI * 2);
    paint.fillStyle = color;
    paint.fill();
    paint.strokeStyle = color === '#ffffff' ? '#213953' : '#e2e8f0';
    paint.lineWidth = 1;
    paint.stroke();
  }

  function searchValues(event, key) {
    if (key === 'dstarlite') {
      return [['处理格', coord(cellOf(event))], ['g 更新', cost(event.previous_g) + ' → ' + cost(event.g)],
        ['rhs 候选代价', cost(event.rhs)], ['队列键 (k₁, k₂)', '(' + (event.key || []).map(cost).join(', ') + ')'], ['km', cost(event.km)]];
    }
    const opened = event.kind === 'open';
    const g = cost(event.g);
    const values = [[opened ? '更新并入队' : '出队扩展', coord(cellOf(event))], ['父节点', coord(event.parent)],
      ['g 已走代价', opened ? (event.g - 1) + ' + 1 = ' + g : g]];
    if (opened) values.push(['松弛前 → 松弛后', cost(event.previous_g) + ' → ' + g]);
    if (key === 'astar') {
      const [goalX, goalY] = trace.goal;
      values.push(['h 曼哈顿距离', Math.abs(goalX - event.x) + ' + ' + Math.abs(goalY - event.y) + ' = ' + event.h],
        ['队列 f', g + ' + ' + event.h + ' = ' + (event.g + event.h)]);
    }
    return values;
  }

  function drawRepair() {
    const events = repairFrames.get(repair.t) || [];
    const index = Number(slider.value);
    const event = events[index];
    const counts = [['障碍格变化', '+' + (repair.added?.length || 0) + ' / −' + (repair.removed?.length || 0)],
      ['本次修复扩展', events.length], ['km', cost(repair.km)]];
    showValues(view('data'), counts);
    view('range').textContent = '修复扩展 ' + (event ? (index + 1) + ' / ' + events.length : '0');
    showValues(view('detail'), event ? searchValues(event, 'dstarlite').filter(([label]) => label !== 'km') :
      [['停止条件', '边代价更新后，队列没有产出新的扩展']]);
    const grid = fitGrid(trace);
    paint.drawImage(baseMap, 0, 0);
    route(grid, repair.old_path, '#cbd5e1');
    route(grid, repair.new_path, '#ffab38');
    for (const cell of repair.added || []) tile(paint, grid, cell, '#f87171');
    for (const cell of repair.removed || []) tile(paint, grid, cell, '#34d399');
    if (event) dot(grid, cellOf(event), '#ffffff');
    map.setAttribute('aria-label', '修复地图：灰色旧路径、橙色修复结果、红色新增障碍、绿色解除障碍、白色当前修复格');
    view('legend').textContent = '灰：旧路径　橙：修复结果　红/绿：增/减障碍　白：当前修复格';
  }

  function drawWindow() {
    const { reservations: reserved, reports, start_t: start, order } = frame;
    const offset = Number(slider.value);
    const tick = start + offset;
    view('range').textContent = '预约时刻 t = ' + start + ' + ' + offset + ' = ' + tick;
    const report = reports[selectedAgent];
    const path = reserved[selectedAgent];
    const last = report?.last;
    const example = report?.example;
    const here = path?.[offset];
    const before = path?.[offset - 1];
    const values = [['规划顺序', order.map(vehicle).join(' → ')], ['窗口范围', start + '–' + (start + frame.window - 1)]];
    if (here) values.push(['该时刻预约格', coord(here)]);
    if (before) values.push(['预约动作', coord(before) === coord(here) ? '等待' : coord(before) + ' → ' + coord(here)]);
    showValues(view('data'), values);
    const detail = [];
    if (report) detail.push(['时空扩展 / 拒绝', report.expanded + ' / ' + report.rejected]);
    if (last) detail.push(['末次出队', coord(last.cell) + ' @ ' + last.t], ['f = g + h', last.g + ' + ' + last.h + ' = ' + last.f]);
    if (example) detail.push(['首次拒绝', coord(example.from) + ' → ' + coord(example.to) + ' @ ' + example.t],
      ['预约冲突', vehicle(example.owner) + ' · ' + reservations[example.kind]]);
    showValues(view('detail'), detail);
    const grid = fitGrid(trace);
    paint.drawImage(baseMap, 0, 0);
    for (const agent of trace.agents) {
      const steps = reserved[agent.id] || [];
      route(grid, steps.slice(0, offset + 1), agent.color);
      dot(grid, steps[offset], agent.color);
    }
    if (example?.t === tick) dot(grid, example.to, '#ffffff');
    map.setAttribute('aria-label', '时空预约地图。彩色圆点显示各车辆在所选 tick 的预约格，白点标记示例中的被拒绝目标格');
    view('legend').textContent = '彩点：本窗口最终预约　白点：搜索时被拒绝的目标格';
  }

  function update(state) {
    snapshot = state;
    const key = state.trace?.algorithm_key || (state.mode === 'multi' ? (state.independent ? 'independent' : 'whca') : state.algorithm);
    if (trace !== state.trace) {
      trace = state.trace;
      signature = '';
      repairFrames = new Map();
      windowOffset = 1;
      selectedAgent = '';
      repairPicker.replaceChildren(new Option('跟随最近一次', ''));
      for (const event of trace?.execution?.events || []) {
        if (event.kind !== 'expand') continue;
        if (!repairFrames.has(event.t)) repairFrames.set(event.t, []);
        repairFrames.get(event.t).push(event);
      }
      if (trace) drawBase(trace);
    }
    const next = [key, state.phase, state.searchIndex, state.currentTick].join('/');
    if (next === signature) return;
    signature = next;
    const [name, rule] = rules[key];
    view('rule').textContent = name + ' · ' + rule;
    const repairs = trace?.execution?.replans?.filter((item) => item.t <= state.currentTick) || [];
    if (repairPicker.length !== repairs.length + 1) {
      const selected = repairPicker.value;
      repairPicker.replaceChildren(new Option('跟随最近一次', ''), ...repairs.map((item) =>
        new Option('tick ' + item.t + ' · ' + (repairFrames.get(item.t)?.length || 0) + ' 个扩展', item.t)));
      if (repairs.some((item) => String(item.t) === selected)) repairPicker.value = selected;
    }
    const currentRepair = repairs.find((item) => String(item.t) === repairPicker.value) || repairs.at(-1);
    const current = state.ticks.find((tick) => tick.t === state.currentTick);
    frame = key === 'whca' && current?.planning;
    controls.hidden = map.hidden = view('legend').hidden = !(frame || currentRepair);
    agentField.hidden = !frame;
    repairField.hidden = !currentRepair;
    if (frame) {
      view('phase').textContent = '已执行第 1 步 · tick ' + (frame.start_t + 1);
      const ids = Object.keys(frame.reservations);
      if (!ids.includes(selectedAgent)) selectedAgent = String(frame.order[0] ?? ids[0]);
      agentPicker.replaceChildren(...ids.map((id) => new Option(vehicle(id), id)));
      agentPicker.value = selectedAgent;
      slider.max = frame.window - 1;
      slider.value = Math.min(windowOffset, Number(slider.max));
      slider.disabled = false;
      drawWindow();
      return;
    }
    if (currentRepair) {
      view('phase').textContent = (repairPicker.value ? '所选修复' : '最近修复') + ' · tick ' + currentRepair.t;
      slider.max = Math.max(0, (repairFrames.get(currentRepair.t)?.length || 0) - 1);
      if (repair !== currentRepair) slider.value = 0;
      repair = currentRepair;
      slider.disabled = Number(slider.max) === 0;
      drawRepair();
      return;
    }
    repair = null;
    view('detail').replaceChildren();
    const event = state.searchEvents[state.searchIndex - 1];
    if (event?.kind === 'expand' || event?.kind === 'open') {
      view('phase').textContent = event.kind === 'open' ? '松弛邻格' : '优先队列出队';
      showValues(view('data'), searchValues(event, key));
    } else if (event?.kind === 'path' || event?.kind === 'nopath') {
      view('phase').textContent = event.kind === 'path' ? '初始规划完成' : '无可行路径';
      showValues(view('data'), event.kind === 'path' ? [['初始路径代价', event.cost]] : [['原因', event.reason || '目标不可达']]);
    } else {
      view('phase').textContent = trace ? '等待首个计算事件' : '运行后显示实时数值';
      view('data').replaceChildren();
    }
  }

  slider.addEventListener('input', () => {
    if (frame) {
      windowOffset = Number(slider.value);
      drawWindow();
    } else if (repair) drawRepair();
  });
  agentPicker.addEventListener('change', () => {
    selectedAgent = agentPicker.value;
    if (frame) drawWindow();
  });
  repairPicker.addEventListener('change', () => {
    signature = '';
    update(snapshot);
  });
  panel.querySelector('[data-slow]').addEventListener('click', () => {
    for (const [id, value] of [['search-speed', 20], ['exec-speed', 2]]) {
      const input = document.getElementById(id);
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    if (!snapshot?.trace) document.getElementById('btn-run').click();
    else if (!snapshot.playing && ['search', 'exec'].includes(snapshot.phase)) document.getElementById('btn-pause').click();
  });
  window.algorithmLens = { update };
})();
