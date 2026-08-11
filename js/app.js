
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
    routeStep: state.routeStep || 0,
  };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(payload)); } catch (err) { }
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
        problems.push(`${a.node}: ${a.edge.id} (${a.edge.from}->${a.edge.to}) и ${b.edge.id} (${b.edge.from}->${b.edge.to}) делят один портал`);
      }
    }
  }
  state.oneToOneProblems = problems;
  if (problems.length) {
    console.warn('Нарушение правила "1 портал = 1 связь":', problems);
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
        if (state.pickMode) { handlePick(n.id); return; }
        selectNode(n.id, e);
      });
      g.appendChild(dot);
    }

    g.addEventListener('click', () => {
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
    const perCandidate = candidates.map(n => {
      const ex = (n.exits || []).find(e => e.cellRow === row && e.cellCol === col);
      const destinations = [];
      if (ex && ex.type === 'gateway') {
        const gw = (state.gateways || []).find(g => g.parentId === n.id && g.cx === ex.cx && g.cy === ex.cy);
        if (gw) destinations.push(gw.id);
      } else if (ex && ex._edges) {
        for (const { edge, direction } of ex._edges) {
          if (direction !== 'from') continue;
          if (!destinations.includes(edge.to)) destinations.push(edge.to);
        }
      }
      return { node: n, exit: ex, destinations };
    });
    const distinctOutcomes = new Set(perCandidate.flatMap(p => p.destinations)).size;
    return { row, col, perCandidate, distinctOutcomes };
  });

  suggestions.sort((a, b) => b.distinctOutcomes - a.distinctOutcomes);
  return suggestions;
}

function buildLocatorGrid() {
  const container = document.getElementById('locatorGrid');
  if (!container) return;
  const w = 400, h = 240;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('class', 'locatorSvg');
  const cw = w / INNER_COLS, ch = h / INNER_ROWS;

  for (let r = 0; r < INNER_ROWS; r++) {
    for (let c = 0; c < INNER_COLS; c++) {
      const key = `${r},${c}`;
      const cell = svgEl('rect', {
        x: c * cw, y: r * ch, width: cw, height: ch,
        class: 'locatorCell' + (state.locatorMarks.has(key) ? ' marked' : ''),
      });
      cell.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (state.locatorMarks.has(key)) state.locatorMarks.delete(key);
        else state.locatorMarks.add(key);
        buildLocatorGrid();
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

function destinationLabel(id) {
  const gw = state.gatewaysById.get(id);
  if (gw) return `🚪 ${gw.label}`;
  const n = state.nodesById.get(id);
  return n ? nodeLabel(n) : id;
}

function runLocatorSearch() {
  const resultsEl = document.getElementById('locatorResults');
  if (!resultsEl) return;

  if (state.locatorMarks.size === 0) {
    resultsEl.innerHTML = '<p class="hint">Отметьте на сетке порталы, которые видите в своей комнате.</p>';
    return;
  }

  const result = findLocationCandidates(state.locatorMarks);
  const candidates = result.candidates;

  if (!candidates.length) {
    resultsEl.innerHTML = '<p class="hint">Совпадений не найдено даже приблизительно. Проверьте отметки.</p>';
    return;
  }

  let html = result.exact
    ? `<h3>Возможные локации (${candidates.length})</h3>`
    : `<p class="hint">Точных совпадений нет, ближайшие варианты (расхождение по порталам: ${result.diff}):</p>`;

  html += '<ul class="locatorCandidates">' + candidates.map(n =>
    `<li><span>${nodeLabel(n)}</span><button type="button" class="locatorPickBtn" data-id="${n.id}">Это я, откуда →</button></li>`
  ).join('') + '</ul>';

  if (candidates.length > 1) {
    const suggestions = computeDisambiguation(candidates);
    if (suggestions.length) {
      html += '<h3>Куда безопасно пойти, чтобы уточнить</h3>';
      html += suggestions.slice(0, 3).map(s => {
        const sample = s.perCandidate.find(p => p.exit);
        const sideText = sample ? (sideLabels[sample.exit.side] || sample.exit.side) : `ряд ${s.row + 1}, кол ${s.col + 1}`;
        const rows = s.perCandidate.map(p => {
          const to = p.destinations.length ? p.destinations.map(destinationLabel).join(' / ') : 'неизвестно';
          return `${nodeLabel(p.node)} → ${to}`;
        }).join('; ');
        const usefulness = s.distinctOutcomes > 1
          ? 'этот портал есть у всех кандидатов и ведёт в разные места - по итогу станет ясно, где вы были'
          : 'этот портал есть у всех кандидатов, но данных о том, куда он ведёт, мало для однозначного вывода';
        return `<div class="locatorSuggestion"><strong>Портал: ${sideText}</strong> - ${usefulness}.<br>${rows}</div>`;
      }).join('');
    } else {
      html += '<p class="hint">У кандидатов нет общего портала - надёжного безопасного варианта не нашлось.</p>';
    }
  }

  resultsEl.innerHTML = html;
  resultsEl.querySelectorAll('.locatorPickBtn').forEach(btn => {
    btn.addEventListener('click', () => {
      setFromId(btn.dataset.id);
      hideLocatorPanel();
    });
  });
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
  buildLocatorGrid();
  runLocatorSearch();
  centerFloatingPanel(panel);
}

function hideLocatorPanel() {
  document.getElementById('locatorPanel').style.display = 'none';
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

  const titleRow = document.createElement('div');
  titleRow.className = 'dockTitleRow';
  const header = document.createElement('div');
  header.className = 'dockHeader';
  header.textContent = `Шаг ${step + 1} из ${stepCount}`;
  titleRow.appendChild(header);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'dockCloseBtn';
  closeBtn.title = 'Сбросить маршрут';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', resetRoute);
  titleRow.appendChild(closeBtn);
  el.appendChild(titleRow);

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

  el.appendChild(row);

  const goal = document.createElement('div');
  goal.className = 'dockGoal';
  goal.textContent = toId !== finalId ? `Конечная точка: ${nodeOrGatewayLabel(finalId)}` : '';
  el.appendChild(goal);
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

function setupPanZoom() {
  let dragging = false, lastX = 0, lastY = 0;
  mapWrap.addEventListener('dragstart', (e) => e.preventDefault());
  mapWrap.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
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
  document.getElementById('locatorClearBtn').addEventListener('click', () => {
    state.locatorMarks.clear();
    buildLocatorGrid();
    runLocatorSearch();
  });
  document.addEventListener('click', hideContextMenu);
  document.addEventListener('click', (ev) => {
    const panel = document.getElementById('nodeInfoPanel');
    if (panel.style.display !== 'none' && !panel.contains(ev.target)) hideNodeInfoPanel();
  });
  document.addEventListener('click', (ev) => {
    const panel = document.getElementById('locatorPanel');
    const btn = document.getElementById('locatorBtn');
    if (panel.style.display !== 'none' && !panel.contains(ev.target) && ev.target !== btn) hideLocatorPanel();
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
      hideLocatorPanel();
      document.getElementById('settingsMenu').style.display = 'none';
      if (state.pickMode) exitPickMode();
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
