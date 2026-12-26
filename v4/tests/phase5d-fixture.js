/*
 * v4 Phase 5D — synthetic large-graph fixture generator (tests only; in memory).
 * Produces a valid v4 document with nodes, relations, parent tree, processes,
 * placed 3D positions and research sections. Never writes real data.
 */
'use strict';
const M = require('../web/model.js');

const T = 1766707200000;
const TYPES = ['note', 'concept', 'theory', 'question', 'task', 'source'];
const REL_TYPES = ['supports', 'causes', 'depends_on', 'contradicts', 'references', 'analogous_to', 'transforms', 'contains'];
const pad = (n, w) => String(n).padStart(w, '0');

function makeSyntheticDoc(opts) {
  const o = opts || {};
  const n = o.nodes || 500;
  const relCount = o.relations === undefined ? n * 2 : o.relations;
  const procCount = o.processes === undefined ? 8 : o.processes;
  const sectionCount = o.sections === undefined ? 2 : o.sections;
  const doc = M.createEmptyKnowledge(T);
  doc.nodes = [];
  doc.layouts[0].nodes = {};
  for (let i = 0; i < n; i += 1) {
    const id = 'n-' + pad(i + 1, 4);
    const parentIdx = i === 0 ? -1 : Math.floor((i - 1) / 4);
    doc.nodes.push({
      id,
      type: TYPES[i % TYPES.length],
      title: '合成节点 ' + (i + 1),
      content: 'synthetic node content ' + (i + 1),
      contentFormat: 'markdown',
      mapOrder: i % 4,
      mapParentId: parentIdx >= 0 ? 'n-' + pad(parentIdx + 1, 4) : null,
      metadata: {},
      createdAt: T,
      updatedAt: T
    });
    doc.layouts[0].nodes[id] = { x: (i % 25) * 260, y: Math.floor(i / 25) * 110 };
  }
  doc.relations = [];
  for (let i = 0; i < relCount; i += 1) {
    const a = ((i * 37) % n) + 1;
    let b = ((i * 91 + 17) % n) + 1;
    if (b === a) b = (b % n) + 1;
    doc.relations.push({
      id: 'rel-' + pad(i + 1, 4),
      from: 'n-' + pad(a, 4),
      to: 'n-' + pad(b, 4),
      type: REL_TYPES[i % REL_TYPES.length],
      label: i % 3 === 0 ? '关系 ' + (i + 1) : '',
      note: '',
      createdAt: T,
      updatedAt: T
    });
  }
  doc.processes = [];
  for (let p = 0; p < procCount; p += 1) {
    const base = ((p * 23) % Math.max(1, n - 4)) + 1;
    const inputs = [{ nodeId: 'n-' + pad(base, 4), role: '前提' }];
    const outputs = [{ nodeId: 'n-' + pad(Math.min(n, base + 1), 4), role: '结论' }];
    if (p % 2 === 0) inputs.push({ nodeId: 'n-' + pad(Math.min(n, base + 2), 4) });
    doc.processes.push({
      id: 'proc-' + pad(p + 1, 3),
      name: '合成过程 ' + (p + 1),
      type: M.PROCESS_TYPES[p % M.PROCESS_TYPES.length],
      status: M.PROCESS_STATUSES[p % M.PROCESS_STATUSES.length],
      inputs, outputs, note: 'synthetic', evidence: [], createdAt: T, updatedAt: T
    });
  }
  if (procCount > 0) doc.layouts[0].processes = { 'proc-001': { x: 120, y: 60 } };
  // one process with only unplaced ports (no 3D anchor)
  doc.processes.push({
    id: 'proc-noanchor', name: '无锚点过程', type: 'other', status: 'draft',
    inputs: [{ nodeId: 'n-' + pad(n - 1, 4) }, { nodeId: 'n-' + pad(n, 4) }], outputs: [], note: '', evidence: [], createdAt: T, updatedAt: T
  });
  doc.spatialMaps[0].nodePositions = {};
  for (let i = 0; i < n; i += 1) {
    const id = 'n-' + pad(i + 1, 4);
    if (i >= n - 3) { doc.spatialMaps[0].nodePositions[id] = { status: 'unplaced', mode: 'auto', locked: false }; continue; }
    doc.spatialMaps[0].nodePositions[id] = {
      x: (i % 10) * 2 - 9, y: (Math.floor(i / 10) % 10) * 2 - 9, z: Math.floor(i / 100) * 2,
      status: 'placed', mode: 'auto', locked: false
    };
  }
  if (sectionCount > 0) {
    const planes = [
      { origin: [0, 0, 1], normal: [0, 0, 1], basisU: [1, 0, 0], basisV: [0, 1, 0], thickness: 0.6, extent: { u: 8, v: 8 } },
      { origin: [0, 2, 0], normal: [0, 1, 0], basisU: [1, 0, 0], basisV: [0, 0, -1], thickness: 0.6, extent: { u: 8, v: 8 } }
    ];
    let d = doc;
    for (let s = 0; s < sectionCount; s += 1) {
      const r = M.addResearchSection(d, { id: 'section-' + pad(s + 1, 3), name: '合成截面 ' + (s + 1), plane: planes[s % planes.length], membership: { mode: 'hybrid', pinnedNodeIds: s === 0 ? ['n-0001'] : [] } }, T + 1);
      if (!r.ok) throw new Error('fixture section ' + s + ': ' + (r.error || ''));
      d = r.doc;
    }
    return d;
  }
  return doc;
}

module.exports = { makeSyntheticDoc };
