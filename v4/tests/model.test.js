#!/usr/bin/env node
'use strict';
/* v4 Phase 1 — model validation + pure operations tests. */
const assert = require('assert');
const M = require('../web/model.js');

const NOW = 1766707200000;

/* ---- empty document ---- */
const empty = M.createEmptyKnowledge(NOW);
assert.strictEqual(empty.format, 'knowledge-space');
assert.strictEqual(empty.version, 4);
assert.strictEqual(empty.revision, 0);
assert.deepStrictEqual(empty.nodes, []);
assert.deepStrictEqual(empty.relations, []);
assert.deepStrictEqual(empty.resources, []);
assert.deepStrictEqual(empty.nodeResourceLinks, []);
assert.strictEqual(empty.layouts.length, 1);
assert.strictEqual(empty.layouts[0].id, 'layout-main');
assert.deepStrictEqual(empty.layouts[0].nodes, {});
assert.deepStrictEqual(empty.layouts[0].hiddenNodeIds, []);
assert.strictEqual(M.validateKnowledge(empty).ok, true, M.validateKnowledge(empty).errors.join('; '));

/* ---- validation rejects malformed documents ---- */
assert.strictEqual(M.validateKnowledge(null).ok, false);
assert.strictEqual(M.validateKnowledge({}).ok, false);
assert.strictEqual(M.validateKnowledge(Object.assign({}, empty, { format: 'x' })).ok, false);
assert.strictEqual(M.validateKnowledge(Object.assign({}, empty, { version: 3 })).ok, false);
assert.strictEqual(M.validateKnowledge(Object.assign({}, empty, { nodes: {} })).ok, false);
assert.strictEqual(M.validateKnowledge(Object.assign({}, empty, { layouts: [] })).ok, false);

function withDoc(mutator) {
  const d = M.clone(empty);
  mutator(d);
  return M.validateKnowledge(d);
}

// duplicate ids
assert.strictEqual(withDoc((d) => {
  const n = { id: 'n-001', type: 'concept', title: 'A', content: '', contentFormat: 'markdown', mapParentId: null, mapOrder: 0, metadata: { tags: [], custom: {}, nodeColor: null, emphasis: false }, createdAt: 1, updatedAt: 1 };
  d.nodes.push(n, Object.assign({}, n));
}).ok, false, 'duplicate node id rejected');
// dangling parent
assert.strictEqual(withDoc((d) => {
  d.nodes.push({ id: 'n-001', type: 'concept', title: 'A', content: '', contentFormat: 'markdown', mapParentId: 'missing', mapOrder: 0, metadata: {}, createdAt: 1, updatedAt: 1 });
}).ok, false, 'dangling mapParentId rejected');
// cycle
assert.strictEqual(withDoc((d) => {
  const base = { type: 'concept', title: 'A', content: '', contentFormat: 'markdown', mapOrder: 0, metadata: {}, createdAt: 1, updatedAt: 1 };
  d.nodes.push(Object.assign({ id: 'n-001', mapParentId: 'n-002' }, base));
  d.nodes.push(Object.assign({ id: 'n-002', mapParentId: 'n-001' }, base));
}).ok, false, 'map parent cycle rejected');
// self parent
assert.strictEqual(withDoc((d) => {
  d.nodes.push({ id: 'n-001', type: 'concept', title: 'A', content: '', contentFormat: 'markdown', mapParentId: 'n-001', mapOrder: 0, metadata: {}, createdAt: 1, updatedAt: 1 });
}).ok, false, 'self parent rejected');
// relation endpoint missing / self / bad type
assert.strictEqual(withDoc((d) => {
  d.nodes.push({ id: 'n-001', type: 'concept', title: 'A', content: '', contentFormat: 'markdown', mapParentId: null, mapOrder: 0, metadata: {}, createdAt: 1, updatedAt: 1 });
  d.relations.push({ id: 'rel-001', from: 'n-001', to: 'missing', type: 'supports' });
}).ok, false, 'dangling relation endpoint rejected');
assert.strictEqual(withDoc((d) => {
  d.nodes.push({ id: 'n-001', type: 'concept', title: 'A', content: '', contentFormat: 'markdown', mapParentId: null, mapOrder: 0, metadata: {}, createdAt: 1, updatedAt: 1 });
  d.relations.push({ id: 'rel-001', from: 'n-001', to: 'n-001', type: 'supports' });
}).ok, false, 'self relation rejected');
assert.strictEqual(withDoc((d) => {
  d.nodes.push({ id: 'n-001', type: 'concept', title: 'A', content: '', contentFormat: 'markdown', mapParentId: null, mapOrder: 0, metadata: {}, createdAt: 1, updatedAt: 1 });
  d.nodes.push({ id: 'n-002', type: 'concept', title: 'B', content: '', contentFormat: 'markdown', mapParentId: null, mapOrder: 1, metadata: {}, createdAt: 1, updatedAt: 1 });
  d.relations.push({ id: 'rel-001', from: 'n-001', to: 'n-002', type: 'bogus' });
}).ok, false, 'unknown relation type rejected');
// resource kind / link refs / primary uniqueness
assert.strictEqual(withDoc((d) => {
  d.resources.push({ id: 'res-001', kind: 'bogus', title: 'R', storage: 'linked', locator: {}, addedAt: 1, updatedAt: 1 });
}).ok, false, 'invalid resource kind rejected');
assert.strictEqual(withDoc((d) => {
  d.nodes.push({ id: 'n-001', type: 'concept', title: 'A', content: '', contentFormat: 'markdown', mapParentId: null, mapOrder: 0, metadata: {}, createdAt: 1, updatedAt: 1 });
  d.nodeResourceLinks.push({ id: 'lnk-001', nodeId: 'n-001', resourceId: 'missing', role: 'source', isPrimary: false, order: 0 });
}).ok, false, 'dangling resource link rejected');
assert.strictEqual(withDoc((d) => {
  d.nodes.push({ id: 'n-001', type: 'concept', title: 'A', content: '', contentFormat: 'markdown', mapParentId: null, mapOrder: 0, metadata: {}, createdAt: 1, updatedAt: 1 });
  d.resources.push({ id: 'res-001', kind: 'url', title: 'R1', storage: 'linked', locator: { url: 'https://example.test' }, addedAt: 1, updatedAt: 1 });
  d.resources.push({ id: 'res-002', kind: 'url', title: 'R2', storage: 'linked', locator: { url: 'https://example.test/2' }, addedAt: 1, updatedAt: 1 });
  d.nodeResourceLinks.push({ id: 'lnk-001', nodeId: 'n-001', resourceId: 'res-001', role: 'source', isPrimary: true, order: 0 });
  d.nodeResourceLinks.push({ id: 'lnk-002', nodeId: 'n-001', resourceId: 'res-002', role: 'source', isPrimary: true, order: 1 });
}).ok, false, 'more than one primary resource per node rejected');
// layout dangling / non-finite / hidden unknown
assert.strictEqual(withDoc((d) => { d.layouts[0].nodes['missing'] = { x: 1, y: 2 }; }).ok, false);
assert.strictEqual(withDoc((d) => { d.layouts[0].hiddenNodeIds.push('missing'); }).ok, false);

/* ---- node operations + layout positions ---- */
let r = M.addNode(empty, { title: '根节点' }, NOW);
assert.strictEqual(r.ok, true, r.error);
let doc = r.doc;
assert.strictEqual(doc.nodes.length, 1);
assert.strictEqual(doc.nodes[0].id, 'n-001');
assert.strictEqual(doc.nodes[0].mapParentId, null);
assert.deepStrictEqual(doc.layouts[0].nodes['n-001'], { x: 0, y: 0 });
assert.strictEqual(empty.nodes.length, 0, 'operations are pure (input untouched)');

r = M.addNode(doc, { title: '子节点', mapParentId: 'n-001', content: 'hello', type: 'theory' }, NOW + 1);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
const child = doc.nodes.find((n) => n.id === 'n-002');
assert.strictEqual(child.mapParentId, 'n-001');
assert.strictEqual(child.mapOrder, 0);
assert.deepStrictEqual(doc.layouts[0].nodes['n-002'], { x: 260, y: 0 });

r = M.addNode(doc, { title: '第二子节点', mapParentId: 'n-001' }, NOW + 2);
doc = r.doc;
assert.strictEqual(doc.nodes.find((n) => n.id === 'n-003').mapOrder, 1);
assert.deepStrictEqual(doc.layouts[0].nodes['n-003'], { x: 260, y: 100 });

r = M.addNode(doc, { title: '第二个根' }, NOW + 3);
doc = r.doc;
assert.strictEqual(doc.nodes.find((n) => n.id === 'n-004').mapParentId, null);
assert.deepStrictEqual(doc.layouts[0].nodes['n-004'], { x: 520, y: 0 });

// update node fields + color + emphasis
r = M.updateNode(doc, 'n-002', { title: '改名', content: '新内容', contentFormat: 'plain', type: 'question' }, NOW + 4);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.strictEqual(doc.nodes.find((n) => n.id === 'n-002').title, '改名');
assert.strictEqual(doc.nodes.find((n) => n.id === 'n-002').contentFormat, 'plain');
assert.strictEqual(M.updateNode(doc, 'n-002', { title: 123 }).ok, false);
assert.strictEqual(M.setNodeColor(doc, 'n-002', '#ffd166', NOW).ok, true);
doc = M.setNodeColor(doc, 'n-002', '#ffd166', NOW).doc;
assert.strictEqual(M.setNodeColor(doc, 'n-002', '#000000', NOW).ok, false, 'color outside palette rejected');
doc = M.setNodeColor(doc, 'n-002', null, NOW).doc;
assert.strictEqual(doc.nodes.find((n) => n.id === 'n-002').metadata.nodeColor, null);
doc = M.setEmphasis(doc, 'n-002', true, NOW).doc;
assert.strictEqual(doc.nodes.find((n) => n.id === 'n-002').metadata.emphasis, true);
assert.strictEqual(M.setEmphasis(doc, 'n-002', 'yes').ok, false);

/* ---- change parent: cycle prevention + order ---- */
assert.strictEqual(M.changeParent(doc, 'n-001', 'n-002').ok, false, 'cannot move parent under its child');
assert.strictEqual(M.changeParent(doc, 'n-001', 'n-003').ok, false, 'cannot move parent under descendant');
assert.strictEqual(M.changeParent(doc, 'n-001', 'n-001').ok, false, 'cannot parent to self');
assert.strictEqual(M.changeParent(doc, 'n-002', 'missing').ok, false);
r = M.changeParent(doc, 'n-002', 'n-004', NOW + 5);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.strictEqual(doc.nodes.find((n) => n.id === 'n-002').mapParentId, 'n-004');
assert.strictEqual(M.changeParent(doc, 'n-002', null, NOW + 6).doc.nodes.find((n) => n.id === 'n-002').mapParentId, null);

/* ---- sibling order ---- */
doc = M.changeParent(doc, 'n-002', 'n-001', NOW + 7).doc; // now children n-003(0), n-002(new order)
let orderBefore = M.childrenOf(doc, 'n-001').map((n) => n.id);
r = M.moveNodeOrder(doc, orderBefore[1], -1, NOW + 8);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.deepStrictEqual(M.childrenOf(doc, 'n-001').map((n) => n.id), [orderBefore[1], orderBefore[0]]);
const edgeMove = M.moveNodeOrder(doc, orderBefore[1], -1, NOW + 9);
assert.strictEqual(edgeMove.ok, true, 'edge move is a safe no-op');

/* ---- hidden / visible tree (hidden never hides children; collapse hides descendants) ---- */
doc = M.addNode(doc, { title: '孙节点', mapParentId: 'n-003' }, NOW + 10).doc; // n-005 under n-003
let vis = M.visibleNodeModel(doc, []);
assert.ok(vis.visibleIds.includes('n-005'));
doc = M.hideNodes(doc, ['n-003']).doc;
assert.deepStrictEqual(M.defaultLayout(doc).hiddenNodeIds, ['n-003']);
vis = M.visibleNodeModel(doc, []);
assert.strictEqual(vis.visibleIds.includes('n-003'), false, 'hidden node not visible');
assert.strictEqual(vis.visibleIds.includes('n-005'), true, 'child of hidden node promoted, not hidden');
assert.strictEqual(vis.parentOf.get('n-005'), 'n-001', 'child promoted to nearest visible ancestor');
assert.strictEqual(M.hideNodes(doc, ['missing']).ok, false);
doc = M.showNodes(doc, ['n-003']).doc;
assert.deepStrictEqual(M.defaultLayout(doc).hiddenNodeIds, []);
vis = M.visibleNodeModel(doc, ['n-001']);
assert.strictEqual(vis.visibleIds.includes('n-001'), true, 'collapsed node itself visible');
assert.strictEqual(vis.visibleIds.includes('n-005'), false, 'descendants of collapsed node hidden');
assert.strictEqual(vis.visibleIds.includes('n-004'), true, 'other root unaffected');
doc = M.hideNodes(doc, ['n-003']).doc;
doc = M.showAllHidden(doc).doc;
assert.deepStrictEqual(M.defaultLayout(doc).hiddenNodeIds, []);

/* ---- 2D position ---- */
r = M.setNodePosition(doc, 'n-002', 123.5, -45);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.deepStrictEqual(M.defaultLayout(doc).nodes['n-002'], { x: 123.5, y: -45 });
assert.strictEqual(M.setNodePosition(doc, 'missing', 1, 2).ok, false);
assert.strictEqual(M.setNodePosition(doc, 'n-002', NaN, 2).ok, false);

/* ---- relations CRUD ---- */
r = M.addRelation(doc, { from: 'n-001', to: 'n-002', type: 'supports', label: '支持' }, NOW + 20);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.strictEqual(doc.relations.length, 1);
assert.strictEqual(doc.relations[0].id, 'rel-001');
assert.strictEqual(M.addRelation(doc, { from: 'n-001', to: 'n-001', type: 'supports' }).ok, false);
assert.strictEqual(M.addRelation(doc, { from: 'n-001', to: 'missing', type: 'supports' }).ok, false);
assert.strictEqual(M.addRelation(doc, { from: 'n-001', to: 'n-002', type: 'bogus' }).ok, false);
r = M.updateRelation(doc, 'rel-001', { type: 'contradicts', label: '冲突', note: 'n' }, NOW + 21);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.strictEqual(doc.relations[0].type, 'contradicts');
assert.strictEqual(doc.relations[0].label, '冲突');
assert.strictEqual(M.updateRelation(doc, 'rel-001', { type: 'bogus' }).ok, false);
assert.strictEqual(M.relationsOfNode(doc, 'n-002').length, 1);
doc = M.addRelation(doc, { from: 'n-002', to: 'n-003', type: 'causes' }, NOW + 22).doc;
assert.strictEqual(doc.relations.length, 2);

/* ---- resources + links + primary uniqueness + multi-node reuse ---- */
r = M.addResource(doc, { kind: 'url', title: '资料链接', locator: { url: 'https://example.test/a' }, mime: 'text/html' }, NOW + 30);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
r = M.addResource(doc, { kind: 'onenote-page', title: 'OneNote 页面引用', locator: { pageId: 'pn-123', sectionId: 'sec-1', notebookId: 'nb-1' } }, NOW + 31);
doc = r.doc;
r = M.addResource(doc, { kind: 'pdf', title: '论文 PDF', locator: { path: 'E:\\docs\\paper.pdf' }, storage: 'linked', size: 1024 }, NOW + 32);
doc = r.doc;
assert.strictEqual(doc.resources.length, 3);
assert.strictEqual(M.addResource(doc, { kind: 'bogus', title: 'x' }).ok, false);
assert.strictEqual(M.addResource(doc, { kind: 'url', title: 'x', storage: 'cloud' }).ok, false);
r = M.updateResource(doc, 'res-001', { title: '改名链接', locator: { url: 'https://example.test/b' } }, NOW + 33);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.strictEqual(M.findResource(doc, 'res-001').title, '改名链接');

// link res-001 to n-001 (primary), then res-002 to n-001 (primary) -> res-001 loses primary
r = M.linkResource(doc, { nodeId: 'n-001', resourceId: 'res-001', role: 'source', isPrimary: true }, NOW + 40);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
r = M.linkResource(doc, { nodeId: 'n-001', resourceId: 'res-002', role: 'evidence', isPrimary: true }, NOW + 41);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
let links = M.linksOfNode(doc, 'n-001');
assert.strictEqual(links.length, 2);
assert.strictEqual(links.filter((l) => l.isPrimary).length, 1);
assert.strictEqual(links.find((l) => l.isPrimary).resourceId, 'res-002');
// same resource linked to another node
r = M.linkResource(doc, { nodeId: 'n-002', resourceId: 'res-001', role: 'draft', isPrimary: false }, NOW + 42);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.strictEqual(doc.nodeResourceLinks.filter((l) => l.resourceId === 'res-001').length, 2);
// update link: set primary, then unset; invalid refs
assert.strictEqual(M.linkResource(doc, { nodeId: 'missing', resourceId: 'res-001' }).ok, false);
assert.strictEqual(M.linkResource(doc, { nodeId: 'n-001', resourceId: 'missing' }).ok, false);
r = M.updateLink(doc, 'lnk-001', { isPrimary: true, role: 'output' });
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
links = M.linksOfNode(doc, 'n-001');
assert.strictEqual(links.filter((l) => l.isPrimary).length, 1);
assert.strictEqual(links.find((l) => l.isPrimary).id, 'lnk-001');
assert.strictEqual(M.findLink(doc, 'lnk-001').role, 'output');
assert.strictEqual(M.updateLink(doc, 'lnk-001', { isPrimary: false }).doc.nodeResourceLinks.filter((l) => l.isPrimary).length, 0);
assert.strictEqual(M.updateLink(doc, 'missing', { role: 'x' }).ok, false);
// unlink keeps resource
doc = M.updateLink(doc, 'lnk-001', { isPrimary: true }).doc;
doc = M.unlinkResource(doc, 'lnk-001').doc;
assert.strictEqual(M.findLink(doc, 'lnk-001'), null);
assert.ok(M.findResource(doc, 'res-001'), 'unlink does not delete the resource');
assert.strictEqual(M.unlinkResource(doc, 'missing').ok, false);
// deleting a resource removes its links but not nodes
const beforeLinks = doc.nodeResourceLinks.length;
doc = M.deleteResource(doc, 'res-001', NOW + 50).doc;
assert.strictEqual(M.findResource(doc, 'res-001'), null);
assert.ok(doc.nodeResourceLinks.length < beforeLinks);
assert.ok(M.findNode(doc, 'n-002'), 'node survives resource deletion');

/* ---- delete node rules ---- */
// build a clean branch: n-001 -> n-002 -> n-006, n-001 -> n-003 -> n-005
doc = M.addNode(doc, { title: '分支子节点', mapParentId: 'n-002' }, NOW + 60).doc;
const branchId = doc.nodes[doc.nodes.length - 1].id; // n-006
doc = M.addRelation(doc, { from: 'n-002', to: branchId, type: 'depends_on' }, NOW + 61).doc;
doc = M.linkResource(doc, { nodeId: 'n-002', resourceId: 'res-002', role: 'source' }, NOW + 62).doc;
const linksOfChildBefore = M.linksOfNode(doc, 'n-002').length;
const resCountBefore = doc.resources.length;
const relsBefore = doc.relations.length;
const childRelations = M.relationsOfNode(doc, 'n-002').length;
assert.ok(childRelations >= 1 && linksOfChildBefore >= 1);
r = M.deleteNode(doc, 'n-002', NOW + 63);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.strictEqual(M.findNode(doc, 'n-002'), null);
assert.strictEqual(doc.resources.length, resCountBefore, 'resources are never deleted with a node');
assert.strictEqual(M.relationsOfNode(doc, 'n-002').length, 0, 'relations of deleted node removed');
assert.strictEqual(doc.relations.length, relsBefore - childRelations);
assert.strictEqual(M.linksOfNode(doc, 'n-002').length, 0, 'links of deleted node removed');
assert.strictEqual(M.findNode(doc, branchId).mapParentId, 'n-001', 'children reparented to deleted node parent');
assert.strictEqual(Object.prototype.hasOwnProperty.call(M.defaultLayout(doc).nodes, 'n-002'), false, 'layout entry removed');
assert.strictEqual(M.deleteNode(doc, 'missing').ok, false);
// delete a root: its children become top-level
const rootChildId = 'n-003';
const rootChildParentBefore = M.findNode(doc, rootChildId).mapParentId;
if (rootChildParentBefore === 'n-001') {
  doc = M.deleteNode(doc, 'n-001', NOW + 64).doc;
  assert.strictEqual(M.findNode(doc, rootChildId).mapParentId, null, 'children of deleted root become top-level');
  assert.strictEqual(M.findNode(doc, branchId).mapParentId, null);
}

/* ---- search ---- */
const sdoc = M.createEmptyKnowledge(NOW);
let sd = M.addNode(sdoc, { title: '感知与记忆', content: '经验 material' }, NOW).doc;
sd = M.addNode(sd, { title: '神经可塑性', content: '突触' }, NOW + 1).doc;
sd = M.addResource(sd, { kind: 'url', title: '论文：记忆机制', locator: { url: 'https://example.test/memory' } }, NOW + 2).doc;
sd = M.linkResource(sd, { nodeId: 'n-001', resourceId: 'res-001', role: 'source' }, NOW + 3).doc;
assert.deepStrictEqual(M.searchKnowledge(sd, '记忆'), { nodes: ['n-001'], resources: ['res-001'] });
assert.deepStrictEqual(M.searchKnowledge(sd, '突触').nodes, ['n-002']);
assert.deepStrictEqual(M.searchKnowledge(sd, 'memory').resources, ['res-001']);
assert.deepStrictEqual(M.searchKnowledge(sd, ''), { nodes: [], resources: [] });
assert.deepStrictEqual(M.searchKnowledge(sd, 'zzz-none'), { nodes: [], resources: [] });

/* ---- final validation of every produced doc is guaranteed by ops ---- */
assert.strictEqual(M.validateKnowledge(doc).ok, true, M.validateKnowledge(doc).errors.join('; '));
console.log('v4 model tests OK');
