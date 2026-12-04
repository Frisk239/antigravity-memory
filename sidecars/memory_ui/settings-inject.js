(() => {
  'use strict';

  const STYLE_ID = 'ag-mem-settings-style';
  const NAV_BTN_ID = 'ag-mem-nav-btn';
  const NAV_WRAP_ID = 'ag-mem-nav-wrap';
  const PANE_ID = 'ag-mem-settings-pane';

  // Ordered priority so "记忆管理" is placed right below "浏览器" / "Browser"
  // instead of matching "通用" first in DOM order.
  const ANCHOR_PRIORITY = [
    ['浏览器', 'Browser'],
    ['模型配置', 'Model Configuration', 'Models'],
    ['外观', '外觀', 'Appearance'],
    ['通用', 'General'],
  ];

  const TYPE_LABELS = {
    index: { label: '索引', bg: 'rgba(56,189,248,0.14)', fg: '#38bdf8' },
    project: { label: '项目', bg: 'rgba(129,140,248,0.14)', fg: '#818cf8' },
    feedback: { label: '规范', bg: 'rgba(251,191,36,0.14)', fg: '#f59e0b' },
    user: { label: '偏好', bg: 'rgba(52,211,153,0.14)', fg: '#10b981' },
    reference: { label: '参考', bg: 'rgba(192,132,252,0.14)', fg: '#a855f7' },
  };

  const NEW_TYPE_OPTIONS = [
    { value: 'project', label: 'project（项目）', desc: '项目架构、约定、关键决策与长期事实' },
    { value: 'feedback', label: 'feedback（规范）', desc: '用户纠错、流程红线与操作准则' },
    { value: 'user', label: 'user（偏好）', desc: '沟通风格、角色背景与个人习惯' },
    { value: 'reference', label: 'reference（参考）', desc: '测试环境、文档入口与外部资源指针' },
  ];

  const ICONS = {
    refresh:
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>',
    sparkle:
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/></svg>',
    plus:
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    folder:
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    trash:
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>',
    search:
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
    file:
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
    history:
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>',
    chevron:
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
    check:
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  };

  // Tear down any previous injected version cleanly before re-mounting.
  if (typeof window.__AG_MEM_TEARDOWN__ === 'function') {
    try {
      window.__AG_MEM_TEARDOWN__();
    } catch {
      // Ignore cleanup errors from older versions.
    }
  } else {
    document.getElementById(STYLE_ID)?.remove();
    document.getElementById(NAV_WRAP_ID)?.remove();
    document.getElementById(NAV_BTN_ID)?.remove();
    document.getElementById(PANE_ID)?.remove();
  }

  let state = {
    loaded: false,
    config: null,
    projects: [],
    models: { raw: [], families: [] },
    activeExtractModelId: '',
    activeDreamModelId: '',
    selectedProjectId: '',
    selectedSnapshotId: '',
    files: [],
    dreamState: {},
    snapshots: [],
    logs: [],
    showLogs: false,
    search: '',
    activeFile: null,
    editingContent: '',
    busy: false,
    toast: '',
    showNewModal: false,
    newTitle: '',
    newType: 'project',
    newDesc: '',
    newBody: '',
    openDropdown: null,
    confirmRemoveProject: false,
    userPickedProject: false,
  };

  const boundDialogs = new Map();

  function apiFetch(pathAndQuery, opts = {}) {
    const base = window.__AG_MEM_API_URL__;
    const token = window.__AG_MEM_TOKEN__;
    return fetch(`${base}${pathAndQuery}`, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        'X-AgMem-Token': token,
        ...(opts.headers || {}),
      },
    }).then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    });
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${NAV_BTN_ID} {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        padding: 7px 10px;
        border: 0;
        border-radius: 7px;
        background: transparent;
        color: inherit;
        font-size: 13px;
        text-align: left;
        cursor: pointer;
        opacity: 0.84;
        box-sizing: border-box;
        transition: background-color 120ms ease, opacity 120ms ease;
      }
      #${NAV_BTN_ID}:hover { background: rgba(128, 128, 128, 0.12); opacity: 1; }
      #${NAV_BTN_ID}.ag-mem-active { background: rgba(128, 128, 128, 0.22); font-weight: 600; opacity: 1; }
      [data-agmem-dimmed="1"] {
        background-color: transparent !important;
        background-image: none !important;
        box-shadow: none !important;
        opacity: 0.74 !important;
      }
      #${PANE_ID} {
        --agmem-popover-bg: #181a1f;
        --agmem-popover-border: rgba(255, 255, 255, 0.12);
        --agmem-popover-shadow: 0 12px 32px rgba(0, 0, 0, 0.48), 0 2px 8px rgba(0, 0, 0, 0.28);
        --agmem-item-hover: rgba(255, 255, 255, 0.07);
        --agmem-item-active: rgba(255, 255, 255, 0.11);
        display: none;
        flex-direction: column;
        gap: 16px;
        padding: 26px 32px 44px;
        width: 100%;
        max-width: 760px;
        height: 100%;
        max-height: 100%;
        min-height: 0;
        flex: 1 1 auto;
        overflow-y: auto;
        overflow-x: hidden;
        overscroll-behavior: contain;
        box-sizing: border-box;
        color: var(--foreground, inherit);
        color-scheme: inherit;
        font-family: inherit;
      }
      #${PANE_ID}::-webkit-scrollbar { width: 7px; }
      #${PANE_ID}::-webkit-scrollbar-track { background: transparent; }
      #${PANE_ID}::-webkit-scrollbar-thumb {
        background: rgba(128, 128, 128, 0.32);
        border-radius: 999px;
      }
      #${PANE_ID}::-webkit-scrollbar-thumb:hover {
        background: rgba(128, 128, 128, 0.5);
      }
      #${PANE_ID}.ag-mem-visible { display: flex; }
      #${PANE_ID} > * { flex-shrink: 0; }
      #${PANE_ID} .ag-mem-header {
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding-right: 44px;
        margin-bottom: 2px;
      }
      #${PANE_ID} .ag-mem-header-top {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      #${PANE_ID} .ag-mem-h1 { font-size: 20px; font-weight: 600; margin: 0; letter-spacing: -0.01em; line-height: 1.3; }
      #${PANE_ID} .ag-mem-pill {
        font-size: 11px;
        padding: 2px 8px;
        border-radius: 999px;
        border: 1px solid var(--border, rgba(128, 128, 128, 0.24));
        background: rgba(128, 128, 128, 0.08);
        opacity: 0.76;
      }
      #${PANE_ID} .ag-mem-card {
        border: 1px solid var(--border, rgba(128, 128, 128, 0.2));
        border-radius: 10px;
        background: rgba(128, 128, 128, 0.05);
        padding: 14px 16px;
      }
      #${PANE_ID} .ag-mem-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
      #${PANE_ID} .ag-mem-muted { font-size: 12px; opacity: 0.64; line-height: 1.48; }
      #${PANE_ID} .ag-mem-switch {
        position: relative; width: 38px; height: 22px; border-radius: 999px; border: 0;
        background: rgba(128, 128, 128, 0.35); cursor: pointer; flex-shrink: 0;
        transition: background-color 150ms ease;
      }
      #${PANE_ID} .ag-mem-switch[aria-checked="true"] { background: #3b82f6; }
      #${PANE_ID} .ag-mem-switch::after {
        content: ""; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px;
        border-radius: 50%; background: #fff; transition: transform 150ms ease;
      }
      #${PANE_ID} .ag-mem-switch[aria-checked="true"]::after { transform: translateX(16px); }
      #${PANE_ID} .ag-mem-input {
        height: 32px; padding: 0 10px; border-radius: 8px;
        border: 1px solid var(--border, rgba(128, 128, 128, 0.24));
        background: rgba(128, 128, 128, 0.07);
        color: inherit; font-size: 12.5px; outline: none;
        box-sizing: border-box;
        transition: border-color 120ms ease, background-color 120ms ease;
      }
      #${PANE_ID} .ag-mem-input:focus {
        border-color: rgba(59, 130, 246, 0.65);
        background: rgba(128, 128, 128, 0.1);
      }
      #${PANE_ID} .ag-mem-num {
        width: 50px; height: 25px; padding: 0 6px; margin: 0 4px; text-align: center;
        border-radius: 6px; font-size: 12px;
      }
      #${PANE_ID} .ag-mem-search-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
      }
      #${PANE_ID} .ag-mem-search-icon {
        position: absolute;
        left: 9px;
        display: inline-flex;
        opacity: 0.5;
        pointer-events: none;
      }
      #${PANE_ID} .ag-mem-search-wrap .ag-mem-input {
        padding-left: 28px;
        width: 196px;
      }
      /* Custom Antigravity-native Popover Dropdown */
      #${PANE_ID} .ag-mem-dd {
        position: relative;
        display: inline-flex;
        align-items: center;
      }
      #${PANE_ID} .ag-mem-dd.full { width: 100%; max-width: 340px; }
      #${PANE_ID} .ag-mem-dd-trigger {
        display: inline-flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        height: 32px;
        min-width: 84px;
        padding: 0 10px 0 11px;
        border-radius: 8px;
        border: 1px solid var(--border, rgba(128, 128, 128, 0.24));
        background: rgba(128, 128, 128, 0.08);
        color: inherit;
        font-size: 12.5px;
        font-weight: 500;
        cursor: pointer;
        box-sizing: border-box;
        transition: background-color 120ms ease, border-color 120ms ease;
      }
      #${PANE_ID} .ag-mem-dd.full .ag-mem-dd-trigger { width: 100%; }
      #${PANE_ID} .ag-mem-dd.sm .ag-mem-dd-trigger { height: 28px; font-size: 11.5px; padding: 0 8px 0 9px; }
      #${PANE_ID} .ag-mem-dd-trigger:hover {
        background: rgba(128, 128, 128, 0.14);
        border-color: rgba(128, 128, 128, 0.36);
      }
      #${PANE_ID} .ag-mem-dd.open .ag-mem-dd-trigger {
        background: rgba(128, 128, 128, 0.16);
        border-color: rgba(128, 128, 128, 0.45);
      }
      #${PANE_ID} .ag-mem-dd-label {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #${PANE_ID} .ag-mem-dd-chev {
        display: inline-flex;
        flex-shrink: 0;
        opacity: 0.6;
        transition: transform 140ms ease;
      }
      #${PANE_ID} .ag-mem-dd.open .ag-mem-dd-chev { transform: rotate(180deg); opacity: 0.9; }
      #${PANE_ID} .ag-mem-dd-menu {
        position: absolute;
        top: calc(100% + 6px);
        z-index: 9999;
        min-width: 176px;
        max-width: 340px;
        max-height: 270px;
        overflow-y: auto;
        padding: 5px;
        border-radius: 10px;
        border: 1px solid var(--agmem-popover-border);
        background: var(--agmem-popover-bg);
        box-shadow: var(--agmem-popover-shadow);
        display: flex;
        flex-direction: column;
        gap: 2px;
        box-sizing: border-box;
      }
      #${PANE_ID} .ag-mem-dd-menu.align-right { right: 0; left: auto; }
      #${PANE_ID} .ag-mem-dd-menu.align-left { left: 0; right: auto; min-width: 260px; max-width: 390px; }
      #${PANE_ID} .ag-mem-dd-menu::-webkit-scrollbar { width: 6px; }
      #${PANE_ID} .ag-mem-dd-menu::-webkit-scrollbar-thumb {
        background: rgba(128, 128, 128, 0.3);
        border-radius: 999px;
      }
      #${PANE_ID} .ag-mem-dd-opt {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        width: 100%;
        padding: 7px 10px;
        border: 0;
        border-radius: 7px;
        background: transparent;
        color: inherit;
        text-align: left;
        cursor: pointer;
        box-sizing: border-box;
        transition: background-color 100ms ease;
      }
      #${PANE_ID} .ag-mem-dd-opt:hover { background: var(--agmem-item-hover); }
      #${PANE_ID} .ag-mem-dd-opt.selected { background: var(--agmem-item-active); }
      #${PANE_ID} .ag-mem-dd-opt-text {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
        flex: 1;
      }
      #${PANE_ID} .ag-mem-dd-opt-title {
        font-size: 12.5px;
        font-weight: 500;
        line-height: 1.35;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #${PANE_ID} .ag-mem-dd-opt-desc {
        font-size: 11px;
        opacity: 0.56;
        line-height: 1.35;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #${PANE_ID} .ag-mem-dd-check {
        display: inline-flex;
        flex-shrink: 0;
        opacity: 0.92;
      }
      #${PANE_ID} .ag-mem-btn {
        height: 31px; padding: 0 11px; border-radius: 8px;
        border: 1px solid var(--border, rgba(128, 128, 128, 0.24));
        background: rgba(128, 128, 128, 0.08);
        color: inherit; font-size: 12px; font-weight: 500; cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center; gap: 5px; white-space: nowrap;
        transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, opacity 120ms ease;
      }
      #${PANE_ID} .ag-mem-btn:hover:not(:disabled) { background: rgba(128, 128, 128, 0.16); }
      #${PANE_ID} .ag-mem-btn:disabled { opacity: 0.45; cursor: not-allowed; }
      #${PANE_ID} .ag-mem-btn.icon-only { width: 32px; height: 32px; padding: 0; }
      #${PANE_ID} .ag-mem-btn.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
      #${PANE_ID} .ag-mem-btn.primary:hover:not(:disabled) { background: #1d4ed8; border-color: #1d4ed8; }
      #${PANE_ID} .ag-mem-btn.danger { color: #ef4444; border-color: rgba(239, 68, 68, 0.35); }
      #${PANE_ID} .ag-mem-btn.ghost-del {
        width: 28px; height: 28px; padding: 0; border-color: transparent; background: transparent;
        opacity: 0.52;
      }
      #${PANE_ID} .ag-mem-btn.ghost-del:hover {
        opacity: 1; color: #ef4444; background: rgba(239, 68, 68, 0.12); border-color: rgba(239, 68, 68, 0.28);
      }
      #${PANE_ID} .ag-mem-section-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        padding: 2px 2px 0;
      }
      #${PANE_ID} .ag-mem-section-title { font-size: 12.5px; font-weight: 600; opacity: 0.85; }
      #${PANE_ID} .ag-mem-list {
        display: flex; flex-direction: column;
        border: 1px solid var(--border, rgba(128, 128, 128, 0.2));
        border-radius: 10px; overflow: hidden;
        background: rgba(128, 128, 128, 0.03);
      }
      #${PANE_ID} .ag-mem-item {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 11px 14px; border-bottom: 1px solid rgba(128, 128, 128, 0.13);
        cursor: pointer; transition: background-color 120ms ease;
      }
      #${PANE_ID} .ag-mem-item:last-child { border-bottom: 0; }
      #${PANE_ID} .ag-mem-item:hover { background: rgba(128, 128, 128, 0.08); }
      #${PANE_ID} .ag-mem-badge { font-size: 10.5px; font-weight: 600; padding: 2px 6px; border-radius: 5px; flex-shrink: 0; }
      #${PANE_ID} .ag-mem-editor {
        width: 100%; min-height: 220px; padding: 10px 12px; border-radius: 8px;
        border: 1px solid var(--border, rgba(128, 128, 128, 0.26));
        background: rgba(128, 128, 128, 0.07);
        color: inherit; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px; line-height: 1.55; resize: vertical; box-sizing: border-box;
      }
      #${PANE_ID} .ag-mem-toast {
        font-size: 12px; padding: 8px 12px; border-radius: 8px;
        background: rgba(59, 130, 246, 0.15); border: 1px solid rgba(59, 130, 246, 0.34);
      }
      #${PANE_ID} .ag-mem-log-toggle {
        display: flex; align-items: center; justify-content: space-between; width: 100%;
        background: transparent; border: 0; color: inherit; cursor: pointer; padding: 0;
        font-size: 12.5px; font-weight: 500; opacity: 0.82;
      }
      #${PANE_ID} .ag-mem-log-toggle:hover { opacity: 1; }
      #${PANE_ID} .ag-mem-chevron { display: inline-flex; transition: transform 150ms ease; }
      #${PANE_ID} .ag-mem-chevron.open { transform: rotate(180deg); }
      #${PANE_ID} .ag-mem-log-box {
        margin-top: 10px;
        max-height: 180px;
        overflow-y: auto;
        border-radius: 7px;
        border: 1px solid rgba(128, 128, 128, 0.18);
        background: rgba(128, 128, 128, 0.06);
        padding: 8px 10px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11px;
        line-height: 1.55;
      }
      #${PANE_ID} .ag-mem-log-line {
        padding: 2px 0;
        border-bottom: 1px dashed rgba(128, 128, 128, 0.12);
        word-break: break-all;
      }
      #${PANE_ID} .ag-mem-log-line:last-child { border-bottom: 0; }
      #${PANE_ID} .ag-mem-log-line.ok { color: #22c55e; }
      #${PANE_ID} .ag-mem-log-line.err { color: #ef4444; }
      #${PANE_ID} .ag-mem-log-line.warn { color: #f59e0b; }
      #${PANE_ID} .ag-mem-log-line.info { color: #38bdf8; }
      #${PANE_ID} .ag-mem-log-line.muted { opacity: 0.56; }
      #${PANE_ID} .ag-mem-warn-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        padding: 10px 13px;
        border-radius: 9px;
        border: 1px solid rgba(245, 158, 11, 0.35);
        background: rgba(245, 158, 11, 0.08);
        font-size: 12px;
      }
    `;
    document.head.appendChild(style);
  }

  function parseRgb(bg) {
    const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/.exec(bg || '');
    if (!m) return null;
    const a = m[4] === undefined ? 1 : Number(m[4]);
    if (a === 0) return null;
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
  }

  function syncThemeSurface(dlg, pane) {
    if (!dlg || !pane) return;
    let rgb = null;
    let cur = dlg;
    while (cur && cur instanceof Element) {
      try {
        rgb = parseRgb(window.getComputedStyle(cur).backgroundColor);
        if (rgb) break;
      } catch {
        break;
      }
      cur = cur.parentElement;
    }
    if (!rgb) return;
    const lum = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
    if (lum < 0.5) {
      const pr = Math.min(255, rgb.r + 10);
      const pg = Math.min(255, rgb.g + 10);
      const pb = Math.min(255, rgb.b + 13);
      pane.style.setProperty('--agmem-popover-bg', `rgb(${pr}, ${pg}, ${pb})`);
      pane.style.setProperty('--agmem-popover-border', 'rgba(255, 255, 255, 0.12)');
      pane.style.setProperty('--agmem-popover-shadow', '0 14px 36px rgba(0, 0, 0, 0.52), 0 2px 8px rgba(0, 0, 0, 0.3)');
      pane.style.setProperty('--agmem-item-hover', 'rgba(255, 255, 255, 0.07)');
      pane.style.setProperty('--agmem-item-active', 'rgba(255, 255, 255, 0.11)');
    } else {
      pane.style.setProperty('--agmem-popover-bg', '#ffffff');
      pane.style.setProperty('--agmem-popover-border', 'rgba(15, 23, 42, 0.12)');
      pane.style.setProperty('--agmem-popover-shadow', '0 12px 28px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.06)');
      pane.style.setProperty('--agmem-item-hover', 'rgba(15, 23, 42, 0.05)');
      pane.style.setProperty('--agmem-item-active', 'rgba(15, 23, 42, 0.09)');
    }
  }

  function formatDate(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return `${m}月${day}日 ${hh}:${mm}`;
    } catch {
      return iso;
    }
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function classifyLogLine(line) {
    if (/\berror\b|\bunparseable\b/i.test(line)) return 'err';
    if (/\bcompact-reinject\b/i.test(line)) return 'info';
    if (/\bdeferred\b/i.test(line)) return 'muted';
    if (/\bcoalesced\b|\bskipped\b/i.test(line)) return 'warn';
    if (/\bextract ok\b|\bdream ok\b/i.test(line)) return 'ok';
    return '';
  }

  function findFamilyAndEffort(modelId, families) {
    for (const fam of families) {
      for (const ef of fam.efforts) {
        if (ef.id === modelId) return { family: fam.family, effort: ef.effort, id: ef.id };
      }
    }
    const first = families[0];
    if (!first) return { family: '', effort: '', id: modelId || '' };
    const firstEff = first.efforts[0] || { effort: '', id: '' };
    return { family: first.family, effort: firstEff.effort, id: firstEff.id };
  }

  function renderDropdown({
    id,
    value,
    options,
    placeholder = '请选择',
    align = 'right',
    full = false,
    small = false,
    leadingIcon = '',
    disabled = false,
  }) {
    const isOpen = state.openDropdown === id && !disabled;
    const selected = options.find((o) => o.value === value) || options[0] || null;
    const triggerLabel = selected ? selected.triggerLabel || selected.label : placeholder;
    const classes = ['ag-mem-dd', isOpen ? 'open' : '', full ? 'full' : '', small ? 'sm' : '']
      .filter(Boolean)
      .join(' ');
    const menuHtml = isOpen
      ? `<div class="ag-mem-dd-menu ${align === 'left' ? 'align-left' : 'align-right'}" role="listbox">
          ${
            options.length === 0
              ? `<div class="ag-mem-muted" style="padding:10px 12px;text-align:center">${escapeHtml(placeholder)}</div>`
              : options
                  .map((o) => {
                    const isSel = o.value === value;
                    return `
                      <button type="button" class="ag-mem-dd-opt ${isSel ? 'selected' : ''}" role="option" aria-selected="${isSel ? 'true' : 'false'}" data-agmem-dd-pick="${escapeHtml(id)}" data-agmem-dd-val="${escapeHtml(o.value)}">
                        <span class="ag-mem-dd-opt-text">
                          <span class="ag-mem-dd-opt-title">${escapeHtml(o.label)}</span>
                          ${o.desc ? `<span class="ag-mem-dd-opt-desc" title="${escapeHtml(o.desc)}">${escapeHtml(o.desc)}</span>` : ''}
                        </span>
                        ${isSel ? `<span class="ag-mem-dd-check">${ICONS.check}</span>` : ''}
                      </button>`;
                  })
                  .join('')
          }
        </div>`
      : '';

    return `
      <div class="${classes}" data-agmem-dd="${escapeHtml(id)}">
        <button type="button" class="ag-mem-dd-trigger" data-agmem-dd-toggle="${escapeHtml(id)}" aria-expanded="${isOpen ? 'true' : 'false'}" ${disabled ? 'disabled' : ''}>
          <span class="ag-mem-dd-label">${leadingIcon ? `<span style="display:inline-flex;opacity:0.72;flex-shrink:0">${leadingIcon}</span>` : ''}<span style="overflow:hidden;text-overflow:ellipsis">${escapeHtml(triggerLabel)}</span></span>
          <span class="ag-mem-dd-chev">${ICONS.chevron}</span>
        </button>
        ${menuHtml}
      </div>`;
  }

  function renderLinkedModelSelectors(prefix, selectedModelId, families) {
    if (!families || families.length === 0) {
      return `<span class="ag-mem-muted">未获取到 agy 模型列表</span>`;
    }
    const cur = findFamilyAndEffort(selectedModelId, families);
    const curFam = families.find((f) => f.family === cur.family) || families[0];
    const famOptions = families.map((f) => ({
      value: f.family,
      label: f.family,
      desc: f.efforts.map((e) => e.effort).join(' / '),
    }));
    const effOptions = (curFam.efforts || []).map((e) => ({
      value: e.id,
      label: e.effort,
      desc: e.id,
    }));
    return `
      ${renderDropdown({
        id: `${prefix}-family`,
        value: curFam.family,
        options: famOptions,
        align: 'right',
      })}
      ${renderDropdown({
        id: `${prefix}-effort`,
        value: cur.id,
        options: effOptions,
        align: 'right',
      })}
    `;
  }

  function showToast(msg) {
    state.toast = msg;
    renderPane();
    setTimeout(() => {
      if (state.toast === msg) {
        state.toast = '';
        renderPane();
      }
    }, 3500);
  }

  async function loadProjectLogs(projectId) {
    if (!projectId) {
      state.logs = [];
      return;
    }
    try {
      const data = await apiFetch(`/api/projects/${encodeURIComponent(projectId)}/logs?limit=20`);
      state.logs = Array.isArray(data.lines) ? data.lines : [];
    } catch {
      state.logs = [];
    }
  }

  async function loadProjectFiles(projectId) {
    const data = await apiFetch(`/api/projects/${encodeURIComponent(projectId)}/files`);
    state.files = data.files || [];
    state.dreamState = data.dreamState || {};
    state.snapshots = data.snapshots || [];
    if (!state.snapshots.some((s) => s.id === state.selectedSnapshotId)) {
      state.selectedSnapshotId = state.snapshots[0]?.id || '';
    }
    if (state.showLogs) {
      await loadProjectLogs(projectId);
    }
  }

  function normalizeWorkspaceText(s) {
    return String(s || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  }

  function detectActiveWorkspaceHints() {
    const hints = [];
    const pushHint = (raw) => {
      const cleaned = String(raw || '').trim();
      if (!cleaned || cleaned.length > 260) return;
      if (!hints.includes(cleaned)) hints.push(cleaned);
    };

    // 1. Inspect Antigravity's top breadcrumb / header bar (e.g. "xtc-strategic / 单位处理功能测试" or "c:\Users\...\ / ...")
    try {
      const topCandidates = document.querySelectorAll('header, [role="banner"], nav, div, span');
      for (const el of topCandidates) {
        if (el.closest('[role="dialog"]')) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top < 0 || rect.top > 90 || rect.height === 0 || rect.height > 48 || rect.left < 120) continue;
        const text = (el.textContent || '').trim();
        if (!text || text.length > 220 || !text.includes('/')) continue;
        const prefix = text.split(/\s*\/\s*/)[0].trim();
        if (prefix) pushHint(prefix);
        if (hints.length >= 4) break;
      }
    } catch {
      // Ignore DOM scan errors.
    }

    // 2. Fallback to document.title segments
    if (document.title) {
      for (const seg of document.title.split(/\s+[—–-]\s+|\s+\/\s+/)) {
        pushHint(seg);
      }
    }
    return hints;
  }

  function matchProjectFromActiveWorkspace(projects) {
    if (!Array.isArray(projects) || projects.length === 0) return '';
    const hints = detectActiveWorkspaceHints();
    if (hints.length === 0) return '';

    const normHints = hints.map(normalizeWorkspaceText).filter(Boolean);
    // Pass 1: exact normalized workspacePath match
    for (const h of normHints) {
      const exactPath = projects.find((p) => p.workspacePath && normalizeWorkspaceText(p.workspacePath) === h);
      if (exactPath) return exactPath.id;
    }
    // Pass 2: exact project name match (case-insensitive)
    for (const h of normHints) {
      const base = h.split('/').pop() || h;
      const exactName = projects.find((p) => normalizeWorkspaceText(p.name) === h || normalizeWorkspaceText(p.name) === base);
      if (exactName) return exactName.id;
    }
    return '';
  }

  async function loadAll(refreshModels = false) {
    state.busy = true;
    renderPane();
    try {
      if (refreshModels) await apiFetch('/api/models?refresh=1');
      const data = await apiFetch('/api/state');
      state.loaded = true;
      state.config = data.config;
      state.projects = data.projects || [];
      state.models = data.models || { raw: [], families: [] };
      state.activeExtractModelId = data.activeExtractModelId || '';
      state.activeDreamModelId = data.activeDreamModelId || '';
      const matchedActiveId = !state.userPickedProject ? matchProjectFromActiveWorkspace(state.projects) : '';
      if (matchedActiveId) {
        state.selectedProjectId = matchedActiveId;
      } else if (!state.selectedProjectId || !state.projects.some((p) => p.id === state.selectedProjectId)) {
        state.selectedProjectId = state.projects[0]?.id || '';
      }
      if (state.selectedProjectId) {
        await loadProjectFiles(state.selectedProjectId);
      } else {
        state.files = [];
        state.dreamState = {};
        state.snapshots = [];
        state.selectedSnapshotId = '';
        state.logs = [];
      }
    } catch (err) {
      showToast(`加载失败: ${err.message}`);
    } finally {
      state.busy = false;
      renderPane();
    }
  }

  function renderPane() {
    const pane = document.getElementById(PANE_ID);
    if (!pane || !pane.classList.contains('ag-mem-visible')) return;

    const cfg = state.config || {
      enabled: true,
      extractModelId: '',
      dreamSeparateModel: false,
      dreamModelId: '',
      dreamIntervalHours: 24,
      dreamMinSessions: 5,
    };
    const families = state.models?.families || [];
    const currentProject = state.projects.find((p) => p.id === state.selectedProjectId) || null;
    const q = state.search.trim().toLowerCase();
    const filteredFiles = state.files.filter(
      (f) =>
        !q ||
        f.filename.toLowerCase().includes(q) ||
        (f.name || '').toLowerCase().includes(q) ||
        (f.description || '').toLowerCase().includes(q)
    );

    const projectDropdownOptions = state.projects.map((p) => {
      const stale = !p.unassigned && p.workspaceExists === false;
      const baseDesc = p.workspacePath || '未归属工作区会话';
      return {
        value: p.id,
        triggerLabel: `${p.name} (${p.fileCount})${stale ? ' · 目录不存在' : ''}`,
        label: `${p.name} (${p.fileCount})${stale ? '（目录不存在）' : ''}`,
        desc: stale ? `${baseDesc} · 本地目录已不存在` : baseDesc,
      };
    });

    const snapshotDropdownOptions = (state.snapshots || []).map((s) => ({
      value: s.id,
      triggerLabel: s.id,
      label: s.id,
      desc: `${s.fileCount} 个记忆文件`,
    }));

    const dreamSummary = state.dreamState?.lastSummary
      ? `上次 Dream（${formatDate(state.dreamState.lastDreamAt)}）：${state.dreamState.lastSummary}`
      : '尚未执行过 Dream 睡眠整理';

    pane.innerHTML = `
      <div class="ag-mem-header">
        <div class="ag-mem-header-top">
          <h2 class="ag-mem-h1">记忆</h2>
          <span class="ag-mem-pill">工作区物理隔离</span>
        </div>
        <div class="ag-mem-muted">管理各工作区的长期上下文记忆、后台增量蒸馏模型与 Dream 睡眠整理策略。</div>
      </div>

      ${state.toast ? `<div class="ag-mem-toast">${escapeHtml(state.toast)}</div>` : ''}

      <div class="ag-mem-card">
        <div class="ag-mem-row">
          <div>
            <div style="font-size:13.5px;font-weight:600">工作区记忆</div>
            <div class="ag-mem-muted">按 Antigravity 工作区 100% 物理隔离保存并复用长期上下文，新会话与 /compact 后自动生效。</div>
          </div>
          <button class="ag-mem-switch" role="switch" aria-checked="${cfg.enabled ? 'true' : 'false'}" data-agmem-action="toggle-enabled"></button>
        </div>
      </div>

      <div class="ag-mem-card" style="display:flex;flex-direction:column;gap:12px">
        <div class="ag-mem-row">
          <div style="font-size:13px;font-weight:600">蒸馏模型与思考强度</div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            ${renderLinkedModelSelectors('extract', cfg.extractModelId || state.activeExtractModelId, families)}
            <button class="ag-mem-btn icon-only" data-agmem-action="refresh-models" title="刷新 agy 可用模型列表">${ICONS.refresh}</button>
          </div>
        </div>
        <div class="ag-mem-row">
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer">
            <input type="checkbox" data-agmem-action="toggle-separate-dream" ${cfg.dreamSeparateModel ? 'checked' : ''} />
            为 Dream 睡眠整理单独指定模型
          </label>
          ${
            cfg.dreamSeparateModel
              ? `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${renderLinkedModelSelectors('dream', cfg.dreamModelId || state.activeDreamModelId, families)}</div>`
              : `<span class="ag-mem-muted">当前 Dream 共用蒸馏模型</span>`
          }
        </div>
        <div class="ag-mem-row" style="padding-top:8px;border-top:1px solid rgba(128,128,128,0.14)">
          <div class="ag-mem-muted">
            自动 Dream 门控：每
            <input type="number" min="1" max="720" value="${cfg.dreamIntervalHours}" data-agmem-cfg="dreamIntervalHours" class="ag-mem-input ag-mem-num" />
            小时且新增
            <input type="number" min="1" max="100" value="${cfg.dreamMinSessions}" data-agmem-cfg="dreamMinSessions" class="ag-mem-input ag-mem-num" />
            个会话
          </div>
          <button class="ag-mem-btn primary" data-agmem-action="run-dream" ${!currentProject || state.busy ? 'disabled' : ''}>${ICONS.sparkle}<span>立即睡眠整理 (Dream)</span></button>
        </div>
      </div>

      ${
        !cfg.enabled
          ? `<div class="ag-mem-card ag-mem-muted">工作区记忆当前已关闭，打开上方开关即可管理项目记忆文件。</div>`
          : `
        <div class="ag-mem-row">
          <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:220px">
            ${renderDropdown({
              id: 'project',
              value: state.selectedProjectId,
              options: projectDropdownOptions,
              placeholder: '暂无已记录项目（开启任意对话后自动创建）',
              align: 'left',
              full: true,
              leadingIcon: ICONS.folder,
              disabled: projectDropdownOptions.length === 0,
            })}
            <span class="ag-mem-muted" style="white-space:nowrap">${state.files.length} 条记忆</span>
          </div>
          <div class="ag-mem-search-wrap">
            <span class="ag-mem-search-icon">${ICONS.search}</span>
            <input type="search" class="ag-mem-input" placeholder="搜索记忆文件..." value="${escapeHtml(state.search)}" data-agmem-action="search" />
          </div>
        </div>

        ${
          currentProject && !currentProject.unassigned && currentProject.workspaceExists === false
            ? `<div class="ag-mem-warn-banner">
                <div style="min-width:0;flex:1">
                  <div style="font-weight:600;color:#f59e0b">本地工作区目录已不存在</div>
                  <div class="ag-mem-muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(currentProject.workspacePath || currentProject.id)}">${escapeHtml(currentProject.workspacePath || currentProject.id)}</div>
                </div>
                <div style="display:flex;align-items:center;gap:6px">
                  ${
                    state.confirmRemoveProject
                      ? `<button class="ag-mem-btn" style="height:28px" data-agmem-action="cancel-remove-project">取消</button>
                         <button class="ag-mem-btn danger" style="height:28px" data-agmem-action="confirm-remove-project">确认彻底删除</button>`
                      : `<button class="ag-mem-btn danger" style="height:28px" data-agmem-action="ask-remove-project">清理此项目记忆</button>`
                  }
                </div>
              </div>`
            : ''
        }

        <div class="ag-mem-section-bar">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;flex-wrap:wrap">
            <span class="ag-mem-section-title">文件</span>
            ${
              currentProject
                ? `<span class="ag-mem-muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:300px" title="${escapeHtml(dreamSummary)}">${escapeHtml(dreamSummary)}</span>`
                : ''
            }
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            ${
              currentProject && state.snapshots.length > 0
                ? `${renderDropdown({
                    id: 'snapshot',
                    value: state.selectedSnapshotId,
                    options: snapshotDropdownOptions,
                    align: 'right',
                    small: true,
                  })}
                   <button class="ag-mem-btn" style="height:28px;font-size:11.5px" data-agmem-action="restore-snap" title="恢复选中快照">${ICONS.history}<span>恢复</span></button>`
                : ''
            }
            <button class="ag-mem-btn" style="height:28px" data-agmem-action="new-file" ${!currentProject ? 'disabled' : ''}>${ICONS.plus}<span>新建</span></button>
            <button class="ag-mem-btn" style="height:28px" data-agmem-action="open-folder" ${!currentProject ? 'disabled' : ''} title="在文件资源管理器中打开记忆目录">${ICONS.folder}<span>打开目录</span></button>
            <button class="ag-mem-btn icon-only" style="height:28px;width:28px" data-agmem-action="refresh" title="刷新记忆列表">${ICONS.refresh}</button>
          </div>
        </div>

        ${
          state.showNewModal
            ? `<div class="ag-mem-card" style="display:flex;flex-direction:column;gap:9px">
                <div style="font-weight:600;font-size:13px">新建项目记忆</div>
                <div class="ag-mem-row" style="gap:8px;flex-wrap:nowrap">
                  <input class="ag-mem-input" id="ag-mem-new-title" value="${escapeHtml(state.newTitle)}" placeholder="标题（如：测试环境规范）" style="flex:1;min-width:0" />
                  ${renderDropdown({
                    id: 'new-type',
                    value: state.newType,
                    options: NEW_TYPE_OPTIONS,
                    align: 'right',
                  })}
                </div>
                <input class="ag-mem-input" id="ag-mem-new-desc" value="${escapeHtml(state.newDesc)}" placeholder="一句话摘要（显示在 MEMORY.md 中，≤140字）" style="width:100%" />
                <textarea class="ag-mem-editor" id="ag-mem-new-body" style="min-height:110px" placeholder="正文内容（建议写清 Why 与 How to apply）...">${escapeHtml(state.newBody)}</textarea>
                <div class="ag-mem-row" style="justify-content:flex-end;gap:8px">
                  <button class="ag-mem-btn" data-agmem-action="cancel-new">取消</button>
                  <button class="ag-mem-btn primary" data-agmem-action="create-file">保存记忆</button>
                </div>
              </div>`
            : ''
        }

        ${
          state.activeFile
            ? `<div class="ag-mem-card" style="display:flex;flex-direction:column;gap:8px">
                <div class="ag-mem-row">
                  <div style="display:flex;align-items:center;gap:6px;font-weight:600;font-size:13px">${ICONS.file}<span>${escapeHtml(state.activeFile.filename)}</span></div>
                  <div style="display:flex;gap:6px">
                    <button class="ag-mem-btn" data-agmem-action="close-editor">返回列表</button>
                    ${
                      state.activeFile.filename !== 'MEMORY.md'
                        ? `<button class="ag-mem-btn danger" data-agmem-action="delete-active">删除</button>`
                        : ''
                    }
                    <button class="ag-mem-btn primary" data-agmem-action="save-editor">保存修改</button>
                  </div>
                </div>
                <textarea class="ag-mem-editor" id="ag-mem-file-textarea">${escapeHtml(state.editingContent)}</textarea>
              </div>`
            : `<div class="ag-mem-list">
                ${
                  filteredFiles.length === 0
                    ? `<div style="padding:24px;text-align:center" class="ag-mem-muted">当前项目暂无记忆文件</div>`
                    : filteredFiles
                        .map((f) => {
                          const t = TYPE_LABELS[f.type] || TYPE_LABELS.project;
                          return `
                            <div class="ag-mem-item" data-agmem-open="${escapeHtml(f.filename)}">
                              <div style="min-width:0;flex:1">
                                <div style="display:flex;align-items:center;gap:7px">
                                  <span class="ag-mem-badge" style="background:${t.bg};color:${t.fg}">${t.label}</span>
                                  <span style="font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(f.filename)}</span>
                                </div>
                                <div class="ag-mem-muted" style="margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                                  ${escapeHtml(formatDate(f.updatedAt))}${f.description ? ` · ${escapeHtml(f.description)}` : ''}
                                </div>
                              </div>
                              ${
                                !f.isIndex
                                  ? `<button class="ag-mem-btn ghost-del" data-agmem-delete="${escapeHtml(f.filename)}" title="删除 ${escapeHtml(f.filename)}">${ICONS.trash}</button>`
                                  : ''
                              }
                            </div>`;
                        })
                        .join('')
                }
              </div>`
        }

        ${
          currentProject
            ? `<div class="ag-mem-card" style="padding:11px 15px">
                <button class="ag-mem-log-toggle" data-agmem-action="toggle-logs">
                  <span>后台活动日志${state.showLogs ? `（最近 ${state.logs.length} 条）` : ''}</span>
                  <span class="ag-mem-chevron ${state.showLogs ? 'open' : ''}">${ICONS.chevron}</span>
                </button>
                ${
                  state.showLogs
                    ? `<div class="ag-mem-log-box">
                        ${
                          state.logs.length === 0
                            ? `<div class="ag-mem-muted">暂无后台蒸馏或整理日志</div>`
                            : state.logs
                                .map(
                                  (line) =>
                                    `<div class="ag-mem-log-line ${classifyLogLine(line)}">${escapeHtml(line)}</div>`
                                )
                                .join('')
                        }
                      </div>`
                    : ''
                }
              </div>`
            : ''
        }
      `
      }
    `;

    bindPaneEvents(pane);
  }

  function snapshotNewModalDraft(pane) {
    const titleEl = pane.querySelector('#ag-mem-new-title');
    const descEl = pane.querySelector('#ag-mem-new-desc');
    const bodyEl = pane.querySelector('#ag-mem-new-body');
    if (titleEl) state.newTitle = titleEl.value;
    if (descEl) state.newDesc = descEl.value;
    if (bodyEl) state.newBody = bodyEl.value;
  }

  async function handleDropdownPick(id, val) {
    state.openDropdown = null;
    try {
      if (id === 'extract-family' || id === 'dream-family') {
        const cfgKey = id === 'extract-family' ? 'extractModelId' : 'dreamModelId';
        const fam = (state.models?.families || []).find((f) => f.family === val);
        const nextId = fam?.efforts?.[0]?.id || '';
        if (!nextId) return renderPane();
        const res = await apiFetch('/api/config', {
          method: 'POST',
          body: JSON.stringify({ [cfgKey]: nextId }),
        });
        state.config = res.config;
        renderPane();
        return;
      }
      if (id === 'extract-effort' || id === 'dream-effort') {
        const cfgKey = id === 'extract-effort' ? 'extractModelId' : 'dreamModelId';
        const res = await apiFetch('/api/config', {
          method: 'POST',
          body: JSON.stringify({ [cfgKey]: val }),
        });
        state.config = res.config;
        showToast(`已切换模型为 ${val}`);
        return;
      }
      if (id === 'project') {
        state.selectedProjectId = val;
        state.userPickedProject = true;
        state.activeFile = null;
        state.confirmRemoveProject = false;
        if (state.selectedProjectId) await loadProjectFiles(state.selectedProjectId);
        renderPane();
        return;
      }
      if (id === 'snapshot') {
        state.selectedSnapshotId = val;
        renderPane();
        return;
      }
      if (id === 'new-type') {
        state.newType = val;
        renderPane();
      }
    } catch (err) {
      showToast(`切换失败: ${err.message}`);
    }
  }

  function bindPaneEvents(pane) {
    pane.querySelectorAll('[data-agmem-dd-toggle]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        snapshotNewModalDraft(pane);
        const id = btn.getAttribute('data-agmem-dd-toggle');
        state.openDropdown = state.openDropdown === id ? null : id;
        renderPane();
      });
    });

    pane.querySelectorAll('[data-agmem-dd-pick]').forEach((opt) => {
      opt.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        snapshotNewModalDraft(pane);
        const id = opt.getAttribute('data-agmem-dd-pick');
        const val = opt.getAttribute('data-agmem-dd-val') || '';
        void handleDropdownPick(id, val);
      });
    });

    const newTitleEl = pane.querySelector('#ag-mem-new-title');
    if (newTitleEl) newTitleEl.addEventListener('input', (e) => (state.newTitle = e.target.value));
    const newDescEl = pane.querySelector('#ag-mem-new-desc');
    if (newDescEl) newDescEl.addEventListener('input', (e) => (state.newDesc = e.target.value));
    const newBodyEl = pane.querySelector('#ag-mem-new-body');
    if (newBodyEl) newBodyEl.addEventListener('input', (e) => (state.newBody = e.target.value));

    pane.querySelectorAll('[data-agmem-action]').forEach((el) => {
      const act = el.getAttribute('data-agmem-action');
      if (act === 'search') {
        el.addEventListener('input', (e) => {
          state.search = e.target.value;
          renderPane();
          const next = pane.querySelector('[data-agmem-action="search"]');
          if (next) {
            next.focus();
            next.setSelectionRange(state.search.length, state.search.length);
          }
        });
        return;
      }
      if (act === 'toggle-separate-dream') {
        el.addEventListener('change', async (e) => {
          const res = await apiFetch('/api/config', {
            method: 'POST',
            body: JSON.stringify({ dreamSeparateModel: Boolean(e.target.checked) }),
          });
          state.config = res.config;
          renderPane();
        });
        return;
      }
      el.addEventListener('click', async () => {
        state.openDropdown = null;
        try {
          if (act === 'refresh') return loadAll(false);
          if (act === 'refresh-models') {
            await loadAll(true);
            showToast('已刷新可用模型列表');
            return;
          }
          if (act === 'toggle-enabled') {
            const res = await apiFetch('/api/config', {
              method: 'POST',
              body: JSON.stringify({ enabled: !state.config?.enabled }),
            });
            state.config = res.config;
            renderPane();
            return;
          }
          if (act === 'toggle-logs') {
            state.showLogs = !state.showLogs;
            if (state.showLogs && state.selectedProjectId) {
              await loadProjectLogs(state.selectedProjectId);
            }
            renderPane();
            return;
          }
          if (act === 'open-folder' && state.selectedProjectId) {
            const res = await apiFetch(`/api/projects/${encodeURIComponent(state.selectedProjectId)}/open-folder`, { method: 'POST' });
            showToast(`已打开目录：${res.memoryDir || ''}`);
            return;
          }
          if (act === 'new-file') {
            state.showNewModal = true;
            state.activeFile = null;
            state.newTitle = '';
            state.newType = 'project';
            state.newDesc = '';
            state.newBody = '';
            renderPane();
            return;
          }
          if (act === 'cancel-new') {
            state.showNewModal = false;
            renderPane();
            return;
          }
          if (act === 'create-file' && state.selectedProjectId) {
            snapshotNewModalDraft(pane);
            const title = state.newTitle.trim();
            const type = state.newType || 'project';
            const desc = state.newDesc.trim();
            const body = state.newBody || '';
            if (!title) return showToast('请填写标题');
            await apiFetch(`/api/projects/${encodeURIComponent(state.selectedProjectId)}/file`, {
              method: 'POST',
              body: JSON.stringify({ name: title, type, description: desc, body }),
            });
            state.showNewModal = false;
            await loadProjectFiles(state.selectedProjectId);
            showToast('已创建记忆并更新 MEMORY.md');
            return;
          }
          if (act === 'close-editor') {
            state.activeFile = null;
            renderPane();
            return;
          }
          if (act === 'save-editor' && state.activeFile && state.selectedProjectId) {
            const content = pane.querySelector('#ag-mem-file-textarea')?.value ?? '';
            await apiFetch(`/api/projects/${encodeURIComponent(state.selectedProjectId)}/file`, {
              method: 'PUT',
              body: JSON.stringify({ filename: state.activeFile.filename, content }),
            });
            await loadProjectFiles(state.selectedProjectId);
            state.activeFile = null;
            showToast('已保存并同步 MEMORY.md');
            return;
          }
          if (act === 'delete-active' && state.activeFile && state.selectedProjectId) {
            await apiFetch(
              `/api/projects/${encodeURIComponent(state.selectedProjectId)}/file?name=${encodeURIComponent(state.activeFile.filename)}`,
              { method: 'DELETE' }
            );
            state.activeFile = null;
            await loadProjectFiles(state.selectedProjectId);
            showToast('已删除并同步 MEMORY.md');
            return;
          }
          if (act === 'run-dream' && state.selectedProjectId) {
            state.busy = true;
            showToast('正在后台执行 4 阶段 Dream 睡眠整理，请稍候...');
            const res = await apiFetch(`/api/projects/${encodeURIComponent(state.selectedProjectId)}/dream`, {
              method: 'POST',
            });
            state.busy = false;
            await loadProjectFiles(state.selectedProjectId);
            showToast(res.status === 'ok' ? `Dream 完成：${res.summary || '已整理'}` : `Dream 结果：${res.error || res.status}`);
            return;
          }
          if (act === 'restore-snap' && state.selectedProjectId) {
            const snapId = state.selectedSnapshotId;
            if (!snapId) return;
            await apiFetch(`/api/projects/${encodeURIComponent(state.selectedProjectId)}/restore`, {
              method: 'POST',
              body: JSON.stringify({ snapshotId: snapId }),
            });
            await loadProjectFiles(state.selectedProjectId);
            showToast(`已恢复快照 ${snapId}`);
            return;
          }
          if (act === 'ask-remove-project') {
            state.confirmRemoveProject = true;
            renderPane();
            return;
          }
          if (act === 'cancel-remove-project') {
            state.confirmRemoveProject = false;
            renderPane();
            return;
          }
          if (act === 'confirm-remove-project' && state.selectedProjectId) {
            const targetId = state.selectedProjectId;
            await apiFetch(`/api/projects/${encodeURIComponent(targetId)}?deleteFiles=1`, { method: 'DELETE' });
            state.confirmRemoveProject = false;
            state.selectedProjectId = '';
            state.activeFile = null;
            await loadAll(false);
            showToast('已清理失效项目及其记忆目录');
          }
        } catch (err) {
          state.busy = false;
          showToast(`操作失败: ${err.message}`);
        }
      });
    });

    pane.querySelectorAll('[data-agmem-cfg]').forEach((inp) => {
      inp.addEventListener('change', async (e) => {
        const key = inp.getAttribute('data-agmem-cfg');
        const val = Number(e.target.value);
        if (!Number.isFinite(val) || val < 1) return;
        const res = await apiFetch('/api/config', {
          method: 'POST',
          body: JSON.stringify({ [key]: val }),
        });
        state.config = res.config;
      });
    });

    pane.querySelectorAll('[data-agmem-open]').forEach((row) => {
      row.addEventListener('click', async (e) => {
        if (e.target.closest('[data-agmem-delete]')) return;
        const filename = row.getAttribute('data-agmem-open');
        if (!filename || !state.selectedProjectId) return;
        try {
          const data = await apiFetch(
            `/api/projects/${encodeURIComponent(state.selectedProjectId)}/file?name=${encodeURIComponent(filename)}`
          );
          state.activeFile = data;
          state.editingContent = data.content || '';
          state.showNewModal = false;
          renderPane();
        } catch (err) {
          showToast(`读取失败: ${err.message}`);
        }
      });
    });

    pane.querySelectorAll('[data-agmem-delete]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const filename = btn.getAttribute('data-agmem-delete');
        if (!filename || !state.selectedProjectId) return;
        try {
          await apiFetch(
            `/api/projects/${encodeURIComponent(state.selectedProjectId)}/file?name=${encodeURIComponent(filename)}`,
            { method: 'DELETE' }
          );
          await loadProjectFiles(state.selectedProjectId);
          showToast(`已删除 ${filename}`);
        } catch (err) {
          showToast(`删除失败: ${err.message}`);
        }
      });
    });
  }

  function locateSettingsDialog() {
    for (const dlg of document.querySelectorAll('[role="dialog"]')) {
      const buttons = [...dlg.querySelectorAll('button')].filter((b) => b.id !== NAV_BTN_ID);
      for (const group of ANCHOR_PRIORITY) {
        const set = new Set(group);
        const anchor = buttons.find((b) => set.has((b.textContent || '').trim()));
        if (anchor) return { dlg, anchor };
      }
    }
    return null;
  }

  function findLayoutColumns(dlg, anchor) {
    let cur = anchor.parentElement;
    while (cur && cur !== dlg && cur.parentElement) {
      const siblings = [...cur.parentElement.children].filter((c) => c !== cur && c.offsetWidth > 200);
      if (siblings.length > 0) {
        return { sidebarRoot: cur, contentContainer: siblings[0] };
      }
      cur = cur.parentElement;
    }
    const h2 = dlg.querySelector('h2');
    return {
      sidebarRoot: anchor.parentElement,
      contentContainer: h2 ? h2.parentElement : null,
    };
  }

  function isClickableNavTarget(target, dlg, contentContainer, navBtn) {
    if (!target || !dlg || !dlg.contains(target)) return false;
    if (contentContainer && contentContainer.contains(target)) return false;
    let el = target;
    while (el && el !== dlg) {
      if (el === navBtn) return false;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return false;
      if (el.matches('button, a, [role="button"], [role="tab"], [tabindex]')) return true;
      try {
        if (window.getComputedStyle(el).cursor === 'pointer') return true;
      } catch {
        // Ignore style lookup errors.
      }
      el = el.parentElement;
    }
    return false;
  }

  function isNonTransparentBg(bg) {
    return parseRgb(bg) !== null;
  }

  function dimNativeSidebarActive(sidebarRoot, navBtn) {
    if (!sidebarRoot) return;
    sidebarRoot.querySelectorAll('button, [role="button"], [role="tab"]').forEach((el) => {
      if (el === navBtn) return;
      try {
        const bg = window.getComputedStyle(el).backgroundColor;
        if (isNonTransparentBg(bg)) {
          el.setAttribute('data-agmem-dimmed', '1');
        }
      } catch {
        // Ignore computed style errors.
      }
    });
  }

  function restoreNativeSidebarActive(dlg) {
    if (!dlg) return;
    dlg.querySelectorAll('[data-agmem-dimmed="1"]').forEach((el) => {
      el.removeAttribute('data-agmem-dimmed');
    });
  }

  function hideMemoryPane(dlg) {
    state.openDropdown = null;
    state.userPickedProject = false;
    const navBtn = document.getElementById(NAV_BTN_ID);
    const pane = document.getElementById(PANE_ID);
    if (navBtn) navBtn.classList.remove('ag-mem-active');
    if (pane) pane.classList.remove('ag-mem-visible');
    if (dlg) {
      dlg.querySelectorAll('[data-agmem-hidden="1"]').forEach((el) => {
        el.style.display = el.getAttribute('data-agmem-orig-display') || '';
        el.removeAttribute('data-agmem-hidden');
        el.removeAttribute('data-agmem-orig-display');
      });
      restoreNativeSidebarActive(dlg);
    }
  }

  function showMemoryPane(dlg, contentContainer, sidebarRoot) {
    const navBtn = document.getElementById(NAV_BTN_ID);
    let pane = document.getElementById(PANE_ID);
    if (!pane) {
      pane = document.createElement('div');
      pane.id = PANE_ID;
      contentContainer.appendChild(pane);
    }
    syncThemeSurface(dlg, pane);
    for (const child of [...contentContainer.children]) {
      if (child === pane) continue;
      if (!child.getAttribute('data-agmem-hidden')) {
        child.setAttribute('data-agmem-orig-display', child.style.display || '');
        child.setAttribute('data-agmem-hidden', '1');
        child.style.display = 'none';
      }
    }
    restoreNativeSidebarActive(dlg);
    dimNativeSidebarActive(sidebarRoot, navBtn);
    if (navBtn) navBtn.classList.add('ag-mem-active');
    pane.classList.add('ag-mem-visible');
    loadAll(false);
  }

  function syncNavButtonMetrics(btn, anchor) {
    try {
      const cs = window.getComputedStyle(anchor);
      if (cs.fontSize) btn.style.fontSize = cs.fontSize;
      if (cs.lineHeight) btn.style.lineHeight = cs.lineHeight;
      if (cs.paddingTop && cs.paddingBottom && cs.paddingLeft && cs.paddingRight) {
        btn.style.padding = `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`;
      }
      if (cs.borderRadius) btn.style.borderRadius = cs.borderRadius;
    } catch {
      // Fallback to CSS defaults.
    }
  }

  function mountIfSettingsOpen() {
    ensureStyles();
    const found = locateSettingsDialog();
    if (!found) return;
    const { dlg, anchor } = found;
    if (dlg.querySelector(`#${NAV_BTN_ID}`)) return;

    const { sidebarRoot, contentContainer } = findLayoutColumns(dlg, anchor);
    if (!sidebarRoot || !contentContainer) return;

    const btn = document.createElement('button');
    btn.id = NAV_BTN_ID;
    btn.type = 'button';
    btn.textContent = '记忆管理';
    syncNavButtonMetrics(btn, anchor);

    if (anchor.parentElement && anchor.parentElement.children.length === 1 && anchor.parentElement.parentElement) {
      const wrap = document.createElement('div');
      wrap.id = NAV_WRAP_ID;
      if (anchor.parentElement.className) wrap.className = anchor.parentElement.className;
      wrap.appendChild(btn);
      anchor.parentElement.insertAdjacentElement('afterend', wrap);
    } else {
      anchor.insertAdjacentElement('afterend', btn);
    }

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showMemoryPane(dlg, contentContainer, sidebarRoot);
    });

    if (!boundDialogs.has(dlg)) {
      const onDialogClick = (e) => {
        const pane = document.getElementById(PANE_ID);
        if (!pane || !pane.classList.contains('ag-mem-visible')) return;
        const target = e.target;
        if (!(target instanceof Element)) return;
        if (pane.contains(target) || btn.contains(target)) return;
        if (isClickableNavTarget(target, dlg, contentContainer, btn)) {
          hideMemoryPane(dlg);
        }
      };
      dlg.addEventListener('click', onDialogClick, true);
      boundDialogs.set(dlg, onDialogClick);
    }
  }

  const onDocumentMouseDown = (e) => {
    if (!state.openDropdown) return;
    const target = e.target;
    if (target instanceof Element && target.closest('[data-agmem-dd]')) return;
    const pane = document.getElementById(PANE_ID);
    if (pane) snapshotNewModalDraft(pane);
    state.openDropdown = null;
    renderPane();
  };

  const onDocumentKeyDown = (e) => {
    if (e.key === 'Escape' && state.openDropdown) {
      e.stopPropagation();
      const pane = document.getElementById(PANE_ID);
      if (pane) snapshotNewModalDraft(pane);
      state.openDropdown = null;
      renderPane();
    }
  };

  document.addEventListener('mousedown', onDocumentMouseDown, true);
  document.addEventListener('keydown', onDocumentKeyDown, true);

  const observer = new MutationObserver(() => {
    try {
      mountIfSettingsOpen();
    } catch {
      // Keep host UI untouched on any error.
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  window.__AG_MEM_MOUNTED__ = true;
  window.__AG_MEM_OBSERVER__ = observer;
  window.__AG_MEM_TEARDOWN__ = () => {
    observer.disconnect();
    document.removeEventListener('mousedown', onDocumentMouseDown, true);
    document.removeEventListener('keydown', onDocumentKeyDown, true);
    for (const [dlg, handler] of boundDialogs.entries()) {
      hideMemoryPane(dlg);
      dlg.removeEventListener('click', handler, true);
    }
    boundDialogs.clear();
    document.getElementById(STYLE_ID)?.remove();
    document.getElementById(NAV_WRAP_ID)?.remove();
    document.getElementById(NAV_BTN_ID)?.remove();
    document.getElementById(PANE_ID)?.remove();
    window.__AG_MEM_MOUNTED__ = false;
  };

  mountIfSettingsOpen();
})();
