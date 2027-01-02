#!/usr/bin/env node
// Headless Node.js test suite for assets/viewer.html (zero external dependencies).
// Extracts the inline <script> from assets/viewer.html, mounts it in a minimal DOM/Canvas2D
// sandbox, and verifies all behavioral, layout, partition-bundling, CTE, diff, security,
// and byte-budget invariants.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VIEWER_PATH = path.resolve(__dirname, '..', 'assets', 'viewer.html');
const html = fs.readFileSync(VIEWER_PATH, 'utf8');

const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(scriptMatch, 'Expected inline <script> inside assets/viewer.html');
const viewerJs = scriptMatch[1];

class FakeClassList {
  constructor(el) {
    this._el = el;
    this._set = new Set();
  }
  add(...names) { names.forEach((n) => n && this._set.add(n)); this._sync(); }
  remove(...names) { names.forEach((n) => this._set.delete(n)); this._sync(); }
  contains(n) { return this._set.has(n); }
  toggle(n, force) {
    if (force === true) { this._set.add(n); this._sync(); return true; }
    if (force === false) { this._set.delete(n); this._sync(); return false; }
    if (this._set.has(n)) { this._set.delete(n); this._sync(); return false; }
    this._set.add(n); this._sync(); return true;
  }
  setFromString(s) {
    this._set = new Set(String(s || '').split(/\s+/).filter(Boolean));
  }
  _sync() { this._el._className = Array.from(this._set).join(' '); }
}

function makeFakeCtx(log) {
  const ctx = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    lineWidth: 1,
    globalAlpha: 1,
    setTransform() {},
    fillRect(x, y, w, h) { log && log.rects.push({ x, y, w, h, fillStyle: ctx.fillStyle }); },
    strokeRect(x, y, w, h) { log && log.strokes && log.strokes.push({ x, y, w, h, strokeStyle: ctx.strokeStyle }); },
    clearRect() {},
    rect(x, y, w, h) { log && log.clipRects && log.clipRects.push({ x, y, w, h }); },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    bezierCurveTo() {},
    quadraticCurveTo() {},
    closePath() {},
    stroke() {},
    fill() {},
    save() {},
    restore() {},
    translate() {},
    scale() {},
    clip() { if (log && typeof log.clips === 'number') log.clips++; },
    setLineDash() {},
    drawImage(src, x, y) { log && log.images.push({ src, x, y }); },
    fillText(s, x, y) {
      log && log.texts.push({ s: String(s), x, y, font: ctx.font, align: ctx.textAlign, fillStyle: ctx.fillStyle });
    },
    measureText(s) {
      const str = String(s || '');
      const m = String(ctx.font || '').match(/(\d+(?:\.\d+)?)px/);
      const px = m ? parseFloat(m[1]) : 10;
      const w = str.length * px * 0.62;
      log && log.measures.push({ s: str, font: ctx.font, w });
      return { width: w };
    },
  };
  return ctx;
}

class FakeElement {
  constructor(tag, id = '', opts = null) {
    this.tagName = String(tag || 'DIV').toUpperCase();
    this._id = id;
    this._className = '';
    this.classList = new FakeClassList(this);
    this.children = [];
    this.childNodes = this.children;
    this.style = { setProperty() {}, cssText: '' };
    this.dataset = {};
    this.attrs = new Map();
    this.listeners = new Map();
    this.hidden = false;
    this.value = '';
    this.title = '';
    this.width = 800;
    this.height = 600;
    this._text = '';
    this.parentNode = null;
    this._rect = { left: 0, top: 0, width: 800, height: 600 };
    this._ctxLog = null;
    this._dataUrl = 'data:image/png;base64,AA==';
    this.focused = false;
    this.clicked = 0;
    this.scrolledIntoView = 0;
    this._opts = opts;
    if (this.tagName === 'SELECT') {
      this.options = ['time', 'bufs', 'io', 'cost'].map((v) => ({ value: v, disabled: false }));
    }
  }
  get id() { return this._id; }
  set id(v) { this._id = v; }
  get className() { return this._className; }
  set className(v) { this._className = String(v || ''); this.classList.setFromString(this._className); }
  get textContent() {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this.children.length = 0;
    this._text = v == null ? '' : String(v);
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) this.children.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  setAttribute(k, v) {
    this.attrs.set(k, String(v));
    if (k === 'id') {
      this._id = String(v);
      this._opts?.byId?.set(this._id, this);
    }
  }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  addEventListener(ev, fn) {
    if (!this.listeners.has(ev)) this.listeners.set(ev, []);
    this.listeners.get(ev).push(fn);
  }
  dispatchEvent(ev) {
    const fns = this.listeners.get(ev.type) || [];
    for (const fn of fns) fn(ev);
    if (ev.type === 'click' && typeof this.onclick === 'function') this.onclick(ev);
    if (ev.type === 'change' && typeof this.onchange === 'function') this.onchange(ev);
  }
  getBoundingClientRect() { return { ...this._rect }; }
  getContext() {
    if (!this._ctx) this._ctx = makeFakeCtx(this._ctxLog);
    return this._ctx;
  }
  toDataURL() { return this._dataUrl; }
  focus() { this.focused = true; }
  blur() { this.focused = false; }
  select() {}
  click() {
    this.clicked++;
    this.dispatchEvent({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} });
  }
  scrollIntoView() { this.scrolledIntoView++; }
}

function findAll(root, pred, out = []) {
  if (!root) return out;
  if (pred(root)) out.push(root);
  for (const c of root.children || []) findAll(c, pred, out);
  return out;
}

function mountSandbox(initialData, hooks = {}) {
  const byId = new Map();
  const created = [];
  const elOpts = { byId };
  const ids = [
    ['tb', 'header'], ['brand', 'div'], ['st-v', 'span'], ['st-m', 'span'], ['st-r', 'span'],
    ['tele', 'div'], ['vseg', 'div'], ['vb1', 'button'], ['vb2', 'button'], ['msel', 'select'],
    ['a-cmd', 'button'], ['a-md', 'button'], ['a-th', 'button'], ['a-hp', 'button'],
    ['pulse', 'div'], ['c-pulse', 'canvas'], ['flw', 'div'], ['fli', 'span'], ['flx', 'button'], ['c-flame', 'canvas'],
    ['stage', 'main'], ['vc', 'div'], ['pa', 'div'], ['ta', 'div'], ['cv-a', 'canvas'], ['ma', 'div'], ['cm-a', 'canvas'],
    ['dsep', 'div'], ['pb', 'div'], ['tb2', 'div'], ['cv-b', 'canvas'], ['mb', 'div'], ['cm-b', 'canvas'],
    ['va', 'div'], ['cidx', 'aside'], ['sheet', 'aside'],
    ['zhud', 'div'], ['z-', 'button'], ['zp', 'button'], ['zf', 'button'], ['z+', 'button'],
    ['ov', 'div'], ['toast', 'div'], ['pgclot-data', 'script'],
  ];
  for (const [id, tag] of ids) {
    byId.set(id, new FakeElement(tag, id, elOpts));
  }
  byId.get('pulse').appendChild(byId.get('c-pulse'));
  byId.get('sheet').hidden = true;
  byId.get('cidx').hidden = true;
  byId.get('flw').hidden = true;
  byId.get('va').hidden = true;
  byId.get('ov').hidden = true;
  byId.get('toast').hidden = true;
  byId.get('pgclot-data').textContent = JSON.stringify(initialData);
  if (hooks.beforeMount) hooks.beforeMount(byId);

  const docEl = new FakeElement('html', '', elOpts);
  const body = new FakeElement('body', '', elOpts);
  const document = {
    documentElement: docEl,
    body,
    activeElement: null,
    getElementById(id) { return byId.get(id) || null; },
    createElement(tag) {
      const el = new FakeElement(tag, '', elOpts);
      if (hooks.onCreateElement) hooks.onCreateElement(el);
      created.push(el);
      return el;
    },
    createTextNode(txt) {
      const n = new FakeElement('#text', '', elOpts);
      n.textContent = txt;
      return n;
    },
    execCommand(cmd) {
      return hooks.execCommand ? hooks.execCommand(cmd) : false;
    },
  };
  const winListeners = new Map();
  const windowObj = {
    document,
    devicePixelRatio: 1,
    addEventListener(ev, fn) {
      if (!winListeners.has(ev)) winListeners.set(ev, []);
      winListeners.get(ev).push(fn);
    },
    dispatchEvent(ev) {
      for (const fn of winListeners.get(ev.type) || []) fn(ev);
    },
    getComputedStyle() {
      return { getPropertyValue() { return ''; } };
    },
  };
  const storage = new Map();
  const sandbox = {
    window: windowObj,
    document,
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    JSON,
    Infinity,
    NaN,
    isFinite,
    parseInt,
    parseFloat,
    performance: { now: () => 0 },
    requestAnimationFrame(cb) { cb(16); return 1; },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    getComputedStyle: windowObj.getComputedStyle,
    navigator: { clipboard: null },
    ResizeObserver: class { observe() {} },
    setTimeout() { return 1; },
    clearTimeout() {},
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(viewerJs, sandbox, { filename: 'viewer.html' });
  return { ctl: windowObj.__PGCLOT_VIEWER__, byId, window: windowObj, document, created };
}

function makePlanNode(overrides = {}) {
  return {
    id: 0,
    parent_id: null,
    parent_rel: 'Root',
    depth: 0,
    node_type: 'Seq Scan',
    relation: 'orders',
    alias: 'orders',
    logical_path: '/Seq Scan[orders]',
    cost: { startup: 0.0, total: 123.45 },
    rows: { planned: 500, actual_per_loop: 0, loops: 0, actual_total: 0, skew_factor: null, skew_dir: null },
    time: { startup_ms: 0, total_per_loop_ms: 0, inclusive_ms: 0, exclusive_ms: 0, worker_cpu_ms: 0, time_pct: 0, inclusive_time_pct: 0, timing_clamped: false },
    buffers_inclusive: { shared_hit: 0, shared_read: 0, shared_dirtied: 0, shared_written: 0, local_hit: 0, local_read: 0, local_dirtied: 0, local_written: 0, temp_read: 0, temp_written: 0 },
    buffers_exclusive: { shared_hit: 0, shared_read: 0, shared_dirtied: 0, shared_written: 0, local_hit: 0, local_read: 0, local_dirtied: 0, local_written: 0, temp_read: 0, temp_written: 0 },
    io_timing_inclusive_ms: { shared_read: 0, shared_write: 0, local_read: 0, local_write: 0, temp_read: 0, temp_write: 0, io_legacy_combined: false },
    io_timing_exclusive_ms: { shared_read: 0, shared_write: 0, local_read: 0, local_write: 0, temp_read: 0, temp_write: 0, io_legacy_combined: false },
    io_wall_ms: 0,
    wal: { records: 0, fpi: 0, bytes: 0 },
    details: {},
    parallel: { workers_planned: 0, workers_launched: 0, effective_participants: 1, max_worker_ms: null, workers: [] },
    ...overrides,
  };
}

let passed = 0;
function runTest(name, fn) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

// 1. Estimate-only Specimen Sheet closed on load; on select hides zeroed Exclusive/Loops/Buffers and shows Estimate Cost
runTest('Estimate-only plan hides zeroed Timing/Loops/Buffers and shows Estimate Cost', () => {
  const estPlan = {
    schema_version: '1.0',
    kind: 'plan',
    is_analyzed: false,
    redacted: false,
    summary: { execution_ms: 0, planning_ms: 0.4, node_count: 1, max_depth: 0, root_total_cost: 123.45, buffers: {} },
    top_bottlenecks: [{ node_id: 0, node_type: 'Seq Scan', target: 'orders', exclusive_ms: 0, time_pct: 0, exclusive_buffers: 0 }],
    advices: [],
    nodes: [makePlanNode()],
  };
  const { ctl, byId } = mountSandbox(estPlan);
  assert.equal(byId.get('st-m').textContent, 'ESTIMATE ONLY');
  assert.equal(byId.get('st-m').hidden, false);
  assert.equal(byId.get('st-r').textContent, '');
  assert.equal(byId.get('st-r').hidden, true);
  assert.equal(byId.get('sheet').hidden, true, 'Specimen Sheet must be closed on initial load');
  assert.equal(byId.get('cidx').hidden, true, 'Clot Index must auto-hide when 0 clots/findings');
  ctl.selectNode(0);
  assert.equal(byId.get('sheet').hidden, false, 'Specimen Sheet must open on node select');
  const inspText = byId.get('sheet').textContent;
  assert.ok(inspText.includes('Estimate Cost'), 'Expected Estimate Cost section');
  assert.ok(inspText.includes('123.45'), 'Expected total cost in Estimate Specimen Sheet');
  assert.ok(inspText.includes('Planned rows'), 'Expected Planned rows in Estimate Specimen Sheet');
  assert.ok(!inspText.includes('Exclusive:'), 'Must not show Exclusive timing in Estimate Specimen Sheet');
  assert.ok(!inspText.includes('Exclusive blocks'), 'Must not show zero buffer tables in Estimate Specimen Sheet');
  assert.ok(!inspText.includes('Loops'), 'Must not show Loops: 0 in Estimate Specimen Sheet');
  assert.ok(!inspText.includes('0.00 ms'), 'Must not show 0.00 ms in Estimate Specimen Sheet');
  assert.ok(!inspText.includes('Estimate Cost0'), 'Must not render stray literal 0 in section headers');
  assert.equal(byId.get('stage').classList.contains('so'), true, 'Opening sheet must add .so class to #stage');
  ctl.closeSheet();
  assert.equal(byId.get('stage').classList.contains('so'), false, 'Closing sheet must remove .so class from #stage');
});

// 2. HIGH-14: Diff mode renders REDACTED banner and > REDACTED in Copy MD when diff.redacted is true
runTest('Diff mode renders REDACTED banner and > REDACTED in Copy MD', () => {
  const diffData = {
    schema_version: '1.0',
    kind: 'diff',
    diff_mode: 'analyzed',
    verdict: 'improved',
    redacted: true,
    a: { ref: '#1', summary: { execution_ms: 50, root_total_cost: 100 } },
    b: { ref: '#2', summary: { execution_ms: 10, root_total_cost: 20 } },
    diff_summary: {
      execution_ms: { a: 50, b: 10, delta: -40, delta_pct: -80 },
      planning_ms: { a: 1, b: 1, delta: 0, delta_pct: 0 },
    },
    shape_changes: ['orders: Seq Scan -> Index Scan'],
    advice_added: [],
    advice_resolved: [],
    node_diffs: [{
      match_kind: 'operator_changed',
      node_a_id: 0,
      node_b_id: 0,
      status: 'improved',
      reason: 'operator changed: Seq Scan -> Index Scan',
      delta_exclusive_ms: -40,
      delta_inclusive_ms: -40,
      delta_exclusive_buffers: -100,
      delta_temp_written: 0,
      delta_rows: 0,
    }],
    plan_a_nodes: [makePlanNode({ id: 0, time: { exclusive_ms: 50, inclusive_ms: 50, time_pct: 100, inclusive_time_pct: 100 }, rows: { planned: 10, actual_total: 10, actual_per_loop: 10, loops: 1 } })],
    plan_b_nodes: [makePlanNode({ id: 0, node_type: 'Index Scan', time: { exclusive_ms: 10, inclusive_ms: 10, time_pct: 100, inclusive_time_pct: 100 }, rows: { planned: 10, actual_total: 10, actual_per_loop: 10, loops: 1 } })],
  };
  const { ctl, byId } = mountSandbox(diffData);
  assert.equal(byId.get('st-r').textContent, 'REDACTED');
  assert.equal(byId.get('st-r').hidden, false);
  const md = ctl.makeMd();
  assert.ok(md.startsWith('> REDACTED\n'), `Expected Copy MD to begin with > REDACTED, got:\n${md}`);
  assert.ok(md.includes('## Plan diff: #1'));
});

// 3. Medium #15: escMd escapes backslash BEFORE pipe and strips C0/C1 control chars
runTest('escMd escapes backslash before pipe and strips C0/C1 controls', () => {
  const { ctl } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: false, summary: {}, nodes: [makePlanNode()],
  });
  assert.equal(ctl.escMd('a\\|b'), 'a\\\\\\|b');
  assert.equal(ctl.escMd('x|y\\z'), 'x\\|y\\\\z');
  assert.equal(ctl.escMd('hi\x00\x1b[31m\x7f\x85\x9fworld'), 'hi [31m world');
});

// 4. Low #2: layoutTree handles cyclic parent_id without infinite loop
runTest('layoutTree cycle guard terminates on self-loop and 2-node/3-node cycles', () => {
  const { ctl } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: false, summary: {}, nodes: [makePlanNode()],
  });
  const selfLoop = [makePlanNode({ id: 1, parent_id: 1 })];
  assert.equal(ctl.layoutTree(selfLoop, new Set()).items.size, 1);

  const cycle2 = [
    makePlanNode({ id: 10, parent_id: 20 }),
    makePlanNode({ id: 20, parent_id: 10 }),
  ];
  assert.equal(ctl.layoutTree(cycle2, new Set()).items.size, 2);

  const rootedCycle = [
    makePlanNode({ id: 0, parent_id: 2 }),
    makePlanNode({ id: 1, parent_id: 0 }),
    makePlanNode({ id: 2, parent_id: 1 }),
  ];
  assert.equal(ctl.layoutTree(rootedCycle, new Set()).items.size, 3);
});

// 5. Low #2: collapse hitbox scales for large +1000 subtree badges (inspects real pane.tgs!)
runTest('layoutTree hiddenCount and actual Pane.tgs collapse hitbox handle >1000 descendants', () => {
  const nodes = [makePlanNode({ id: 0, parent_id: null })];
  for (let i = 1; i <= 1050; i++) {
    nodes.push(makePlanNode({ id: i, parent_id: 0, depth: 1 }));
  }
  const { ctl } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: false, summary: { node_count: nodes.length }, nodes,
  });
  ctl.panes.a.col.add(0);
  ctl.panes.a.relayout();
  ctl.panes.a.draw();
  assert.equal(ctl.panes.a.lay.hiddenCount.get(0), 1050);
  assert.equal(ctl.panes.a.lay.items.size, 1);
  const tg = ctl.panes.a.tgs.find((g) => g.id === 0);
  assert.ok(tg, 'Expected real collapse toggle hitbox in ctl.panes.a.tgs for node 0');
  assert.ok(tg.w >= 55, `Expected widened hitbox >= 55px for +1050 badge in pane.tgs, got ${tg.w}`);
});

// 6. Security & canvas ID uniqueness check
runTest('assets/viewer.html contains zero forbidden tokens and unique canvas IDs', () => {
  for (const tok of ['http://', 'https://', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', '"##']) {
    assert.ok(!html.includes(tok), `Forbidden token ${tok} found in viewer.html`);
  }
  const canvasIds = Array.from(html.matchAll(/<canvas\b[^>]*\bid="([^"]+)"/g), (m) => m[1]);
  assert.ok(canvasIds.length >= 6, 'Expected at least 6 canvas elements');
  assert.equal(new Set(canvasIds).size, canvasIds.length, `Duplicate canvas IDs: ${canvasIds.join(', ')}`);
});

// 7. P2 #10: CSS [hidden] rule & single-plan/table view toggling
runTest('CSS [hidden] enforces display:none!important and single-plan/table modes toggle hidden', () => {
  const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/);
  assert.ok(styleMatch, 'Expected <style> inside assets/viewer.html');
  assert.ok(/\[hidden\]\s*\{\s*display\s*:\s*none\s*!important\s*;?\s*\}/.test(styleMatch[1]),
    'Expected [hidden]{display:none!important} rule in viewer.html CSS');

  const estPlan = {
    schema_version: '1.0',
    kind: 'plan',
    is_analyzed: false,
    redacted: false,
    summary: { execution_ms: 0, planning_ms: 0.4, node_count: 1, max_depth: 0, root_total_cost: 123.45, buffers: {} },
    top_bottlenecks: [{ node_id: 0, node_type: 'Seq Scan', target: 'orders', exclusive_ms: 0, time_pct: 0, exclusive_buffers: 0 }],
    advices: [],
    nodes: [makePlanNode()],
  };
  const { ctl, byId } = mountSandbox(estPlan);
  assert.equal(byId.get('ta').hidden, true, 'Single-plan pane tag must have hidden=true');
  assert.equal(byId.get('pb').hidden, true, 'Single-plan must hide pane B');
  assert.equal(byId.get('zhud').hidden, false, 'Graph view must show zoom HUD');
  ctl.setView('table');
  assert.equal(byId.get('vc').hidden, true, 'Table view must hide canvas viewport');
  assert.equal(byId.get('zhud').hidden, true, 'Table view must hide zoom HUD');
  assert.equal(byId.get('va').hidden, false, 'Table view must show alternate view');
  ctl.setView('graph');
  assert.equal(byId.get('vc').hidden, false, 'Graph view must restore canvas viewport');
  assert.equal(byId.get('zhud').hidden, false, 'Graph view must restore zoom HUD');
  assert.equal(byId.get('va').hidden, true, 'Graph view must hide alternate view');
});

// 8. P2 #11: Estimate-only makeMd() formats bottlenecks with cost and plan rows instead of 0.00 ms (0.0%)
runTest('Estimate-only makeMd() formats bottlenecks with cost and plan rows, not 0.00 ms (0.0%)', () => {
  const estPlan = {
    schema_version: '1.0',
    kind: 'plan',
    is_analyzed: false,
    redacted: false,
    summary: { execution_ms: 0, planning_ms: 0.4, node_count: 1, max_depth: 0, root_total_cost: 123.45, buffers: {} },
    top_bottlenecks: [{ node_id: 0, node_type: 'Seq Scan', target: 'orders', exclusive_ms: 0, time_pct: 0, exclusive_buffers: 0 }],
    advices: [],
    nodes: [makePlanNode({ id: 0, cost: { startup: 0.0, total: 123.45 }, rows: { planned: 500, actual_per_loop: 0, loops: 0, actual_total: 0 } })],
  };
  const { ctl } = mountSandbox(estPlan);
  const md = ctl.makeMd();
  assert.ok(md.includes('> ESTIMATE ONLY'));
  assert.ok(md.includes('| Execution ms | n/a |'));
  assert.ok(md.includes('cost 123.45'));
  assert.ok(md.includes('500 plan rows'));
  assert.ok(!md.includes('0.00 ms'));
  assert.ok(!md.includes('(0.0%)'));

  const analyzedPlan = {
    schema_version: '1.0',
    kind: 'plan',
    is_analyzed: true,
    redacted: false,
    summary: { execution_ms: 42.5, planning_ms: 0.4, node_count: 1, max_depth: 0, root_total_cost: 123.45, buffers: {} },
    top_bottlenecks: [{ node_id: 0, node_type: 'Seq Scan', target: 'orders', exclusive_ms: 42.5, time_pct: 100.0, exclusive_buffers: 10 }],
    advices: [],
    nodes: [makePlanNode({ id: 0, time: { exclusive_ms: 42.5, inclusive_ms: 42.5, time_pct: 100.0, inclusive_time_pct: 100.0 }, rows: { planned: 500, actual_per_loop: 500, loops: 1, actual_total: 500 } })],
  };
  const { ctl: ctl2 } = mountSandbox(analyzedPlan);
  assert.ok(ctl2.makeMd().includes('42.50 ms (100.0%)'));
});

// 9 & 10. Partition bundling & hot-path propagation onto bundles and ancestors
runTest('Partition bundling collapses >=6 Member scans with 24-bar sparkline and propagates hot-path', () => {
  const nodes = [
    makePlanNode({ id: 0, parent_id: null, parent_rel: 'Root', depth: 0, node_type: 'Aggregate', relation: null, time: { exclusive_ms: 2, inclusive_ms: 100, time_pct: 2, inclusive_time_pct: 100 }, rows: { planned: 1, actual_total: 1, actual_per_loop: 1, loops: 1 } }),
    makePlanNode({ id: 1, parent_id: 0, parent_rel: 'Outer', depth: 1, node_type: 'Append', relation: null, details: { subplans_removed: 3 }, time: { exclusive_ms: 1, inclusive_ms: 98, time_pct: 1, inclusive_time_pct: 98 }, rows: { planned: 12000, actual_total: 12000, actual_per_loop: 12000, loops: 1 } }),
  ];
  for (let i = 0; i < 12; i++) {
    const ms = i === 11 ? 30 : 6;
    nodes.push(makePlanNode({
      id: 2 + i,
      parent_id: 1,
      parent_rel: 'Member',
      depth: 2,
      node_type: 'Seq Scan',
      relation: `events_2025_${String(i + 1).padStart(2, '0')}`,
      alias: `events_2025_${String(i + 1).padStart(2, '0')}`,
      time: { exclusive_ms: ms, inclusive_ms: ms, time_pct: ms, inclusive_time_pct: ms },
      rows: { planned: 1000, actual_total: 1000, actual_per_loop: 1000, loops: 1 },
    }));
  }
  const { ctl, byId } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: true, has_buffers: false,
    summary: { execution_ms: 100, planning_ms: 1, node_count: nodes.length, root_total_cost: 500 },
    advices: [], nodes,
  });
  const lay = ctl.panes.a.lay;
  assert.equal(lay.bundles.size, 1, 'Expected 1 partition bundle');
  const b = lay.bundles.get('B:1');
  assert.ok(b, 'Expected bundle id B:1');
  assert.equal(b.count, 12);
  assert.equal(b.prefix, 'events_2025_*');
  assert.equal(b.pruned, 3);
  assert.equal(b.spark.length, 24, 'Expected 24-bar hairline sparkline');
  assert.equal(b.pk.id, 13, 'Expected peak partition #13');
  assert.equal(b.hot, true, 'Partition bundle must be marked hot');
  assert.equal(lay.items.get('B:1').hot, true, 'Bundle canvas item must be hot');
  assert.equal(lay.items.get(1).hot, true, 'Parent Append must be hot via bundle propagation');
  assert.equal(lay.items.get(0).hot, true, 'Root Aggregate must be hot via bundle propagation');
  assert.ok(ctl.panes.a.hotSet.has(1) && ctl.panes.a.hotSet.has(0), 'hotSet must include Append and Root');

  ctl.selectNode('B:1');
  assert.ok(byId.get('sheet').textContent.includes('12 Partitions'), 'Bundle sheet must display partition count');
  ctl.toggleBundles();
  assert.equal(ctl.panes.a.lay.bundles.size, 0, 'Toggling bundles off must expand all members');
  assert.equal(ctl.panes.a.lay.items.size, 14, 'Expanded layout must render all 14 nodes');
});

// 11. CTE linking between CTE Scan and InitPlan definition
runTest('CTE linking resolves CTE Scan to InitPlan definition and renders jump button', () => {
  const nodes = [
    makePlanNode({ id: 0, parent_id: null, parent_rel: 'Root', node_type: 'Hash Join', relation: null, time: { exclusive_ms: 5, inclusive_ms: 50, time_pct: 10, inclusive_time_pct: 100 }, rows: { planned: 10, actual_total: 10, loops: 1 } }),
    makePlanNode({ id: 1, parent_id: 0, parent_rel: 'InitPlan', subplan_name: 'CTE recent_orders', node_type: 'Seq Scan', relation: 'orders', time: { exclusive_ms: 35, inclusive_ms: 35, time_pct: 70, inclusive_time_pct: 70 }, rows: { planned: 100, actual_total: 100, loops: 1 } }),
    makePlanNode({ id: 2, parent_id: 0, parent_rel: 'Outer', node_type: 'CTE Scan', relation: null, cte_name: 'recent_orders', time: { exclusive_ms: 10, inclusive_ms: 10, time_pct: 20, inclusive_time_pct: 20 }, rows: { planned: 100, actual_total: 100, loops: 1 } }),
  ];
  const { ctl, byId } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: true,
    summary: { execution_ms: 50, node_count: 3, root_total_cost: 200 },
    advices: [], nodes,
  });
  assert.equal(ctl.cte.a.s2d.get(2), 1, 'CTE Scan #2 must map to InitPlan #1');
  assert.deepEqual(Array.from(ctl.cte.a.refs.get(1)), [2], 'InitPlan #1 must track consumer CTE Scan #2');
  ctl.selectNode(2);
  assert.ok(byId.get('sheet').textContent.includes('CTE def: recent_orders (#1)'), 'Specimen Sheet must render CTE jump button');
});

// 12. Diff matching & Pane B improved node emerald restraint (never crimson)
runTest('Diff mode matches peers and styles improved Pane B node emerald, never crimson', () => {
  const diffData = {
    schema_version: '1.0',
    kind: 'diff',
    diff_mode: 'analyzed',
    verdict: 'improved',
    redacted: false,
    a: { ref: 'before', summary: { execution_ms: 500, root_total_cost: 900 } },
    b: { ref: 'after', summary: { execution_ms: 10, root_total_cost: 25 } },
    diff_summary: { execution_ms: { a: 500, b: 10, delta: -490, delta_pct: -98 } },
    shape_changes: [],
    advice_added: [],
    advice_resolved: [{ severity: 'critical', code: 'SEQ_SCAN_HIGH_DISCARD', node_id: 0 }],
    node_diffs: [{
      match_kind: 'operator_changed',
      node_a_id: 0,
      node_b_id: 0,
      status: 'improved',
      reason: 'Seq Scan -> Index Scan',
      delta_exclusive_ms: -490,
      delta_inclusive_ms: -490,
      delta_exclusive_buffers: -5000,
      delta_temp_written: 0,
      delta_rows: 0,
    }],
    plan_a_nodes: [makePlanNode({ id: 0, time: { exclusive_ms: 500, inclusive_ms: 500, time_pct: 100, inclusive_time_pct: 100 }, rows: { planned: 10, actual_total: 10, loops: 1 } })],
    plan_b_nodes: [makePlanNode({ id: 0, node_type: 'Index Scan', time: { exclusive_ms: 10, inclusive_ms: 10, time_pct: 100, inclusive_time_pct: 100 }, rows: { planned: 10, actual_total: 10, loops: 1 } })],
  };
  const { ctl } = mountSandbox(diffData);
  assert.equal(ctl.diffMaps.a.get(0).node_b_id, 0);
  assert.equal(ctl.diffMaps.b.get(0).node_a_id, 0);
  const bItem = ctl.panes.b.lay.items.get(0);
  const [fill, stroke] = ctl.panes.b.styleOf(bItem);
  assert.equal(stroke, '#59d8ab', 'Improved node in Pane B must stroke emerald (#59d8ab), not crimson');
  assert.equal(fill, '#132a20', 'Improved node in Pane B must fill emerald tint (#132a20), not crimson');
});

// 13. Strict weight budget guardrail
runTest('assets/viewer.html stays within strict <= 78,000 B target and <= 98,304 B hard limit', () => {
  const bytes = Buffer.byteLength(html, 'utf8');
  assert.ok(bytes <= 78000, `Expected viewer.html <= 78000 B, got ${bytes} B`);
  assert.ok(bytes <= 98304, `Expected viewer.html <= 98304 B, got ${bytes} B`);
});

// 14. Blocker #1: Multi-loop rows_removed_by_* per-loop contract (fixture 05 + 1000-loop case + 0-loop guard)
runTest('Blocker #1: multi-loop rows_removed_by_* multiplies by loops (fixture 05 & 1000 loops)', () => {
  const fx05Node5 = makePlanNode({
    id: 5,
    node_type: 'Seq Scan',
    relation: 'orders',
    rows: { planned: 1000, actual_per_loop: 100, loops: 3, actual_total: 300, skew_factor: 10, skew_dir: 'over' },
    time: { exclusive_ms: 6, inclusive_ms: 10, time_pct: 2.4, inclusive_time_pct: 4 },
    details: { filter: '(total > 100::numeric)', rows_removed_by_filter: 500 },
  });
  const loop1000Node = makePlanNode({
    id: 6,
    parent_id: 5,
    node_type: 'Index Scan',
    relation: 'items',
    rows: { planned: 10, actual_per_loop: 1, loops: 1000, actual_total: 1000 },
    time: { exclusive_ms: 12, inclusive_ms: 12, time_pct: 4.8, inclusive_time_pct: 4.8 },
    details: { filter: '(active)', rows_removed_by_filter: 50 },
  });
  const zeroLoopNode = makePlanNode({
    id: 7,
    parent_id: 5,
    node_type: 'Seq Scan',
    relation: 'never_run',
    rows: { planned: 100, actual_per_loop: 0, loops: 0, actual_total: 0 },
    details: { rows_removed_by_filter: 5000 },
  });
  const { ctl, byId } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: true,
    summary: { execution_ms: 250, node_count: 3, root_total_cost: 300 },
    advices: [], nodes: [fx05Node5, loop1000Node, zeroLoopNode],
  });
  assert.equal(ctl.remR(fx05Node5), 1500);
  assert.ok(Math.abs(ctl.discP(fx05Node5) - (1500 / 1800) * 100) < 1e-6);
  assert.ok(ctl.panes.a.stamps(fx05Node5).some(([t]) => t === 'DISCARD'), 'Fixture 05 node #5 must get DISCARD stamp');
  ctl.selectNode(5);
  assert.ok(byId.get('sheet').textContent.includes('1.5k'), 'Sheet must display total 1.5k removed rows for node #5');
  assert.ok(byId.get('sheet').textContent.includes('83.3%'), 'Sheet must display 83.3% discard ratio for node #5');

  assert.equal(ctl.remR(loop1000Node), 50000);
  assert.ok(Math.abs(ctl.discP(loop1000Node) - (50000 / 51000) * 100) < 1e-6);
  assert.ok(ctl.panes.a.stamps(loop1000Node).some(([t]) => t === 'DISCARD'), '1000-loop node must get DISCARD stamp');
  const [, stroke6] = ctl.panes.a.styleOf(ctl.panes.a.lay.items.get(6));
  assert.equal(stroke6, '#e12631', '1000-loop 98% discard node must get clot crimson border');
  ctl.selectNode(6);
  assert.ok(byId.get('sheet').textContent.includes('50k'), 'Sheet must display 50k total removed');
  assert.ok(byId.get('sheet').textContent.includes('98.0%'), 'Sheet must display 98.0% discard ratio');

  assert.equal(ctl.remR(zeroLoopNode), 0, '0-loop node must have 0 removed rows');
  assert.equal(ctl.discP(zeroLoopNode), 0, '0-loop node must have 0% discard');
});

// 15. Blocker #2: Partition bundling in Diff mode: emerald improved Pane B bundle, p.st metric, Back button
runTest('Blocker #2: Diff Pane B improved partition bundle styles emerald, avoids qA, and keeps Back button', () => {
  const mkParts = (msEach, type) => {
    const arr = [
      makePlanNode({ id: 0, parent_id: null, parent_rel: 'Root', node_type: 'Append', relation: null, time: { exclusive_ms: 1, inclusive_ms: msEach * 8 + 1, time_pct: 1, inclusive_time_pct: 100 }, rows: { planned: 800, actual_total: 800, loops: 1 } }),
    ];
    for (let i = 0; i < 8; i++) {
      arr.push(makePlanNode({
        id: i + 1, parent_id: 0, parent_rel: 'Member', depth: 1, node_type: type,
        relation: `logs_p${i}`, alias: `logs_p${i}`,
        time: { exclusive_ms: msEach, inclusive_ms: msEach, time_pct: 12.3, inclusive_time_pct: 12.3 },
        rows: { planned: 100, actual_total: 100, loops: 1 },
      }));
    }
    return arr;
  };
  const planA = mkParts(50, 'Seq Scan');
  const planB = mkParts(5, 'Index Scan');
  const nodeDiffs = [{ match_kind: 'exact', node_a_id: 0, node_b_id: 0, status: 'unchanged', delta_exclusive_ms: 0, delta_exclusive_buffers: 0, delta_rows: 0 }];
  for (let i = 1; i <= 8; i++) {
    nodeDiffs.push({ match_kind: 'operator_changed', node_a_id: i, node_b_id: i, status: 'improved', reason: 'Seq Scan -> Index Scan', delta_exclusive_ms: -45, delta_exclusive_buffers: -100, delta_rows: 0 });
  }
  const { ctl, byId } = mountSandbox({
    schema_version: '1.0', kind: 'diff', diff_mode: 'analyzed', verdict: 'improved', redacted: false,
    a: { ref: 'A', summary: { execution_ms: 401, root_total_cost: 800 } },
    b: { ref: 'B', summary: { execution_ms: 41, root_total_cost: 80 } },
    diff_summary: { execution_ms: { a: 401, b: 41, delta: -360, delta_pct: -89.8 } },
    shape_changes: [], advice_added: [], advice_resolved: [],
    node_diffs: nodeDiffs, plan_a_nodes: planA, plan_b_nodes: planB,
  });
  const bBundle = ctl.panes.b.lay.items.get('B:0');
  assert.ok(bBundle && bBundle.bundle, 'Expected partition bundle B:0 in Pane B');
  const [fillB, strokeB] = ctl.panes.b.styleOf(bBundle);
  assert.equal(strokeB, '#59d8ab', 'Improved Pane B bundle must stroke emerald (#59d8ab), not crimson');
  assert.equal(fillB, '#132a20', 'Improved Pane B bundle must fill emerald tint (#132a20)');

  ctl.selectNode('B:0', 'b');
  const memRows = findAll(byId.get('sheet'), (el) => el.classList.contains('pr'));
  assert.equal(memRows.length, 8);
  assert.ok(!memRows.some((r) => findAll(r, (c) => c.classList.contains('clot')).length > 0), 'Improved Pane B members must not be styled crimson');
  memRows[0].click();
  assert.ok(byId.get('sheet').textContent.includes('Back to partition bundle'), 'Clicking Diff bundled member must render Back to partition bundle button');
  const backBtn = findAll(byId.get('sheet'), (el) => el.tagName === 'BUTTON' && el.textContent.includes('Back to partition bundle'))[0];
  backBtn.click();
  assert.equal(ctl.state.sel.id, 'B:0');
  assert.equal(ctl.state.sel.side, 'b');
});

// 16. Blocker #3: Estimate Diff Delta table Δ Cost sorting actually reorders rows asc & desc
runTest('Blocker #3: Estimate Diff Delta table Δ Cost sorting reorders rows desc and asc', () => {
  const diffEst = {
    schema_version: '1.0', kind: 'diff', diff_mode: 'estimate', verdict: 'regressed',
    a: { ref: 'A', summary: { root_total_cost: 100 } },
    b: { ref: 'B', summary: { root_total_cost: 600 } },
    diff_summary: { root_total_cost: { a: 100, b: 600, delta: 500, delta_pct: 500 } },
    shape_changes: [], advice_added: [], advice_resolved: [],
    node_diffs: [
      { match_kind: 'exact', node_a_id: 0, node_b_id: 0, label_a: 'Small', label_b: 'Small', status: 'unchanged', delta_exclusive_ms: 0, delta_exclusive_buffers: 0, delta_rows: 0 },
      { match_kind: 'exact', node_a_id: 1, node_b_id: 1, label_a: 'Huge', label_b: 'Huge', status: 'regressed', delta_exclusive_ms: 0, delta_exclusive_buffers: 0, delta_rows: 0 },
      { match_kind: 'exact', node_a_id: 2, node_b_id: 2, label_a: 'Mid', label_b: 'Mid', status: 'improved', delta_exclusive_ms: 0, delta_exclusive_buffers: 0, delta_rows: 0 },
    ],
    plan_a_nodes: [
      makePlanNode({ id: 0, cost: { startup: 0, total: 10 } }),
      makePlanNode({ id: 1, parent_id: 0, cost: { startup: 0, total: 50 } }),
      makePlanNode({ id: 2, parent_id: 0, cost: { startup: 0, total: 200 } }),
    ],
    plan_b_nodes: [
      makePlanNode({ id: 0, cost: { startup: 0, total: 15 } }),
      makePlanNode({ id: 1, parent_id: 0, cost: { startup: 0, total: 550 } }),
      makePlanNode({ id: 2, parent_id: 0, cost: { startup: 0, total: 50 } }),
    ],
  };
  const { ctl, byId } = mountSandbox(diffEst);
  ctl.setView('delta');
  const readOrder = () => findAll(byId.get('va'), (el) => el.tagName === 'TR' && el.parentNode?.tagName === 'TBODY').map((tr) => tr.children[3].textContent);
  assert.deepEqual(readOrder(), ['B#1 Huge', 'B#2 Mid', 'B#0 Small'], 'Initial descending Δ Cost sort must put |+500|, |-150|, |+5|');
  const costTh = findAll(byId.get('va'), (el) => el.tagName === 'TH' && el.textContent.includes('Δ Cost'))[0];
  costTh.click();
  assert.deepEqual(readOrder(), ['B#0 Small', 'B#2 Mid', 'B#1 Huge'], 'Clicking Δ Cost must toggle ascending order');
});

// 17. Blocker #4: Estimate-only and 0-loop Gather are NEVER marked STARVED
runTest('Blocker #4: Estimate-only and 0-loop Gather nodes are never marked STARVED', () => {
  const gatherEst = makePlanNode({
    id: 0, node_type: 'Gather', relation: null,
    rows: { planned: 1000, actual_per_loop: 0, loops: 0, actual_total: 0 },
    parallel: { workers_planned: 2, workers_launched: 0, effective_participants: 1, workers: [] },
  });
  const childEst = makePlanNode({ id: 1, parent_id: 0, node_type: 'Parallel Seq Scan' });
  const { ctl: ctlEst } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: false,
    summary: { root_total_cost: 200, node_count: 2 }, advices: [], nodes: [gatherEst, childEst],
  });
  assert.equal(ctlEst.stv(gatherEst), false);
  assert.ok(!ctlEst.panes.a.stamps(gatherEst).some(([t]) => t === 'STARVED'));
  assert.equal(ctlEst.panes.a.styleOf(ctlEst.panes.a.lay.items.get(0))[3], 0, 'Estimate Gather must not get warm rail');

  const gatherZero = makePlanNode({
    id: 0, node_type: 'Gather', relation: null,
    rows: { planned: 1000, actual_per_loop: 0, loops: 0, actual_total: 0 },
    parallel: { workers_planned: 2, workers_launched: 0, effective_participants: 1, workers: [] },
  });
  const gatherRealStarved = makePlanNode({
    id: 1, parent_id: 0, node_type: 'Gather Merge', relation: null,
    rows: { planned: 1000, actual_per_loop: 100, loops: 1, actual_total: 100 },
    parallel: { workers_planned: 4, workers_launched: 1, effective_participants: 2, workers: [] },
  });
  const { ctl: ctlAn, byId } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: true,
    summary: { execution_ms: 100, root_total_cost: 200, node_count: 2 }, advices: [], nodes: [gatherZero, gatherRealStarved],
  });
  assert.equal(ctlAn.stv(gatherZero), false);
  assert.ok(!ctlAn.panes.a.stamps(gatherZero).some(([t]) => t === 'STARVED'));
  ctlAn.selectNode(0);
  assert.ok(!byId.get('sheet').textContent.includes('STARVED'), '0-loop Gather sheet must not say STARVED');
  assert.equal(ctlAn.stv(gatherRealStarved), true);
  assert.ok(ctlAn.panes.a.stamps(gatherRealStarved).some(([t]) => t === 'STARVED'));
  ctlAn.selectNode(1);
  assert.ok(byId.get('sheet').textContent.includes('(STARVED)'), 'Analyzed loops>0 starved Gather must show (STARVED)');
});

// 18. Blocker #5: Delta diverging chart (cv-delta) has zero horizontal text overlap & measures truncation in label font
runTest('Blocker #5: cv-delta diverging chart has zero overlap at 500/900/1440px and uses 11px label font for clipT', () => {
  for (const W of [500, 900, 1440]) {
    const log = { texts: [], rects: [], measures: [], images: [] };
    const diffData = {
      schema_version: '1.0', kind: 'diff', diff_mode: 'analyzed', verdict: 'mixed',
      a: { ref: 'A', summary: { execution_ms: 600 } },
      b: { ref: 'B', summary: { execution_ms: 400 } },
      diff_summary: { execution_ms: { a: 600, b: 400, delta: -200, delta_pct: -33.3 } },
      shape_changes: [], advice_added: [], advice_resolved: [],
      node_diffs: [
        { match_kind: 'operator_changed', node_a_id: 0, node_b_id: 0, label_a: 'Seq Scan on very_long_table_name_orders', label_b: 'Index Scan on very_long_table_name_orders', status: 'improved', delta_exclusive_ms: -490.5, delta_exclusive_buffers: 0, delta_rows: 0 },
        { match_kind: 'exact', node_a_id: 1, node_b_id: 1, label_a: 'Hash Join on lineitems', label_b: 'Hash Join on lineitems', status: 'regressed', delta_exclusive_ms: 290.2, delta_exclusive_buffers: 0, delta_rows: 0 },
      ],
      plan_a_nodes: [makePlanNode({ id: 0, time: { exclusive_ms: 500, inclusive_ms: 600 } }), makePlanNode({ id: 1, parent_id: 0, time: { exclusive_ms: 100, inclusive_ms: 100 } })],
      plan_b_nodes: [makePlanNode({ id: 0, time: { exclusive_ms: 9.5, inclusive_ms: 400 } }), makePlanNode({ id: 1, parent_id: 0, time: { exclusive_ms: 390.2, inclusive_ms: 390.2 } })],
    };
    const { ctl } = mountSandbox(diffData, {
      onCreateElement(el) {
        if (el.tagName === 'DIV') el._rect = { left: 0, top: 0, width: W, height: 100 };
        if (el.tagName === 'CANVAS') el._ctxLog = log;
      },
    });
    ctl.setView('delta');
    const rowY = 26 + 9;
    const rowTexts = log.texts.filter((t) => t.y === rowY);
    assert.equal(rowTexts.length, 2, `Width ${W}: expected operator label + value label on improved row`);
    const [lbl, val] = rowTexts;
    assert.ok(lbl.font.startsWith('500 11px'), `Width ${W}: expected 500 11px label font, got ${lbl.font}`);
    const lblMeasure = log.measures.find((m) => m.s.startsWith('Index Scan on'));
    assert.ok(lblMeasure && lblMeasure.font.startsWith('500 11px'), `Width ${W}: clipT must measure in 500 11px font, got ${lblMeasure?.font}`);
    const lblRight = lbl.x + lbl.s.length * 11 * 0.62;
    const valLeft = val.x - val.s.length * 10 * 0.62;
    assert.ok(lblRight < valLeft, `Width ${W}: operator label right (${lblRight.toFixed(1)}) must not overlap left value label (${valLeft.toFixed(1)})`);
    const regTexts = log.texts.filter((t) => t.y === 26 + 24 + 9);
    const regVal = regTexts[1];
    const regRight = regVal.x + regVal.s.length * 10 * 0.62;
    assert.ok(regRight <= W, `Width ${W}: right regressed value label (${regRight.toFixed(1)}) must fit inside ${W}`);
  }
});

// 19. P2 #1: Command Palette preserves DOM on hover, scrolls on ArrowDown, searches all predicates & diff advice
runTest('P2 #1: Command Palette updates .on in-place on hover, scrolls on ArrowDown, searches all predicates & diff advice', () => {
  const diffData = {
    schema_version: '1.0', kind: 'diff', diff_mode: 'analyzed', verdict: 'regressed',
    a: { ref: 'A', summary: { execution_ms: 10 } }, b: { ref: 'B', summary: { execution_ms: 20 } },
    diff_summary: { execution_ms: { a: 10, b: 20, delta: 10 } },
    shape_changes: [],
    advice_added: [{ severity: 'critical', code: 'TEMP_DISK_SPILL', node_id: 0 }],
    advice_resolved: [{ severity: 'warn', code: 'SEQ_SCAN_LARGE', node_id: 0 }],
    node_diffs: [{ match_kind: 'exact', node_a_id: 0, node_b_id: 0, status: 'regressed', delta_exclusive_ms: 10 }],
    plan_a_nodes: [makePlanNode({ id: 0, details: { filter: 'a = 1', join_filter: 'special_join_pred', sort_key: ['created_at'] } })],
    plan_b_nodes: [makePlanNode({ id: 0, details: { merge_cond: 'merge_magic_col', group_key: ['tenant_grp'] } })],
  };
  const { ctl, byId } = mountSandbox(diffData);
  ctl.openModal('cmd');
  const ov = byId.get('ov');
  const inp = findAll(ov, (el) => el.tagName === 'INPUT')[0];
  const rowsBefore = findAll(ov, (el) => el.classList.contains('pal'));
  assert.ok(rowsBefore.length >= 4);
  rowsBefore[1].dispatchEvent({ type: 'mouseenter' });
  const rowsAfter = findAll(ov, (el) => el.classList.contains('pal'));
  assert.strictEqual(rowsAfter[1], rowsBefore[1], 'onmouseenter must NOT rebuild .pal DOM nodes');
  assert.equal(rowsAfter[1].classList.contains('on'), true);

  inp.dispatchEvent({ type: 'keydown', key: 'ArrowDown', preventDefault() {} });
  assert.equal(rowsAfter[2].classList.contains('on'), true);
  assert.ok(rowsAfter[2].scrolledIntoView >= 1, 'ArrowDown must call scrollIntoView');

  for (const q of ['special_join_pred', 'merge_magic_col', 'tenant_grp', 'temp_disk_spill', 'seq_scan_large']) {
    inp.value = q;
    inp.dispatchEvent({ type: 'input' });
    const hits = findAll(ov, (el) => el.classList.contains('pal'));
    assert.ok(hits.length >= 1, `Palette search must match ${q}`);
  }
});

// 20. P2 #2 & #3: Split Diff minimap CSS rule + Markdown dynamic backtick code spans
runTest('P2 #2 & #3: Split Diff minimap CSS scopes #ma away from .diff and makeMd uses dynamic code-span fences', () => {
  assert.ok(html.includes('#stage.so:not(.diff) #ma,#stage.so #mb{right:368px}'), 'CSS must scope #ma shift to :not(.diff)');
  const { ctl } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: true,
    summary: { execution_ms: 10, planning_ms: 1, node_count: 1, root_total_cost: 10 },
    top_bottlenecks: [{ node_id: 0, node_type: 'Seq Scan', target: 'tbl`a|b\\c', exclusive_ms: 10, time_pct: 100 }],
    advices: [{ severity: 'warn', code: 'CODE``X', node_id: 0, title: 'bad|pipe' }],
    nodes: [makePlanNode({ id: 0, time: { exclusive_ms: 10, inclusive_ms: 10, time_pct: 100 } })],
  });
  const md = ctl.makeMd();
  assert.ok(md.includes('``tbl`a|b\\c``'), `Expected safe double-backtick unescaped code span, got:\n${md}`);
  assert.ok(md.includes('```CODE``X```'), `Expected triple-backtick fence for double-backtick code, got:\n${md}`);
  assert.ok(md.includes('bad\\|pipe'), 'Outside code spans, pipe must still be escaped');
  assert.equal(ctl.mdCode('`edge`'), '`` `edge` ``', 'Backtick at start/end must be space-padded');
});

// 21. P2 #4 & #5: fbCopy cleanup/status + savePng diff compositing & empty-URL guard
runTest('P2 #4 & #5: fbCopy checks execCommand return and cleans up on throw; savePng composites diff & rejects data:,', () => {
  let shouldThrow = false;
  let execResult = false;
  const { ctl, byId, document, created } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: false, summary: {}, nodes: [makePlanNode()],
  }, {
    execCommand() {
      if (shouldThrow) throw new Error('blocked');
      return execResult;
    },
  });
  ctl.copyText('hello', 'Copied OK');
  assert.equal(byId.get('toast').textContent, 'Copy unavailable', 'execCommand=false must toast failure');
  assert.equal(document.body.children.length, 0, 'textarea must be removed');
  shouldThrow = true;
  ctl.copyText('hello', 'Copied OK');
  assert.equal(byId.get('toast').textContent, 'Copy unavailable');
  assert.equal(document.body.children.length, 0, 'textarea must not leak on throw');
  shouldThrow = false;
  execResult = true;
  ctl.copyText('hello', 'Copied OK');
  assert.equal(byId.get('toast').textContent, 'Copied OK');

  // savePng rejects data:,
  byId.get('cv-a')._dataUrl = 'data:,';
  const beforeClicks = created.filter((e) => e.tagName === 'A' && e.clicked > 0).length;
  ctl.savePng();
  assert.equal(byId.get('toast').textContent, 'PNG unavailable', 'data:, must be rejected');
  assert.equal(created.filter((e) => e.tagName === 'A' && e.clicked > 0).length, beforeClicks);

  // savePng in Diff mode composites BOTH panes even from Delta view
  const compLogs = [];
  const { ctl: dCtl, byId: dById } = mountSandbox({
    schema_version: '1.0', kind: 'diff', diff_mode: 'analyzed', verdict: 'neutral',
    a: { ref: 'A', summary: {} }, b: { ref: 'B', summary: {} },
    diff_summary: {}, shape_changes: [], advice_added: [], advice_resolved: [], node_diffs: [],
    plan_a_nodes: [makePlanNode({ id: 0 })], plan_b_nodes: [makePlanNode({ id: 0 })],
  }, {
    onCreateElement(el) {
      if (el.tagName === 'CANVAS') {
        const log = { texts: [], rects: [], measures: [], images: [] };
        el._ctxLog = log;
        compLogs.push({ el, log });
      }
    },
  });
  dCtl.setView('delta');
  dCtl.savePng();
  assert.equal(dById.get('toast').textContent, 'Saved PNG');
  const exportCanvas = compLogs.find((x) => x.log.images.length === 2);
  assert.ok(exportCanvas, 'Diff savePng must composite both pA.cv and pB.cv onto offscreen canvas');
  assert.strictEqual(exportCanvas.log.images[0].src, dById.get('cv-a'));
  assert.strictEqual(exportCanvas.log.images[1].src, dById.get('cv-b'));
});

// 22. P2 #6 & #7: Table .on sync + CSS padding-left indentation + stale S.fromB + jT uncollapse ancestors
runTest('P2 #6 & #7: Table syncs .on & uses padding-left indent; S.fromB clears and jT expands collapsed ancestors', () => {
  const nodes = [
    makePlanNode({ id: 0, parent_id: null, depth: 0, node_type: 'Hash Join' }),
    makePlanNode({ id: 1, parent_id: 0, depth: 1, node_type: 'Append' }),
    makePlanNode({ id: 2, parent_id: 1, depth: 2, node_type: 'Seq Scan', relation: 'leaf' }),
  ];
  const { ctl, byId } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: true,
    summary: { execution_ms: 10, node_count: 3, root_total_cost: 50 }, advices: [], nodes,
  });
  ctl.setView('table');
  ctl.selectNode(2);
  const rows = findAll(byId.get('va'), (el) => el.tagName === 'TR' && el.parentNode?.tagName === 'TBODY');
  assert.equal(rows.filter((r) => r.classList.contains('on')).length, 1, 'Selecting node in table must highlight row .on');
  // Sort by # (id)
  const idTh = findAll(byId.get('va'), (el) => el.tagName === 'TH' && el.textContent.startsWith('#'))[0];
  idTh.click();
  const opCells = findAll(byId.get('va'), (el) => el.tagName === 'TD' && el.classList.contains('op'));
  assert.ok(opCells.some((td) => td.style.cssText.includes('padding-left:38px')), 'Depth-2 operator cell must use explicit padding-left');

  // Collapsed ancestor uncollapse via jT
  ctl.setView('graph');
  ctl.panes.a.col.add(0);
  ctl.panes.a.relayout();
  assert.equal(ctl.panes.a.lay.items.has(2), false);
  ctl.jumpTo('a', 2);
  assert.equal(ctl.panes.a.col.has(0), false, 'jT must uncollapse ancestor 0');
  assert.equal(ctl.panes.a.lay.items.has(2), true, 'Target node 2 must become visible after jT');

  // Stale S.fromB cleared on non-member selection
  ctl.state.fromB = { side: 'a', id: 'B:99' };
  ctl.selectNode(2);
  assert.equal(ctl.state.fromB, null, 'Selecting non-member node must clear stale S.fromB');
});

// 23. P2 #8, #9, #10: Canvas event guards, modal/input/button keyboard guards, Clot Index glyph toggle
runTest('P2 #8, #9, #10: canvas hover/blur guards, keyboard modal/input/button guards, and Clot Index glyph toggle', () => {
  const { ctl, byId, window, document } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: true,
    summary: { execution_ms: 100, node_count: 1, root_total_cost: 50 },
    advices: [{ severity: 'critical', code: 'CORRELATED_SUBPLAN_LOOPS', node_id: 0, title: 'Subplan', detail: 'x' }],
    nodes: [makePlanNode({ id: 0, time: { exclusive_ms: 100, inclusive_ms: 100, time_pct: 100 }, rows: { planned: 1, actual_total: 1, loops: 1 } })],
  });
  // P2 #10: Clot Index collapse glyph toggles − <-> +
  const cih = findAll(byId.get('cidx'), (el) => el.classList.contains('cih'))[0];
  assert.ok(cih.textContent.includes('−'));
  cih.click();
  assert.ok(cih.textContent.includes('+'), 'Clot Index glyph must toggle to + when minimized');
  cih.click();
  assert.ok(cih.textContent.includes('−'), 'Clot Index glyph must toggle back to −');

  // P2 #8: mousemove over overlay does NOT hover canvas; mouseleave clears hover; blur clears drag
  const it0 = ctl.panes.a.lay.items.get(0);
  const cx = ctl.panes.a.k.x + (it0.x + 10) * ctl.panes.a.k.z;
  const cy = ctl.panes.a.k.y + (it0.y + 10) * ctl.panes.a.k.z;
  window.dispatchEvent({ type: 'mousemove', clientX: cx, clientY: cy, target: byId.get('sheet') });
  assert.equal(ctl.state.hov, null, 'mousemove on overlay must not trigger ghost canvas hover');
  window.dispatchEvent({ type: 'mousemove', clientX: cx, clientY: cy, target: byId.get('cv-a') });
  assert.equal(ctl.state.hov?.id, 0);
  byId.get('cv-a').dispatchEvent({ type: 'mouseleave' });
  assert.equal(ctl.state.hov, null, 'mouseleave on canvas must clear S.hov');
  ctl.panes.a.dg = { sx: 0, sy: 0, cx: 0, cy: 0, m: 1 };
  window.dispatchEvent({ type: 'blur' });
  assert.equal(ctl.panes.a.dg, null, 'window blur must clear drag state');

  // P2 #9: Modal blocks global shortcuts; input blocks Alt+ArrowLeft; focused button blocks Enter
  ctl.openModal('help');
  window.dispatchEvent({ type: 'keydown', key: '2', preventDefault() {} });
  assert.equal(ctl.state.view, 'graph', 'Global shortcut 2 must be blocked while modal is open');
  ctl.closeModal();

  ctl.selectNode(0);
  ctl.selectNode(0);
  const hIdxBefore = ctl.state.hIdx;
  document.activeElement = { tagName: 'INPUT' };
  let altPrevented = false;
  window.dispatchEvent({ type: 'keydown', key: 'ArrowLeft', altKey: true, preventDefault() { altPrevented = true; } });
  assert.equal(altPrevented, false, 'Alt+ArrowLeft inside INPUT must not be hijacked');
  assert.equal(ctl.state.hIdx, hIdxBefore);

  ctl.closeSheet();
  document.activeElement = { tagName: 'BUTTON' };
  window.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} });
  assert.equal(ctl.state.sel, null, 'Global Enter must not open node when a BUTTON is focused');
  document.activeElement = null;
});

// 24. P2 #11, #12, #13: Shape changes distinct jumps, Diff context advice, metric-consistent hero, neutral spill, zoom 0 & independent clamp, paired deep flame, CORRELATED_SUBPLAN_LOOPS
runTest('P2 #11, #12, #13: shape changes distinct jump, Diff ctx advice, metric hero, zoom clamp, deep/diff flame, SUBPLAN', () => {
  // Deep 10-level single plan + CORRELATED_SUBPLAN_LOOPS
  const deepNodes = [];
  for (let i = 0; i < 10; i++) {
    deepNodes.push(makePlanNode({
      id: i, parent_id: i === 0 ? null : i - 1, depth: i,
      time: { exclusive_ms: 1, inclusive_ms: 10 - i, time_pct: 10, inclusive_time_pct: (10 - i) * 10 },
      rows: { planned: 10, actual_total: 10, loops: 1 },
    }));
  }
  const { ctl: deepCtl, byId: deepById } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: true,
    summary: { execution_ms: 10, node_count: 10, root_total_cost: 100 },
    advices: [{ severity: 'warn', code: 'CORRELATED_SUBPLAN_LOOPS', node_id: 2, title: 'Subplan', detail: 'x' }],
    nodes: deepNodes,
  });
  assert.ok(deepById.get('cidx').textContent.includes('SUBPLAN'), 'CORRELATED_SUBPLAN_LOOPS must map to SUBPLAN badge');
  deepCtl.toggleFlame();
  const maxRenderedDepth = Math.max(...deepCtl.flameRects().map((r) => r.node.depth));
  assert.equal(maxRenderedDepth, 9, '10-deep plan must render all depths 0..9 in flame strip');

  // Diff mode tests
  const diffData = {
    schema_version: '1.0', kind: 'diff', diff_mode: 'analyzed', verdict: 'mixed',
    a: { ref: 'A', summary: { execution_ms: 100, root_total_cost: 100, buffers: { shared_hit: 500 } } },
    b: { ref: 'B', summary: { execution_ms: 80, root_total_cost: 80, buffers: { shared_hit: 300 } } },
    diff_summary: {
      execution_ms: { a: 100, b: 80, delta: -20, delta_pct: -20 },
      temp_written_blocks: { a: 10, b: 10, delta: 0, delta_pct: 0 },
    },
    shape_changes: ['orders: Seq Scan -> Index Scan', 'users: Seq Scan -> Index Only Scan'],
    advice_added: [{ severity: 'warn', code: 'HIGH_IO_WAIT', node_id: null, title: 'High IO' }],
    advice_resolved: [{ severity: 'critical', code: 'TEMP_DISK_SPILL', node_id: 0, title: 'Spill' }],
    node_diffs: [
      { match_kind: 'operator_changed', node_a_id: 0, node_b_id: 0, label_a: 'Seq Scan on orders', label_b: 'Index Scan on orders', status: 'improved', delta_exclusive_ms: -40, delta_exclusive_buffers: -200, delta_rows: 0 },
      { match_kind: 'operator_changed', node_a_id: 1, node_b_id: 1, label_a: 'Seq Scan on users', label_b: 'Index Only Scan on users', status: 'improved', delta_exclusive_ms: -10, delta_exclusive_buffers: -50, delta_rows: 0 },
    ],
    plan_a_nodes: [
      makePlanNode({ id: 0, relation: 'orders', time: { exclusive_ms: 60, inclusive_ms: 100 }, buffers_exclusive: { shared_hit: 300 }, buffers_inclusive: { shared_hit: 500 }, rows: { planned: 10, actual_total: 10, loops: 1 } }),
      makePlanNode({ id: 1, parent_id: 0, depth: 1, relation: 'users', time: { exclusive_ms: 40, inclusive_ms: 40 }, buffers_exclusive: { shared_hit: 200 }, buffers_inclusive: { shared_hit: 200 }, rows: { planned: 10, actual_total: 10, loops: 1 } }),
    ],
    plan_b_nodes: [
      makePlanNode({ id: 0, node_type: 'Index Scan', relation: 'orders', time: { exclusive_ms: 20, inclusive_ms: 80 }, buffers_exclusive: { shared_hit: 100 }, buffers_inclusive: { shared_hit: 250 }, rows: { planned: 10, actual_total: 10, loops: 1 } }),
      makePlanNode({ id: 1, parent_id: 0, depth: 1, node_type: 'Index Only Scan', relation: 'users', time: { exclusive_ms: 30, inclusive_ms: 30 }, buffers_exclusive: { shared_hit: 150 }, buffers_inclusive: { shared_hit: 150 }, rows: { planned: 10, actual_total: 10, loops: 1 } }),
    ],
  };
  const { ctl, byId } = mountSandbox(diffData);
  // Unchanged spill delta === 0 must be neutral, NOT okt
  const spillSpan = findAll(byId.get('tele'), (el) => el.textContent.includes('spill'))[0];
  assert.ok(spillSpan && !spillSpan.classList.contains('okt'), 'Unchanged spill delta=0 must not have okt class');

  // Distinct shape-change jumps
  const shapeRows = findAll(byId.get('cidx'), (el) => el.classList.contains('cir') && el.textContent.includes('->'));
  assert.equal(shapeRows.length, 2);
  shapeRows[0].click();
  assert.equal(ctl.state.sel.id, 0);
  shapeRows[1].click();
  assert.equal(ctl.state.sel.id, 1, 'Second shape change must jump to node #1, not node #0');

  // Diff context modal includes advice_added & advice_resolved
  ctl.openModal('ctx');
  assert.ok(byId.get('ov').textContent.includes('HIGH_IO_WAIT'), 'Diff context modal must show advice_added');
  assert.ok(byId.get('ov').textContent.includes('TEMP_DISK_SPILL'), 'Diff context modal must show advice_resolved');
  ctl.closeModal();

  // Metric-consistent hero in Diff mode
  byId.get('msel').value = 'bufs';
  byId.get('msel').onchange({ target: { value: 'bufs' } });
  const hBuf = ctl.panes.b.hero(diffData.plan_b_nodes[0]);
  assert.ok(hBuf.includes('buf'), `Expected buf delta in bufs metric mode, got ${hBuf}`);

  // Reset zoom sets BOTH panes to 1.0; clamped pB does not freeze pA zoom-out
  ctl.panes.a.k.z = 0.5;
  ctl.panes.b.k.z = 0.8;
  ctl.resetZoom();
  assert.ok(Math.abs(ctl.panes.a.k.z - 1) < 1e-6 && Math.abs(ctl.panes.b.k.z - 1) < 1e-6, 'resetZoom must set both panes to 1.0');
  ctl.panes.a.k.z = 0.6;
  ctl.panes.b.k.z = 0.1;
  ctl.panes.b.zoomAt(0.5, 400, 300, true);
  assert.ok(ctl.panes.a.k.z < 0.5, `Clamped pB must not freeze pA zoom-out, got pA.z=${ctl.panes.a.k.z}`);

  // Paired Diff flame strip renders both Plan A and Plan B
  ctl.toggleFlame();
  const sides = new Set(ctl.flameRects().map((r) => r.side));
  assert.ok(sides.has('a') && sides.has('b'), 'Diff flame strip must render both Plan A and Plan B');
});

// 25. Follow-up P2 #1: Diff Flame Strip 14-level lane clipping, click isolation, and KI contrast
runTest('Follow-up P2 #1: Diff Flame Strip clips 14-level lanes cleanly, isolates Lane B clicks, and uses C.q for KI fill', () => {
  const mkDeep = (depthCount) => {
    const arr = [];
    for (let i = 0; i < depthCount; i++) {
      arr.push(makePlanNode({
        id: i, parent_id: i === 0 ? null : i - 1, depth: i,
        time: { exclusive_ms: 5, inclusive_ms: (depthCount - i) * 5, time_pct: 100 / depthCount, inclusive_time_pct: ((depthCount - i) / depthCount) * 100 },
        rows: { planned: 10, actual_total: 10, loops: 1 },
      }));
    }
    return arr;
  };
  const flameLog = { texts: [], rects: [], strokes: [], measures: [], images: [], clipRects: [], clips: 0 };
  const nodeDiffs = Array.from({ length: 14 }, (_, i) => ({
    match_kind: 'exact', node_a_id: i, node_b_id: i,
    status: i === 0 ? 'improved' : 'unchanged',
    delta_exclusive_ms: i === 0 ? -20 : 0, delta_exclusive_buffers: 0, delta_rows: 0,
  }));
  const { ctl, byId } = mountSandbox({
    schema_version: '1.0', kind: 'diff', diff_mode: 'analyzed', verdict: 'improved',
    a: { ref: 'A', summary: { execution_ms: 70, root_total_cost: 100 } },
    b: { ref: 'B', summary: { execution_ms: 70, root_total_cost: 100 } },
    diff_summary: { execution_ms: { a: 70, b: 70, delta: 0, delta_pct: 0 } },
    shape_changes: [], advice_added: [], advice_resolved: [],
    node_diffs: nodeDiffs, plan_a_nodes: mkDeep(14), plan_b_nodes: mkDeep(14),
  }, {
    beforeMount(byId0) {
      byId0.get('c-flame')._ctxLog = flameLog;
      byId0.get('c-flame')._rect = { left: 0, top: 0, width: 800, height: 70 };
      byId0.get('flw')._rect = { left: 0, top: 0, width: 800, height: 92 };
    },
  });
  ctl.toggleFlame();
  const rects = ctl.flameRects();
  const aRects = rects.filter((r) => r.side === 'a');
  const bRects = rects.filter((r) => r.side === 'b');
  assert.equal(aRects.length, 14, 'Lane A must render all 14 levels');
  assert.equal(bRects.length, 14, 'Lane B must render all 14 levels');
  const aMaxY = Math.max(...aRects.map((r) => r.y + r.h));
  const bMinY = Math.min(...bRects.map((r) => r.y));
  const bMaxY = Math.max(...bRects.map((r) => r.y + r.h));
  assert.ok(aMaxY <= 34, `Lane A maxY (${aMaxY}) must stay <= 34`);
  assert.ok(bMinY >= 35, `Lane B minY (${bMinY}) must stay >= 35`);
  assert.ok(bMaxY <= 70, `Lane B maxY (${bMaxY}) must stay <= 70`);
  assert.equal(flameLog.clips, 2, 'Expected canvas clip() once per lane');

  // Clicking (50, 38) must select Lane B root {side:'b', id:0}, NOT Lane A!
  byId.get('c-flame').dispatchEvent({ type: 'click', clientX: 50, clientY: 38 });
  assert.equal(ctl.state.sel?.side, 'b', 'Click at (50, 38) must select Lane B');
  assert.equal(ctl.state.sel?.id, 0, 'Click at (50, 38) must select Lane B #0');

  // KI fill must use C.q (#132a20 in dark mode) with C.o (#59d8ab) stroke, NEVER solid C.o fill
  const kiFills = flameLog.rects.filter((r) => r.fillStyle === '#132a20');
  const badKiFills = flameLog.rects.filter((r) => r.fillStyle === '#59d8ab');
  const kiStrokes = flameLog.strokes.filter((r) => r.strokeStyle === '#59d8ab');
  assert.ok(kiFills.length >= 2, 'KI flame bars must fill with C.q (#132a20)');
  assert.equal(badKiFills.length, 0, 'KI flame bars must NOT fill with solid C.o (#59d8ab)');
  assert.ok(kiStrokes.length >= 2, 'KI flame bars must stroke with C.o (#59d8ab)');

  // Extreme 30-level Diff plan must also never exceed lane bounds
  const { ctl: ctl30 } = mountSandbox({
    schema_version: '1.0', kind: 'diff', diff_mode: 'analyzed', verdict: 'neutral',
    a: { ref: 'A', summary: { execution_ms: 150 } }, b: { ref: 'B', summary: { execution_ms: 150 } },
    diff_summary: {}, shape_changes: [], advice_added: [], advice_resolved: [], node_diffs: [],
    plan_a_nodes: mkDeep(30), plan_b_nodes: mkDeep(30),
  });
  ctl30.toggleFlame();
  const a30 = ctl30.flameRects().filter((r) => r.side === 'a');
  const b30 = ctl30.flameRects().filter((r) => r.side === 'b');
  assert.ok(Math.max(...a30.map((r) => r.y + r.h)) <= 34, '30-level Lane A must stay <= 34');
  assert.ok(Math.min(...b30.map((r) => r.y)) >= 35, '30-level Lane B must stay >= 35');
  assert.ok(Math.max(...b30.map((r) => r.y + r.h)) <= 70, '30-level Lane B must stay <= 70');
});

// 26. Follow-up P2 #2: savePng() from hidden Table/Delta preserves viewport dimensions & fallback fits 800x600
runTest('Follow-up P2 #2: Pane.resize preserves 1440x759 when hidden in Table view and fits 800x600 if never resized', () => {
  const { ctl, byId, window } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: true,
    summary: { execution_ms: 10, node_count: 2, root_total_cost: 50 }, advices: [],
    nodes: [
      makePlanNode({ id: 0, parent_id: null, node_type: 'Hash Join', time: { exclusive_ms: 4, inclusive_ms: 10 } }),
      makePlanNode({ id: 1, parent_id: 0, node_type: 'Seq Scan', time: { exclusive_ms: 6, inclusive_ms: 6 } }),
    ],
  }, {
    beforeMount(byId0) {
      byId0.get('pa')._rect = { left: 0, top: 0, width: 1440, height: 759 };
    },
  });
  window.devicePixelRatio = 2;
  ctl.panes.a.resize();
  ctl.panes.a.fit();
  assert.equal(ctl.panes.a.w, 1440);
  assert.equal(ctl.panes.a.h, 759);
  assert.equal(byId.get('cv-a').width, 2880);
  assert.equal(byId.get('cv-a').height, 1518);

  // Switch to Table view: #vc is hidden so #pa rect collapses to 0x0
  ctl.setView('table');
  byId.get('pa')._rect = { left: 0, top: 0, width: 0, height: 0 };
  ctl.savePng();
  assert.equal(ctl.panes.a.w, 1440, 'Hidden resize during savePng must preserve 1440 width');
  assert.equal(ctl.panes.a.h, 759, 'Hidden resize during savePng must preserve 759 height');
  assert.equal(byId.get('cv-a').width, 2880, 'Exported canvas width must remain 1440*dpr (2880)');
  assert.equal(byId.get('cv-a').height, 1518, 'Exported canvas height must remain 759*dpr (1518)');
  const b = ctl.panes.a.lay.bounds;
  const { x: kx, z } = ctl.panes.a.k;
  const renderedRight = kx + b.maxX * z;
  const renderedLeft = kx + b.minX * z;
  assert.ok(renderedLeft >= 0 && renderedRight <= ctl.panes.a.w,
    `Graph horizontal bounds [${renderedLeft}, ${renderedRight}] must fit inside [0, ${ctl.panes.a.w}]`);

  // Never-resized pane (0x0 from initial mount) falls back to 800x600 and fits cleanly
  const { ctl: ctlZero } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: false,
    summary: { node_count: 1, root_total_cost: 10 }, advices: [], nodes: [makePlanNode()],
  }, {
    beforeMount(byId0) {
      byId0.get('pa')._rect = { left: 0, top: 0, width: 0, height: 0 };
    },
  });
  assert.equal(ctlZero.panes.a.w, 800);
  assert.equal(ctlZero.panes.a.h, 600);
  const b0 = ctlZero.panes.a.lay.bounds;
  const right0 = ctlZero.panes.a.k.x + b0.maxX * ctlZero.panes.a.k.z;
  assert.ok(right0 <= 800, `Never-resized fallback must fit graph inside 800px, got right=${right0}`);
});

// 27. Follow-up P2 #3: Multi-filter discard per-row ratio & Total removed summary row
runTest('Follow-up P2 #3: Multi-filter discard computes per-row percentages, avoids false crimson, and adds Total removed', () => {
  const multiNode = makePlanNode({
    id: 0, node_type: 'Nested Loop', relation: 'orders',
    rows: { planned: 100, actual_per_loop: 10, loops: 10, actual_total: 100 },
    time: { exclusive_ms: 50, inclusive_ms: 50, time_pct: 100, inclusive_time_pct: 100 },
    details: { rows_removed_by_filter: 1, rows_removed_by_join_filter: 99 },
  });
  const singleNode = makePlanNode({
    id: 1, parent_id: 0, node_type: 'Seq Scan', relation: 'items',
    rows: { planned: 100, actual_per_loop: 100, loops: 3, actual_total: 300 },
    time: { exclusive_ms: 10, inclusive_ms: 10, time_pct: 20, inclusive_time_pct: 20 },
    details: { rows_removed_by_filter: 500 },
  });
  const { ctl, byId } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: true,
    summary: { execution_ms: 50, node_count: 2, root_total_cost: 100 }, advices: [],
    nodes: [multiNode, singleNode],
  });
  ctl.selectNode(0);
  const kvs = findAll(byId.get('sheet'), (el) => el.classList.contains('kv'));
  const pairs = [];
  for (const kvEl of kvs) {
    for (let i = 0; i + 1 < kvEl.children.length; i += 2) {
      pairs.push({ k: kvEl.children[i].textContent, v: kvEl.children[i + 1].textContent, el: kvEl.children[i + 1] });
    }
  }
  const fRow = pairs.find((p) => p.k === 'Removed by filter');
  const jfRow = pairs.find((p) => p.k === 'Removed by join filter');
  const totRow = pairs.find((p) => p.k === 'Total removed');
  assert.ok(fRow, 'Expected Removed by filter row');
  assert.ok(fRow.v.includes('9.1%'), `Expected 9.1% on Removed by filter, got ${fRow.v}`);
  assert.ok(!fRow.v.includes('90.9%'), 'Removed by filter must NOT show combined 90.9%');
  assert.equal(fRow.el.classList.contains('clot'), false, 'Removed by filter (9.1%) must NOT be styled .clot');
  assert.ok(jfRow && jfRow.v.includes('90.8%'), `Expected 90.8% on Removed by join filter, got ${jfRow?.v}`);
  assert.ok(totRow, 'Expected Total removed summary row when >1 removal fields exist');
  assert.equal(totRow.v, '1.0k · 90.9%', `Expected Total removed '1.0k · 90.9%', got ${totRow.v}`);
  assert.equal(totRow.el.classList.contains('clot'), true, 'Total removed (1.0k, 90.9%) must be styled .clot');

  // Single-filter node must NOT append Total removed and MUST style .clot on Removed by filter
  ctl.selectNode(1);
  const text1 = byId.get('sheet').textContent;
  assert.ok(!text1.includes('Total removed'), 'Single-filter node must not append Total removed');
  assert.ok(text1.includes('83.3%'), 'Single-filter node must show 83.3%');
});

// 28. Follow-up Minor #4: Alt+ArrowLeft back to unbundled B:0 clears S.sel cleanly so Enter still works
runTest('Follow-up Minor #4: History Alt+ArrowLeft back to removed bundle B:0 calls cS() and does not block Enter', () => {
  const nodes = [
    makePlanNode({ id: 0, parent_id: null, parent_rel: 'Root', node_type: 'Append', relation: null, time: { exclusive_ms: 1, inclusive_ms: 81, time_pct: 1, inclusive_time_pct: 100 }, rows: { planned: 800, actual_total: 800, loops: 1 } }),
  ];
  for (let i = 1; i <= 8; i++) {
    nodes.push(makePlanNode({
      id: i, parent_id: 0, parent_rel: 'Member', depth: 1, node_type: 'Seq Scan',
      relation: `part_${i}`, alias: `part_${i}`,
      time: { exclusive_ms: 10, inclusive_ms: 10, time_pct: 12, inclusive_time_pct: 12 },
      rows: { planned: 100, actual_total: 100, loops: 1 },
    }));
  }
  const { ctl, byId, window } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: true,
    summary: { execution_ms: 81, node_count: 9, root_total_cost: 100 }, advices: [], nodes,
  });
  ctl.selectNode('B:0');
  assert.equal(ctl.state.sel.id, 'B:0');
  ctl.selectNode(1);
  assert.equal(ctl.state.sel.id, 1);
  // Press 'c' to unbundle partitions
  window.dispatchEvent({ type: 'keydown', key: 'c', preventDefault() {} });
  assert.equal(ctl.panes.a.lay.bundles.size, 0);
  // Alt+ArrowLeft navigates back in history to B:0 (which no longer exists)
  window.dispatchEvent({ type: 'keydown', key: 'ArrowLeft', altKey: true, preventDefault() {} });
  assert.equal(ctl.state.sel, null, 'S.sel must be cleared to null when history resolves missing bundle');
  assert.equal(byId.get('sheet').hidden, true, '#sheet must be hidden');
  // Enter must work cleanly afterward without requiring Esc first
  window.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} });
  assert.ok(ctl.state.sel !== null, 'Enter must open a node after stale bundle history navigation');
});

// 29. Follow-up Minor #5: Diff bundle sparkline hot bars follow bSt semantics (and preserve single-plan crimson)
runTest('Follow-up Minor #5: Diff bundle sparkline hot bars match bSt semantics across all statuses', () => {
  const mkParts = (type) => {
    const arr = [makePlanNode({ id: 0, parent_id: null, parent_rel: 'Root', node_type: 'Append', relation: null, time: { exclusive_ms: 1, inclusive_ms: 200 }, rows: { planned: 800, actual_total: 800, loops: 1 } })];
    for (let i = 1; i <= 8; i++) {
      const ms = i === 8 ? 100 : 10; // #8 is a hot outlier bar
      arr.push(makePlanNode({
        id: i, parent_id: 0, parent_rel: 'Member', depth: 1, node_type: type,
        relation: `p_${i}`, alias: `p_${i}`,
        time: { exclusive_ms: ms, inclusive_ms: ms, time_pct: ms / 2 },
        rows: { planned: 100, actual_total: 100, loops: 1 },
      }));
    }
    return arr;
  };
  const cases = [
    ['improved', 'exact', '#59d8ab'],
    ['regressed', 'exact', '#ff5a5c'],
    ['added', 'added', '#f7d15f'],
    ['unchanged', 'operator_changed', '#f7d15f'], // bDiff -> 'changed'
    ['removed', 'removed', '#3f3f46'],
    ['unchanged', 'exact', '#3f3f46'],
  ];
  for (const [status, matchKind, expectedColor] of cases) {
    const logB = { texts: [], rects: [], measures: [], images: [] };
    const planA = mkParts('Seq Scan');
    const planB = mkParts(matchKind === 'operator_changed' ? 'Index Scan' : 'Seq Scan');
    const nodeDiffs = [{ match_kind: 'exact', node_a_id: 0, node_b_id: 0, status: 'unchanged', delta_exclusive_ms: 0, delta_exclusive_buffers: 0, delta_rows: 0 }];
    for (let i = 1; i <= 8; i++) {
      nodeDiffs.push({
        match_kind: matchKind,
        node_a_id: status === 'added' ? null : i,
        node_b_id: status === 'removed' ? null : i,
        status,
        delta_exclusive_ms: status === 'regressed' ? 50 : status === 'improved' ? -50 : 0,
        delta_exclusive_buffers: 0, delta_rows: 0,
      });
    }
    const { ctl } = mountSandbox({
      schema_version: '1.0', kind: 'diff', diff_mode: 'analyzed', verdict: 'mixed',
      a: { ref: 'A', summary: { execution_ms: 200 } }, b: { ref: 'B', summary: { execution_ms: 200 } },
      diff_summary: {}, shape_changes: [], advice_added: [], advice_resolved: [],
      node_diffs: nodeDiffs, plan_a_nodes: planA, plan_b_nodes: planB,
    }, {
      beforeMount(byId0) {
        byId0.get(status === 'removed' ? 'cv-a' : 'cv-b')._ctxLog = logB;
      },
    });
    const pane = status === 'removed' ? ctl.panes.a : ctl.panes.b;
    const bundleItem = pane.lay.items.get('B:0');
    assert.ok(bundleItem && bundleItem.bundle.spark.some((s) => s.hot), `Expected hot sparkline bar for ${status}/${matchKind}`);
    logB.rects.length = 0;
    pane.draw();
    // Sparkline bars are drawn at y = it.y + it.h - 4 - bh (near bottom of bundle card)
    const sparkYMin = bundleItem.y + bundleItem.h - 15;
    const sparkYMax = bundleItem.y + bundleItem.h - 3;
    const sparkRects = logB.rects.filter((r) => r.x >= bundleItem.x + 8 && r.x < bundleItem.x + bundleItem.w - 8 && r.y >= sparkYMin && r.y <= sparkYMax && r.fillStyle !== '#f3f1ec0c' && r.h >= 1.5 && r.h <= 10.5);
    assert.equal(sparkRects.length, 24, `Expected 24 sparkline rects for ${status}/${matchKind}`);
    const hotRects = sparkRects.filter((_, idx) => bundleItem.bundle.spark[idx].hot);
    assert.ok(hotRects.length >= 1);
    for (const r of hotRects) {
      assert.equal(r.fillStyle, expectedColor, `Status ${status}/${matchKind} hot sparkline bar expected ${expectedColor}, got ${r.fillStyle}`);
    }
  }
  // Single-plan hot sparkline bar must still be crimson (#ff5a5c)
  const logSingle = { texts: [], rects: [], measures: [], images: [] };
  const { ctl: ctlSingle } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: true,
    summary: { execution_ms: 200, node_count: 9, root_total_cost: 200 }, advices: [],
    nodes: mkParts('Seq Scan'),
  }, {
    beforeMount(byId0) { byId0.get('cv-a')._ctxLog = logSingle; },
  });
  const sItem = ctlSingle.panes.a.lay.items.get('B:0');
  logSingle.rects.length = 0;
  ctlSingle.panes.a.draw();
  const sSpark = logSingle.rects.filter((r) => r.x >= sItem.x + 8 && r.x < sItem.x + sItem.w - 8 && r.y >= sItem.y + sItem.h - 15 && r.y <= sItem.y + sItem.h - 3 && r.fillStyle !== '#f3f1ec0c' && r.h >= 1.5 && r.h <= 10.5);
  assert.equal(sSpark.length, 24);
  const sHot = sSpark.filter((_, idx) => sItem.bundle.spark[idx].hot);
  assert.ok(sHot.length >= 1 && sHot.every((r) => r.fillStyle === '#ff5a5c'), 'Single-plan hot sparkline bars must remain crimson (#ff5a5c)');
});

console.log(`All ${passed} viewer.html headless tests passed.`);
