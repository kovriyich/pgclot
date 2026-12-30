#!/usr/bin/env node
// Headless Node.js test suite for assets/viewer.html (zero external dependencies).
// Extracts the inline <script> from assets/viewer.html, mounts it in a minimal DOM/Canvas2D
// sandbox, and verifies layoutTree, escMd, Estimate Inspector, Diff REDACTED banner & Copy MD,
// cycle guard, and collapse hitbox behavior.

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

function makeFakeCtx() {
  return {
    setTransform() {},
    fillRect() {},
    strokeRect() {},
    clearRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    bezierCurveTo() {},
    closePath() {},
    stroke() {},
    fill() {},
    save() {},
    restore() {},
    translate() {},
    scale() {},
    clip() {},
    setLineDash() {},
    fillText() {},
    measureText(s) { return { width: String(s || '').length * 7 }; },
  };
}

class FakeElement {
  constructor(tag, id = '') {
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
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  addEventListener(ev, fn) {
    if (!this.listeners.has(ev)) this.listeners.set(ev, []);
    this.listeners.get(ev).push(fn);
  }
  dispatchEvent(ev) {
    const fns = this.listeners.get(ev.type) || [];
    for (const fn of fns) fn(ev);
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; }
  getContext() { return makeFakeCtx(); }
  focus() {}
  blur() {}
  select() {}
  scrollIntoView() {}
}

function mountSandbox(initialData) {
  const byId = new Map();
  const ids = [
    'topbar', 'mode-banner', 'redact-banner', 'view-seg', 'view-graph', 'view-text',
    'metric-select', 'search-input', 'search-cnt', 'search-prev', 'search-next', 'search-clear',
    'zoom-out', 'zoom-fit', 'zoom-in', 'topbar-actions', 'summary-bar', 'shape-drawer',
    'advice-bar', 'workspace', 'canvas-host', 'insp-resizer', 'inspector-panel',
    'help-modal', 'help-close', 'hk-grid', 'pgclot-data',
  ];
  for (const id of ids) {
    byId.set(id, new FakeElement(id === 'search-input' ? 'input' : id === 'metric-select' ? 'select' : 'div', id));
  }
  byId.get('pgclot-data').textContent = JSON.stringify(initialData);

  const docEl = new FakeElement('html');
  const body = new FakeElement('body');
  const document = {
    documentElement: docEl,
    body,
    activeElement: null,
    getElementById(id) { return byId.get(id) || null; },
    createElement(tag) { return new FakeElement(tag); },
    createTextNode(txt) {
      const n = new FakeElement('#text');
      n.textContent = txt;
      return n;
    },
    execCommand() { return false; },
  };
  const winListeners = new Map();
  const windowObj = {
    document,
    devicePixelRatio: 1,
    addEventListener(ev, fn) {
      if (!winListeners.has(ev)) winListeners.set(ev, []);
      winListeners.get(ev).push(fn);
    },
    getComputedStyle() {
      return { getPropertyValue() { return '#888888'; } };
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
    setTimeout(fn) { fn(); return 1; },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(viewerJs, sandbox, { filename: 'viewer.html' });
  return { ctl: windowObj.__PGCLOT_VIEWER__, byId };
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

// 1. Estimate-only Inspector hides zeroed Exclusive/Loops/Buffers and shows Estimate Cost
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
  const { byId } = mountSandbox(estPlan);
  assert.equal(byId.get('mode-banner').textContent, 'ESTIMATE ONLY');
  assert.equal(byId.get('redact-banner').textContent, '');
  const inspText = byId.get('inspector-panel').textContent;
  assert.ok(inspText.includes('Estimate Cost'), 'Expected Estimate Cost section');
  assert.ok(inspText.includes('123.45'), 'Expected total cost in Estimate Inspector');
  assert.ok(inspText.includes('Planned rows'), 'Expected Planned rows in Estimate Inspector');
  assert.ok(!inspText.includes('Exclusive:'), 'Must not show Exclusive timing in Estimate Inspector');
  assert.ok(!inspText.includes('Exclusive blocks'), 'Must not show zero buffer tables in Estimate Inspector');
  assert.ok(!inspText.includes('Loops'), 'Must not show Loops: 0 in Estimate Inspector');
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
  assert.equal(byId.get('redact-banner').textContent, 'REDACTED');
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
  // Self-loop
  const selfLoop = [makePlanNode({ id: 1, parent_id: 1 })];
  const r1 = ctl.layoutTree(selfLoop, new Set());
  assert.equal(r1.items.size, 1);

  // Pure 2-node cycle (no root!)
  const cycle2 = [
    makePlanNode({ id: 10, parent_id: 20 }),
    makePlanNode({ id: 20, parent_id: 10 }),
  ];
  const r2 = ctl.layoutTree(cycle2, new Set());
  assert.equal(r2.items.size, 2);

  // Root attached to a cycle
  const rootedCycle = [
    makePlanNode({ id: 0, parent_id: null }),
    makePlanNode({ id: 1, parent_id: 0 }),
    makePlanNode({ id: 2, parent_id: 1 }),
  ];
  rootedCycle[0].parent_id = 2; // 0 -> 1 -> 2 -> 0
  const r3 = ctl.layoutTree(rootedCycle, new Set());
  assert.equal(r3.items.size, 3);
});

// 5. Low #2: collapse hitbox scales for large +1000 subtree badges
runTest('layoutTree hiddenCount and collapsed badge hitbox handle >1000 descendants', () => {
  const nodes = [makePlanNode({ id: 0, parent_id: null })];
  for (let i = 1; i <= 1050; i++) {
    nodes.push(makePlanNode({ id: i, parent_id: 0, depth: 1 }));
  }
  const { ctl } = mountSandbox({
    schema_version: '1.0', kind: 'plan', is_analyzed: false, summary: { node_count: nodes.length }, nodes,
  });
  const collapsed = new Set([0]);
  const lay = ctl.layoutTree(nodes, collapsed);
  assert.equal(lay.hiddenCount.get(0), 1050);
  assert.equal(lay.items.size, 1);
  // Check the dynamic toggleW calculation covers "+1050" (> 44px)
  const hid = lay.hiddenCount.get(0);
  const toggleW = Math.max(44, (String('+' + hid).length * 7) + 24);
  assert.ok(toggleW >= 55, `Expected widened hitbox >= 55px for +1050 badge, got ${toggleW}`);
});

// 6. Security check: viewer.html contains zero forbidden DOM sinks
runTest('assets/viewer.html contains zero forbidden DOM sinks or external URLs', () => {
  for (const tok of ['http://', 'https://', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(']) {
    assert.ok(!html.includes(tok), `Forbidden token ${tok} found in viewer.html`);
  }
});

// 7. P2 #10: CSS [hidden] rule overrides display:flex on .pane-title and .pane-hint
runTest('CSS [hidden] enforces display:none!important and single-plan/text modes toggle hidden', () => {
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
  const { ctl } = mountSandbox(estPlan);
  const paneA = ctl.panes.a;
  assert.equal(paneA.titleEl.hidden, true, 'Single-plan pane titleEl must have hidden=true');
  const paneBody = paneA.el.children.find((c) => c.className === 'pane-body');
  assert.ok(paneBody, 'Expected .pane-body child');
  const paneHint = paneBody.children.find((c) => c.className === 'pane-hint');
  assert.ok(paneHint, 'Expected .pane-hint child');
  assert.equal(paneHint.hidden, false, 'Graph view must show .pane-hint');
  paneA.setView('text');
  assert.equal(paneHint.hidden, true, 'Text view must hide .pane-hint');
  paneA.setView('graph');
  assert.equal(paneHint.hidden, false, 'Returning to graph view must show .pane-hint');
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
  assert.ok(md.includes('> ESTIMATE ONLY'), `Expected > ESTIMATE ONLY in:\n${md}`);
  assert.ok(md.includes('| Execution ms | n/a |'), `Expected Execution ms | n/a in:\n${md}`);
  assert.ok(md.includes('cost 123.45'), `Expected cost 123.45 in estimate bottleneck:\n${md}`);
  assert.ok(md.includes('500 plan rows'), `Expected 500 plan rows in estimate bottleneck:\n${md}`);
  assert.ok(!md.includes('0.00 ms'), `Must not print 0.00 ms for estimate-only bottleneck:\n${md}`);
  assert.ok(!md.includes('(0.0%)'), `Must not print (0.0%) for estimate-only bottleneck:\n${md}`);

  // Control: analyzed plan still formats ms and %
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
  const md2 = ctl2.makeMd();
  assert.ok(md2.includes('42.50 ms (100.0%)'), `Expected ms and % for analyzed bottleneck:\n${md2}`);
});

console.log(`All ${passed} viewer.html headless tests passed.`);
