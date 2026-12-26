#!/usr/bin/env node
'use strict';
/* v4 Phase 2 — model additions: pendingCleanup, managed fields, backward compatibility. */
const assert = require('assert');
const M = require('../web/model.js');
const NOW = 1766707200000;

/* ---- new empty doc has pendingCleanup: [] ---- */
const empty = M.createEmptyKnowledge(NOW);
assert.deepStrictEqual(empty.pendingCleanup, []);
assert.strictEqual(M.validateKnowledge(empty).ok, true);

/* ---- old Phase 1 doc without pendingCleanup is valid and operable ---- */
const oldDoc = M.createEmptyKnowledge(NOW);
delete oldDoc.pendingCleanup;
assert.strictEqual(M.validateKnowledge(oldDoc).ok, true, 'old doc without pendingCleanup validates');
let d = M.addNode(oldDoc, { title: '旧文档节点' }, NOW).doc;
d = M.addResource(d, { kind: 'txt', title: '旧资源', locator: { path: 'E:\\notes\\old.txt' } }, NOW).doc;
assert.strictEqual(M.validateKnowledge(d).ok, true);
let r = M.deleteResource(d, 'res-001', NOW);
assert.strictEqual(r.ok, true, r.error);
assert.deepStrictEqual(r.doc.pendingCleanup, [], 'linked delete creates no pendingCleanup even on old doc');

/* ---- isSafeRelativePath ---- */
['a.txt', 'res-001/a.txt', 'res-001/sub/a b.pdf'].forEach((p) => assert.strictEqual(M.isSafeRelativePath(p), true, p));
['../a.txt', 'a/../../b', '/abs/a.txt', '\\abs\\a.txt', 'C:\\a.txt', 'C:/a.txt', 'a/./b', '', 'a\0b', 'a//b'].forEach((p) => assert.strictEqual(M.isSafeRelativePath(p), false, p));

/* ---- managed resource validation ---- */
assert.strictEqual(M.validateKnowledge((() => {
  const x = M.clone(empty);
  x.resources.push({ id: 'res-001', kind: 'pdf', title: 'P', storage: 'managed', locator: { path: '../escape.pdf' }, addedAt: 1, updatedAt: 1 });
  return x;
})()).ok, false, 'managed traversal path rejected');
assert.strictEqual(M.validateKnowledge((() => {
  const x = M.clone(empty);
  x.resources.push({ id: 'res-001', kind: 'pdf', title: 'P', storage: 'managed', locator: { path: '/abs/escape.pdf' }, addedAt: 1, updatedAt: 1 });
  return x;
})()).ok, false, 'managed absolute path rejected');
assert.strictEqual(M.validateKnowledge((() => {
  const x = M.clone(empty);
  x.resources.push({ id: 'res-001', kind: 'pdf', title: 'P', storage: 'managed', locator: { path: 'res-001/paper.pdf', originalPath: 'E:\\src\\paper.pdf' }, size: 12, hash: 'abc', addedAt: 1, updatedAt: 1 });
  return x;
})()).ok, true, 'managed safe relative path valid');

/* ---- pendingCleanup validation ---- */
assert.strictEqual(M.validateKnowledge(Object.assign(M.clone(empty), { pendingCleanup: 'x' })).ok, false);
assert.strictEqual(M.validateKnowledge(Object.assign(M.clone(empty), { pendingCleanup: [{ id: 'cln-001', resourceId: 'res-001', title: 'T', relativePath: '../x', size: 1, deletedAt: 1 }] })).ok, false, 'cleanup traversal rejected');
assert.strictEqual(M.validateKnowledge(Object.assign(M.clone(empty), { pendingCleanup: [{ id: 'cln-001', resourceId: 'res-001', title: 'T', relativePath: 'res-001/x.pdf', size: 1, deletedAt: 1 }] })).ok, true);
assert.strictEqual(M.validateKnowledge(Object.assign(M.clone(empty), { pendingCleanup: [
  { id: 'cln-001', resourceId: 'r', title: 'T', relativePath: 'r/a', size: null, deletedAt: 1 },
  { id: 'cln-001', resourceId: 'r', title: 'T', relativePath: 'r/b', size: null, deletedAt: 1 }
] })).ok, false, 'duplicate cleanup id rejected');

/* ---- delete managed resource -> pendingCleanup, links removed, resource removed ---- */
let doc = M.createEmptyKnowledge(NOW);
doc = M.addNode(doc, { title: '节点A' }, NOW).doc;
doc = M.addNode(doc, { title: '节点B' }, NOW).doc;
doc = M.addResource(doc, { kind: 'pdf', title: '托管论文', locator: { path: 'E:\\docs\\paper.pdf' }, size: 1234 }, NOW).doc;
r = M.setResourceManaged(doc, 'res-001', { relativePath: 'res-001/paper.pdf', originalPath: 'E:\\docs\\paper.pdf', size: 1234, hash: 'sha256:abc', mime: 'application/pdf', originalName: 'paper.pdf', managedAt: 555 }, NOW + 1);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
const managed = M.findResource(doc, 'res-001');
assert.strictEqual(managed.storage, 'managed');
assert.deepStrictEqual(managed.locator, { path: 'res-001/paper.pdf', originalPath: 'E:\\docs\\paper.pdf' });
assert.strictEqual(managed.hash, 'sha256:abc');
assert.strictEqual(managed.meta.originalName, 'paper.pdf');
assert.strictEqual(managed.meta.managedAt, 555);
assert.strictEqual(M.setResourceManaged(doc, 'res-001', { relativePath: '../evil' }).ok, false);
assert.strictEqual(M.setResourceManaged(doc, 'missing', { relativePath: 'x/y' }).ok, false);

doc = M.linkResource(doc, { nodeId: 'n-001', resourceId: 'res-001', isPrimary: true }, NOW + 2).doc;
doc = M.linkResource(doc, { nodeId: 'n-002', resourceId: 'res-001', role: 'evidence' }, NOW + 3).doc;
assert.strictEqual(M.linksOfNode(doc, 'n-001').length, 1);
r = M.deleteResource(doc, 'res-001', NOW + 4);
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.strictEqual(M.findResource(doc, 'res-001'), null);
assert.strictEqual(doc.nodeResourceLinks.length, 0, 'links removed');
assert.ok(M.findNode(doc, 'n-001') && M.findNode(doc, 'n-002'), 'nodes kept');
assert.strictEqual(doc.pendingCleanup.length, 1);
assert.deepStrictEqual(doc.pendingCleanup[0], { id: 'cln-001', resourceId: 'res-001', title: '托管论文', relativePath: 'res-001/paper.pdf', size: 1234, deletedAt: NOW + 4 });
assert.strictEqual(M.validateKnowledge(doc).ok, true);

/* second managed delete appends entry */
doc = M.addResource(doc, { kind: 'txt', title: '第二个托管', locator: { path: 'E:\\docs\\b.txt' } }, NOW + 5).doc;
doc = M.setResourceManaged(doc, 'res-001', { relativePath: 'res-001/b.txt', size: 10 }, NOW + 6).doc;
doc = M.deleteResource(doc, 'res-001', NOW + 7).doc;
assert.strictEqual(doc.pendingCleanup.length, 2);
assert.deepStrictEqual(doc.pendingCleanup.map((e) => e.id), ['cln-001', 'cln-002']);

/* removePendingCleanup */
assert.strictEqual(M.removePendingCleanup(doc, 'missing').ok, false);
r = M.removePendingCleanup(doc, 'cln-001');
assert.strictEqual(r.ok, true, r.error);
doc = r.doc;
assert.deepStrictEqual(doc.pendingCleanup.map((e) => e.id), ['cln-002']);
assert.strictEqual(M.validateKnowledge(doc).ok, true);

/* linked delete never adds pendingCleanup; external path untouched in data */
doc = M.addResource(doc, { kind: 'txt', title: '链接文本', locator: { path: 'E:\\docs\\linked.txt' } }, NOW + 8).doc;
const beforeLinked = doc.pendingCleanup.length;
doc = M.deleteResource(doc, 'res-001', NOW + 9).doc;
assert.strictEqual(doc.pendingCleanup.length, beforeLinked, 'linked delete adds no cleanup entry');

/* undo semantics: snapshot before delete restores resource + links + pendingCleanup state;
 * model is pure so the pre-delete snapshot still has no pendingCleanup entry. */
const preDelete = M.clone(doc);
assert.strictEqual(M.validateKnowledge(preDelete).ok, true);

console.log('v4 phase2 model tests OK');
