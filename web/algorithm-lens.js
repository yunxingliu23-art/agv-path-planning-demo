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
    <div class="lens-actions"><button type="button" data-demo="dstarlite">行人避让演示</button><button type="button" data-demo="whca">多车协同演示</button></div>
    <div class="lens-rule" data-view="rule"></div>
    <div class="lens-toolbar"><strong data-view="phase"></strong><button type="button" data-slow aria-pressed="false">慢放 · 1 步/秒</button></div>
    <p class="lens-proof" data-view="proof" hidden></p>
    <div class="lens-data" data-view="data"></div>
    <div class="lens-search" hidden>
      <label><span data-view="search-index"></span><input data-search-index type="range" min="1" value="1"></label>
      <div class="lens-actions">
        <button type="button" data-search-prev>上一步</button>
        <button type="button" data-search-next>下一步</button>
        <button type="button" data-search-live>跟随回放</button>
      </div>
    </div>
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
  const slider = panel.querySelector('.lens-controls input[type="range"]');
  const controls = panel.querySelector('.lens-controls');
  const slowButton = panel.querySelector('[data-slow]');
  const searchControls = panel.querySelector('.lens-search');
  const searchSlider = panel.querySelector('[data-search-index]');
  const searchPrev = panel.querySelector('[data-search-prev]');
  const searchNext = panel.querySelector('[data-search-next]');
  const searchLive = panel.querySelector('[data-search-live]');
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
  let reviewStep = null;
  let previousSpeeds = null;
  let lastSearchUpdate = -Infinity;
  let shownDemo = null;

  const coord = (cell) => cell ? '(' + (cell[1] + 1) + ', ' + (cell[0] + 1) + ')' : '—';
  const cost = (value) => value === null ? '∞' : value ?? '—';
  const vehicle = (id) => 'AGV ' + (Number(id) + 1);
  const cellOf = (event) => [event.x, event.y];
  const sameCell = (left, right) => left && right && left[0] === right[0] && left[1] === right[1];

  function setSpeeds(search, execution) {
    for (const [id, value] of [['search-speed', search], ['exec-speed', execution]]) {
      const input = document.getElementById(id);
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  }

  function setSlowButton(active) {
    slowButton.setAttribute('aria-pressed', String(active));
    slowButton.textContent = active ? '恢复原速' : '慢放 · 1 步/秒';
  }

  function configureDemo(state, key) {
    const preset = state.presets.standard;
    if (!preset || !state.defaultEndpoints) return false;
    const multi = key === 'whca';
    state.mode = multi ? 'multi' : 'single';
    state.algorithm = key;
    state.independent = false;
    state.cols = preset.cols;
    state.rows = preset.rows;
    state.blocked = new Set(preset.blocked.map((cell) => cell.join(',')));
    state.start = [...state.defaultEndpoints.start];
    state.goal = [...state.defaultEndpoints.goal];
    state.people = { ...state.demoPeople, enabled: !multi };
    if (multi) state.agents = state.scenarios['十字交叉'].map(({ start, goal }) => ({ start: [...start], goal: [...goal] }));
    previousSpeeds = null;
    setSlowButton(false);
    setSpeeds(600, 6);
    return true;
  }

  function demoMoment(data, key) {
    if (key === 'dstarlite') {
      for (const repair of data.execution.replans) {
        const tick = data.execution.ticks.find((item) => item.t === repair.t);
        const blocked = repair.old_path[1];
        if (tick?.people.some((person) => sameCell(person, blocked)) && sameCell(tick.position, repair.new_path[1]) &&
            !repair.new_path.some((cell) => sameCell(cell, blocked))) {
          return { tick: tick.t, focus: blocked, text: '行人占住原下一格 ' + coord(blocked) + '。AGV 改走 ' + coord(tick.position) + '，已绕开行人。' };
        }
      }
    }
    if (key === 'whca') {
      for (const tick of data.multi.ticks) {
        const frame = tick.planning;
        if (!frame) continue;
        for (const [agent, report] of Object.entries(frame.reports)) {
          const conflict = report.example;
          const path = frame.reservations[agent];
          if (conflict?.kind === 'vertex' && conflict.t === tick.t && sameCell(path[0], path[1]) &&
              sameCell(conflict.from, path[0]) && sameCell(frame.reservations[conflict.owner]?.[1], conflict.to)) {
            return { tick: tick.t, agent, focus: conflict.to, text: vehicle(conflict.owner) + ' 先通过交叉口 ' + coord(conflict.to) +
              '。' + vehicle(agent) + ' 在 ' + coord(path[0]) + ' 等待一拍，再继续通行。' };
          }
        }
      }
    }
    return null;
  }

  function pauseAtDemo(state) {
    if (!state.demo || state.demo.tick !== state.currentTick || state.demo.held) return false;
    state.demo.held = true;
    state.playing = false;
    return true;
  }

  function holdingDemo(state) {
    return Boolean(state.demo?.held && state.demo.tick === state.currentTick && !state.playing);
  }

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

  function drawSearch(event, key) {
    view('detail').replaceChildren();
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

  function update(state) {
    snapshot = state;
    const key = state.trace?.algorithm_key || (state.mode === 'multi' ? (state.independent ? 'independent' : 'whca') : state.algorithm);
    if (trace !== state.trace) {
      trace = state.trace;
      signature = '';
      reviewStep = null;
      lastSearchUpdate = -Infinity;
      shownDemo = null;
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
    const step = reviewStep ?? state.searchIndex;
    const next = [key, state.phase, state.playing, state.currentTick, step, reviewStep !== null].join('/');
    if (next === signature) return;
    const now = performance.now();
    if (state.playing && state.phase === 'search' && step > 0 && now - lastSearchUpdate < 850) return;
    if (state.phase === 'search' && step > 0) lastSearchUpdate = now;
    signature = next;
    const [name, rule] = rules[key];
    view('rule').textContent = name + ' · ' + rule;
    const proof = view('proof');
    proof.hidden = !holdingDemo(state) || reviewStep !== null;
    proof.textContent = proof.hidden ? '' : state.demo.text + '  可点「继续」看完成。';
    searchControls.hidden = !state.searchIndex;
    if (state.searchIndex) {
      searchSlider.max = state.searchIndex;
      searchSlider.value = step;
      searchPrev.disabled = step <= 1;
      searchNext.disabled = step >= state.searchIndex;
      searchLive.disabled = reviewStep === null;
      const caption = reviewStep !== null ? '回看数值' : '搜索步骤';
      view('search-index').textContent = caption + ' ' + step + ' / ' + state.searchEvents.length;
    }
    if (reviewStep !== null) {
      controls.hidden = map.hidden = view('legend').hidden = true;
      drawSearch(state.searchEvents[step - 1], key);
      return;
    }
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
      if (holdingDemo(state) && shownDemo !== state.demo) {
        shownDemo = state.demo;
        selectedAgent = state.demo.agent;
        windowOffset = 1;
      }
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
    drawSearch(state.searchEvents[state.searchIndex - 1], key);
  }

  function reviewSearch(step) {
    if (snapshot.playing) document.getElementById('btn-pause').click();
    reviewStep = step;
    update(snapshot);
  }

  function followTimeline() {
    reviewStep = null;
    signature = '';
    lastSearchUpdate = -Infinity;
  }

  searchSlider.addEventListener('input', () => reviewSearch(Number(searchSlider.value)));
  searchPrev.addEventListener('click', () => reviewSearch(Number(searchSlider.value) - 1));
  searchNext.addEventListener('click', () => reviewSearch(Number(searchSlider.value) + 1));
  searchLive.addEventListener('click', () => {
    followTimeline();
    update(snapshot);
  });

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
  slowButton.addEventListener('click', () => {
    if (previousSpeeds) {
      setSpeeds(...previousSpeeds);
      previousSpeeds = null;
      setSlowButton(false);
      return;
    }
    previousSpeeds = ['search-speed', 'exec-speed'].map((id) => document.getElementById(id).value);
    setSpeeds(1, 1);
    setSlowButton(true);
    reviewStep = null;
    lastSearchUpdate = -Infinity;
    if (!snapshot?.trace) document.getElementById('btn-run').click();
    else if (!snapshot.playing && ['search', 'exec'].includes(snapshot.phase)) document.getElementById('btn-pause').click();
    else update(snapshot);
  });
  window.algorithmLens = { update, configureDemo, demoMoment, pauseAtDemo, holdingDemo, followTimeline };
})();
