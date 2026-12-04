import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const req = createRequire(import.meta.url);
const webRoot = path.resolve(process.cwd());
const ts = req(path.join(webRoot, 'node_modules', 'typescript'));
const React = req(path.join(webRoot, 'node_modules', 'react'));
const { createRoot } = req(path.join(webRoot, 'node_modules', 'react-dom/client'));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeDomEnv() {
  let doc;
  function makeNode(tag, textContent = '') {
    return {
      tagName: String(tag).toUpperCase(),
      nodeType: tag === '#text' ? 3 : tag === '#comment' ? 8 : 1,
      textContent,
      style: {},
      children: [],
      childNodes: [],
      attributes: new Map(),
      get ownerDocument() { return doc; },
      appendChild(c) { this.children.push(c); this.childNodes.push(c); c.parentNode = this; return c; },
      removeChild(c) { this.children = this.children.filter((x) => x !== c); this.childNodes = this.childNodes.filter((x) => x !== c); return c; },
      insertBefore(c, ref) {
        const i = this.childNodes.indexOf(ref);
        if (i === -1) return this.appendChild(c);
        this.childNodes.splice(i, 0, c);
        this.children.splice(i, 0, c);
        c.parentNode = this;
        return c;
      },
      setAttribute(k, v) { this.attributes.set(k, String(v)); },
      removeAttribute(k) { this.attributes.delete(k); },
      addEventListener() {},
      removeEventListener() {},
      contains() { return false; },
      focus() {},
    };
  }

  doc = {
    nodeType: 9,
    visibilityState: 'visible',
    createElement: (t) => makeNode(t),
    createElementNS: (_ns, t) => makeNode(t),
    createTextNode: (t) => makeNode('#text', String(t)),
    createComment: (t) => makeNode('#comment', String(t)),
    addEventListener() {},
    removeEventListener() {},
    body: makeNode('body'),
  };
  const win = {
    document: doc,
    HTMLIFrameElement: class HTMLIFrameElement {},
    setInterval: () => 1,
    clearInterval: () => {},
    addEventListener() {},
    removeEventListener() {},
  };
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = win;
  globalThis.document = doc;

  function findButtons(node, out = []) {
    if (!node) return out;
    if (node.tagName === 'BUTTON') out.push(node);
    for (const c of node.childNodes || []) findButtons(c, out);
    return out;
  }

  function collectText(node) {
    if (!node) return '';
    if (node.nodeType === 3) return node.textContent || '';
    const inner = (node.childNodes || []).map(collectText).join(' ');
    return inner || node.textContent || '';
  }

  function clickButton(btn) {
    const k = Object.keys(btn).find((x) => x.startsWith('__reactProps$'));
    if (k && typeof btn[k]?.onClick === 'function') {
      btn[k].onClick({ preventDefault() {}, stopPropagation() {} });
    }
  }

  return {
    rootEl: makeNode('div'),
    findButtons,
    collectText,
    clickButton,
    restore() {
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
    },
  };
}

function loadNotificationModule(apiStub) {
  const fullPath = path.resolve(webRoot, 'src/components/notifications/NotificationCentre.tsx');
  const src = fs.readFileSync(fullPath, 'utf8');
  const compiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = new Module(fullPath);
  const customRequire = (id) => {
    if (id === 'react') return React;
    if (id === 'lucide-react') return new Proxy({}, { get: () => () => null });
    if (id === '@/lib/api') return apiStub;
    if (id === '@/lib/citizenStorage') return { formatRelativeIstTime: () => '2m ago' };
    return req(id);
  };
  mod.exports = {};
  const fn = new Function('exports', 'require', 'module', compiled);
  fn(mod.exports, customRequire, mod);
  return mod.exports;
}

test('NotificationCentre helpers format unread badges and priorities accurately', () => {
  const mod = loadNotificationModule({});
  assert.equal(mod.formatNotificationBadgeCount(0), '');
  assert.equal(mod.formatNotificationBadgeCount(4), '4');
  assert.equal(mod.formatNotificationBadgeCount(120), '99+');
  assert.equal(mod.getPriorityBadgeStyle('urgent').label, 'URGENT');
  assert.equal(mod.getCategoryLabel('road_closure'), 'Road Closure');
});

test('NotificationBell loads unread inbox, opens panel, marks read, and deep-links cleanly', async () => {
  const dom = makeDomEnv();
  try {
    let readCalls = 0;
    let markAllCalls = 0;
    let navigatedItem = null;
    const sampleItems = [
      {
        id: 'notif-1',
        recipientRecordId: 'rec-1',
        eventKey: 'road_closure.recorded:r1',
        eventType: 'road_closure.recorded',
        title: 'Verified Road Closure (Ward F/S)',
        message: 'Safe routing excludes Hindmata lane.',
        priority: 'urgent',
        category: 'road_closure',
        targetWorkspace: 'all',
        reportId: 'rep-101',
        incidentId: null,
        ward: 'F/S',
        sourceVerificationStatus: 'verified',
        isRead: false,
        createdAt: new Date().toISOString(),
      },
    ];

    const { NotificationBell } = loadNotificationModule({
      initNotificationSession: async () => ({
        registered: false,
        activeDeviceCount: 0,
        devices: [],
        preferences: { notificationsEnabled: true, pushEnabled: false, subscribedWards: ['F/S'], enabledCategories: [] },
      }),
      fetchCitizenInbox: async () => ({
        items: sampleItems,
        unreadCount: 1,
        total: 1,
        hasMore: false,
      }),
      markCitizenNotificationRead: async () => { readCalls += 1; },
      markAllCitizenNotificationsRead: async () => { markAllCalls += 1; return { markedRead: 1 }; },
      archiveCitizenNotification: async () => {},
      fetchOperatorNotifications: async () => ({ items: [], unreadCount: 0, total: 0, hasMore: false }),
      markOperatorNotificationRead: async () => {},
      markAllOperatorNotificationsRead: async () => ({ markedRead: 0 }),
      archiveOperatorNotification: async () => {},
    });

    const root = createRoot(dom.rootEl);
    await React.act(async () => {
      root.render(
        React.createElement(NotificationBell, {
          workspace: 'citizen',
          onNavigateNotification: (it) => { navigatedItem = it; },
        })
      );
      await new Promise((r) => setTimeout(r, 20));
    });

    const bellBtn = dom.findButtons(dom.rootEl).find((b) => (b.attributes.get('aria-label') || '').includes('Open notifications'));
    assert.ok(bellBtn, 'Bell trigger button must render');
    assert.ok(dom.collectText(bellBtn).includes('1'), 'Unread badge should display 1');

    // Open popover dialog
    await React.act(async () => {
      dom.clickButton(bellBtn);
      await new Promise((r) => setTimeout(r, 20));
    });

    const dialogText = dom.collectText(dom.rootEl);
    assert.ok(dialogText.includes('Verified Road Closure (Ward F/S)'));
    assert.ok(dialogText.includes('Safe routing excludes Hindmata lane.'));

    // Click Inspect deep-link -> should mark read + call onNavigateNotification
    const inspectBtn = dom.findButtons(dom.rootEl).find((b) => dom.collectText(b).includes('Inspect'));
    assert.ok(inspectBtn);
    await React.act(async () => {
      dom.clickButton(inspectBtn);
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(readCalls, 1);
    assert.equal(navigatedItem?.id, 'notif-1');
    assert.equal(markAllCalls, 0);

    await React.act(async () => {
      root.unmount();
    });
  } finally {
    dom.restore();
  }
});

test('NotificationBell surfaces operator 401/403 authorization error honestly without crashes', async () => {
  const dom = makeDomEnv();
  try {
    const { NotificationBell } = loadNotificationModule({
      fetchOperatorNotifications: async () => { throw new Error('API 401: Unauthorized'); },
    });
    const root = createRoot(dom.rootEl);
    await React.act(async () => {
      root.render(React.createElement(NotificationBell, { workspace: 'civic', enabled: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    const bellBtn = dom.findButtons(dom.rootEl)[0];
    await React.act(async () => {
      dom.clickButton(bellBtn);
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.ok(dom.collectText(dom.rootEl).includes('Authorised session required'));
    await React.act(async () => {
      root.unmount();
    });
  } finally {
    dom.restore();
  }
});
