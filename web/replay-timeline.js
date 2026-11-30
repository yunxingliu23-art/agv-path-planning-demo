(() => {
  const slider = document.getElementById('timeline');
  const timeLabel = document.getElementById('time-label');

  function length(state) {
    const search = state.searchEvents.length;
    return search + (state.searchEvents.at(-1)?.kind === 'nopath' ? 0 : state.ticks.length);
  }

  function split(state, value) {
    const cursor = Math.max(0, Math.min(length(state), Math.round(Number(value) || 0)));
    const search = Math.min(cursor, state.searchEvents.length);
    return { search, ticks: cursor - search };
  }

  function render(state) {
    const total = state.trace ? length(state) : 0;
    const current = Math.min(total, state.searchIndex + state.tickIndex);
    const caption = state.tickIndex > 0 ? '行驶 ' + state.currentTick + ' / ' + state.ticks.at(-1).t
      : state.searchEvents.length ? '搜索 ' + state.searchIndex + ' / ' + state.searchEvents.length
        : total ? '起始位置' : '待运行';
    if (slider.max !== String(total)) slider.max = total;
    if (slider.value !== String(current)) slider.value = current;
    slider.disabled = total === 0;
    timeLabel.textContent = caption;
    slider.setAttribute('aria-valuetext', caption);
  }

  function bind(state, seek) {
    let request = null;
    slider.addEventListener('input', () => {
      if (!state.trace) return;
      state.playing = false;
      if (request !== null) cancelAnimationFrame(request);
      const trace = state.trace;
      const value = slider.value;
      request = requestAnimationFrame(() => {
        request = null;
        if (trace === state.trace) seek(split(state, value));
      });
    });
  }

  function trails(ticks, count, limit) {
    const history = new Map();
    for (const tick of ticks.slice(0, count)) {
      for (const [id, cell] of Object.entries(tick.positions || { 0: tick.position })) {
        const key = Number(id);
        if (!history.has(key)) history.set(key, []);
        const trail = history.get(key);
        const last = trail.at(-1);
        if (!last || last[0] !== cell[0] || last[1] !== cell[1]) {
          trail.push(cell);
          if (trail.length > limit) trail.shift();
        }
      }
    }
    return history;
  }

  window.replayTimeline = { render, bind, trails };
})();
