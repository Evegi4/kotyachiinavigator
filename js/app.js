
const state = {
  data: null,
  nodesById: new Map(),
  selected: null,
  fromId: null,
  toId: null,
  view: { x: 0, y: 0, scale: 1 },
  showBends: true,
  bgMode: 'under',
};

const STORAGE_KEY = 'locNavState_v1';

const svg = document.getElementById('mapSvg');
const worldGroup = document.getElementById('worldGroup');
const nodesLayer = document.getElementById('nodesLayer');
const edgesLayer = document.getElementById('edgesLayer');
const routeLayer = document.getElementById('routeLayer');
const mapWrap = document.getElementById('mapWrap');

const BG_MODES = ['under', 'over', 'overOpaque', 'hidden'];
const BG_LABELS = {
  under: 'под картой',
  over: 'поверх карты',
  overOpaque: 'поверх карты (непрозрачно)',
  hidden: 'скрыт',
};

function populateBgModeSelect() {
  const select = document.getElementById('bgModeSelect');
  for (const mode of BG_MODES) select.appendChild(new Option(BG_LABELS[mode], mode));
}

function applyBgOpacity() {
  const bg = document.getElementById('bgImage');
  bg.setAttribute('opacity', state.bgMode === 'overOpaque' ? '1' : '0.55');
}

function applyBgMode() {
  const bg = document.getElementById('bgImage');
  const select = document.getElementById('bgModeSelect');
  select.value = state.bgMode;
  applyBgOpacity();
  if (state.bgMode === 'hidden') {
    bg.style.display = 'none';
    return;
  }
  bg.style.display = '';
  if (state.bgMode === 'over' || state.bgMode === 'overOpaque') {
    worldGroup.appendChild(bg);
    bg.style.pointerEvents = 'none';
  } else {
    worldGroup.insertBefore(bg, worldGroup.firstChild);
    bg.style.pointerEvents = '';
  }
}

function saveState() {
  const toggleIds = document.getElementById('toggleIds');
  const legend = document.getElementById('legend');
  const payload = {
    fromId: state.fromId,
    toId: state.toId,
    bgMode: state.bgMode,
    showBends: state.showBends,
    showIds: toggleIds ? toggleIds.checked : true,
    legendCollapsed: legend ? legend.classList.contains('collapsed') : false,
    dockCollapsed: !!state.dockCollapsed,
    locatorCollapsed: !!state.locatorCollapsed,
    routeStep: state.routeStep || 0,
  };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(payload)); } catch (err) {  }
}

function loadSavedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    return null;
  }
}

function applySavedState(saved) {
  if (!saved) return;
  if (saved.bgMode && BG_MODES.includes(saved.bgMode)) state.bgMode = saved.bgMode;
  if (typeof saved.showBends === 'boolean') state.showBends = saved.showBends;
  if (saved.fromId && state.nodesById.has(saved.fromId)) state.fromId = saved.fromId;
  if (saved.toId && (state.nodesById.has(saved.toId) || (state.gatewaysById && state.gatewaysById.has(saved.toId)))) state.toId = saved.toId;
  if (typeof saved.routeStep === 'number') state.routeStep = saved.routeStep;
  if (typeof saved.dockCollapsed === 'boolean') state.dockCollapsed = saved.dockCollapsed;
  if (typeof saved.locatorCollapsed === 'boolean') state.locatorCollapsed = saved.locatorCollapsed;
}

function applyIdVisibility(visible) {
  document.querySelectorAll('.idLabel').forEach(el => el.style.display = visible ? '' : 'none');
}

function syncControlsToState(saved) {
  document.getElementById('toggleBends').checked = state.showBends;
  if (saved && typeof saved.showIds === 'boolean') {
    document.getElementById('toggleIds').checked = saved.showIds;
  }
  applyIdVisibility(document.getElementById('toggleIds').checked);
  if (saved && saved.legendCollapsed) {
    document.getElementById('legend').classList.add('collapsed');
    document.getElementById('legendToggleBtn').textContent = '▸';
  }
  refreshRoutePicker();
}

function svgEl(tag, attrs) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  return el;
}

async function loadData() {
  const res = await fetch('data/map.json');
  state.data = await res.json();
  for (const n of state.data.nodes) state.nodesById.set(n.id, n);
  buildGateways();
  linkExitsToEdges();
  validateOneToOne();
}

function buildGateways() {
  state.gateways = [];
  state.gatewaysById = new Map();
  for (const n of state.data.nodes) {
    let i = 0;
    for (const ex of n.exits || []) {
      if (ex.type !== 'gateway') continue;
      const gw = { id: `GW:${n.id}:${i++}`, parentId: n.id, label: ex.label, cx: ex.cx, cy: ex.cy, exit: ex };
      state.gateways.push(gw);
      state.gatewaysById.set(gw.id, gw);
    }
  }
}

function validateOneToOne() {
  const RADIUS = 6;
  const exceptions = state.data.oneToOneExceptions || [];
  const isException = (node, cx, cy) => exceptions.some(ex =>
    ex.node === node && Math.hypot(ex.cx - cx, ex.cy - cy) <= RADIUS);
  const claims = [];
  for (const e of state.data.edges) {
    if (e.fromExit) claims.push({ node: e.from, cx: e.fromExit.cx, cy: e.fromExit.cy, edge: e, side: 'from' });
    if (e.toExit && e.bidirectional) claims.push({ node: e.to, cx: e.toExit.cx, cy: e.toExit.cy, edge: e, side: 'to' });
  }
  const problems = [];
  for (let i = 0; i < claims.length; i++) {
    for (let j = i + 1; j < claims.length; j++) {
      const a = claims[i], b = claims[j];
      if (a.node !== b.node || a.edge.id === b.edge.id) continue;
      const bothRedFrom = a.edge.color === 'red' && b.edge.color === 'red' && a.side === 'from' && b.side === 'from';
      if (bothRedFrom) continue;
      if (isException(a.node, a.cx, a.cy) && isException(b.node, b.cx, b.cy)) continue;
      if (Math.hypot(a.cx - b.cx, a.cy - b.cy) <= RADIUS) {
        problems.push(`${a.node}: ${a.edge.id} (${a.edge.from}->${a.edge.to}) и ${b.edge.id} (${b.edge.from}->${b.edge.to}) делят один переход`);
      }
    }
  }
  state.oneToOneProblems = problems;
  if (problems.length) {
    console.warn('Нарушение правила "1 переход = 1 связь":', problems);
  }
  const banner = document.getElementById('dataWarning');
  if (banner) {
    banner.style.display = problems.length ? '' : 'none';
    banner.textContent = problems.length ? `⚠ Найдено нарушений 1:1 у жёлтых связей: ${problems.length} (см. консоль)` : '';
  }
}

function linkExitsToEdges() {
  const dist = (a, b) => Math.hypot(a.cx - b.cx, a.cy - b.cy);

  const claim = (nodeId, point, edge, isFrom, radius) => {
    const n = state.nodesById.get(nodeId);
    if (!n || !point) return;
    let best = null, bestD = 1e18;
    for (const ex of n.exits || []) {
      if (ex.type !== 'green') continue;
      const d = dist(ex, point);
      if (d < bestD) { bestD = d; best = ex; }
    }
    if (best && bestD <= radius) {
      if (!best._edges) best._edges = [];
      best._edges.push({ edge, direction: isFrom ? 'from' : 'to' });
    }
  };

  for (const e of state.data.edges) {
    if (e.fromExit) claim(e.from, e.fromExit, e, true, 30);
    if (e.bidirectional && e.toExit) claim(e.to, e.toExit, e, false, 30);
  }

  for (const e of state.data.edges) {
    if (!e.fromExit) {
      const b = state.nodesById.get(e.to);
      if (b) claim(e.from, { cx: b.x + b.w / 2, cy: b.y + b.h / 2 }, e, true, 140);
    }
    if (e.bidirectional && !e.toExit) {
      const a = state.nodesById.get(e.from);
      if (a) claim(e.to, { cx: a.x + a.w / 2, cy: a.y + a.h / 2 }, e, false, 140);
    }
  }
}

function nodeLabel(n) {
  return n.name ? n.name : n.id;
}

const INNER_COLS = 10, INNER_ROWS = 6;

function renderNodes() {
  nodesLayer.innerHTML = '';
  for (const n of state.data.nodes) {
    const g = svgEl('g', { class: 'sqNode', 'data-id': n.id });
    const rect = svgEl('rect', {
      class: 'box', x: n.x, y: n.y, width: n.w, height: n.h, rx: 4,
    });
    g.appendChild(rect);

    const cw = n.w / INNER_COLS, ch = n.h / INNER_ROWS;
    for (let c = 1; c < INNER_COLS; c++) {
      g.appendChild(svgEl('line', { class: 'cellGrid', x1: n.x + c * cw, y1: n.y, x2: n.x + c * cw, y2: n.y + n.h }));
    }
    for (let r = 1; r < INNER_ROWS; r++) {
      g.appendChild(svgEl('line', { class: 'cellGrid', x1: n.x, y1: n.y + r * ch, x2: n.x + n.w, y2: n.y + r * ch }));
    }

    const idText = svgEl('text', {
      class: 'idLabel', x: n.x + n.w / 2, y: n.y - 6, 'text-anchor': 'middle',
    });
    idText.textContent = n.id;
    g.appendChild(idText);

    if (n.name) {
      const nameText = svgEl('text', {
        class: 'nameLabel', x: n.x + n.w / 2, y: n.y + n.h / 2, 'text-anchor': 'middle',
      });
      nameText.textContent = n.name;
      g.appendChild(nameText);
    }

    for (const e of n.exits || []) {
      if (e.type === 'gateway') {
        const gw = (state.gateways || []).find(g => g.parentId === n.id && g.cx === e.cx && g.cy === e.cy);
        const dot = svgEl('rect', {
          class: 'exitDot gateway', x: e.cx - 6, y: e.cy - 8, width: 12, height: 16, rx: 2,
          cx: e.cx, cy: e.cy,
        });
        const title = svgEl('title', {});
        title.textContent = `${n.id} · внешний выход — ${e.label}`;
        dot.appendChild(title);
        dot.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (gw) {
            const wasPicking = !!state.pickMode;
            if (wasPicking) exitPickMode();
            setToId(gw.id);
          }
          selectNode(n.id, e);
        });
        g.appendChild(dot);
        const label = svgEl('text', {
          class: 'gatewayLabel', x: e.cx, y: e.cy - 12, 'text-anchor': 'middle',
        });
        label.textContent = e.label || '?';
        g.appendChild(label);
        continue;
      }
      const unwired = e.type === 'green' && !(e._edges && e._edges.length);
      let cls = 'exitDot ' + e.type;
      if (unwired) cls += ' unwired';
      const dot = svgEl('ellipse', {
        class: cls, cx: e.cx, cy: e.cy, rx: 7, ry: 10,
      });
      const title = svgEl('title', {});
      let dest = '';
      if (e._edges && e._edges.length) {
        dest = ' · ведёт в ' + e._edges.map(x => x.direction === 'from' ? x.edge.to : x.edge.from).join(', ');
      } else if (e.type === 'green') {
        dest = ' · НЕ ЗАДЕЙСТВОВАН';
      }
      title.textContent = `${n.id} · ${e.type} · ${e.side} · ячейка (ряд ${e.cellRow}, кол ${e.cellCol}) · x${Math.round(e.cx)},y${Math.round(e.cy)}${dest}`;
      dot.appendChild(title);
      dot.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (state.distanceMapMode) { handleDistanceMapClick(n.id); return; }
        if (state.pickMode) { handlePick(n.id); return; }
        selectNode(n.id, e);
      });
      g.appendChild(dot);
    }

    g.addEventListener('click', () => {
      if (state.distanceMapMode) { handleDistanceMapClick(n.id); return; }
      if (state.pickMode) { handlePick(n.id); return; }
      selectNode(n.id);
    });
    g.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      showContextMenu(ev.clientX, ev.clientY, n.id);
    });
    nodesLayer.appendChild(g);
  }
}

let ctxMenuEl = null;

function hideContextMenu() {
  if (ctxMenuEl) { ctxMenuEl.remove(); ctxMenuEl = null; }
}

function showContextMenu(clientX, clientY, nodeId) {
  hideContextMenu();
  const n = state.nodesById.get(nodeId);
  if (!n) return;

  const menu = document.createElement('div');
  menu.id = 'nodeContextMenu';

  const title = document.createElement('div');
  title.className = 'ctxTitle';
  title.textContent = nodeLabel(n);
  menu.appendChild(title);

  const addItem = (text, onPick) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'ctxItem';
    item.textContent = text;
    item.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onPick();
      hideContextMenu();
    });
    menu.appendChild(item);
  };

  addItem('Отсюда', () => setFromId(nodeId));
  addItem('Сюда', () => setToId(nodeId));
  addItem('Информация', () => {
    selectNode(nodeId);
    openNodeInfoPanel(nodeId, clientX, clientY);
  });

  document.body.appendChild(menu);
  ctxMenuEl = menu;

  const rect = menu.getBoundingClientRect();
  const x = Math.min(clientX, window.innerWidth - rect.width - 4);
  const y = Math.min(clientY, window.innerHeight - rect.height - 4);
  menu.style.left = Math.max(4, x) + 'px';
  menu.style.top = Math.max(4, y) + 'px';
}

function edgeGeometry(edge) {
  if (state.showBends && edge.points && edge.points.length >= 2) return edge.points;
  const a = state.nodesById.get(edge.from);
  const b = state.nodesById.get(edge.to);
  const p1 = edge.fromExit || { cx: a.x + a.w / 2, cy: a.y + a.h / 2 };
  const p2 = edge.toExit || { cx: b.x + b.w / 2, cy: b.y + b.h / 2 };
  return [[p1.cx, p1.cy], [p2.cx, p2.cy]];
}

function pointsToPath(points) {
  return points.map((p, i) => (i === 0 ? 'M' : 'L') + p[0] + ',' + p[1]).join(' ');
}

function renderEdges() {
  edgesLayer.innerHTML = '';
  for (const edge of state.data.edges) {
    const pts = edgeGeometry(edge);
    let cls = 'edgeLine ' + (edge.bidirectional ? 'bidir' : 'oneway');
    if (edge.directionUnknown) cls += ' unknownDir';
    const path = svgEl('path', { class: cls, d: pointsToPath(pts) });
    edgesLayer.appendChild(path);
  }
}

function populateSearchDatalists() {
  const fromDatalist = document.getElementById('fromDatalist');
  const toDatalist = document.getElementById('toDatalist');
  state.searchLabelToId = new Map();
  const named = state.data.nodes
    .filter(n => n.name)
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  for (const n of named) {
    state.searchLabelToId.set(n.name, n.id);
    fromDatalist.appendChild(new Option(n.name));
    toDatalist.appendChild(new Option(n.name));
  }

  const sortedGateways = [...(state.gateways || [])].sort((a, b) => a.label.localeCompare(b.label, 'ru'));
  for (const gw of sortedGateways) {
    const label = `🚪 ${gw.label}`;
    state.searchLabelToId.set(label, gw.id);
    fromDatalist.appendChild(new Option(label));
    toDatalist.appendChild(new Option(label));
  }
}

function setFromId(id) {
  state.fromId = id;
  refreshRoutePicker();
  buildAndShowRoute();
}

function setToId(id) {
  state.toId = id;
  refreshRoutePicker();
  buildAndShowRoute();
}

function clearFrom() {
  state.fromId = null;
  refreshRoutePicker();
  buildAndShowRoute();
}

function clearTo() {
  state.toId = null;
  refreshRoutePicker();
  buildAndShowRoute();
}

function resetRoute() {
  state.fromId = null;
  state.toId = null;
  refreshRoutePicker();
  buildAndShowRoute();
}

function swapFromTo() {
  const newFrom = state.toId;
  const newTo = state.fromId;
  state.fromId = newFrom;
  state.toId = newTo;
  state.routeStep = 0;
  refreshRoutePicker();
  buildAndShowRoute();
}

function refreshRoutePicker() {
  const fromChip = document.getElementById('fromChip');
  const fromSearch = document.getElementById('fromSearch');
  const fromInput = document.getElementById('fromInput');
  const toSlot = document.getElementById('toSlot');
  const toChip = document.getElementById('toChip');
  const toSearch = document.getElementById('toSearch');
  const toInput = document.getElementById('toInput');

  if (state.fromId) {
    fromChip.style.display = '';
    fromSearch.style.display = 'none';
    document.getElementById('fromChipLabel').textContent = 'Откуда: ' + nodeOrGatewayLabel(state.fromId);
  } else {
    fromChip.style.display = 'none';
    fromSearch.style.display = '';
    fromInput.value = '';
  }

  if (state.fromId || state.toId) {
    toSlot.style.display = '';
    if (state.toId) {
      toChip.style.display = '';
      toSearch.style.display = 'none';
      document.getElementById('toChipLabel').textContent = 'Куда: ' + nodeOrGatewayLabel(state.toId);
    } else {
      toChip.style.display = 'none';
      toSearch.style.display = '';
      toInput.value = '';
    }
  } else {
    toSlot.style.display = 'none';
  }

  document.getElementById('swapBtn').style.display = (state.fromId && state.toId) ? '' : 'none';
}

function handlePick(id) {
  if (state.pickMode === 'from') setFromId(id);
  else if (state.pickMode === 'to') setToId(id);
  exitPickMode();
}

function enterPickMode(which) {
  state.pickMode = which;
  mapWrap.classList.add('picking');
  showPickHint(which);
}

function exitPickMode() {
  state.pickMode = null;
  mapWrap.classList.remove('picking');
  hidePickHint();
}

function showPickHint(which) {
  let hint = document.getElementById('pickHint');
  if (!hint) {
    hint = document.createElement('div');
    hint.id = 'pickHint';
    mapWrap.appendChild(hint);
  }
  hint.innerHTML = `Кликните по локации на карте (${which === 'from' ? 'откуда' : 'куда'})` +
    ' <button type="button" id="pickCancelBtn">Отмена</button>';
  hint.style.display = '';
  document.getElementById('pickCancelBtn').addEventListener('click', (ev) => {
    ev.stopPropagation();
    exitPickMode();
  });
}

function hidePickHint() {
  const hint = document.getElementById('pickHint');
  if (hint) hint.style.display = 'none';
}

function findExitDotEl(nodeId, exit) {
  const g = nodesLayer.querySelector(`[data-id="${CSS.escape(nodeId)}"]`);
  if (!g) return null;
  let found = null;
  g.querySelectorAll('.exitDot').forEach(dotEl => {
    if (Math.abs(parseFloat(dotEl.getAttribute('cx')) - exit.cx) < 0.5 && Math.abs(parseFloat(dotEl.getAttribute('cy')) - exit.cy) < 0.5) {
      found = dotEl;
    }
  });
  return found;
}

function linkedExits(nodeId, exit) {
  if (!exit._edges) return [];
  const out = [];
  for (const { edge } of exit._edges) {
    const otherId = edge.from === nodeId ? edge.to : edge.from;
    const other = state.nodesById.get(otherId);
    if (!other) continue;
    const otherExit = (other.exits || []).find(ex => (ex._edges || []).some(x => x.edge === edge));
    if (otherExit) out.push({ nodeId: otherId, exit: otherExit });
    else out.push({ nodeId: otherId, exit: null });
  }
  return out;
}

function selectNode(id, exit) {
  state.selected = id;
  state.selectedExit = exit || null;
  document.querySelectorAll('.sqNode.selected').forEach(el => el.classList.remove('selected'));
  const el = nodesLayer.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (el) el.classList.add('selected');
  document.querySelectorAll('.exitDot.pinned').forEach(el2 => el2.classList.remove('pinned'));
  document.querySelectorAll('.exitDot.linked').forEach(el2 => el2.classList.remove('linked'));
  document.querySelectorAll('.sqNode.linked-node').forEach(el2 => el2.classList.remove('linked-node'));
  if (exit && el) {
    const ownDot = findExitDotEl(id, exit);
    if (ownDot) ownDot.classList.add('pinned');
    for (const link of linkedExits(id, exit)) {
      const otherG = nodesLayer.querySelector(`[data-id="${CSS.escape(link.nodeId)}"]`);
      if (otherG) otherG.classList.add('linked-node');
      if (link.exit) {
        const dotEl = findExitDotEl(link.nodeId, link.exit);
        if (dotEl) dotEl.classList.add('linked');
      }
    }
  }
}

const typeLabels = { green: 'переход', blue: 'сам в себя', brown: 'тупик' };
const sideLabels = { top: 'сверху', bottom: 'снизу', left: 'слева', right: 'справа' };

function showNodeInfo(id) {
  const n = state.nodesById.get(id);
  const box = document.getElementById('nodeInfoContent');
  if (!n) { box.innerHTML = '<h2>Узел</h2><p class="hint">Не найден.</p>'; return; }

  const outgoing = state.data.edges.filter(e => e.from === id || e.to === id);
  const selExit = state.selectedExit;
  let exitsHtml = (n.exits || []).map(e => {
    if (e.type === 'gateway') {
      return `<div class="exit-row"><span class="dot gateway"></span> внешний выход — ${e.label || '?'}</div>`;
    }
    const cell = (e.cellRow != null) ? ` <span class="hint">[ряд ${e.cellRow}, кол ${e.cellCol}, x${Math.round(e.cx)} y${Math.round(e.cy)}]</span>` : '';
    const isSel = selExit && Math.abs(selExit.cx - e.cx) < 0.5 && Math.abs(selExit.cy - e.cy) < 0.5;
    let destHtml = '';
    if (e.type === 'green') {
      if (e._edges && e._edges.length) {
        destHtml = ' ' + e._edges.map(x => {
          const otherId = x.direction === 'from' ? x.edge.to : x.edge.from;
          const other = state.nodesById.get(otherId);
          const arrow = x.edge.bidirectional ? '↔' : (x.direction === 'from' ? '→' : '←');
          return `<strong>${arrow} ${other ? nodeLabel(other) : otherId}</strong>`;
        }).join(', ');
      } else {
        destHtml = ' <strong class="unwired-label">— не задействован</strong>';
      }
    }
    return `<div class="exit-row${isSel ? ' exit-selected' : ''}"><span class="dot ${e.type}"></span> ${sideLabels[e.side] || e.side} — ${typeLabels[e.type] || e.type}${destHtml}${cell}</div>`;
  }).join('') || '<p class="hint">Точек выхода не размечено.</p>';

  let edgesHtml = outgoing.length
    ? '<h3>Известные связи</h3>' + outgoing.map(e => {
        const otherId = e.from === id ? e.to : e.from;
        const other = state.nodesById.get(otherId);
        const dirLabel = e.directionUnknown ? '?' : (e.bidirectional ? '↔' : (e.from === id ? '→' : '←'));
        return `<div class="exit-row">${dirLabel} ${other ? nodeLabel(other) : otherId}</div>`;
      }).join('')
    : '<p class="hint">Связи для этого узла ещё не внесены.</p>';

  box.innerHTML = `<h2 class="name">${nodeLabel(n)}</h2>
    <div class="node-card">${exitsHtml}${edgesHtml}</div>`;
}

function openNodeInfoPanel(nodeId, clientX, clientY) {
  showNodeInfo(nodeId);
  const panel = document.getElementById('nodeInfoPanel');
  panel.style.display = '';
  const rect = panel.getBoundingClientRect();
  let x = typeof clientX === 'number' ? clientX : window.innerWidth / 2 - rect.width / 2;
  let y = typeof clientY === 'number' ? clientY : 80;
  x = Math.min(x, window.innerWidth - rect.width - 10);
  y = Math.min(y, window.innerHeight - rect.height - 10);
  panel.style.left = Math.max(10, x) + 'px';
  panel.style.top = Math.max(10, y) + 'px';
}

function hideNodeInfoPanel() {
  document.getElementById('nodeInfoPanel').style.display = 'none';
}

state.locatorMarks = new Set();
state.locatorCandidates = null;
state.locatorSuggestedKey = null;

state.locatorPath = [];

state.distanceClues = [];
state.distanceMatrix = null;
state.distanceMapMode = false;
state.distanceTypingId = null;
state.distanceTypingBuffer = '';

function nodeFingerprint(node) {
  const set = new Set();
  for (const ex of node.exits || []) {
    if (ex.cellRow == null || ex.cellCol == null) continue;
    set.add(`${ex.cellRow},${ex.cellCol}`);
  }
  return set;
}

function setsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

function symmetricDifferenceSize(a, b) {
  let count = 0;
  for (const x of a) if (!b.has(x)) count++;
  for (const x of b) if (!a.has(x)) count++;
  return count;
}

function findLocationCandidates(markKeys) {
  const exact = [];
  const approx = [];
  for (const n of state.data.nodes) {
    const fp = nodeFingerprint(n);
    if (setsEqual(fp, markKeys)) { exact.push(n); continue; }
    approx.push({ node: n, diff: symmetricDifferenceSize(fp, markKeys) });
  }
  if (exact.length) return { exact: true, candidates: exact };
  approx.sort((a, b) => a.diff - b.diff);
  const minDiff = approx.length ? approx[0].diff : Infinity;
  if (minDiff > 2) return { exact: false, candidates: [], diff: minDiff };
  return { exact: false, candidates: approx.filter(a => a.diff === minDiff).map(a => a.node), diff: minDiff };
}

function computeDisambiguation(candidates) {
  if (candidates.length < 2) return [];
  const fps = candidates.map(n => nodeFingerprint(n));
  const common = [...fps[0]].filter(key => fps.every(fp => fp.has(key)));

  const suggestions = common.map(key => {
    const [row, col] = key.split(',').map(Number);
    let allReversible = true;
    const perCandidate = candidates.map(n => {
      const ex = (n.exits || []).find(e => e.cellRow === row && e.cellCol === col);
      const destinations = [];
      if (ex && ex.type === 'gateway') {

        const gw = (state.gateways || []).find(g => g.parentId === n.id && g.cx === ex.cx && g.cy === ex.cy);
        if (gw) { destinations.push({ id: gw.id, bidirectional: false }); allReversible = false; }
      } else if (ex && ex._edges) {
        for (const { edge, direction } of ex._edges) {

          const destId = direction === 'from' ? edge.to : edge.from;
          if (!destinations.some(d => d.id === destId)) {
            destinations.push({ id: destId, bidirectional: !!edge.bidirectional });
          }
          if (!edge.bidirectional) allReversible = false;
        }
      }
      if (!destinations.length) allReversible = false;
      return { node: n, exit: ex, destinations };
    });
    const distinctOutcomes = new Set(perCandidate.flatMap(p => p.destinations.map(d => d.id))).size;
    return { row, col, perCandidate, distinctOutcomes, allReversible };
  });

  suggestions.sort((a, b) => {
    if (a.allReversible !== b.allReversible) return a.allReversible ? -1 : 1;
    return b.distinctOutcomes - a.distinctOutcomes;
  });
  return suggestions;
}

function findArrivalExit(destId, suggestion) {
  for (const p of suggestion.perCandidate) {
    if (!p.exit || !p.exit._edges) continue;
    for (const { edge, direction } of p.exit._edges) {
      const otherId = direction === 'from' ? edge.to : edge.from;
      const arrivalPoint = direction === 'from' ? edge.toExit : edge.fromExit;
      if (otherId !== destId || !arrivalPoint) continue;
      const ex = findExitOnNode(destId, arrivalPoint);
      if (ex) return ex;
    }
  }
  return null;
}

function walkForcedDestination(destId, arrivalExit) {
  const visited = new Set();
  let currentId = destId, currentArrival = arrivalExit;
  for (let i = 0; i < 40; i++) {
    if (visited.has(currentId) || state.gatewaysById.has(currentId)) break;
    visited.add(currentId);
    const n = state.nodesById.get(currentId);
    if (!n) break;
    const otherExits = (n.exits || []).filter(ex => {
      if (ex.type !== 'green') return false;
      if (!currentArrival) return true;
      return Math.abs(ex.cx - currentArrival.cx) > 0.5 || Math.abs(ex.cy - currentArrival.cy) > 0.5;
    });
    if (otherExits.length !== 1) break;
    const ex = otherExits[0];
    if (!ex._edges || ex._edges.length !== 1) break;
    const { edge, direction } = ex._edges[0];
    const nextId = direction === 'from' ? edge.to : edge.from;
    const nextArrivalPoint = direction === 'from' ? edge.toExit : edge.fromExit;
    if (!nextId || !(state.nodesById.has(nextId) || state.gatewaysById.has(nextId))) break;
    currentId = nextId;
    currentArrival = nextArrivalPoint ? findExitOnNode(nextId, nextArrivalPoint) : null;
  }
  return { id: currentId, arrivalExit: currentArrival };
}

function buildLocatorGrid() {
  const container = document.getElementById('locatorGrid');
  if (!container) return;

  const w = 400, h = 400;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('class', 'locatorSvg');
  const cw = w / INNER_COLS, ch = h / INNER_ROWS;

  for (let r = 0; r < INNER_ROWS; r++) {
    for (let c = 0; c < INNER_COLS; c++) {
      const key = `${r},${c}`;
      let cls = 'locatorCell';
      if (state.locatorMarks.has(key)) cls += ' marked';

      if (state.locatorSuggestedKey === key && !state.locatorPath.length) cls += ' suggested';
      const cell = svgEl('rect', { x: c * cw, y: r * ch, width: cw, height: ch, class: cls });
      cell.addEventListener('click', (ev) => {

        ev.stopPropagation();
        if (state.locatorMarks.has(key)) state.locatorMarks.delete(key);
        else state.locatorMarks.add(key);
        runLocatorSearch();
      });
      svg.appendChild(cell);
    }
  }
  for (let c = 1; c < INNER_COLS; c++) {
    svg.appendChild(svgEl('line', { class: 'locatorGridLine', x1: c * cw, y1: 0, x2: c * cw, y2: h }));
  }
  for (let r = 1; r < INNER_ROWS; r++) {
    svg.appendChild(svgEl('line', { class: 'locatorGridLine', x1: 0, y1: r * ch, x2: w, y2: r * ch }));
  }

  container.innerHTML = '';
  container.appendChild(svg);
}

function buildLocatorStepDiagram(fp, suggestedKey) {
  const wrap = document.createElement('div');
  wrap.className = 'locatorGridWrap locatorStepDiagram';

  const w = 400, h = 400;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('class', 'locatorSvg');
  const cw = w / INNER_COLS, ch = h / INNER_ROWS;

  for (let r = 0; r < INNER_ROWS; r++) {
    for (let c = 0; c < INNER_COLS; c++) {
      const key = `${r},${c}`;
      let cls = 'locatorCell';
      if (fp.has(key)) cls += ' marked';
      if (suggestedKey === key) cls += ' suggested';
      svg.appendChild(svgEl('rect', { x: c * cw, y: r * ch, width: cw, height: ch, class: cls }));
    }
  }
  for (let c = 1; c < INNER_COLS; c++) {
    svg.appendChild(svgEl('line', { class: 'locatorGridLine', x1: c * cw, y1: 0, x2: c * cw, y2: h }));
  }
  for (let r = 1; r < INNER_ROWS; r++) {
    svg.appendChild(svgEl('line', { class: 'locatorGridLine', x1: 0, y1: r * ch, x2: w, y2: r * ch }));
  }

  wrap.appendChild(svg);
  return wrap;
}

function runLocatorSearch() {
  state.locatorPath = [];
  if (state.locatorMarks.size === 0) {
    state.locatorCandidates = null;
  } else {
    const result = findLocationCandidates(state.locatorMarks);
    state.locatorCandidates = result.candidates;
    state.locatorExact = result.exact;
    state.locatorDiff = result.diff;
  }
  renderLocatorResults();
}

function wireLocatorPickButtons(container, onDone) {

  const close = onDone || hideLocatorPanel;
  container.querySelectorAll('.locatorPickBtn').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      selectNode(id);
      focusOnLocation(id);
      close();
    });
  });
}

function renderLocatorResults() {
  const resultsEl = document.getElementById('locatorResults');
  if (!resultsEl) return;
  resultsEl.innerHTML = '';
  state.locatorSuggestedKey = null;
  clearLocatorVariantHighlight();

  if (state.locatorMarks.size === 0) {
    resultsEl.innerHTML = '<p class="hint">Отметьте на сетке переходы, которые видите в своей комнате.</p>';
    buildLocatorGrid();
    return;
  }
  const candidates = state.locatorCandidates;
  if (!candidates || !candidates.length) {
    resultsEl.innerHTML = '<p class="hint">Совпадений не найдено даже приблизительно. Проверьте отметки.</p>';
    buildLocatorGrid();
    return;
  }

  if (candidates.length === 1) {
    const n = candidates[0];
    const box = document.createElement('div');
    box.className = 'locatorConfirmed';
    const label = document.createElement('div');
    label.className = 'hint';
    label.textContent = state.locatorExact ? 'Локация определена точно:' : `Ближайшее совпадение (расхождение: ${state.locatorDiff}):`;
    box.appendChild(label);
    const name = document.createElement('div');
    name.className = 'locatorConfirmedName';
    name.textContent = nodeLabel(n);
    box.appendChild(name);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'locatorPickBtn';
    btn.dataset.id = n.id;
    btn.textContent = 'Переместить камеру →';
    box.appendChild(btn);
    resultsEl.appendChild(box);
    wireLocatorPickButtons(box);
    buildLocatorGrid();
    return;
  }

  const isHopeless = state.locatorExact && locatorGroupIsHopeless(candidates.map(n => n.id));

  const header = document.createElement('p');
  header.className = 'hint';
  header.textContent = state.locatorExact
    ? (isHopeless
      ? `Текущую локацию среди этих ${candidates.length} не различить - но известно, куда вы в итоге попадёте.`
      : `Подходящих локаций: ${candidates.length} - нужно уточнить.`)
    : `Точных совпадений нет, ближайших вариантов: ${candidates.length} (расхождение по переходам: ${state.locatorDiff}). Проверьте отметки на сетке.`;
  resultsEl.appendChild(header);

  if (state.locatorExact) renderLocatorSuggestion(resultsEl);
  buildLocatorGrid();
}

function locatorGroupKey(group) {
  return group.slice().sort().join('|');
}

function pluralRooms(n) {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} комната`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${n} комнаты`;
  return `${n} комнат`;
}

function pluralSteps(n) {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} шаг`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${n} шага`;
  return `${n} шагов`;
}

function locatorResolveGroup(group, cache, stack) {
  const key = locatorGroupKey(group);
  if (cache.has(key)) return cache.get(key);
  const rooms = group.map(id => state.nodesById.get(id)).filter(Boolean);
  if (rooms.length < 2) {
    const result = { hopeless: false, suggestion: null, steps: 0 };
    cache.set(key, result);
    return result;
  }
  if (stack.has(key)) return { hopeless: true, suggestion: null, steps: Infinity };

  stack.add(key);
  let bestSuggestion = null, bestScore = Infinity, bestSteps = Infinity;
  for (const s of computeDisambiguation(rooms)) {
    if (s.distinctOutcomes <= 1) continue;
    const { groups } = locatorGroupsForBest(s);

    let anyProgress = groups.length > 1;
    let score = 0;
    let worstSubSteps = 0;
    for (const g of groups) {
      if (g.length <= 1) continue;
      const sub = locatorResolveGroup(g, cache, stack);
      if (sub.hopeless) score++;
      else { anyProgress = true; worstSubSteps = Math.max(worstSubSteps, sub.steps); }
    }
    if (!anyProgress) continue;
    const steps = 1 + worstSubSteps;

    if (score < bestScore || (score === bestScore && steps < bestSteps)) {
      bestScore = score;
      bestSteps = steps;
      bestSuggestion = s;
    }
  }
  stack.delete(key);
  const result = { hopeless: !bestSuggestion, suggestion: bestSuggestion, steps: bestSuggestion ? bestSteps : Infinity };
  cache.set(key, result);
  return result;
}

function locatorResolveGroupPublic(group, visitedKeys) {
  const stack = visitedKeys ? new Set(visitedKeys) : new Set();
  return locatorResolveGroup(group, new Map(), stack);
}

function locatorGroupIsHopeless(group, visitedKeys) {
  return locatorResolveGroupPublic(group, visitedKeys).hopeless;
}

function pickSaferSuggestion(rooms, visitedKeys) {
  const suggestions = computeDisambiguation(rooms);
  if (!suggestions.length) return null;
  const resolved = locatorResolveGroupPublic(rooms.map(r => r.id), visitedKeys);
  return resolved.suggestion || suggestions[0];
}

function locatorMatchedTopIds(group, byDest, unknownRooms, outerIds) {
  const matched = new Set();
  for (const destId of group) {
    for (const room of (byDest.get(destId) || [])) {
      for (const id of (outerIds.get(room.id) || [room.id])) matched.add(id);
    }
  }
  for (const room of unknownRooms) {
    for (const id of (outerIds.get(room.id) || [room.id])) matched.add(id);
  }
  return matched;
}

function renderLocatorSuggestion(resultsEl) {
  const outerIds = new Map();
  for (const n of state.locatorCandidates) outerIds.set(n.id, new Set([n.id]));
  renderLocatorStep(state.locatorCandidates, outerIds, 0, resultsEl, new Set());
}

function locatorGroupsForBest(best) {
  const byDest = new Map();
  const unknownRooms = [];
  for (const p of best.perCandidate) {
    if (!p.destinations.length) { unknownRooms.push(p.node); continue; }
    for (const d of p.destinations) {
      if (!byDest.has(d.id)) byDest.set(d.id, []);
      byDest.get(d.id).push(p.node);
    }
  }
  const destFingerprints = new Map();
  for (const destId of byDest.keys()) {
    if (state.gatewaysById.has(destId)) continue;
    const n = state.nodesById.get(destId);
    if (n) destFingerprints.set(destId, nodeFingerprint(n));
  }
  const groups = [];
  const grouped = new Set();
  for (const [id1, fp1] of destFingerprints) {
    if (grouped.has(id1)) continue;
    const group = [id1];
    grouped.add(id1);
    for (const [id2, fp2] of destFingerprints) {
      if (grouped.has(id2)) continue;
      if (setsEqual(fp1, fp2)) { group.push(id2); grouped.add(id2); }
    }
    groups.push(group);
  }
  for (const destId of byDest.keys()) {
    if (state.gatewaysById.has(destId)) groups.push([destId]);
  }
  return { byDest, unknownRooms, groups };
}

function renderLocatorStep(rooms, outerIds, stepIndex, container, visitedKeys) {

  const ancestors = visitedKeys || new Set();
  const visited = new Set(ancestors);
  visited.add(locatorGroupKey(rooms.map(r => r.id)));

  const best = pickSaferSuggestion(rooms, ancestors);
  if (!best) {
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = 'У кандидатов нет общего перехода - надёжного варианта уточнить нет.';
    container.appendChild(note);
    return;
  }

  state.locatorSuggestedKey = `${best.row},${best.col}`;

  const sample = best.perCandidate.find(p => p.exit && p.exit.side);
  const sideText = sample ? (sideLabels[sample.exit.side] || sample.exit.side) : `ряд ${best.row + 1}, кол ${best.col + 1}`;

  const path = state.locatorPath;
  const selectedKey = best.distinctOutcomes > 1 ? path[stepIndex] : null;

  if (selectedKey != null) {
    const { byDest, unknownRooms, groups } = locatorGroupsForBest(best);
    const groupIdx = groups.findIndex(g => locatorGroupKey(g) === selectedKey);
    const group = groupIdx >= 0 ? groups[groupIdx] : null;
    if (!group) {

      path.length = stepIndex;
    } else {
      renderLocatorAnsweredStep(container, stepIndex, sideText, best, group, groupIdx + 1, () => {
        path.length = stepIndex;
        renderLocatorResults();
      });

      const newOuterIds = new Map();
      for (const destId of group) {
        newOuterIds.set(destId, new Set());
        for (const room of (byDest.get(destId) || [])) {
          const ids = outerIds.get(room.id) || new Set([room.id]);
          for (const id of ids) newOuterIds.get(destId).add(id);
        }
      }
      const nextRooms = group.map(id => state.nodesById.get(id)).filter(Boolean);
      renderLocatorStep(nextRooms, newOuterIds, stepIndex + 1, container, visited);
      return;
    }
  }

  const stepBox = document.createElement('div');
  stepBox.className = 'locatorStep';
  container.appendChild(stepBox);

  const stepLabel = document.createElement('div');
  stepLabel.className = 'locatorStepLabel';
  stepLabel.textContent = `Шаг ${stepIndex + 1}`;
  stepBox.appendChild(stepLabel);

  const heading = document.createElement('h3');
  heading.textContent = 'Куда пойти, чтобы уточнить';
  stepBox.appendChild(heading);

  stepBox.appendChild(buildLocatorStepDiagram(nodeFingerprint(rooms[0]), `${best.row},${best.col}`));

  if (best.distinctOutcomes <= 1) {

    const total = best.perCandidate.length;
    const unknownCount = best.perCandidate.filter(p => !p.destinations.length).length;
    if (unknownCount === 0) {

      const firstDestId = best.perCandidate.find(p => p.destinations.length).destinations[0].id;
      const final = state.gatewaysById.has(firstDestId)
        ? { id: firstDestId, arrivalExit: null }
        : walkForcedDestination(firstDestId, findArrivalExit(firstDestId, best));
      const destId = final.id;
      const box = document.createElement('div');
      box.className = 'locatorConfirmed';
      const label = document.createElement('div');
      label.className = 'hint';
      label.innerHTML = destId === firstDestId
        ? `Текущую комнату не различить, но <strong>обязательный переход (${sideText})</strong> в любом случае ведёт в одну и ту же комнату - это и есть итог:`
        : `Текущую комнату не различить, но <strong>обязательный переход (${sideText})</strong> и дальнейшая цепочка проходных комнат без выбора в любом случае приводят в одну и ту же комнату - это и есть итог:`;
      box.appendChild(label);
      if (state.gatewaysById.has(destId)) {
        const icon = document.createElement('div');
        icon.className = 'locatorGatewayIcon';
        icon.textContent = '🚪';
        box.appendChild(icon);
      } else {
        const thumb = buildThumb(destId, final.arrivalExit);
        if (thumb) { thumb.classList.add('locatorOutcomeThumb'); box.appendChild(thumb); }
      }
      const name = document.createElement('div');
      name.className = 'locatorConfirmedName';
      name.textContent = nodeOrGatewayLabel(destId);
      box.appendChild(name);
      if (!state.gatewaysById.has(destId)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'locatorPickBtn';
        btn.dataset.id = destId;
        btn.textContent = 'Переместить камеру →';
        box.appendChild(btn);
      }
      stepBox.appendChild(box);
      wireLocatorPickButtons(box);

      const restartBtn = document.createElement('button');
      restartBtn.type = 'button';
      restartBtn.className = 'locatorPickBtn';
      restartBtn.textContent = 'Продолжить уточнение в новой комнате';
      restartBtn.addEventListener('click', () => {
        state.locatorMarks.clear();
        state.locatorPath = [];
        runLocatorSearch();
      });
      stepBox.appendChild(restartBtn);
      return;
    }

    const reason = unknownCount === total
      ? 'для них не записан дальнейший переход в данных карты'
      : `для части из них (${unknownCount} из ${total}) не записан дальнейший переход в данных карты`;
    const head = document.createElement('div');
    head.className = 'locatorSuggestion';
    head.innerHTML = `Общий переход есть у всех кандидатов (${sideText}), но по имеющимся данным он их не различает - ${reason}, поэтому нужна ещё одна итерация. Пройдите через <strong>выделенную на схеме клетку</strong> и <strong>отметьте порталы уже в новой комнате</strong> - локатор определит её отдельным поиском.`;
    stepBox.appendChild(head);

    const restartBtn = document.createElement('button');
    restartBtn.type = 'button';
    restartBtn.className = 'locatorPickBtn';
    restartBtn.textContent = 'Начать заново в новой комнате';
    restartBtn.addEventListener('click', () => {
      state.locatorMarks.clear();
      state.locatorPath = [];
      runLocatorSearch();
    });
    stepBox.appendChild(restartBtn);
    return;
  }

  const head = document.createElement('div');
  head.className = 'locatorSuggestion';
  head.innerHTML = `Пройдите через <strong>выделенную на схеме клетку</strong> (${sideText}) - ${best.allReversible ? '🔁 двусторонний, безопасный путь: сможете вернуться тем же путём' : '⚠ безвозвратно: вернуться тем же путём не получится'}. Затем отметьте, какую локацию из набора вы увидели:`;
  stepBox.appendChild(head);

  const { byDest, unknownRooms, groups } = locatorGroupsForBest(best);

  const outcomesWrap = document.createElement('div');
  outcomesWrap.className = 'locatorOutcomes';
  stepBox.appendChild(outcomesWrap);

  let variantIndex = 0;
  for (const group of groups) {
    variantIndex++;
    const key = locatorGroupKey(group);
    const primaryDest = group[0];
    const col = document.createElement('div');
    col.className = 'locatorOutcome';

    const isGateway = state.gatewaysById.has(primaryDest);
    if (isGateway) {
      const icon = document.createElement('div');
      icon.className = 'locatorGatewayIcon';
      icon.textContent = '🚪';
      col.appendChild(icon);
    } else {
      const thumb = buildThumb(primaryDest, findArrivalExit(primaryDest, best));
      if (thumb) { thumb.classList.add('locatorOutcomeThumb'); col.appendChild(thumb); }
    }

    const cap = document.createElement('div');
    cap.className = 'locatorOutcomeCaption';
    cap.textContent = `Вариант ${variantIndex}`;
    col.appendChild(cap);

    if (group.length > 1) {
      const warn = document.createElement('div');
      warn.className = 'locatorOutcomeWarn';

      warn.textContent = `⚠ ${pluralRooms(group.length)} выглядят одинаково - потребуется ещё уточнение`;
      col.appendChild(warn);

      const resolved = locatorResolveGroupPublic(group, visited);
      if (resolved.hopeless) {
        const hopeless = document.createElement('div');
        hopeless.className = 'locatorOutcomeHopeless';
        hopeless.textContent = '⚠ дальше эти комнаты не различить по доступным данным';
        col.appendChild(hopeless);
      } else if (Number.isFinite(resolved.steps) && resolved.steps > 0) {
        const stepsNote = document.createElement('div');
        stepsNote.className = 'locatorOutcomeSteps';
        stepsNote.textContent = `до ${pluralSteps(resolved.steps)}`;
        col.appendChild(stepsNote);
      }
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'locatorOutcomePick';
    btn.textContent = 'Это я вижу →';
    btn.addEventListener('click', () => {
      if (group.length === 1) {

        const matched = locatorMatchedTopIds(group, byDest, unknownRooms, outerIds);
        state.locatorCandidates = state.locatorCandidates.filter(n => matched.has(n.id));
        state.locatorPath = [];
        renderLocatorResults();
        return;
      }

      path[stepIndex] = key;
      path.length = stepIndex + 1;
      renderLocatorResults();
    });
    col.appendChild(btn);
    col.addEventListener('click', (ev) => {
      if (ev.target === btn) return;
      btn.click();
    });

    col.addEventListener('mouseenter', () => highlightLocatorVariant(group));
    col.addEventListener('mouseleave', clearLocatorVariantHighlight);

    outcomesWrap.appendChild(col);
  }

  if (unknownRooms.length) {
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = `Для части кандидатов (${unknownRooms.length}) исход через этот переход в данных не зафиксирован - исключить их нельзя.`;
    stepBox.appendChild(note);
  }
}

function renderLocatorAnsweredStep(container, stepIndex, sideText, best, group, variantIndex, onUndo) {
  const stepBox = document.createElement('div');
  stepBox.className = 'locatorStep locatorStepAnswered';
  container.appendChild(stepBox);

  const stepLabel = document.createElement('div');
  stepLabel.className = 'locatorStepLabel';
  stepLabel.textContent = `Шаг ${stepIndex + 1}`;
  stepBox.appendChild(stepLabel);

  const row = document.createElement('div');
  row.className = 'locatorStepSummaryRow';
  stepBox.appendChild(row);

  const primaryDest = group[0];
  if (state.gatewaysById.has(primaryDest)) {
    const icon = document.createElement('div');
    icon.className = 'locatorGatewayIcon locatorStepSummaryThumb';
    icon.textContent = '🚪';
    row.appendChild(icon);
  } else {
    const thumb = buildThumb(primaryDest, findArrivalExit(primaryDest, best));
    if (thumb) { thumb.classList.add('locatorOutcomeThumb', 'locatorStepSummaryThumb'); row.appendChild(thumb); }
  }

  const info = document.createElement('div');
  info.className = 'locatorStepSummaryInfo';
  info.innerHTML = `Переход <strong>${sideText}</strong> - выбран <strong>вариант ${variantIndex}</strong> (${pluralRooms(group.length)} выглядели одинаково).`;
  row.appendChild(info);

  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.className = 'locatorStepUndoBtn';
  undoBtn.textContent = 'Изменить ✕';
  undoBtn.addEventListener('click', onUndo);
  row.appendChild(undoBtn);
}

function centerFloatingPanel(panel) {
  const rect = panel.getBoundingClientRect();
  panel.style.left = Math.max(10, (window.innerWidth - rect.width) / 2) + 'px';
  panel.style.top = Math.max(10, (window.innerHeight - rect.height) / 2) + 'px';
}

function toggleLocatorPanel() {
  const panel = document.getElementById('locatorPanel');
  const opening = panel.style.display === 'none';
  if (!opening) { hideLocatorPanel(); return; }
  panel.style.display = '';
  applyLocatorCollapsed();
  buildLocatorGrid();

  if (state.locatorCandidates == null && state.locatorMarks.size > 0) runLocatorSearch();
  else renderLocatorResults();
  centerFloatingPanel(panel);
}

function hideLocatorPanel() {
  document.getElementById('locatorPanel').style.display = 'none';
  clearLocatorVariantHighlight();
}

function applyLocatorCollapsed() {
  const panel = document.getElementById('locatorPanel');
  const btn = document.getElementById('locatorCollapseBtn');
  panel.classList.toggle('collapsed', !!state.locatorCollapsed);
  btn.textContent = state.locatorCollapsed ? '▸' : '▾';
  btn.title = state.locatorCollapsed ? 'Развернуть' : 'Свернуть';
}

function toggleDistanceMode() {
  if (state.distanceMapMode) exitDistanceMapMode();
  else enterDistanceMapMode();
}

function makeDraggable(panel, handle) {
  let dragging = false, startX = 0, startY = 0, startLeft = 0, startTop = 0;
  handle.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    dragging = true;
    startX = e.clientX; startY = e.clientY;
    const rect = panel.getBoundingClientRect();
    startLeft = rect.left; startTop = rect.top;
    e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const rect = panel.getBoundingClientRect();
    const minVisible = 60;
    const maxLeft = window.innerWidth - minVisible;
    const maxTop = window.innerHeight - minVisible;
    const nx = Math.min(maxLeft, Math.max(minVisible - rect.width, startLeft + (e.clientX - startX)));
    const ny = Math.min(maxTop, Math.max(0, startTop + (e.clientY - startY)));
    panel.style.left = nx + 'px';
    panel.style.top = ny + 'px';
  });
  window.addEventListener('mouseup', () => { dragging = false; });
}

function buildAdjacency() {
  const adj = new Map();
  for (const n of state.data.nodes) adj.set(n.id, []);
  for (const e of state.data.edges) {
    if (!adj.has(e.from) || !adj.has(e.to)) continue;
    if (e.directionUnknown) continue;
    adj.get(e.from).push({ to: e.to, edge: e });
    if (e.bidirectional) adj.get(e.to).push({ to: e.from, edge: e });
  }

  for (const gw of state.gateways || []) {
    adj.set(gw.id, []);
    const synthetic = {
      id: `gw-edge-${gw.id}`, from: gw.parentId, to: gw.id, color: 'gateway',
      bidirectional: false, toExit: { cx: gw.cx, cy: gw.cy },
    };
    (adj.get(gw.parentId) || []).push({ to: gw.id, edge: synthetic });
  }
  return adj;
}

function findRoute(fromId, toId) {
  const adj = buildAdjacency();
  const dist = new Map([[fromId, 0]]);
  const prev = new Map();
  const visited = new Set();
  const queue = new Set([fromId]);

  while (queue.size) {
    let u = null, best = Infinity;
    for (const id of queue) { const d = dist.get(id) ?? Infinity; if (d < best) { best = d; u = id; } }
    queue.delete(u);
    if (u === toId) break;
    visited.add(u);
    for (const { to, edge } of adj.get(u) || []) {
      if (visited.has(to)) continue;
      const nd = best + 1;
      if (nd < (dist.get(to) ?? Infinity)) {
        dist.set(to, nd);
        prev.set(to, { from: u, edge });
        queue.add(to);
      }
    }
  }

  if (!dist.has(toId)) return null;
  const path = [toId];
  const edgesUsed = [];
  let cur = toId;
  while (cur !== fromId) {
    const step = prev.get(cur);
    if (!step) return null;
    edgesUsed.unshift(step.edge);
    cur = step.from;
    path.unshift(cur);
  }
  return { path, edgesUsed };
}

function distancesFrom(fromId) {
  const adj = buildAdjacency();
  const dist = new Map([[fromId, 0]]);
  const queue = [fromId];
  let qi = 0;
  while (qi < queue.length) {
    const u = queue[qi++];
    const d = dist.get(u);
    for (const { to } of adj.get(u) || []) {
      if (!dist.has(to)) {
        dist.set(to, d + 1);
        queue.push(to);
      }
    }
  }
  return dist;
}

function getDistanceMatrix() {
  if (state.distanceMatrix) return state.distanceMatrix;
  const matrix = new Map();
  for (const n of state.data.nodes) matrix.set(n.id, distancesFrom(n.id));
  state.distanceMatrix = matrix;
  return matrix;
}

const DISTANCE_LOCATOR_START_ID = 'R16C04';

function distanceClueMatches(matrix, fromId, targetId, clue) {
  const d = matrix.get(fromId)?.get(targetId);
  if (clue === '>20') return d == null || d > 20;
  return d === clue;
}

function filterByDistanceClues(clues) {
  const matrix = getDistanceMatrix();
  return state.data.nodes.filter(n => clues.every(c => distanceClueMatches(matrix, c.fromId, n.id, c.distance)));
}

function suggestNextDistanceQuery(candidates, usedIds, currentPos) {
  const matrix = getDistanceMatrix();
  const refId = currentPos || DISTANCE_LOCATOR_START_ID;
  const refDist = matrix.get(refId) || new Map();
  const total = candidates.length;
  let best = null, bestEfficiency = -Infinity;
  for (const n of state.data.nodes) {
    if (usedIds.has(n.id)) continue;
    const fromDist = matrix.get(n.id);
    const buckets = new Map();
    for (const cand of candidates) {
      const d = fromDist.get(cand.id);
      const key = (d == null || d > 20) ? 'unknown' : d;
      buckets.set(key, (buckets.get(key) || 0) + 1);
    }
    let worst = 0;
    for (const count of buckets.values()) if (count > worst) worst = count;
    if (worst >= total) continue;

    const hops = refDist.get(n.id);
    if (hops == null) continue;
    const cost = hops + 1;
    const bits = Math.log2(total / worst);
    const efficiency = bits / cost;
    if (efficiency > bestEfficiency) {
      bestEfficiency = efficiency;
      best = n;
    }
  }
  return best;
}

function enterDistanceMapMode() {
  state.distanceMapMode = true;
  mapWrap.classList.add('picking');
  showDistanceMapHint();
  applyDistanceMapHighlight();
  renderDistanceLabels();
}

function exitDistanceMapMode() {
  cancelDistanceTyping();
  state.distanceMapMode = false;
  mapWrap.classList.remove('picking');
  hideDistanceMapHint();
  clearDistanceMapHighlight();
  renderDistanceLabels();
}

function showDistanceMapHint() {
  let hint = document.getElementById('pickHint');
  if (!hint) {
    hint = document.createElement('div');
    hint.id = 'pickHint';
    mapWrap.appendChild(hint);
  }
  hint.innerHTML = '';

  const candidates = filterByDistanceClues(state.distanceClues);
  const status = document.createElement('span');
  if (!state.distanceClues.length) {
    status.textContent = 'Кликните локацию и введите расстояние до цели (0-20, «+» - больше 20)';
  } else if (!candidates.length) {
    status.textContent = 'Противоречивые данные - подходящих локаций не осталось.';
  } else if (candidates.length === 1) {
    status.innerHTML = `Локация определена: <strong>${nodeLabel(candidates[0])}</strong>`;
  } else {
    const fromId = getSuggestedDistanceFromId(candidates);
    status.innerHTML = `Подходит: <strong>${candidates.length}</strong> · далее узнайте расстояние от <strong>${nodeOrGatewayLabel(fromId)}</strong>`;
  }
  hint.appendChild(status);

  if (candidates.length === 1) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pickHintBtn';
    btn.textContent = 'Камера →';
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      selectNode(candidates[0].id);
      focusOnLocation(candidates[0].id);
    });
    hint.appendChild(btn);
  }

  if (state.distanceClues.length) {
    const restartBtn = document.createElement('button');
    restartBtn.type = 'button';
    restartBtn.className = 'pickHintBtn';
    restartBtn.textContent = 'Начать заново';
    restartBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      cancelDistanceTyping();
      state.distanceClues = [];
      renderDistanceLabels();
      applyDistanceMapHighlight();
      showDistanceMapHint();
    });
    hint.appendChild(restartBtn);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'pickHintBtn';
  closeBtn.textContent = 'Закрыть';
  closeBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    exitDistanceMapMode();
  });
  hint.appendChild(closeBtn);

  hint.style.display = '';
}

function hideDistanceMapHint() {
  const hint = document.getElementById('pickHint');
  if (hint) hint.style.display = 'none';
}

function handleDistanceMapClick(nodeId) {
  const existingIdx = state.distanceClues.findIndex(c => c.fromId === nodeId);
  if (existingIdx !== -1 && state.distanceTypingId !== nodeId) {
    if (state.distanceTypingId) {
      if (state.distanceTypingBuffer) commitDistanceTyping();
      else cancelDistanceTyping();
    }
    state.distanceClues.splice(existingIdx, 1);
    renderDistanceLabels();
    applyDistanceMapHighlight();
    showDistanceMapHint();
    return;
  }
  if (state.distanceTypingId && state.distanceTypingId !== nodeId) {
    if (state.distanceTypingBuffer) commitDistanceTyping();
    else cancelDistanceTyping();
  }
  state.distanceTypingId = nodeId;
  state.distanceTypingBuffer = '';
  renderDistanceLabels();
}

function commitDistanceTyping() {
  const id = state.distanceTypingId;
  const buffer = state.distanceTypingBuffer;
  state.distanceTypingId = null;
  state.distanceTypingBuffer = '';
  if (!id || !buffer) { renderDistanceLabels(); return; }
  const num = Number(buffer);
  if (!Number.isInteger(num) || num < 0 || num > 20) { renderDistanceLabels(); return; }
  addDistanceClue(id, num);
}

function commitDistanceTypingFar() {
  const id = state.distanceTypingId;
  state.distanceTypingId = null;
  state.distanceTypingBuffer = '';
  if (!id) return;
  addDistanceClue(id, '>20');
}

function cancelDistanceTyping() {
  state.distanceTypingId = null;
  state.distanceTypingBuffer = '';
  renderDistanceLabels();
}

function addDistanceClue(fromId, distance) {
  state.distanceClues = state.distanceClues.filter(c => c.fromId !== fromId);
  state.distanceClues.push({ fromId, distance });
  renderDistanceLabels();
  applyDistanceMapHighlight();
  showDistanceMapHint();
}

function computeDerivedDistances(candidates) {
  const result = new Map();
  if (!candidates.length) return result;
  const matrix = getDistanceMatrix();
  const usedIds = new Set(state.distanceClues.map(c => c.fromId));
  for (const n of state.data.nodes) {
    if (usedIds.has(n.id) || n.id === state.distanceTypingId) continue;
    const fromDist = matrix.get(n.id);
    let value, consistent = true;
    for (const cand of candidates) {
      const raw = fromDist.get(cand.id);
      const key = (raw == null || raw > 20) ? '>20' : raw;
      if (value === undefined) value = key;
      else if (value !== key) { consistent = false; break; }
    }
    if (consistent && value !== undefined) result.set(n.id, value);
  }
  return result;
}

function appendDistanceBadge(layer, n, text, cls) {
  const cx = n.x + n.w - 22, cy = n.y + n.h - 22, r = 19;
  const g = svgEl('g', { class: 'distanceBadge' });
  g.appendChild(svgEl('circle', { class: 'distanceBadgeBg ' + cls, cx, cy, r }));
  const t = svgEl('text', {
    class: 'distanceBadgeText ' + cls, x: cx, y: cy,
    'text-anchor': 'middle', 'dominant-baseline': 'central',
  });
  t.textContent = text;
  g.appendChild(t);
  layer.appendChild(g);
}

function renderDistanceLabels() {
  const layer = document.getElementById('distanceLabelsLayer');
  if (!layer) return;
  layer.innerHTML = '';
  if (!state.distanceMapMode) return;

  const candidates = filterByDistanceClues(state.distanceClues);
  const derived = computeDerivedDistances(candidates);
  for (const [id, value] of derived) {
    const n = state.nodesById.get(id);
    if (!n) continue;
    appendDistanceBadge(layer, n, value === '>20' ? '20+' : String(value), 'derived');
  }

  for (const clue of state.distanceClues) {
    const n = state.nodesById.get(clue.fromId);
    if (!n) continue;
    appendDistanceBadge(layer, n, clue.distance === '>20' ? '20+' : String(clue.distance), 'clue');
  }
  if (state.distanceTypingId) {
    const n = state.nodesById.get(state.distanceTypingId);
    if (n) appendDistanceBadge(layer, n, (state.distanceTypingBuffer || '') + '▏', 'typing');
  }
}

function getSuggestedDistanceFromId(candidates) {
  const usedIds = new Set(state.distanceClues.map(c => c.fromId));
  const currentPos = state.distanceClues.length
    ? state.distanceClues[state.distanceClues.length - 1].fromId
    : DISTANCE_LOCATOR_START_ID;
  return suggestNextDistanceQuery(candidates, usedIds, currentPos)?.id || DISTANCE_LOCATOR_START_ID;
}

function applyDistanceMapHighlight() {
  clearDistanceMapHighlight();
  if (!state.distanceMapMode) return;
  const candidates = filterByDistanceClues(state.distanceClues);
  if (candidates.length === 1) {
    const el = nodesLayer.querySelector(`[data-id="${CSS.escape(candidates[0].id)}"]`);
    if (el) el.classList.add('distanceConfirmed');
    focusOnLocation(candidates[0].id);
    return;
  }
  if (!candidates.length) return;
  for (const n of candidates) {
    const el = nodesLayer.querySelector(`[data-id="${CSS.escape(n.id)}"]`);
    if (el) el.classList.add('distanceCandidate');
  }
  const fromId = getSuggestedDistanceFromId(candidates);
  if (fromId) {
    const el = nodesLayer.querySelector(`[data-id="${CSS.escape(fromId)}"]`);
    if (el) el.classList.add('distanceSuggested');
    focusOnLocation(fromId);
  }
}

function clearDistanceMapHighlight() {
  document.querySelectorAll('.sqNode.distanceCandidate').forEach(el => el.classList.remove('distanceCandidate'));
  document.querySelectorAll('.sqNode.distanceConfirmed').forEach(el => el.classList.remove('distanceConfirmed'));
  document.querySelectorAll('.sqNode.distanceSuggested').forEach(el => el.classList.remove('distanceSuggested'));
}

function renderRoute(result) {
  routeLayer.innerHTML = '';
  if (!result) return;
  for (const edge of result.edgesUsed) {
    const pts = edgeGeometry(edge);
    const path = svgEl('path', { class: 'routeLine', d: pointsToPath(pts) });
    routeLayer.appendChild(path);
  }
}

function routeOriginId(id) {
  const gw = state.gatewaysById.get(id);
  return gw ? gw.parentId : id;
}

function buildAndShowRoute() {
  const hint = document.getElementById('routePickerHint');
  if (!state.fromId || !state.toId) {
    state.routeResult = null;
    routeLayer.innerHTML = '';
    renderRouteStepper();
    if (hint) hint.textContent = '';
    saveState();
    return;
  }
  const result = findRoute(routeOriginId(state.fromId), state.toId);
  state.routeResult = result;
  state.routeStep = result ? Math.min(Math.max(state.routeStep || 0, 0), Math.max(0, result.edgesUsed.length - 1)) : 0;
  renderRoute(result);
  renderRouteStepper();
  if (hint) hint.textContent = result ? '' : 'Маршрут не найден (возможно, рёбра между этими точками ещё не внесены, либо пути не существует).';
  saveState();
}

function nodeOrGatewayLabel(id) {
  const gw = state.gatewaysById.get(id);
  if (gw) return `🚪 ${gw.label}`;
  const n = state.nodesById.get(id);
  return n ? nodeLabel(n) : id;
}

function boxForId(id) {
  const n = state.nodesById.get(id);
  if (n) return { x: n.x, y: n.y, w: n.w, h: n.h };
  const gw = state.gatewaysById.get(id);
  if (gw) {
    const p = state.nodesById.get(gw.parentId);
    if (p) return { x: p.x, y: p.y, w: p.w, h: p.h };
  }
  return null;
}

function exitsForId(id) {
  const n = state.nodesById.get(id);
  if (n) return n.exits || [];
  const gw = state.gatewaysById.get(id);
  if (gw) {
    const p = state.nodesById.get(gw.parentId);
    if (p) return p.exits || [];
  }
  return [];
}

function exitHighlightFor(edge, side) {
  if (side === 'from') return edge.fromExit || (edge.color === 'gateway' ? edge.toExit : null);
  return edge.toExit || null;
}

function findExitOnNode(nodeId, point) {
  if (!point) return null;
  const n = state.nodesById.get(nodeId);
  if (!n) return null;
  let best = null, bestD = Infinity;
  for (const ex of n.exits || []) {
    const d = Math.hypot(ex.cx - point.cx, ex.cy - point.cy);
    if (d < bestD) { bestD = d; best = ex; }
  }
  return best;
}

function resolveExit(nodeId, edge, side) {
  const point = exitHighlightFor(edge, side);
  if (!point) return null;
  const gw = state.gatewaysById.get(nodeId);
  if (gw) return gw.exit;
  return findExitOnNode(nodeId, point);
}

function buildThumb(nodeId, exitObj) {
  const box = boxForId(nodeId);
  if (!box) return null;
  const thumb = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  thumb.setAttribute('viewBox', `0 0 ${box.w} ${box.h}`);
  thumb.setAttribute('preserveAspectRatio', 'xMidYMid meet');

  thumb.appendChild(svgEl('rect', {
    class: 'thumbBox', x: 0, y: 0, width: box.w, height: box.h, rx: 4,
  }));

  const cw = box.w / INNER_COLS, ch = box.h / INNER_ROWS;
  for (let c = 1; c < INNER_COLS; c++) {
    thumb.appendChild(svgEl('line', { class: 'thumbGrid', x1: c * cw, y1: 0, x2: c * cw, y2: box.h }));
  }
  for (let r = 1; r < INNER_ROWS; r++) {
    thumb.appendChild(svgEl('line', { class: 'thumbGrid', x1: 0, y1: r * ch, x2: box.w, y2: r * ch }));
  }

  for (const ex of exitsForId(nodeId)) {
    if (ex.cellRow == null || ex.cellCol == null || ex === exitObj) continue;
    thumb.appendChild(svgEl('circle', {
      class: 'thumbExitDot',
      cx: ex.cellCol * cw + cw / 2, cy: ex.cellRow * ch + ch / 2,
      r: Math.min(cw, ch) * 0.3,
    }));
  }

  if (exitObj && exitObj.cellRow != null && exitObj.cellCol != null) {
    thumb.appendChild(svgEl('rect', {
      class: 'thumbHighlightCell',
      x: exitObj.cellCol * cw, y: exitObj.cellRow * ch, width: cw, height: ch,
    }));
  }

  return thumb;
}

function applyRouteHighlight() {
  document.querySelectorAll('.sqNode.routeLocation').forEach(el => el.classList.remove('routeLocation'));
  document.querySelectorAll('.sqNode.currentLocation').forEach(el => el.classList.remove('currentLocation'));
  const r = state.routeResult;
  if (!r) return;
  const currentId = r.path[state.routeStep] ?? r.path[0];
  for (const id of r.path) {
    if (!state.nodesById.has(id)) continue;
    const el = nodesLayer.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!el) continue;
    el.classList.add(id === currentId ? 'currentLocation' : 'routeLocation');
  }
}

function highlightLocatorVariant(ids) {
  clearLocatorVariantHighlight();
  for (const id of ids) {
    if (!state.nodesById.has(id)) continue;
    const el = nodesLayer.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (el) el.classList.add('locatorVariantHighlight');
  }
}
function clearLocatorVariantHighlight() {
  document.querySelectorAll('.sqNode.locatorVariantHighlight').forEach(el => el.classList.remove('locatorVariantHighlight'));
}

function renderRouteStepper() {
  applyRouteHighlight();
  const el = document.getElementById('routeDock');
  if (!el) return;
  const r = state.routeResult;
  if (!r || !r.edgesUsed.length) {
    el.innerHTML = '';
    el.style.display = 'none';
    return;
  }
  el.style.display = '';
  const stepCount = r.edgesUsed.length;
  state.routeStep = Math.min(Math.max(state.routeStep || 0, 0), stepCount - 1);
  const step = state.routeStep;
  const edge = r.edgesUsed[step];
  const fromId = r.path[step];
  const toId = r.path[step + 1];
  const finalId = r.path[r.path.length - 1];

  el.innerHTML = '';
  el.classList.toggle('collapsed', !!state.dockCollapsed);

  const titleRow = document.createElement('div');
  titleRow.className = 'dockTitleRow';
  const header = document.createElement('div');
  header.className = 'dockHeader';
  header.textContent = `Шаг ${step + 1} из ${stepCount}`;
  titleRow.appendChild(header);

  const titleBtns = document.createElement('div');
  titleBtns.className = 'dockTitleBtns';
  const collapseBtn = document.createElement('button');
  collapseBtn.type = 'button';
  collapseBtn.className = 'dockCollapseBtn';
  collapseBtn.title = state.dockCollapsed ? 'Развернуть' : 'Свернуть';
  collapseBtn.textContent = state.dockCollapsed ? '▸' : '▾';
  collapseBtn.addEventListener('click', () => {
    state.dockCollapsed = !state.dockCollapsed;
    el.classList.toggle('collapsed', state.dockCollapsed);
    collapseBtn.textContent = state.dockCollapsed ? '▸' : '▾';
    collapseBtn.title = state.dockCollapsed ? 'Развернуть' : 'Свернуть';
    saveState();
  });
  titleBtns.appendChild(collapseBtn);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'dockCloseBtn';
  closeBtn.title = 'Сбросить маршрут';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', resetRoute);
  titleBtns.appendChild(closeBtn);
  titleRow.appendChild(titleBtns);
  el.appendChild(titleRow);

  const body = document.createElement('div');
  body.className = 'dockBody';
  el.appendChild(body);

  const row = document.createElement('div');
  row.className = 'dockRow';

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'dockNavBtn';
  prevBtn.textContent = '◀';
  prevBtn.title = 'Назад';
  prevBtn.disabled = step === 0;
  prevBtn.addEventListener('click', () => {
    state.routeStep = Math.max(0, state.routeStep - 1);
    renderRouteStepper();
    saveState();
  });
  row.appendChild(prevBtn);

  const fromCol = document.createElement('div');
  fromCol.className = 'dockCol';
  const fromThumb = buildThumb(fromId, resolveExit(fromId, edge, 'from'));
  if (fromThumb) { fromThumb.classList.add('dockThumb'); fromCol.appendChild(fromThumb); }
  const fromCap = document.createElement('div');
  fromCap.className = 'dockCaption';
  fromCap.textContent = nodeOrGatewayLabel(fromId);
  fromCol.appendChild(fromCap);
  row.appendChild(fromCol);

  const mid = document.createElement('div');
  mid.className = 'dockMid';
  mid.innerHTML = `<div class="dockArrow">→</div>`;
  row.appendChild(mid);

  const toCol = document.createElement('div');
  toCol.className = 'dockCol';
  const toThumb = buildThumb(toId, resolveExit(toId, edge, 'to'));
  if (toThumb) { toThumb.classList.add('dockThumb'); toCol.appendChild(toThumb); }
  const toCap = document.createElement('div');
  toCap.className = 'dockCaption';
  toCap.textContent = nodeOrGatewayLabel(toId);
  toCol.appendChild(toCap);
  row.appendChild(toCol);

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'dockNavBtn';
  nextBtn.textContent = '▶';
  nextBtn.title = 'Далее';
  nextBtn.disabled = step === stepCount - 1;
  nextBtn.addEventListener('click', () => {
    state.routeStep = Math.min(stepCount - 1, state.routeStep + 1);
    renderRouteStepper();
    saveState();
  });
  row.appendChild(nextBtn);

  body.appendChild(row);

  const goal = document.createElement('div');
  goal.className = 'dockGoal';
  goal.textContent = toId !== finalId ? `Конечная точка: ${nodeOrGatewayLabel(finalId)}` : '';
  body.appendChild(goal);
}

function clampView(x, y, scale) {
  const wrapRect = mapWrap.getBoundingClientRect();
  if (!wrapRect.width || !wrapRect.height) return { x, y };
  const contentW = state.data.imageWidth * scale;
  const contentH = state.data.imageHeight * scale;
  const marginX = Math.min(contentW, wrapRect.width) * 0.5;
  const marginY = Math.min(contentH, wrapRect.height) * 0.5;
  const minX = marginX - contentW, maxX = wrapRect.width - marginX;
  const minY = marginY - contentH, maxY = wrapRect.height - marginY;
  return {
    x: Math.min(maxX, Math.max(minX, x)),
    y: Math.min(maxY, Math.max(minY, y)),
  };
}

function setView(x, y, scale) {
  const clamped = clampView(x, y, scale);
  state.view = { x: clamped.x, y: clamped.y, scale };
  worldGroup.setAttribute('transform', `translate(${clamped.x},${clamped.y}) scale(${scale})`);
}

function fitToContent() {
  const wrapRect = mapWrap.getBoundingClientRect();
  const scale = Math.min(wrapRect.width / state.data.imageWidth, wrapRect.height / state.data.imageHeight) * 0.95;
  state.fitScale = scale;
  const x = (wrapRect.width - state.data.imageWidth * scale) / 2;
  const y = (wrapRect.height - state.data.imageHeight * scale) / 2;
  setView(x, y, scale);
}

let viewAnimTimer = null;
function animateView(x, y, scale) {
  worldGroup.classList.add('smoothPan');
  setView(x, y, scale);
  if (viewAnimTimer) clearTimeout(viewAnimTimer);
  viewAnimTimer = setTimeout(() => {
    worldGroup.classList.remove('smoothPan');
    viewAnimTimer = null;
  }, 480);
}

function focusOnBox(x, y, w, h, padFactor = 1.8) {
  const wrapRect = mapWrap.getBoundingClientRect();
  const cx = x + w / 2, cy = y + h / 2;
  const targetW = w * padFactor, targetH = h * padFactor;
  const scale = Math.min(wrapRect.width / targetW, wrapRect.height / targetH);
  const minScale = (state.fitScale || 0.08) / 2;
  const clampedScale = Math.min(4, Math.max(minScale, scale));
  animateView(wrapRect.width / 2 - cx * clampedScale, wrapRect.height / 2 - cy * clampedScale, clampedScale);
}

function focusOnLocation(id) {
  const box = boxForId(id);
  if (box) focusOnBox(box.x, box.y, box.w, box.h);
}

function stopViewAnimation() {
  if (viewAnimTimer) { clearTimeout(viewAnimTimer); viewAnimTimer = null; }
  worldGroup.classList.remove('smoothPan');
}

function setupPanZoom() {
  let dragging = false, lastX = 0, lastY = 0;
  mapWrap.addEventListener('dragstart', (e) => e.preventDefault());
  mapWrap.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    stopViewAnimation();
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    mapWrap.classList.add('dragging');
  });
  window.addEventListener('mouseup', () => { dragging = false; mapWrap.classList.remove('dragging'); });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    setView(state.view.x + dx, state.view.y + dy, state.view.scale);
  });
  mapWrap.addEventListener('wheel', (e) => {
    e.preventDefault();
    stopViewAnimation();
    const rect = mapWrap.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;

    const minScale = (state.fitScale || 0.08) / 2;
    const newScale = Math.min(8, Math.max(minScale, state.view.scale * factor));
    const wx = (mx - state.view.x) / state.view.scale;
    const wy = (my - state.view.y) / state.view.scale;
    setView(mx - wx * newScale, my - wy * newScale, newScale);
  }, { passive: false });
}

function setupControls() {
  const fromInput = document.getElementById('fromInput');
  const toInput = document.getElementById('toInput');
  fromInput.addEventListener('input', (e) => {
    const id = state.searchLabelToId.get(e.target.value);
    if (id) setFromId(id);
  });
  toInput.addEventListener('input', (e) => {
    const id = state.searchLabelToId.get(e.target.value);
    if (id) setToId(id);
  });
  document.getElementById('fromPickBtn').addEventListener('click', () => enterPickMode('from'));
  document.getElementById('toPickBtn').addEventListener('click', () => enterPickMode('to'));
  document.getElementById('fromChipClear').addEventListener('click', clearFrom);
  document.getElementById('toChipClear').addEventListener('click', clearTo);
  document.getElementById('swapBtn').addEventListener('click', swapFromTo);
  document.getElementById('bgModeSelect').addEventListener('change', (e) => {
    state.bgMode = e.target.value;
    applyBgMode();
    saveState();
  });
  document.getElementById('toggleIds').addEventListener('change', (e) => {
    applyIdVisibility(e.target.checked);
    saveState();
  });
  document.getElementById('toggleBends').addEventListener('change', (e) => {
    state.showBends = e.target.checked;
    renderEdges();
    if (state.routeResult) renderRoute(state.routeResult);
    saveState();
  });
  document.getElementById('settingsBtn').addEventListener('click', (ev) => {
    ev.stopPropagation();
    const menu = document.getElementById('settingsMenu');
    menu.style.display = menu.style.display === 'none' ? '' : 'none';
  });
  document.addEventListener('click', (ev) => {
    const menu = document.getElementById('settingsMenu');
    if (menu.style.display !== 'none' && !menu.contains(ev.target)) menu.style.display = 'none';
  });
  document.getElementById('legendToggleBtn').addEventListener('click', () => {
    const legend = document.getElementById('legend');
    const collapsed = legend.classList.toggle('collapsed');
    document.getElementById('legendToggleBtn').textContent = collapsed ? '▸' : '▾';
    saveState();
  });
  document.getElementById('nodeInfoCloseBtn').addEventListener('click', hideNodeInfoPanel);
  document.getElementById('locatorBtn').addEventListener('click', (ev) => {
    ev.stopPropagation();
    toggleLocatorPanel();
  });
  document.getElementById('locatorCloseBtn').addEventListener('click', hideLocatorPanel);
  document.getElementById('locatorCollapseBtn').addEventListener('click', () => {
    state.locatorCollapsed = !state.locatorCollapsed;
    applyLocatorCollapsed();
    saveState();
  });
  makeDraggable(document.getElementById('locatorPanel'), document.getElementById('locatorDragHandle'));
  document.getElementById('locatorClearBtn').addEventListener('click', () => {
    state.locatorMarks.clear();
    buildLocatorGrid();
    runLocatorSearch();
  });
  document.getElementById('distanceLocatorBtn').addEventListener('click', (ev) => {
    ev.stopPropagation();
    toggleDistanceMode();
  });
  document.addEventListener('click', hideContextMenu);
  document.addEventListener('click', (ev) => {
    const panel = document.getElementById('nodeInfoPanel');
    if (panel.style.display !== 'none' && !panel.contains(ev.target)) hideNodeInfoPanel();
  });

  mapWrap.addEventListener('click', (ev) => {
    if (!state.distanceMapMode || !state.distanceTypingId) return;
    if (ev.target.closest && ev.target.closest('.sqNode')) return;
    if (state.distanceTypingBuffer) commitDistanceTyping();
    else cancelDistanceTyping();
  });
  document.addEventListener('contextmenu', (ev) => {
    if (ctxMenuEl && !ctxMenuEl.contains(ev.target)) hideContextMenu();
  });
  window.addEventListener('scroll', hideContextMenu, true);
  window.addEventListener('resize', hideContextMenu);
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      hideContextMenu();
      hideNodeInfoPanel();
      if (state.distanceTypingId) cancelDistanceTyping();
      else if (state.distanceMapMode) exitDistanceMapMode();
      else hideLocatorPanel();
      document.getElementById('settingsMenu').style.display = 'none';
      if (state.pickMode) exitPickMode();
    }
  });

  document.addEventListener('keydown', (ev) => {
    if (!state.distanceTypingId) return;
    if (ev.key >= '0' && ev.key <= '9') {
      ev.preventDefault();
      const candidate = state.distanceTypingBuffer + ev.key;
      if (candidate.length <= 2 && Number(candidate) <= 20) {
        state.distanceTypingBuffer = candidate;
        renderDistanceLabels();
      }
    } else if (ev.key === 'Backspace') {
      ev.preventDefault();
      state.distanceTypingBuffer = state.distanceTypingBuffer.slice(0, -1);
      renderDistanceLabels();
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      commitDistanceTyping();
    } else if (ev.key === '+') {
      ev.preventDefault();
      commitDistanceTypingFar();
    }
  });
}

async function main() {
  await loadData();
  const saved = loadSavedState();
  applySavedState(saved);
  renderEdges();
  renderNodes();
  populateSearchDatalists();
  populateBgModeSelect();
  syncControlsToState(saved);
  setupPanZoom();
  setupControls();
  applyBgMode();
  buildAndShowRoute();
  fitToContent();
  window.addEventListener('resize', fitToContent);
}

main();
