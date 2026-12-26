import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';
import {
  parseCardInlineRuns,
  renderMarkdownWithMath,
  toggleMarkdownTaskCheckbox,
} from './markdown.js';

type StatusPreset = 'urgent' | 'active' | 'done' | 'frozen' | 'root' | 'default';
type NodeStatus = StatusPreset | 'custom';
type RgbaTuple = [number, number, number, number];
type FxMode = 'rich' | 'lite';

interface GraphNode {
  id: string;
  stageIndex: number;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: RgbaTuple;
  status: NodeStatus;
  detailsText: string;
  hasDetails: boolean;
  parentId: string | null;
  childrenIds: string[];
  path: string[];
}

interface GraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  text: string;
  lineType: string;
  color: RgbaTuple;
}

interface GraphDocument {
  filePath: string;
  fileName: string;
  mtimeMs: number;
  version: string;
  nodeCount: number;
  edgeCount: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

interface DiscoveredFile {
  path: string;
  name: string;
  mtimeMs: number;
}

interface ToolStructuredPayload {
  kind?: 'graph' | 'graph_ref' | 'empty';
  graph?: GraphDocument;
  filePath?: string;
  files?: DiscoveredFile[];
  highlightNodeId?: string;
  highlightNodeIds?: string[];
  toast?: string;
  message?: string;
  changed?: boolean;
  viewEpoch?: number;
  superseded?: boolean;
  latestViewEpoch?: number;
}

const STATUS_META: Record<StatusPreset, { label: string; short: string; rgb: string; dot: string }> = {
  urgent: { label: '紧急', short: '紧急', rgb: 'rgb(145, 36, 44)', dot: '#ef4444' },
  active: { label: '推进中', short: '推进', rgb: 'rgb(140, 88, 22)', dot: '#f59e0b' },
  done: { label: '已完成', short: '完成', rgb: 'rgb(28, 102, 68)', dot: '#10b981' },
  frozen: { label: '冻结', short: '冻结', rgb: 'rgb(48, 60, 86)', dot: '#64748b' },
  root: { label: '主题', short: '主题', rgb: 'rgb(74, 48, 118)', dot: '#8b5cf6' },
  default: { label: '默认', short: '默认', rgb: 'rgb(55, 65, 81)', dot: '#94a3b8' },
};

const SVG_NS = 'http://www.w3.org/2000/svg';

// DOM refs
const elRoot = document.getElementById('app') as HTMLDivElement;
const elFilePickerBtn = document.getElementById('file-picker-btn') as HTMLButtonElement;
const elFileName = document.getElementById('file-name') as HTMLSpanElement;
const elFileStats = document.getElementById('file-stats') as HTMLSpanElement;
const elSearchInput = document.getElementById('search-input') as HTMLInputElement;
const elSearchCount = document.getElementById('search-count') as HTMLSpanElement;
const elBtnFxMode = document.getElementById('btn-fx-mode') as HTMLButtonElement;
const elFxModeIcon = document.getElementById('fx-mode-icon') as HTMLSpanElement;
const elFxModeLabel = document.getElementById('fx-mode-label') as HTMLSpanElement;
const elBtnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
const elBtnFit = document.getElementById('btn-fit') as HTMLButtonElement;
const elBtnLayout = document.getElementById('btn-layout') as HTMLButtonElement;
const elBtnRefresh = document.getElementById('btn-refresh') as HTMLButtonElement;

const elProgressStrip = document.getElementById('progress-strip') as HTMLDivElement;
const elProgressDone = document.getElementById('progress-done') as HTMLDivElement;
const elProgressActive = document.getElementById('progress-active') as HTMLDivElement;
const elProgressUrgent = document.getElementById('progress-urgent') as HTMLDivElement;
const elProgressPct = document.getElementById('progress-pct') as HTMLSpanElement;
const elStatusBar = document.getElementById('status-bar') as HTMLDivElement;

const elFilePopover = document.getElementById('file-popover') as HTMLDivElement;
const elBtnOpenPlayground = document.getElementById('btn-open-playground') as HTMLButtonElement;
const elBtnResetPlayground = document.getElementById('btn-reset-playground') as HTMLButtonElement;
const elBtnMdExport = document.getElementById('btn-md-export') as HTMLButtonElement;
const elBtnMdImport = document.getElementById('btn-md-import') as HTMLButtonElement;
const elMdModal = document.getElementById('md-modal') as HTMLDivElement;
const elMdModalTitle = document.getElementById('md-modal-title') as HTMLElement;
const elMdModalHint = document.getElementById('md-modal-hint') as HTMLParagraphElement;
const elMdModalTextarea = document.getElementById('md-modal-textarea') as HTMLTextAreaElement;
const elBtnMdModalClose = document.getElementById('btn-md-modal-close') as HTMLButtonElement;
const elBtnMdModalCancel = document.getElementById('btn-md-modal-cancel') as HTMLButtonElement;
const elBtnMdModalAction = document.getElementById('btn-md-modal-action') as HTMLButtonElement;
const elOpenPathForm = document.getElementById('open-path-form') as HTMLFormElement;
const elOpenPathInput = document.getElementById('open-path-input') as HTMLInputElement;
const elCreatePrgForm = document.getElementById('create-prg-form') as HTMLFormElement;
const elCreatePathInput = document.getElementById('create-path-input') as HTMLInputElement;
const elCreateRootInput = document.getElementById('create-root-input') as HTMLInputElement;
const elRecentFilesSection = document.getElementById('recent-files-section') as HTMLDivElement;
const elRecentFilesList = document.getElementById('recent-files-list') as HTMLDivElement;

const elStageWrap = document.getElementById('stage-wrap') as HTMLElement;
const elViewport = document.getElementById('viewport') as unknown as SVGGElement;
const elEdgesLayer = document.getElementById('edges-layer') as unknown as SVGGElement;
const elNodesLayer = document.getElementById('nodes-layer') as unknown as SVGGElement;
const elConnectPreview = document.getElementById('connect-preview') as unknown as SVGPathElement;
const elMarqueeBox = document.getElementById('marquee-box') as HTMLDivElement;
const elFxCanvas = document.getElementById('fx-canvas') as HTMLCanvasElement;
const elSleepOverlay = document.getElementById('sleep-overlay') as HTMLDivElement;
const elSleepTitle = document.getElementById('sleep-title') as HTMLElement;
const elSleepDesc = document.getElementById('sleep-desc') as HTMLSpanElement;
const elBtnWakeCanvas = document.getElementById('btn-wake-canvas') as HTMLButtonElement;

const elRadialWheel = document.getElementById('radial-wheel') as HTMLDivElement;
const elRadialCenterLabel = document.getElementById('radial-center-label') as HTMLDivElement;
const elInlineRenameForm = document.getElementById('inline-rename-form') as HTMLFormElement;
const elInlineRenameInput = document.getElementById('inline-rename-input') as HTMLInputElement;

const elEmptyState = document.getElementById('empty-state') as HTMLDivElement;
const elEmptyTitle = document.getElementById('empty-title') as HTMLHeadingElement;
const elEmptyDesc = document.getElementById('empty-desc') as HTMLParagraphElement;
const elEmptyOpenForm = document.getElementById('empty-open-form') as HTMLFormElement;
const elEmptyPathInput = document.getElementById('empty-path-input') as HTMLInputElement;
const elEmptyFilesList = document.getElementById('empty-files-list') as HTMLDivElement;

const elBtnZoomOut = document.getElementById('btn-zoom-out') as HTMLButtonElement;
const elBtnZoomIn = document.getElementById('btn-zoom-in') as HTMLButtonElement;
const elZoomLabel = document.getElementById('zoom-label') as HTMLSpanElement;

const elAttachedBanner = document.getElementById('attached-banner') as HTMLDivElement;
const elAttachedLabel = document.getElementById('attached-label') as HTMLSpanElement;
const elBtnClearContext = document.getElementById('btn-clear-context') as HTMLButtonElement;

const elMultiBar = document.getElementById('multi-bar') as HTMLDivElement;
const elMultiCount = document.getElementById('multi-count') as HTMLSpanElement;
const elMultiColors = document.getElementById('multi-colors') as HTMLDivElement;
const elBtnMultiAttach = document.getElementById('btn-multi-attach') as HTMLButtonElement;
const elBtnMultiAdvance = document.getElementById('btn-multi-advance') as HTMLButtonElement;
const elBtnMultiDelete = document.getElementById('btn-multi-delete') as HTMLButtonElement;
const elBtnMultiClear = document.getElementById('btn-multi-clear') as HTMLButtonElement;

const elNodePanel = document.getElementById('node-panel') as HTMLElement;
const elPanelBreadcrumb = document.getElementById('panel-breadcrumb') as HTMLDivElement;
const elBtnFoldSubtree = document.getElementById('btn-fold-subtree') as HTMLButtonElement;
const elBtnDeleteNode = document.getElementById('btn-delete-node') as HTMLButtonElement;
const elPanelClose = document.getElementById('panel-close') as HTMLButtonElement;
const elPanelStatusBadge = document.getElementById('panel-status-badge') as HTMLSpanElement;
const elPanelNodeTitle = document.getElementById('panel-node-title') as HTMLHeadingElement;
const elBtnRenameNode = document.getElementById('btn-rename-node') as HTMLButtonElement;
const elBtnOpenLinkedFile = document.getElementById('btn-open-linked-file') as HTMLButtonElement;
const elLinkedFileName = document.getElementById('linked-file-name') as HTMLElement;
const elStatusPills = document.getElementById('status-pills') as HTMLDivElement;
const elBtnToggleEditNote = document.getElementById('btn-toggle-edit-note') as HTMLButtonElement;
const elPanelNoteView = document.getElementById('panel-note-view') as HTMLDivElement;
const elPanelNoteEditor = document.getElementById('panel-note-editor') as HTMLDivElement;
const elNoteTextarea = document.getElementById('note-textarea') as HTMLTextAreaElement;
const elBtnCancelNote = document.getElementById('btn-cancel-note') as HTMLButtonElement;
const elBtnSaveNote = document.getElementById('btn-save-note') as HTMLButtonElement;
const elAddChildForm = document.getElementById('add-child-form') as HTMLFormElement;
const elAddChildInput = document.getElementById('add-child-input') as HTMLInputElement;
const elAgentActions = document.getElementById('agent-actions') as HTMLDivElement;
const elBtnAttachCtx = document.getElementById('btn-attach-ctx') as HTMLButtonElement;
const elBtnAdvanceNode = document.getElementById('btn-advance-node') as HTMLButtonElement;
const elBtnAdvanceNew = document.getElementById('btn-advance-new') as HTMLButtonElement;
const elToast = document.getElementById('toast') as HTMLDivElement;
const elToastText = document.getElementById('toast-text') as HTMLSpanElement;
const elToastUndoBtn = document.getElementById('toast-undo-btn') as HTMLButtonElement;

// App state
const prefersReducedMotion =
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
let fxMode: FxMode = prefersReducedMotion ? 'lite' : 'rich';

let currentGraph: GraphDocument | null = null;
let discoveredFiles: DiscoveredFile[] = [];
let selectedNodeId: string | null = null;
let selectedNodeIds = new Set<string>();
let searchQuery = '';
let statusFilter: NodeStatus | null = null;
let collapsedNodeIds = new Set<string>();
let workingNodeIds = new Set<string>();
let hasFittedOnce = false;
let isBusy = false;
let pollInFlight = false;
let toastTimer: number | undefined;
let pendingDeleteConfirm: { nodeId: string; until: number } | null = null;
let inlineRenameNodeId: string | null = null;
let radialNodeId: string | null = null;
let lastPopNodeId: string | null = null;
let lastShakeNodeId: string | null = null;
let lastNodeClick: { nodeId: string; time: number } | null = null;
let spacePressed = false;
let hasAttachedContext = false;
let isInlineView = false;
let myViewEpoch: number | undefined = undefined;
let isSleeping = false;
let liveSyncTimer: number | null = null;
let transformRaf: number | null = null;
let fxCanvasSized = false;

// Host capabilities
let canMessage = false;
let canUpdateModelContext = false;
let canCallServerTools = true;
let canOpenLinks = false;
let mdModalMode: 'export' | 'import' = 'export';

// Pan, Zoom & Inertia
const cam = { x: 0, y: 0, scale: 1 };
let isPanning = false;
let panButton = 1;
let panStart = { x: 0, y: 0, camX: 0, camY: 0 };
let panVelocity = { vx: 0, vy: 0, lastX: 0, lastY: 0, lastT: 0 };
let inertiaRaf: number | null = null;

// Left-Button Marquee Selection State
let marqueeState: {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
  active: boolean;
  shiftKey: boolean;
  baseSelection: Set<string>;
} | null = null;

// Node Dragging State (supports single or multi-node group drag!)
let dragNodeState: {
  leadNode: GraphNode;
  items: { node: GraphNode; origX: number; origY: number; groupEl: SVGGElement | null }[];
  pointerId: number;
  startClientX: number;
  startClientY: number;
  moved: boolean;
  shiftKey: boolean;
} | null = null;

// Right-Button on Node: short click = radial wheel, drag >= 8px = connect edge!
let rightConnectState: {
  sourceNode: GraphNode;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  dragging: boolean;
  hoverTargetId: string | null;
} | null = null;

// Right-Button on Empty Canvas: Blade Cut BOTH nodes and edges (authentic Project Graph!)
let bladeState: {
  lastX: number;
  lastY: number;
  hitNodeIds: Set<string>;
  hitEdgeIds: Set<string>;
  hitPoints: { x: number; y: number }[];
} | null = null;

// Cached rendered edge polylines in world coords for instant blade-cut intersection
interface RenderedEdgeGeom {
  edgeId: string;
  pts: { x: number; y: number }[];
  el: SVGPathElement;
}
let renderedEdgeGeoms: RenderedEdgeGeom[] = [];

// =============================================================================
// Lightweight On-Demand Tactile FX Engine (0% CPU when idle!)
// =============================================================================
interface FxRipple {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
  color: string;
  lineWidth: number;
}
interface FxParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  color: string;
}
interface FxTrailPoint {
  x: number;
  y: number;
  alpha: number;
  cutting?: boolean;
}
interface FxAnchor {
  x: number;
  y: number;
  active: boolean;
}

const fxRipples: FxRipple[] = [];
const fxParticles: FxParticle[] = [];
const fxTrail: FxTrailPoint[] = [];
const fxAnchor: FxAnchor = { x: 0, y: 0, active: false };
let fxRaf: number | null = null;

function resizeFxCanvas(): void {
  if (fxMode !== 'rich' || isSleeping) return;
  const rect = elStageWrap.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  elFxCanvas.width = Math.max(1, Math.floor(rect.width * dpr));
  elFxCanvas.height = Math.max(1, Math.floor(rect.height * dpr));
  const ctx = elFxCanvas.getContext('2d');
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  fxCanvasSized = true;
}

function releaseFxCanvas(): void {
  if (fxRaf !== null) {
    cancelAnimationFrame(fxRaf);
    fxRaf = null;
  }
  fxRipples.length = 0;
  fxParticles.length = 0;
  fxTrail.length = 0;
  fxAnchor.active = false;
  elFxCanvas.width = 1;
  elFxCanvas.height = 1;
  fxCanvasSized = false;
}

function scheduleFxLoop(): void {
  if (fxMode !== 'rich' || isSleeping || fxRaf !== null) return;
  if (!fxCanvasSized) resizeFxCanvas();
  fxRaf = requestAnimationFrame(tickFx);
}

function tickFx(): void {
  fxRaf = null;
  const ctx = elFxCanvas.getContext('2d');
  if (!ctx || fxMode !== 'rich') return;

  const rect = elStageWrap.getBoundingClientRect();
  ctx.clearRect(0, 0, rect.width, rect.height);

  // 1. Ripples (left-click & status-change burst)
  for (let i = fxRipples.length - 1; i >= 0; i--) {
    const rp = fxRipples[i];
    rp.r += (rp.maxR - rp.r) * 0.18 + 0.8;
    rp.alpha *= 0.89;
    if (rp.alpha < 0.025 || rp.r >= rp.maxR) {
      fxRipples.splice(i, 1);
      continue;
    }
    ctx.save();
    ctx.globalAlpha = rp.alpha;
    ctx.strokeStyle = rp.color;
    ctx.lineWidth = rp.lineWidth;
    ctx.beginPath();
    ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 2. Sparks / shatter particles
  for (let i = fxParticles.length - 1; i >= 0; i--) {
    const p = fxParticles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vx *= 0.92;
    p.vy *= 0.92;
    p.alpha *= 0.9;
    if (p.alpha < 0.03) {
      fxParticles.splice(i, 1);
      continue;
    }
    ctx.save();
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 3. Right-mouse luminous blade / ribbon trail
  if (fxTrail.length > 1) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < fxTrail.length; i++) {
      const a = fxTrail[i - 1];
      const b = fxTrail[i];
      ctx.strokeStyle = b.cutting
        ? `rgba(244, 63, 94, ${b.alpha.toFixed(3)})`
        : `rgba(129, 140, 248, ${b.alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(1.4, b.alpha * (b.cutting ? 7.5 : 5.5));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }
  for (let i = fxTrail.length - 1; i >= 0; i--) {
    fxTrail[i].alpha -= 0.045;
    if (fxTrail[i].alpha <= 0) fxTrail.splice(i, 1);
  }

  // 4. Middle-button pan anchor reticle
  if (fxAnchor.active) {
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(fxAnchor.x, fxAnchor.y, 13, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(fxAnchor.x - 6, fxAnchor.y);
    ctx.lineTo(fxAnchor.x + 6, fxAnchor.y);
    ctx.moveTo(fxAnchor.x, fxAnchor.y - 6);
    ctx.lineTo(fxAnchor.x, fxAnchor.y + 6);
    ctx.stroke();
    ctx.restore();
  }

  if (fxRipples.length > 0 || fxParticles.length > 0 || fxTrail.length > 0 || fxAnchor.active) {
    fxRaf = requestAnimationFrame(tickFx);
  }
}

function stageLocalCoords(clientX: number, clientY: number): { x: number; y: number } {
  const rect = elStageWrap.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

function worldToStageCoords(wx: number, wy: number): { x: number; y: number } {
  return { x: wx * cam.scale + cam.x, y: wy * cam.scale + cam.y };
}

function spawnRipple(x: number, y: number, color = '#818cf8', maxR = 46): void {
  if (fxMode !== 'rich') return;
  fxRipples.push({ x, y, r: 5, maxR, alpha: 0.85, color, lineWidth: 2.2 });
  fxRipples.push({ x, y, r: 2, maxR: maxR * 0.62, alpha: 0.55, color, lineWidth: 1.4 });
  scheduleFxLoop();
}

function spawnBurst(x: number, y: number, color = '#818cf8', count = 10): void {
  if (fxMode !== 'rich') return;
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
    const speed = 1.8 + Math.random() * 3.4;
    fxParticles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 2 + Math.random() * 2.4,
      alpha: 0.95,
      color,
    });
  }
  scheduleFxLoop();
}

function shakeElement(el: HTMLElement | SVGElement | null): void {
  if (!el) return;
  el.classList.remove('pg-shake');
  void (el as HTMLElement).offsetWidth;
  el.classList.add('pg-shake');
  window.setTimeout(() => el.classList.remove('pg-shake'), 460);
}

function triggerNodeShake(nodeId: string): void {
  lastShakeNodeId = nodeId;
  const inner = elNodesLayer.querySelector(`[data-node-inner="${CSS.escape(nodeId)}"]`) as SVGElement | null;
  if (inner) {
    shakeElement(inner);
  }
  const node = currentGraph?.nodes.find((n) => n.id === nodeId);
  if (node) {
    const pt = worldToStageCoords(node.x + node.width / 2, node.y + node.height / 2);
    spawnRipple(pt.x, pt.y, '#ef4444', 60);
  }
  window.setTimeout(() => {
    if (lastShakeNodeId === nodeId) lastShakeNodeId = null;
  }, 480);
}

function triggerNodePop(nodeId: string, color = '#818cf8'): void {
  lastPopNodeId = nodeId;
  const node = currentGraph?.nodes.find((n) => n.id === nodeId);
  if (node) {
    const pt = worldToStageCoords(node.x + node.width / 2, node.y + node.height / 2);
    spawnRipple(pt.x, pt.y, color, 58);
    spawnBurst(pt.x, pt.y, color, 8);
  }
  window.setTimeout(() => {
    if (lastPopNodeId === nodeId) lastPopNodeId = null;
  }, 380);
}

function setFxMode(mode: FxMode): void {
  fxMode = mode;
  elRoot.setAttribute('data-fx', mode);
  if (mode === 'rich') {
    elFxModeIcon.textContent = '✨';
    elFxModeLabel.textContent = '灵动';
  } else {
    elFxModeIcon.textContent = '⚡';
    elFxModeLabel.textContent = '极简';
    releaseFxCanvas();
    stopInertia();
  }
}

function stopInertia(): void {
  if (inertiaRaf !== null) {
    cancelAnimationFrame(inertiaRaf);
    inertiaRaf = null;
  }
  panVelocity.vx = 0;
  panVelocity.vy = 0;
}

function startInertia(): void {
  if (fxMode !== 'rich') return;
  if (Math.hypot(panVelocity.vx, panVelocity.vy) < 0.8) return;
  const step = () => {
    panVelocity.vx *= 0.91;
    panVelocity.vy *= 0.91;
    if (Math.hypot(panVelocity.vx, panVelocity.vy) < 0.18) {
      inertiaRaf = null;
      return;
    }
    cam.x += panVelocity.vx;
    cam.y += panVelocity.vy;
    updateTransform();
    inertiaRaf = requestAnimationFrame(step);
  };
  inertiaRaf = requestAnimationFrame(step);
}

// =============================================================================
// Theme, Toast & Capabilities
// =============================================================================
function showToast(msg: string, duration = 2600, undoable = false): void {
  elToastText.textContent = msg;
  elToastUndoBtn.classList.toggle('hidden', !undoable);
  elToast.classList.remove('hidden');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    elToast.classList.add('hidden');
  }, undoable ? Math.max(duration, 4200) : duration);
}

function updateAttachButtonsUI(): void {
  elBtnAttachCtx.innerHTML = hasAttachedContext
    ? '<span>✕ 取消附到对话</span>'
    : '<span>📎 附到对话</span>';
  elBtnMultiAttach.textContent = hasAttachedContext ? '✕ 取消挂载' : '📎 附到对话';
}

function applyTheme(
  theme?: string,
  variables?: Parameters<typeof applyHostStyleVariables>[0],
): void {
  if (theme === 'light' || theme === 'dark') {
    applyDocumentTheme(theme);
    document.documentElement.setAttribute('data-theme', theme);
  }
  if (variables) {
    applyHostStyleVariables(variables);
  }
}

function updateCapabilitiesUI(): void {
  const caps = app.getHostCapabilities() as Record<string, unknown> | undefined;
  canMessage = Boolean(caps?.message);
  canUpdateModelContext = Boolean(caps?.updateModelContext);
  canCallServerTools = caps?.serverTools !== false;
  canOpenLinks = Boolean(caps?.openLinks);

  elBtnAttachCtx.classList.toggle('hidden', !canUpdateModelContext);
  elBtnAdvanceNode.classList.toggle('hidden', !canMessage);
  elBtnAdvanceNew.classList.toggle('hidden', !canMessage);
  elAgentActions.classList.toggle('hidden', !canMessage && !canUpdateModelContext);

  elBtnMultiAttach.classList.toggle('hidden', !canUpdateModelContext);
  elBtnMultiAdvance.classList.toggle('hidden', !canMessage);
}

// =============================================================================
// Camera & Geometry
// =============================================================================
function applyTransformNow(): void {
  transformRaf = null;
  elViewport.setAttribute(
    'transform',
    `translate(${cam.x.toFixed(2)}, ${cam.y.toFixed(2)}) scale(${cam.scale.toFixed(4)})`,
  );
  if (!isInlineView) {
    const gridStep = Math.max(14, Math.min(56, 28 * cam.scale));
    elStageWrap.style.backgroundSize = `${gridStep.toFixed(1)}px ${gridStep.toFixed(1)}px`;
    elStageWrap.style.backgroundPosition = `${(cam.x % gridStep).toFixed(1)}px ${(cam.y % gridStep).toFixed(1)}px`;
  }
  elZoomLabel.textContent = `${Math.round(cam.scale * 100)}%`;
}

function updateTransform(): void {
  if (transformRaf !== null) return;
  transformRaf = requestAnimationFrame(applyTransformNow);
}

function enterSleepMode(): void {
  if (isSleeping) return;
  isSleeping = true;
  if (liveSyncTimer !== null) {
    window.clearInterval(liveSyncTimer);
    liveSyncTimer = null;
  }
  stopInertia();
  releaseFxCanvas();
  closeRadialWheel();
  closeInlineRename();
  elNodePanel.classList.add('hidden');
  elMultiBar.classList.add('hidden');
  // Free SVG DOM nodes so Chromium drops all layout & paint layers for historical cards
  elEdgesLayer.innerHTML = '';
  elNodesLayer.innerHTML = '';
  renderedEdgeGeoms = [];

  if (currentGraph) {
    elSleepTitle.textContent = `${currentGraph.fileName}（历史快照已休眠）`;
    elSleepDesc.textContent = `${currentGraph.nodeCount} 个节点 · 已有更新的画布，已释放渲染与轮询资源`;
  }
  elSleepOverlay.classList.remove('hidden');
}

function wakeFromSleep(): void {
  if (!isSleeping) return;
  isSleeping = false;
  elSleepOverlay.classList.add('hidden');
  if (currentGraph) {
    void loadGraphFromServer(currentGraph.filePath, false);
  }
}

function fitToView(padding = 60): void {
  stopInertia();
  if (!currentGraph || currentGraph.nodes.length === 0) return;
  const rect = elStageWrap.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return;
  const { minX, minY, maxX, maxY } = currentGraph.bounds;
  const contentW = Math.max(120, maxX - minX);
  const contentH = Math.max(80, maxY - minY);
  const scaleX = (rect.width - padding * 2) / contentW;
  const scaleY = (rect.height - padding * 2) / contentH;
  cam.scale = Math.max(0.12, Math.min(1.4, Math.min(scaleX, scaleY)));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  cam.x = rect.width / 2 - cx * cam.scale;
  cam.y = rect.height / 2 - cy * cam.scale;
  updateTransform();
}

function focusNode(node: GraphNode): void {
  stopInertia();
  const rect = elStageWrap.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return;
  cam.scale = Math.min(1.3, Math.max(cam.scale, 0.72));
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  cam.x = rect.width / 2 - cx * cam.scale;
  cam.y = rect.height / 2 - cy * cam.scale;
  updateTransform();
}

function zoomAt(factor: number, clientX?: number, clientY?: number): void {
  const rect = elStageWrap.getBoundingClientRect();
  const px = clientX !== undefined ? clientX - rect.left : rect.width / 2;
  const py = clientY !== undefined ? clientY - rect.top : rect.height / 2;
  const nextScale = Math.max(0.08, Math.min(3.0, cam.scale * factor));
  const ratio = nextScale / cam.scale;
  cam.x = px - (px - cam.x) * ratio;
  cam.y = py - (py - cam.y) * ratio;
  cam.scale = nextScale;
  updateTransform();
}

function nodeFillAndStroke(node: GraphNode): { fill: string; stroke: string; textColor: string; dot: string } {
  const [r, g, b, a] = node.color;
  if (a === 0) {
    return {
      fill: 'var(--node-default-bg)',
      stroke: 'var(--node-default-border)',
      textColor: 'var(--node-default-text)',
      dot: STATUS_META.default.dot,
    };
  }
  const fill = `rgb(${r}, ${g}, ${b})`;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const textColor = lum > 0.62 ? '#111827' : '#f8fafc';
  const stroke = lum > 0.62 ? 'rgba(15, 23, 42, 0.32)' : 'rgba(255, 255, 255, 0.28)';
  const dot = node.status !== 'custom' ? STATUS_META[node.status].dot : fill;
  return { fill, stroke, textColor, dot };
}

function computeEdgeBezier(src: GraphNode, dst: GraphNode): {
  d: string;
  midX: number;
  midY: number;
  p0: [number, number];
  p1: [number, number];
  p2: [number, number];
  p3: [number, number];
} {
  const srcCx = src.x + src.width / 2;
  const srcCy = src.y + src.height / 2;
  const dstCx = dst.x + dst.width / 2;
  const dstCy = dst.y + dst.height / 2;

  let sx: number;
  let sy: number;
  let tx: number;
  let ty: number;

  if (dst.x >= src.x + src.width - 10) {
    sx = src.x + src.width;
    sy = srcCy;
    tx = dst.x;
    ty = dstCy;
  } else if (src.x >= dst.x + dst.width - 10) {
    sx = src.x;
    sy = srcCy;
    tx = dst.x + dst.width;
    ty = dstCy;
  } else {
    sx = srcCx;
    sy = dstCy >= srcCy ? src.y + src.height : src.y;
    tx = dstCx;
    ty = dstCy >= srcCy ? dst.y : dst.y + dst.height;
    const dy = Math.max(40, Math.abs(ty - sy) * 0.45);
    const c1y = dstCy >= srcCy ? sy + dy : sy - dy;
    const c2y = dstCy >= srcCy ? ty - dy : ty + dy;
    return {
      d: `M ${sx} ${sy} C ${sx} ${c1y}, ${tx} ${c2y}, ${tx} ${ty}`,
      midX: (sx + tx) / 2,
      midY: (sy + ty) / 2,
      p0: [sx, sy],
      p1: [sx, c1y],
      p2: [tx, c2y],
      p3: [tx, ty],
    };
  }

  const dx = Math.max(45, Math.abs(tx - sx) * 0.45);
  const c1x = tx >= sx ? sx + dx : sx - dx;
  const c2x = tx >= sx ? tx - dx : tx + dx;
  return {
    d: `M ${sx} ${sy} C ${c1x} ${sy}, ${c2x} ${ty}, ${tx} ${ty}`,
    midX: (sx + tx) / 2,
    midY: (sy + ty) / 2,
    p0: [sx, sy],
    p1: [c1x, sy],
    p2: [c2x, ty],
    p3: [tx, ty],
  };
}

function sampleCubicBezier(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
  steps = 10,
): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x =
      mt * mt * mt * p0[0] +
      3 * mt * mt * t * p1[0] +
      3 * mt * t * t * p2[0] +
      t * t * t * p3[0];
    const y =
      mt * mt * mt * p0[1] +
      3 * mt * mt * t * p1[1] +
      3 * mt * t * t * p2[1] +
      t * t * t * p3[1];
    pts.push({ x, y });
  }
  return pts;
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): { x: number; y: number } | null {
  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-6) return null;
  const u = ((cx - ax) * rY - (cy - ay) * rX) / denom;
  const t = ((cx - ax) * sY - (cy - ay) * sX) / denom;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return { x: ax + t * rX, y: ay + t * rY };
  }
  return null;
}

function segmentHitsRect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): { x: number; y: number } | null {
  const x2 = rx + rw;
  const y2 = ry + rh;
  if (ax >= rx && ax <= x2 && ay >= ry && ay <= y2) return { x: ax, y: ay };
  if (bx >= rx && bx <= x2 && by >= ry && by <= y2) return { x: bx, y: by };
  return (
    segmentsIntersect(ax, ay, bx, by, rx, ry, x2, ry) ||
    segmentsIntersect(ax, ay, bx, by, x2, ry, x2, y2) ||
    segmentsIntersect(ax, ay, bx, by, x2, y2, rx, y2) ||
    segmentsIntersect(ax, ay, bx, by, rx, y2, rx, ry)
  );
}

function stageToWorldCoords(sx: number, sy: number): { x: number; y: number } {
  return { x: (sx - cam.x) / cam.scale, y: (sy - cam.y) / cam.scale };
}

// =============================================================================
// Subtree Folding & File Link Detection
// =============================================================================
function computeHiddenByCollapse(): Set<string> {
  const hidden = new Set<string>();
  if (!currentGraph || collapsedNodeIds.size === 0) return hidden;
  const byId = new Map(currentGraph.nodes.map((n) => [n.id, n]));
  const hideDescendants = (id: string) => {
    const node = byId.get(id);
    if (!node) return;
    for (const cid of node.childrenIds) {
      if (!hidden.has(cid)) {
        hidden.add(cid);
        hideDescendants(cid);
      }
    }
  };
  for (const cid of collapsedNodeIds) {
    if (byId.has(cid)) hideDescendants(cid);
  }
  return hidden;
}

function countDescendants(nodeId: string, byId: Map<string, GraphNode>): number {
  const seen = new Set<string>();
  const stack = [...(byId.get(nodeId)?.childrenIds ?? [])];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const n = byId.get(id);
    if (n) stack.push(...n.childrenIds);
  }
  return seen.size;
}

function toggleFoldNode(nodeId: string): void {
  if (collapsedNodeIds.has(nodeId)) {
    collapsedNodeIds.delete(nodeId);
  } else {
    collapsedNodeIds.add(nodeId);
  }
  renderGraph();
}

function detectLinkedFileUri(node: GraphNode): { uri: string; label: string } | null {
  const combined = `${node.text}\n${node.detailsText}`;
  // Match explicit file:// URI or Windows/POSIX absolute file paths
  const fileUriMatch = combined.match(/file:\/\/\/[^\s"'<>)\]]+/i);
  if (fileUriMatch) {
    const uri = fileUriMatch[0];
    return { uri, label: decodeURIComponent(uri.split('/').pop() || uri) };
  }
  const winMatch = combined.match(/[A-Za-z]:[\\/][^\s"'<>)\]]+\.(?:ts|tsx|js|mjs|py|md|json|html|css|pptx|pdf|txt|prg)/i);
  if (winMatch) {
    const raw = winMatch[0].replace(/\\/g, '/');
    return { uri: `file:///${encodeURI(raw)}`, label: raw.split('/').pop() || raw };
  }
  return null;
}

// =============================================================================
// Rendering
// =============================================================================
function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderProgressAndStatusBar(): void {
  if (!currentGraph || currentGraph.nodeCount === 0) {
    elProgressStrip.classList.add('hidden');
    elStatusBar.classList.add('hidden');
    elProgressPct.classList.add('hidden');
    return;
  }
  const counts: Record<string, number> = {};
  for (const n of currentGraph.nodes) {
    counts[n.status] = (counts[n.status] ?? 0) + 1;
  }
  const total = currentGraph.nodeCount;
  const doneCnt = counts.done ?? 0;
  const activeCnt = counts.active ?? 0;
  const urgentCnt = counts.urgent ?? 0;
  const donePct = Math.round((doneCnt / total) * 100);

  if (doneCnt + activeCnt + urgentCnt > 0) {
    elProgressStrip.classList.remove('hidden');
    elProgressDone.style.width = `${(doneCnt / total) * 100}%`;
    elProgressActive.style.width = `${(activeCnt / total) * 100}%`;
    elProgressUrgent.style.width = `${(urgentCnt / total) * 100}%`;
    elProgressStrip.title = `已完成 ${doneCnt} · 推进中 ${activeCnt} · 紧急 ${urgentCnt} / 共 ${total} 节点`;
    elProgressPct.textContent = `✓ ${donePct}%`;
    elProgressPct.classList.remove('hidden');
  } else {
    elProgressStrip.classList.add('hidden');
    elProgressPct.classList.add('hidden');
  }

  const presets: StatusPreset[] = ['urgent', 'active', 'done', 'frozen', 'root'];
  const visible = presets.filter((p) => (counts[p] ?? 0) > 0);
  if (visible.length === 0) {
    elStatusBar.classList.add('hidden');
    return;
  }

  elStatusBar.classList.remove('hidden');
  elStatusBar.innerHTML = '';

  const allChip = document.createElement('button');
  allChip.className = `pg-filter-chip${statusFilter === null ? ' active' : ''}`;
  allChip.textContent = `全部 ${total}`;
  allChip.onclick = () => {
    statusFilter = null;
    renderProgressAndStatusBar();
    renderGraph();
  };
  elStatusBar.appendChild(allChip);

  for (const p of visible) {
    const chip = document.createElement('button');
    chip.className = `pg-filter-chip${statusFilter === p ? ' active' : ''}`;
    chip.innerHTML = `<span class="pg-chip-dot" style="background:${STATUS_META[p].dot}"></span>${STATUS_META[p].label} ${counts[p]}`;
    chip.onclick = () => {
      statusFilter = statusFilter === p ? null : p;
      renderProgressAndStatusBar();
      renderGraph();
    };
    elStatusBar.appendChild(chip);
  }
}

function renderRecentFiles(): void {
  const renderInto = (container: HTMLElement) => {
    container.innerHTML = '';
    for (const f of discoveredFiles) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pg-recent-item${currentGraph && currentGraph.filePath.toLowerCase() === f.path.toLowerCase() ? ' current' : ''}`;
      btn.innerHTML = `<span class="pg-recent-name">${escapeHtml(f.name)}</span><span class="pg-recent-path">${escapeHtml(f.path)}</span>`;
      btn.onclick = () => {
        elFilePopover.classList.add('hidden');
        void loadGraphFromServer(f.path, true);
      };
      container.appendChild(btn);
    }
  };

  elRecentFilesSection.classList.toggle('hidden', discoveredFiles.length === 0);
  renderInto(elRecentFilesList);
  renderInto(elEmptyFilesList);
}

function renderEdgesOnly(hiddenIds: Set<string>, matchedIds: Set<string>, hasFilter: boolean): void {
  if (!currentGraph) return;
  const nodeById = new Map(currentGraph.nodes.map((n) => [n.id, n]));
  elEdgesLayer.innerHTML = '';
  renderedEdgeGeoms = [];

  for (const edge of currentGraph.edges) {
    if (hiddenIds.has(edge.sourceId) || hiddenIds.has(edge.targetId)) continue;
    const src = nodeById.get(edge.sourceId);
    const dst = nodeById.get(edge.targetId);
    if (!src || !dst) continue;

    const bez = computeEdgeBezier(src, dst);
    const isConnectedToSelected =
      selectedNodeIds.has(edge.sourceId) || selectedNodeIds.has(edge.targetId);
    const isWorking = workingNodeIds.has(edge.sourceId) || workingNodeIds.has(edge.targetId);
    const isCutting = Boolean(bladeState?.hitEdgeIds.has(edge.id));
    const isDimmed =
      hasFilter && !(matchedIds.has(edge.sourceId) || matchedIds.has(edge.targetId));

    const pathEl = document.createElementNS(SVG_NS, 'path');
    pathEl.setAttribute('d', bez.d);
    pathEl.setAttribute(
      'class',
      `pg-edge${isCutting ? ' cutting' : isWorking ? ' working-flow' : isConnectedToSelected ? ' active' : ''}${isDimmed ? ' dimmed' : ''}`,
    );
    if (edge.lineType === 'dashed' && !isWorking && !isCutting) {
      pathEl.setAttribute('stroke-dasharray', '6 5');
    }
    pathEl.setAttribute(
      'marker-end',
      isConnectedToSelected || isWorking ? 'url(#pg-arrow-active)' : 'url(#pg-arrow)',
    );
    elEdgesLayer.appendChild(pathEl);

    renderedEdgeGeoms.push({
      edgeId: edge.id,
      pts: sampleCubicBezier(bez.p0, bez.p1, bez.p2, bez.p3, 10),
      el: pathEl,
    });

    if (edge.text) {
      const label = document.createElementNS(SVG_NS, 'text');
      label.setAttribute('x', String(bez.midX));
      label.setAttribute('y', String(bez.midY - 8));
      label.setAttribute('class', 'pg-edge-label');
      label.textContent = edge.text;
      elEdgesLayer.appendChild(label);
    }
  }
}

function renderGraph(): void {
  if (!currentGraph) return;

  elEmptyState.classList.add('hidden');
  elFileName.textContent = currentGraph.fileName;
  elFileStats.textContent = `${currentGraph.nodeCount} 节点`;
  elOpenPathInput.value = currentGraph.filePath;

  const q = searchQuery.trim().toLowerCase();
  const matchedIds = new Set<string>();
  const hasFilter = q.length > 0 || statusFilter !== null;

  for (const n of currentGraph.nodes) {
    const matchesSearch =
      q.length === 0 ||
      n.text.toLowerCase().includes(q) ||
      n.detailsText.toLowerCase().includes(q);
    const matchesStatus = statusFilter === null || n.status === statusFilter;
    if (matchesSearch && matchesStatus) {
      matchedIds.add(n.id);
    }
  }

  if (q.length > 0) {
    elSearchCount.textContent = `${matchedIds.size}`;
    elSearchCount.classList.remove('hidden');
  } else {
    elSearchCount.classList.add('hidden');
  }

  const hiddenIds = computeHiddenByCollapse();
  const byId = new Map(currentGraph.nodes.map((n) => [n.id, n]));

  renderEdgesOnly(hiddenIds, matchedIds, hasFilter);

  elNodesLayer.innerHTML = '';
  for (const node of currentGraph.nodes) {
    if (hiddenIds.has(node.id)) continue;

    const g = document.createElementNS(SVG_NS, 'g');
    const isSelected = selectedNodeIds.has(node.id);
    const isMatch = q.length > 0 && matchedIds.has(node.id);
    const isDimmed = hasFilter && !matchedIds.has(node.id);
    const isWorking = workingNodeIds.has(node.id);
    const isCollapsed = collapsedNodeIds.has(node.id);
    const isConnectTarget = rightConnectState?.hoverTargetId === node.id;

    g.setAttribute(
      'class',
      `pg-node-g${isSelected ? ' selected' : ''}${isConnectTarget ? ' connect-target' : ''}${isMatch ? ' match' : ''}${isWorking ? ' working' : ''}${isDimmed ? ' dimmed' : ''}`,
    );
    g.setAttribute('data-node-g', node.id);
    g.setAttribute('transform', `translate(${node.x}, ${node.y})`);

    const inner = document.createElementNS(SVG_NS, 'g');
    inner.setAttribute(
      'class',
      `pg-node-inner${lastPopNodeId === node.id ? ' pg-pop' : ''}${lastShakeNodeId === node.id ? ' pg-shake' : ''}`,
    );
    inner.setAttribute('data-node-inner', node.id);

    const style = nodeFillAndStroke(node);

    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('class', 'pg-node-rect');
    rect.setAttribute('width', String(node.width));
    rect.setAttribute('height', String(node.height));
    rect.setAttribute('rx', '14');
    rect.setAttribute('ry', '14');
    rect.setAttribute('fill', style.fill);
    rect.setAttribute('stroke', style.stroke);
    rect.setAttribute('stroke-width', '2');
    inner.appendChild(rect);

    const lines = (node.text || '(空节点)').split(/\r?\n/);
    const lineHeight = 28;
    const startY = node.height / 2 - ((lines.length - 1) * lineHeight) / 2;
    lines.forEach((line, i) => {
      const txt = document.createElementNS(SVG_NS, 'text');
      txt.setAttribute('class', 'pg-node-text');
      txt.setAttribute('x', '16');
      txt.setAttribute('y', String(startY + i * lineHeight));
      txt.setAttribute('fill', style.textColor);
      for (const run of parseCardInlineRuns(line)) {
        const tspan = document.createElementNS(SVG_NS, 'tspan');
        if (run.bold) tspan.setAttribute('font-weight', '700');
        if (run.italic) tspan.setAttribute('font-style', 'italic');
        if (run.strike) tspan.setAttribute('text-decoration', 'line-through');
        if (run.code) {
          tspan.setAttribute('font-family', 'ui-monospace, Consolas, monospace');
          tspan.setAttribute('font-size', '18');
        }
        tspan.textContent = run.text;
        txt.appendChild(tspan);
      }
      inner.appendChild(txt);
    });

    if (node.hasDetails) {
      const noteBadge = document.createElementNS(SVG_NS, 'text');
      noteBadge.setAttribute('class', 'pg-node-badge');
      noteBadge.setAttribute('x', String(node.width - (node.childrenIds.length > 0 ? 48 : 10)));
      noteBadge.setAttribute('y', '16');
      noteBadge.setAttribute('text-anchor', 'end');
      noteBadge.setAttribute('fill', style.textColor);
      noteBadge.setAttribute('opacity', '0.82');
      noteBadge.textContent = '📝';
      inner.appendChild(noteBadge);
    }

    // Subtree fold pill on nodes with children
    if (node.childrenIds.length > 0) {
      const foldG = document.createElementNS(SVG_NS, 'g');
      foldG.setAttribute('class', 'pg-fold-pill');
      const descCount = isCollapsed ? countDescendants(node.id, byId) : node.childrenIds.length;
      const pillText = isCollapsed ? `▸ +${descCount}` : `▾ ${descCount}`;
      const pillW = isCollapsed ? 44 : 34;
      const pillX = node.width - pillW - 6;
      const pillY = 6;

      const pillRect = document.createElementNS(SVG_NS, 'rect');
      pillRect.setAttribute('x', String(pillX));
      pillRect.setAttribute('y', String(pillY));
      pillRect.setAttribute('width', String(pillW));
      pillRect.setAttribute('height', '18');
      pillRect.setAttribute('rx', '9');
      pillRect.setAttribute('fill', isCollapsed ? 'rgba(99, 102, 241, 0.88)' : 'rgba(15, 23, 42, 0.35)');
      foldG.appendChild(pillRect);

      const pillLabel = document.createElementNS(SVG_NS, 'text');
      pillLabel.setAttribute('x', String(pillX + pillW / 2));
      pillLabel.setAttribute('y', String(pillY + 12.5));
      pillLabel.setAttribute('text-anchor', 'middle');
      pillLabel.setAttribute('font-size', '10.5');
      pillLabel.setAttribute('font-weight', '700');
      pillLabel.setAttribute('fill', '#ffffff');
      pillLabel.textContent = pillText;
      foldG.appendChild(pillLabel);

      foldG.addEventListener('pointerdown', (ev) => ev.stopPropagation());
      foldG.addEventListener('click', (ev) => {
        ev.stopPropagation();
        toggleFoldNode(node.id);
        const pt = stageLocalCoords(ev.clientX, ev.clientY);
        spawnRipple(pt.x, pt.y, '#818cf8', 34);
      });
      inner.appendChild(foldG);
    }

    g.appendChild(inner);

    // Node pointer interactions:
    // - Middle button (1) or Space+Left: let event bubble up to stage for universal canvas pan!
    // - Left button (0): drag single node or entire multi-selected group; click selects
    // - Right button (2): short click = radial status wheel; drag >= 8px = connect edge to target node!
    g.addEventListener('pointerdown', (ev) => {
      if (ev.button === 1 || (ev.button === 0 && spacePressed)) {
        return; // Bubble to elStageWrap so middle-drag works everywhere, even on top of nodes!
      }
      if (ev.button === 2) {
        ev.stopPropagation();
        closeRadialWheel();
        elFilePopover.classList.add('hidden');
        stopInertia();
        rightConnectState = {
          sourceNode: node,
          pointerId: ev.pointerId,
          startClientX: ev.clientX,
          startClientY: ev.clientY,
          dragging: false,
          hoverTargetId: null,
        };
        g.setPointerCapture(ev.pointerId);
        return;
      }
      if (ev.button !== 0) return;
      ev.stopPropagation();
      closeRadialWheel();
      elFilePopover.classList.add('hidden');
      stopInertia();

      const groupNodes =
        selectedNodeIds.has(node.id) && selectedNodeIds.size > 1 && !ev.shiftKey
          ? currentGraph!.nodes.filter((n) => selectedNodeIds.has(n.id))
          : [node];

      dragNodeState = {
        leadNode: node,
        items: groupNodes.map((n) => ({
          node: n,
          origX: n.x,
          origY: n.y,
          groupEl: elNodesLayer.querySelector(`[data-node-g="${CSS.escape(n.id)}"]`) as SVGGElement | null,
        })),
        pointerId: ev.pointerId,
        startClientX: ev.clientX,
        startClientY: ev.clientY,
        moved: false,
        shiftKey: ev.shiftKey,
      };
      g.setPointerCapture(ev.pointerId);
    });

    g.addEventListener('pointermove', (ev) => {
      if (rightConnectState && rightConnectState.sourceNode.id === node.id) {
        const dist = Math.hypot(
          ev.clientX - rightConnectState.startClientX,
          ev.clientY - rightConnectState.startClientY,
        );
        if (!rightConnectState.dragging && dist < 8) return;
        rightConnectState.dragging = true;

        const stagePt = stageLocalCoords(ev.clientX, ev.clientY);
        const worldPt = stageToWorldCoords(stagePt.x, stagePt.y);

        // Hit-test target node under cursor
        let hitTarget: GraphNode | null = null;
        if (currentGraph) {
          for (const candidate of currentGraph.nodes) {
            if (candidate.id === node.id || hiddenIds.has(candidate.id)) continue;
            if (
              worldPt.x >= candidate.x - 10 &&
              worldPt.x <= candidate.x + candidate.width + 10 &&
              worldPt.y >= candidate.y - 10 &&
              worldPt.y <= candidate.y + candidate.height + 10
            ) {
              hitTarget = candidate;
              break;
            }
          }
        }

        const prevHover = rightConnectState.hoverTargetId;
        rightConnectState.hoverTargetId = hitTarget ? hitTarget.id : null;
        if (prevHover !== rightConnectState.hoverTargetId) {
          if (prevHover) {
            elNodesLayer
              .querySelector(`[data-node-g="${CSS.escape(prevHover)}"]`)
              ?.classList.remove('connect-target');
          }
          if (rightConnectState.hoverTargetId) {
            elNodesLayer
              .querySelector(`[data-node-g="${CSS.escape(rightConnectState.hoverTargetId)}"]`)
              ?.classList.add('connect-target');
          }
        }

        // Draw preview Bézier curve from source node to target/cursor
        const sx = node.x + node.width / 2;
        const sy = node.y + node.height / 2;
        const tx = hitTarget ? hitTarget.x + hitTarget.width / 2 : worldPt.x;
        const ty = hitTarget ? hitTarget.y + hitTarget.height / 2 : worldPt.y;
        const dx = Math.max(40, Math.abs(tx - sx) * 0.45);
        const c1x = tx >= sx ? sx + dx : sx - dx;
        const c2x = tx >= sx ? tx - dx : tx + dx;
        elConnectPreview.setAttribute('d', `M ${sx} ${sy} C ${c1x} ${sy}, ${c2x} ${ty}, ${tx} ${ty}`);
        elConnectPreview.classList.remove('hidden');
        return;
      }

      if (!dragNodeState || dragNodeState.leadNode.id !== node.id) return;
      const dxScreen = ev.clientX - dragNodeState.startClientX;
      const dyScreen = ev.clientY - dragNodeState.startClientY;
      if (!dragNodeState.moved && Math.hypot(dxScreen, dyScreen) < 6) return;

      dragNodeState.moved = true;
      const dxWorld = dxScreen / cam.scale;
      const dyWorld = dyScreen / cam.scale;
      for (const item of dragNodeState.items) {
        item.node.x = item.origX + dxWorld;
        item.node.y = item.origY + dyWorld;
        if (item.groupEl) {
          item.groupEl.classList.add('dragging');
          item.groupEl.setAttribute('transform', `translate(${item.node.x.toFixed(2)}, ${item.node.y.toFixed(2)})`);
        }
      }
      renderEdgesOnly(hiddenIds, matchedIds, hasFilter);
    });

    g.addEventListener('pointerup', (ev) => {
      if (rightConnectState && rightConnectState.sourceNode.id === node.id) {
        const state = rightConnectState;
        rightConnectState = null;
        elConnectPreview.classList.add('hidden');
        if (state.hoverTargetId) {
          elNodesLayer
            .querySelector(`[data-node-g="${CSS.escape(state.hoverTargetId)}"]`)
            ?.classList.remove('connect-target');
        }
        if (!state.dragging) {
          openRadialWheel(node, ev.clientX, ev.clientY);
        } else if (state.hoverTargetId) {
          void handleConnectNodes(node.id, state.hoverTargetId, ev.clientX, ev.clientY);
        }
        return;
      }

      if (!dragNodeState || dragNodeState.leadNode.id !== node.id) return;
      const state = dragNodeState;
      dragNodeState = null;
      for (const item of state.items) {
        item.groupEl?.classList.remove('dragging');
      }
      if (state.moved) {
        void persistNodesMove(state.items.map((it) => it.node));
      } else {
        const now = performance.now();
        const isDoubleClick =
          !state.shiftKey &&
          lastNodeClick !== null &&
          lastNodeClick.nodeId === node.id &&
          now - lastNodeClick.time < 380;

        if (isDoubleClick) {
          lastNodeClick = null;
          selectNode(node.id);
          openInlineRename(node);
        } else {
          lastNodeClick = { nodeId: node.id, time: now };
          const pt = stageLocalCoords(ev.clientX, ev.clientY);
          spawnRipple(pt.x, pt.y, style.dot, 44);
          if (state.shiftKey) {
            toggleNodeInSelection(node.id);
          } else {
            selectNode(node.id);
          }
        }
      }
    });

    g.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });

    elNodesLayer.appendChild(g);
  }

  renderNodePanel();
}

function selectNode(nodeId: string | null): void {
  selectedNodeIds.clear();
  if (nodeId) selectedNodeIds.add(nodeId);
  selectedNodeId = nodeId;
  pendingDeleteConfirm = null;
  elPanelNoteEditor.classList.add('hidden');
  elPanelNoteView.classList.remove('hidden');
  renderGraph();
}

function toggleNodeInSelection(nodeId: string): void {
  if (selectedNodeIds.has(nodeId)) {
    selectedNodeIds.delete(nodeId);
  } else {
    selectedNodeIds.add(nodeId);
  }
  selectedNodeId = selectedNodeIds.size === 1 ? [...selectedNodeIds][0] : null;
  renderGraph();
}

function renderMultiBar(): void {
  if (!currentGraph || selectedNodeIds.size < 2) {
    elMultiBar.classList.add('hidden');
    return;
  }
  elMultiBar.classList.remove('hidden');
  elMultiCount.textContent = `已选 ${selectedNodeIds.size} 个节点`;

  elMultiColors.innerHTML = '';
  const presets: StatusPreset[] = ['urgent', 'active', 'done', 'frozen', 'root', 'default'];
  for (const preset of presets) {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'pg-multi-color-dot';
    dot.style.background = STATUS_META[preset].dot;
    dot.title = `全部标为「${STATUS_META[preset].label}」`;
    dot.onclick = () => void handleBatchStatus(preset);
    elMultiColors.appendChild(dot);
  }
}

function renderNodePanel(): void {
  renderMultiBar();
  if (!currentGraph || !selectedNodeId || selectedNodeIds.size !== 1) {
    elNodePanel.classList.add('hidden');
    return;
  }
  const node = currentGraph.nodes.find((n) => n.id === selectedNodeId);
  if (!node) {
    selectedNodeId = null;
    elNodePanel.classList.add('hidden');
    return;
  }

  elNodePanel.classList.remove('hidden');
  elPanelBreadcrumb.textContent = node.path.join('  ›  ');
  elPanelNodeTitle.textContent = node.text;
  const style = nodeFillAndStroke(node);
  elPanelStatusBadge.style.background = style.dot;

  // Fold button visibility
  if (node.childrenIds.length > 0) {
    elBtnFoldSubtree.classList.remove('hidden');
    const isCollapsed = collapsedNodeIds.has(node.id);
    elBtnFoldSubtree.textContent = isCollapsed ? '▸' : '▾';
    elBtnFoldSubtree.title = isCollapsed ? '展开子树' : '折叠子树';
  } else {
    elBtnFoldSubtree.classList.add('hidden');
  }

  // Linked workspace file pill
  const linked = detectLinkedFileUri(node);
  if (linked) {
    elLinkedFileName.textContent = linked.label;
    elBtnOpenLinkedFile.dataset.uri = linked.uri;
    elBtnOpenLinkedFile.classList.remove('hidden');
  } else {
    elBtnOpenLinkedFile.classList.add('hidden');
  }

  // Status pills
  elStatusPills.innerHTML = '';
  const presets: StatusPreset[] = ['urgent', 'active', 'done', 'frozen', 'root', 'default'];
  for (const preset of presets) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pg-status-pill${node.status === preset ? ' selected' : ''}`;
    btn.disabled = isBusy || !canCallServerTools;
    btn.innerHTML = `<span class="pg-chip-dot" style="background:${STATUS_META[preset].dot}"></span>${STATUS_META[preset].label}`;
    btn.onclick = () => void handleStatusChange(node, preset);
    elStatusPills.appendChild(btn);
  }

  // Notes (rendered as full GFM Markdown + offline KaTeX math!)
  if (node.detailsText) {
    elPanelNoteView.innerHTML = renderMarkdownWithMath(node.detailsText);
    elPanelNoteView.classList.remove('empty');
  } else {
    elPanelNoteView.textContent = '暂无备注（点右上角「编辑」，支持 Markdown 与 $公式$）';
    elPanelNoteView.classList.add('empty');
  }
  elNoteTextarea.value = node.detailsText;
}

// =============================================================================
// Right-Click Radial Status Wheel & Inline Double-Click Rename
// =============================================================================
function openRadialWheel(node: GraphNode, clientX: number, clientY: number): void {
  radialNodeId = node.id;
  const rect = elStageWrap.getBoundingClientRect();
  const x = Math.max(96, Math.min(rect.width - 96, clientX - rect.left));
  const y = Math.max(96, Math.min(rect.height - 96, clientY - rect.top));

  elRadialWheel.style.left = `${x}px`;
  elRadialWheel.style.top = `${y}px`;
  elRadialCenterLabel.textContent = node.text.slice(0, 6);

  // Clear old radial items
  elRadialWheel.querySelectorAll('.pg-radial-item').forEach((n) => n.remove());

  const presets: StatusPreset[] = ['urgent', 'active', 'done', 'frozen', 'root', 'default'];
  const radius = 64;
  presets.forEach((preset, idx) => {
    const angle = -Math.PI / 2 + (idx * Math.PI * 2) / presets.length;
    const ox = Math.cos(angle) * radius;
    const oy = Math.sin(angle) * radius;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pg-radial-item';
    btn.style.background = STATUS_META[preset].rgb;
    btn.style.transform = `translate(${ox.toFixed(1)}px, ${oy.toFixed(1)}px)`;
    btn.textContent = STATUS_META[preset].short;
    btn.dataset.preset = preset;

    btn.addEventListener('mouseenter', () => {
      btn.style.transform = `translate(${(ox * 1.12).toFixed(1)}px, ${(oy * 1.12).toFixed(1)}px) scale(1.12)`;
      elRadialCenterLabel.textContent = STATUS_META[preset].label;
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.transform = `translate(${ox.toFixed(1)}px, ${oy.toFixed(1)}px)`;
      elRadialCenterLabel.textContent = node.text.slice(0, 6);
    });
    btn.addEventListener('pointerup', (ev) => {
      ev.stopPropagation();
      closeRadialWheel();
      void handleStatusChange(node, preset);
    });
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeRadialWheel();
      void handleStatusChange(node, preset);
    });
    elRadialWheel.appendChild(btn);
  });

  elRadialWheel.classList.remove('hidden');
  spawnRipple(x, y, '#818cf8', 74);
}

function closeRadialWheel(): void {
  radialNodeId = null;
  elRadialWheel.classList.add('hidden');
}

function openInlineRename(node: GraphNode): void {
  inlineRenameNodeId = node.id;
  const pt = worldToStageCoords(node.x + node.width / 2, node.y + node.height / 2);
  const rect = elStageWrap.getBoundingClientRect();
  const left = Math.max(12, Math.min(rect.width - 250, pt.x - 115));
  const top = Math.max(12, Math.min(rect.height - 52, pt.y - 22));
  elInlineRenameForm.style.left = `${left}px`;
  elInlineRenameForm.style.top = `${top}px`;
  elInlineRenameInput.value = node.text;
  elInlineRenameForm.classList.remove('hidden');
  elInlineRenameInput.focus();
  elInlineRenameInput.select();
}

function closeInlineRename(): void {
  inlineRenameNodeId = null;
  elInlineRenameForm.classList.add('hidden');
}

// =============================================================================
// Server Mutations & Agent Interactions
// =============================================================================
function buildNodeContextMarkdown(node: GraphNode): string {
  if (!currentGraph) return node.text;
  const byId = new Map(currentGraph.nodes.map((n) => [n.id, n]));
  const childrenLines = node.childrenIds
    .map((id) => byId.get(id))
    .filter((c): c is GraphNode => Boolean(c))
    .map((c) => `- ${c.text} [${c.status}]${c.detailsText ? `：${c.detailsText.slice(0, 80)}` : ''}`);

  const lines = [
    `[Project Graph 节点上下文]`,
    `文件：${currentGraph.filePath}`,
    `路径：${node.path.join(' > ')}`,
    `节点：${node.text}`,
    `状态：${node.status}`,
    `ID：${node.id}`,
  ];
  if (node.detailsText) lines.push(`备注：\n${node.detailsText}`);
  if (childrenLines.length > 0) {
    lines.push(`直接子节点（${childrenLines.length}）：\n${childrenLines.join('\n')}`);
  }
  return lines.join('\n');
}

function buildAdvancePrompt(node: GraphNode): string {
  const ctx = buildNodeContextMarkdown(node);
  return [
    `请帮我推进 Project Graph 中的这个节点：「${node.text}」。`,
    '',
    ctx,
    '',
    `请结合当前进度给出可执行的下一步方案并直接动手推进；完成阶段性进展后，调用 update_node_status 或 add_child_node 同步更新 ${currentGraph?.fileName ?? '.prg'}。`,
  ].join('\n');
}

async function callTool<T = ToolStructuredPayload>(
  name: string,
  args: Record<string, unknown>,
): Promise<{ data: T | null; errorText?: string }> {
  if (!canCallServerTools) {
    showToast('当前宿主不支持调用服务端工具');
    return { data: null, errorText: 'serverTools unavailable' };
  }
  const result = await app.callServerTool({ name, arguments: args });
  if (result.isError) {
    const errText =
      result.content
        ?.map((c) => ('text' in c && typeof c.text === 'string' ? c.text : ''))
        .join(' ')
        .trim() || '操作失败';
    return { data: null, errorText: errText };
  }
  return { data: (result.structuredContent ?? null) as T | null };
}

function applyPayload(payload: ToolStructuredPayload | undefined | null, shouldFit = false): void {
  if (!payload) return;
  if (typeof payload.viewEpoch === 'number') {
    myViewEpoch = payload.viewEpoch;
  }
  if (isSleeping && payload.graph) {
    isSleeping = false;
    elSleepOverlay.classList.add('hidden');
  }
  if (Array.isArray(payload.files)) {
    discoveredFiles = payload.files;
    renderRecentFiles();
  }

  if (payload.kind === 'graph_ref' && payload.filePath) {
    void loadGraphFromServer(payload.filePath, shouldFit || !hasFittedOnce);
    return;
  }

  if (payload.kind === 'empty') {
    currentGraph = null;
    elFileName.textContent = '未选择图谱';
    elFileStats.textContent = '0 节点';
    elEmptyTitle.textContent = 'Project Graph 沙盘';
    elEmptyDesc.textContent = payload.message || '请输入 .prg 路径，或点左上角直接新建空白图谱。';
    elEmptyState.classList.remove('hidden');
    elStatusBar.classList.add('hidden');
    elProgressStrip.classList.add('hidden');
    return;
  }

  if (payload.graph) {
    const isNewFile = !currentGraph || currentGraph.filePath !== payload.graph.filePath;
    const prevById = new Map((currentGraph?.nodes ?? []).map((n) => [n.id, n]));

    // If a working node's status or children changed on disk, celebrate!
    if (!isNewFile && workingNodeIds.size > 0) {
      for (const wid of [...workingNodeIds]) {
        const before = prevById.get(wid);
        const after = payload.graph.nodes.find((n) => n.id === wid);
        if (before && after && (before.status !== after.status || before.childrenIds.length !== after.childrenIds.length)) {
          workingNodeIds.delete(wid);
          triggerNodePop(wid, '#10b981');
        }
      }
    }

    currentGraph = payload.graph;
    if (isNewFile) {
      collapsedNodeIds.clear();
      workingNodeIds.clear();
    }

    renderProgressAndStatusBar();
    renderRecentFiles();

    if (Array.isArray(payload.highlightNodeIds) && payload.highlightNodeIds.length > 0) {
      selectedNodeIds = new Set(payload.highlightNodeIds);
      selectedNodeId =
        payload.highlightNodeIds.length === 1 ? payload.highlightNodeIds[0] : null;
      for (const id of payload.highlightNodeIds.slice(0, 8)) {
        triggerNodePop(id, '#10b981');
      }
    } else if (payload.highlightNodeId) {
      selectedNodeId = payload.highlightNodeId;
      selectedNodeIds = new Set([payload.highlightNodeId]);
    }
    renderGraph();

    if (shouldFit || !hasFittedOnce || isNewFile) {
      hasFittedOnce = true;
      requestAnimationFrame(() => fitToView());
    }
    if (payload.toast) {
      const undoable = /删除|斩断|更新|新增|排版|连接/.test(payload.toast);
      showToast(payload.toast, 2800, undoable);
    }
  }
}

async function loadGraphFromServer(prgPath?: string, shouldFit = false): Promise<void> {
  isBusy = true;
  try {
    const { data, errorText } = await callTool('app_load_graph', prgPath ? { prg_path: prgPath } : {});
    if (errorText) showToast(errorText, 3200);
    if (data) applyPayload(data, shouldFit);
  } finally {
    isBusy = false;
    renderNodePanel();
  }
}

async function handleStatusChange(node: GraphNode, nextStatus: StatusPreset): Promise<void> {
  if (!currentGraph || isBusy) return;
  isBusy = true;
  renderNodePanel();
  try {
    const { data, errorText } = await callTool('app_update_node', {
      prg_path: currentGraph.filePath,
      node_id: node.id,
      status: nextStatus,
    });
    if (errorText) {
      showToast(errorText, 3200);
      return;
    }
    if (data) {
      workingNodeIds.delete(node.id);
      triggerNodePop(node.id, STATUS_META[nextStatus].dot);
      applyPayload(data, false);
      showToast(`已更新为「${STATUS_META[nextStatus].label}」并写入 .prg`, 2600, true);
    }
  } finally {
    isBusy = false;
    renderNodePanel();
  }
}

async function persistNodesMove(nodes: GraphNode[]): Promise<void> {
  if (!currentGraph || isBusy || nodes.length === 0) return;
  isBusy = true;
  try {
    if (nodes.length === 1) {
      const n = nodes[0];
      const { data, errorText } = await callTool('app_move_node', {
        prg_path: currentGraph.filePath,
        node_id: n.id,
        x: n.x,
        y: n.y,
      });
      if (errorText) showToast(errorText, 3000);
      else if (data) {
        applyPayload(data, false);
        showToast('节点位置已保存', 2200, true);
      }
    } else {
      const { data, errorText } = await callTool('app_batch_update_nodes', {
        prg_path: currentGraph.filePath,
        positions: nodes.map((n) => ({ id: n.id, x: n.x, y: n.y })),
      });
      if (errorText) showToast(errorText, 3000);
      else if (data) {
        applyPayload(data, false);
        showToast(`已保存 ${nodes.length} 个节点的新位置`, 2400, true);
      }
    }
  } finally {
    isBusy = false;
  }
}

async function handleBatchStatus(status: StatusPreset): Promise<void> {
  if (!currentGraph || selectedNodeIds.size === 0 || isBusy) return;
  const ids = [...selectedNodeIds];
  isBusy = true;
  try {
    const { data, errorText } = await callTool('app_batch_update_nodes', {
      prg_path: currentGraph.filePath,
      node_ids: ids,
      status,
    });
    if (errorText) {
      showToast(errorText, 3000);
    } else if (data) {
      for (const id of ids.slice(0, 6)) triggerNodePop(id, STATUS_META[status].dot);
      applyPayload(data, false);
      showToast(`已将 ${ids.length} 个节点批量改为「${STATUS_META[status].label}」`, 2800, true);
    }
  } finally {
    isBusy = false;
  }
}

async function handleBatchDelete(): Promise<void> {
  if (!currentGraph || selectedNodeIds.size === 0 || isBusy) return;
  const ids = [...selectedNodeIds];
  if (ids.length >= currentGraph.nodeCount) {
    for (const id of ids) triggerNodeShake(id);
    shakeElement(elMultiBar);
    showToast('不能删光所有节点，至少保留 1 个节点！', 2600);
    return;
  }
  isBusy = true;
  try {
    const { data, errorText } = await callTool('app_batch_delete_nodes', {
      prg_path: currentGraph.filePath,
      node_ids: ids,
    });
    if (errorText) {
      for (const id of ids) triggerNodeShake(id);
      shakeElement(elMultiBar);
      showToast(errorText.replace(/^Error in app_batch_delete_nodes:\s*/i, ''), 3000);
    } else if (data) {
      selectedNodeIds.clear();
      selectedNodeId = null;
      applyPayload(data, false);
    }
  } finally {
    isBusy = false;
  }
}

async function handleBatchAttachContext(): Promise<void> {
  if (!canUpdateModelContext) return;
  if (hasAttachedContext) {
    await handleClearContext();
    return;
  }
  if (!currentGraph || selectedNodeIds.size === 0) return;
  const nodes = currentGraph.nodes.filter((n) => selectedNodeIds.has(n.id));
  if (nodes.length === 0) return;
  const text = [
    `[Project Graph 批量节点上下文 (${nodes.length} 个节点)]`,
    `文件：${currentGraph.filePath}`,
    '',
    ...nodes.map((n, i) => `${i + 1}. ${n.path.join(' > ')} [${n.status}]${n.detailsText ? `\n   备注：${n.detailsText}` : ''}`),
  ].join('\n');
  try {
    await app.updateModelContext({
      content: [
        {
          type: 'text',
          text,
          _meta: {
            'com.google.antigravity/ui': {
              label: `图谱选区 (${nodes.length} 节点)`,
            },
          },
        } as unknown as { type: 'text'; text: string },
      ],
    });
    hasAttachedContext = true;
    updateAttachButtonsUI();
    elAttachedLabel.textContent = `📎 已附到对话：${nodes.length} 个选中节点`;
    elAttachedBanner.classList.remove('hidden');
    showToast(`已挂载 ${nodes.length} 个节点，去左侧打字发送即生效`, 2600);
  } catch (err) {
    showToast(`挂载失败: ${err instanceof Error ? err.message : String(err)}`, 3000);
  }
}

async function handleBatchAdvance(): Promise<void> {
  if (!currentGraph || selectedNodeIds.size === 0 || !canMessage) return;
  const nodes = currentGraph.nodes.filter((n) => selectedNodeIds.has(n.id));
  if (nodes.length === 0) return;
  const list = nodes
    .map((n, i) => `${i + 1}. 「${n.text}」[${n.status}]（路径：${n.path.join(' > ')}）`)
    .join('\n');
  const prompt = [
    `请帮我统一梳理并推进 Project Graph（${currentGraph.filePath}）中我框选的这 ${nodes.length} 个节点：`,
    '',
    list,
    '',
    `请先给出合理的推进优先级，再直接动手推进第一项；完成后调用 update_node_status 同步更新状态。`,
  ].join('\n');
  try {
    await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: prompt }],
    } as unknown as Parameters<App['sendMessage']>[0]);
    for (const n of nodes) workingNodeIds.add(n.id);
    renderGraph();
    showToast(`已向主窗口发送 ${nodes.length} 个节点的批量推进指令`);
  } catch (err) {
    showToast(`发送失败: ${err instanceof Error ? err.message : String(err)}`, 3000);
  }
}

async function handleConnectNodes(
  sourceId: string,
  targetId: string,
  clientX: number,
  clientY: number,
): Promise<void> {
  if (!currentGraph || isBusy) return;
  isBusy = true;
  try {
    const { data, errorText } = await callTool('app_add_edge', {
      prg_path: currentGraph.filePath,
      source_id: sourceId,
      target_id: targetId,
    });
    if (errorText) {
      triggerNodeShake(targetId);
      showToast(errorText.replace(/^Error in app_add_edge:\s*/i, ''), 2400);
    } else if (data) {
      const pt = stageLocalCoords(clientX, clientY);
      spawnBurst(pt.x, pt.y, '#38bdf8', 12);
      applyPayload(data, false);
    }
  } finally {
    isBusy = false;
  }
}

async function handleBladeCut(
  nodeIds: string[],
  edgeIds: string[],
  cutPoints: { x: number; y: number }[],
): Promise<void> {
  if (!currentGraph || (nodeIds.length === 0 && edgeIds.length === 0) || isBusy) return;
  if (nodeIds.length >= currentGraph.nodeCount) {
    for (const id of nodeIds) triggerNodeShake(id);
    showToast('不能把最后一个节点也切掉，图谱至少保留 1 个节点！', 2600);
    renderGraph();
    return;
  }
  isBusy = true;
  try {
    const { data, errorText } = await callTool('app_blade_cut', {
      prg_path: currentGraph.filePath,
      node_ids: nodeIds,
      edge_ids: edgeIds,
    });
    if (errorText) {
      for (const id of nodeIds) triggerNodeShake(id);
      showToast(errorText.replace(/^Error in app_blade_cut:\s*/i, ''), 2800);
      renderGraph();
    } else if (data) {
      for (const id of nodeIds) {
        selectedNodeIds.delete(id);
        if (selectedNodeId === id) selectedNodeId = null;
      }
      for (const pt of cutPoints.slice(0, 10)) {
        spawnBurst(pt.x, pt.y, '#f43f5e', 14);
        spawnRipple(pt.x, pt.y, '#f43f5e', 46);
      }
      applyPayload(data, false);
    }
  } finally {
    isBusy = false;
  }
}

async function handleInlineRenameSubmit(ev: Event): Promise<void> {
  ev.preventDefault();
  if (!currentGraph || !inlineRenameNodeId || isBusy) return;
  const nextText = elInlineRenameInput.value.trim();
  if (!nextText) {
    shakeElement(elInlineRenameForm);
    showToast('节点标题不能为空', 1800);
    return;
  }
  const nodeId = inlineRenameNodeId;
  closeInlineRename();
  isBusy = true;
  try {
    const { data, errorText } = await callTool('app_update_node', {
      prg_path: currentGraph.filePath,
      node_id: nodeId,
      text: nextText,
    });
    if (errorText) {
      showToast(errorText, 3200);
    } else if (data) {
      triggerNodePop(nodeId, '#818cf8');
      applyPayload(data, false);
      showToast('节点标题已更新');
    }
  } finally {
    isBusy = false;
    renderNodePanel();
  }
}

async function handleDeleteSelectedNode(): Promise<void> {
  if (!currentGraph || !selectedNodeId || isBusy) return;
  const node = currentGraph.nodes.find((n) => n.id === selectedNodeId);
  if (!node) return;

  // If this is the ONLY remaining node -> signature Project Graph boundary shake!
  if (currentGraph.nodeCount <= 1) {
    triggerNodeShake(node.id);
    shakeElement(elNodePanel);
    showToast('已经是最后一个节点了，不能再删啦！', 2400);
    return;
  }

  // If node has children, require a playful 2nd click within 3.5s (with shake feedback!)
  const now = Date.now();
  const hasChildren = node.childrenIds.length > 0;
  if (hasChildren && (!pendingDeleteConfirm || pendingDeleteConfirm.nodeId !== node.id || now > pendingDeleteConfirm.until)) {
    pendingDeleteConfirm = { nodeId: node.id, until: now + 3500 };
    triggerNodeShake(node.id);
    showToast(`「${node.text}」包含子节点，再点一次 🗑️ 连同子树一起删除`, 3200);
    return;
  }

  pendingDeleteConfirm = null;
  const center = worldToStageCoords(node.x + node.width / 2, node.y + node.height / 2);
  const style = nodeFillAndStroke(node);

  isBusy = true;
  try {
    const { data, errorText } = await callTool('app_delete_node', {
      prg_path: currentGraph.filePath,
      node_id: node.id,
      delete_subtree: hasChildren,
    });
    if (errorText) {
      triggerNodeShake(node.id);
      shakeElement(elNodePanel);
      showToast(errorText.replace(/^Error in app_delete_node:\s*/i, ''), 3000);
      return;
    }
    if (data) {
      selectedNodeId = null;
      spawnBurst(center.x, center.y, style.dot, 16);
      applyPayload(data, false);
    }
  } finally {
    isBusy = false;
    renderNodePanel();
  }
}

async function handleUndo(): Promise<void> {
  if (!currentGraph || isBusy) {
    shakeElement(elBtnUndo);
    return;
  }
  isBusy = true;
  try {
    const { data, errorText } = await callTool('app_undo', { prg_path: currentGraph.filePath });
    if (errorText) {
      shakeElement(elBtnUndo);
      showToast('暂无可撤销的备份记录', 2200);
      return;
    }
    if (data) {
      applyPayload(data, false);
    }
  } finally {
    isBusy = false;
  }
}

async function handleCreateGraph(ev: Event): Promise<void> {
  ev.preventDefault();
  const prgPath = elCreatePathInput.value.trim();
  if (!prgPath) {
    shakeElement(elCreatePrgForm);
    showToast('请先输入新图谱的保存路径', 2200);
    return;
  }
  isBusy = true;
  try {
    const { data, errorText } = await callTool('app_create_graph', {
      prg_path: prgPath,
      root_text: elCreateRootInput.value.trim() || undefined,
    });
    if (errorText) {
      shakeElement(elCreatePrgForm);
      showToast(errorText, 3200);
      return;
    }
    if (data) {
      elFilePopover.classList.add('hidden');
      elCreatePathInput.value = '';
      elCreateRootInput.value = '';
      applyPayload(data, true);
    }
  } finally {
    isBusy = false;
  }
}

async function handleSaveNote(): Promise<void> {
  if (!currentGraph || !selectedNodeId || isBusy) return;
  isBusy = true;
  try {
    const { data, errorText } = await callTool('app_update_node', {
      prg_path: currentGraph.filePath,
      node_id: selectedNodeId,
      details_text: elNoteTextarea.value,
    });
    if (errorText) {
      showToast(errorText, 3200);
      return;
    }
    if (data) {
      applyPayload(data, false);
      elPanelNoteEditor.classList.add('hidden');
      elPanelNoteView.classList.remove('hidden');
      showToast('节点备注已保存至 .prg');
    }
  } finally {
    isBusy = false;
    renderNodePanel();
  }
}

async function handleAddChild(ev: Event): Promise<void> {
  ev.preventDefault();
  if (!currentGraph || !selectedNodeId || isBusy) return;
  const text = elAddChildInput.value.trim();
  if (!text) {
    shakeElement(elAddChildForm);
    return;
  }
  isBusy = true;
  try {
    const { data, errorText } = await callTool('app_add_child', {
      prg_path: currentGraph.filePath,
      parent_id: selectedNodeId,
      text,
      status: 'active',
    });
    if (errorText) {
      showToast(errorText, 3200);
      return;
    }
    if (data) {
      elAddChildInput.value = '';
      if (data.highlightNodeId) triggerNodePop(data.highlightNodeId, '#f59e0b');
      applyPayload(data, false);
      showToast(`已新增子节点「${text}」并自动重排`);
    }
  } finally {
    isBusy = false;
    renderNodePanel();
  }
}

async function handleAutoLayout(): Promise<void> {
  if (!currentGraph || isBusy) return;
  isBusy = true;
  try {
    const { data, errorText } = await callTool('app_auto_layout', { prg_path: currentGraph.filePath });
    if (errorText) {
      showToast(errorText, 3200);
      return;
    }
    if (data) {
      applyPayload(data, true);
      showToast('已完成防重叠自动排版并写入 .prg（已备份 .bak）');
    }
  } finally {
    isBusy = false;
  }
}

async function handleOpenLinkedFile(): Promise<void> {
  const uri = elBtnOpenLinkedFile.dataset.uri;
  if (!uri) return;
  try {
    const res = await (app as unknown as {
      request: <T>(
        req: { method: string; params: Record<string, unknown> },
        schema: z.ZodType<T>,
      ) => Promise<T>;
    }).request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri },
      },
      z.object({ isError: z.boolean().optional() }).passthrough(),
    );
    if (res.isError) {
      shakeElement(elBtnOpenLinkedFile);
      showToast('当前视图无法打开侧边文件标签（全屏模式不支持）', 2600);
    }
  } catch {
    shakeElement(elBtnOpenLinkedFile);
    showToast('当前宿主不支持打开侧边文件标签', 2400);
  }
}

async function handleAttachContext(): Promise<void> {
  if (!canUpdateModelContext) return;
  if (hasAttachedContext) {
    await handleClearContext();
    return;
  }
  if (!currentGraph || !selectedNodeId) return;
  const node = currentGraph.nodes.find((n) => n.id === selectedNodeId);
  if (!node) return;
  try {
    const text = buildNodeContextMarkdown(node);
    await app.updateModelContext({
      content: [
        {
          type: 'text',
          text,
          _meta: {
            'com.google.antigravity/ui': {
              label: `图谱节点: ${node.text}`,
            },
          },
        } as unknown as { type: 'text'; text: string },
      ],
    });
    hasAttachedContext = true;
    updateAttachButtonsUI();
    elAttachedLabel.textContent = `📎 已附到对话：${node.text}`;
    elAttachedBanner.classList.remove('hidden');
    triggerNodePop(node.id, '#818cf8');
    showToast(`已挂载「${node.text}」，去左侧打字发送即生效`, 2600);
  } catch (err) {
    showToast(`挂载上下文失败: ${err instanceof Error ? err.message : String(err)}`, 3200);
  }
}

async function handleClearContext(): Promise<void> {
  if (!canUpdateModelContext) return;
  try {
    await app.updateModelContext({ content: [] });
  } finally {
    hasAttachedContext = false;
    updateAttachButtonsUI();
    elAttachedBanner.classList.add('hidden');
    showToast('已撤回挂载的节点上下文', 2000);
  }
}

async function handleAdvanceNode(inNewConversation: boolean): Promise<void> {
  if (!currentGraph || !selectedNodeId || !canMessage) return;
  const node = currentGraph.nodes.find((n) => n.id === selectedNodeId);
  if (!node) return;
  try {
    const prompt = buildAdvancePrompt(node);
    const params: Record<string, unknown> = {
      role: 'user',
      content: [{ type: 'text', text: prompt }],
    };
    if (inNewConversation) {
      params._meta = {
        'com.google.antigravity/message': { target: 'new' },
      };
    }
    await app.sendMessage(params as unknown as Parameters<App['sendMessage']>[0]);
    workingNodeIds.add(node.id);
    triggerNodePop(node.id, '#38bdf8');
    renderGraph();
    showToast(
      inNewConversation
        ? `已在后台新对话发起推进：「${node.text}」`
        : `已向主窗口发送推进指令：「${node.text}」`,
    );
  } catch (err) {
    showToast(`发送消息失败: ${err instanceof Error ? err.message : String(err)}`, 3200);
  }
}

function startLiveSync(): void {
  if (liveSyncTimer !== null) return;
  liveSyncTimer = window.setInterval(async () => {
    if (
      isSleeping ||
      !currentGraph ||
      pollInFlight ||
      isBusy ||
      dragNodeState !== null ||
      !canCallServerTools ||
      document.visibilityState !== 'visible'
    ) {
      return;
    }
    pollInFlight = true;
    try {
      const { data } = await callTool('app_poll_changes', {
        prg_path: currentGraph.filePath,
        last_mtime_ms: currentGraph.mtimeMs,
        ...(isInlineView && myViewEpoch !== undefined ? { view_epoch: myViewEpoch } : {}),
      });
      if (isInlineView && data?.superseded) {
        enterSleepMode();
        return;
      }
      if (data?.changed && data.graph) {
        applyPayload(data, false);
        showToast('检测到 .prg 更新，已自动同步画布', 1800);
      }
    } catch {
      // Ignore transient poll errors
    } finally {
      pollInFlight = false;
    }
  }, 3000);
}

// =============================================================================
// DOM Event Wiring
// =============================================================================
elBtnWakeCanvas.addEventListener('click', () => wakeFromSleep());

elBtnFxMode.addEventListener('click', () => {
  const next: FxMode = fxMode === 'rich' ? 'lite' : 'rich';
  setFxMode(next);
  showToast(next === 'rich' ? '✨ 已开启灵动反馈模式（含微动效与惯性）' : '⚡ 已切换至极简专注模式', 2000);
});

elFilePickerBtn.addEventListener('click', (ev) => {
  ev.stopPropagation();
  closeRadialWheel();
  elFilePopover.classList.toggle('hidden');
});

elBtnOpenPlayground.addEventListener('click', () => {
  elFilePopover.classList.add('hidden');
  void (async () => {
    isBusy = true;
    try {
      const { data, errorText } = await callTool('app_open_playground', { reset: false });
      if (errorText) showToast(errorText, 3000);
      if (data) applyPayload(data, true);
    } finally {
      isBusy = false;
    }
  })();
});

elBtnResetPlayground.addEventListener('click', () => {
  elFilePopover.classList.add('hidden');
  void (async () => {
    isBusy = true;
    try {
      const { data, errorText } = await callTool('app_open_playground', { reset: true });
      if (errorText) showToast(errorText, 3000);
      if (data) applyPayload(data, true);
    } finally {
      isBusy = false;
    }
  })();
});

// Markdown Export / Import Modal
function closeMdModal(): void {
  elMdModal.classList.add('hidden');
}

elBtnMdModalClose.addEventListener('click', closeMdModal);
elBtnMdModalCancel.addEventListener('click', closeMdModal);

elBtnMdExport.addEventListener('click', () => {
  elFilePopover.classList.add('hidden');
  if (!currentGraph) return;
  void (async () => {
    isBusy = true;
    try {
      const { data, errorText } = await callTool<{ markdown?: string }>('export_markdown', {
        prg_path: currentGraph.filePath,
      });
      if (errorText || !data?.markdown) {
        showToast(errorText || '导出失败', 2800);
        return;
      }
      mdModalMode = 'export';
      elMdModalTitle.textContent = `📋 导出 Markdown — ${currentGraph.fileName}`;
      elMdModalHint.textContent = '完整保留节点层级、状态标记与 Markdown/LaTeX 备注，可一键复制。';
      elMdModalTextarea.value = data.markdown;
      elMdModalTextarea.readOnly = true;
      elBtnMdModalAction.textContent = '📋 复制全部';
      elMdModal.classList.remove('hidden');
    } finally {
      isBusy = false;
    }
  })();
});

elBtnMdImport.addEventListener('click', () => {
  elFilePopover.classList.add('hidden');
  if (!currentGraph) return;
  mdModalMode = 'import';
  const parentNode = selectedNodeId
    ? currentGraph.nodes.find((n) => n.id === selectedNodeId)
    : null;
  elMdModalTitle.textContent = '📥 从 Markdown 大纲导入节点';
  elMdModalHint.textContent = parentNode
    ? `将作为子节点挂在当前选中节点「${parentNode.text}」下方（支持 # 标题、缩进列表、- [x] 待办、> 备注）。`
    : '未选中节点，将作为新树导入当前图谱（选中某个节点再点导入可挂在其下方）。';
  elMdModalTextarea.value = '';
  elMdModalTextarea.readOnly = false;
  elBtnMdModalAction.textContent = '📥 开始导入';
  elMdModal.classList.remove('hidden');
  elMdModalTextarea.focus();
});

elBtnMdModalAction.addEventListener('click', () => {
  if (mdModalMode === 'export') {
    void navigator.clipboard?.writeText(elMdModalTextarea.value).then(
      () => showToast('已复制 Markdown 大纲到剪贴板', 2000),
      () => {
        elMdModalTextarea.select();
        document.execCommand('copy');
        showToast('已复制 Markdown 大纲', 2000);
      },
    );
    return;
  }
  if (!currentGraph || isBusy) return;
  const md = elMdModalTextarea.value.trim();
  if (!md) {
    shakeElement(elMdModalTextarea);
    return;
  }
  void (async () => {
    isBusy = true;
    try {
      const { data, errorText } = await callTool('import_markdown', {
        prg_path: currentGraph.filePath,
        markdown: md,
        ...(selectedNodeId ? { parent: selectedNodeId } : {}),
      });
      if (errorText) {
        showToast(errorText, 3200);
        return;
      }
      closeMdModal();
      if (data) applyPayload(data, true);
    } finally {
      isBusy = false;
    }
  })();
});

// Interactive checkboxes & safe external links inside rendered Markdown notes
elPanelNoteView.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement | null;
  if (!target) return;

  const link = target.closest('a[data-ext-href]') as HTMLAnchorElement | null;
  if (link) {
    ev.preventDefault();
    const url = link.getAttribute('data-ext-href');
    if (url && canOpenLinks) {
      void app.openLink({ url });
    } else if (url) {
      showToast(`外链：${url}`, 2800);
    }
    return;
  }

  if (target.classList.contains('pg-md-checkbox') && currentGraph && selectedNodeId && !isBusy) {
    const idx = Number(target.getAttribute('data-task-idx'));
    const node = currentGraph.nodes.find((n) => n.id === selectedNodeId);
    if (!node || !Number.isFinite(idx)) return;
    const nextMd = toggleMarkdownTaskCheckbox(node.detailsText, idx);
    if (nextMd === node.detailsText) return;
    void (async () => {
      isBusy = true;
      try {
        const { data, errorText } = await callTool('app_update_node', {
          prg_path: currentGraph.filePath,
          node_id: node.id,
          details_text: nextMd,
        });
        if (errorText) showToast(errorText, 2800);
        else if (data) applyPayload(data, false);
      } finally {
        isBusy = false;
      }
    })();
  }
});

elOpenPathForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const p = elOpenPathInput.value.trim();
  if (!p) {
    shakeElement(elOpenPathForm);
    return;
  }
  elFilePopover.classList.add('hidden');
  void loadGraphFromServer(p, true);
});

elCreatePrgForm.addEventListener('submit', (ev) => void handleCreateGraph(ev));

elEmptyOpenForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const p = elEmptyPathInput.value.trim();
  if (!p) {
    shakeElement(elEmptyOpenForm);
    return;
  }
  void loadGraphFromServer(p, true);
});

elSearchInput.addEventListener('input', () => {
  searchQuery = elSearchInput.value;
  renderGraph();
});

elSearchInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && currentGraph && searchQuery.trim()) {
    const q = searchQuery.trim().toLowerCase();
    const match = currentGraph.nodes.find(
      (n) => n.text.toLowerCase().includes(q) || n.detailsText.toLowerCase().includes(q),
    );
    if (match) {
      selectNode(match.id);
      focusNode(match);
      triggerNodePop(match.id, '#facc15');
    } else {
      shakeElement(elSearchInput);
      showToast(`没有找到包含「${searchQuery.trim()}」的节点`, 1800);
    }
  }
});

elBtnUndo.addEventListener('click', () => void handleUndo());
elToastUndoBtn.addEventListener('click', () => {
  elToast.classList.add('hidden');
  void handleUndo();
});
elBtnFit.addEventListener('click', () => fitToView());
elBtnLayout.addEventListener('click', () => void handleAutoLayout());
elBtnRefresh.addEventListener('click', () => {
  if (currentGraph) {
    void loadGraphFromServer(currentGraph.filePath, false);
    showToast('已重新读取磁盘文件', 1500);
  } else {
    void loadGraphFromServer(undefined, true);
  }
});

elBtnZoomIn.addEventListener('click', () => zoomAt(1.22));
elBtnZoomOut.addEventListener('click', () => zoomAt(1 / 1.22));
elPanelClose.addEventListener('click', () => selectNode(null));
elBtnFoldSubtree.addEventListener('click', () => {
  if (selectedNodeId) toggleFoldNode(selectedNodeId);
});
elBtnDeleteNode.addEventListener('click', () => void handleDeleteSelectedNode());
elBtnRenameNode.addEventListener('click', () => {
  if (!currentGraph || !selectedNodeId) return;
  const node = currentGraph.nodes.find((n) => n.id === selectedNodeId);
  if (node) openInlineRename(node);
});
elBtnOpenLinkedFile.addEventListener('click', () => void handleOpenLinkedFile());

elBtnToggleEditNote.addEventListener('click', () => {
  const editing = !elPanelNoteEditor.classList.contains('hidden');
  elPanelNoteEditor.classList.toggle('hidden', editing);
  elPanelNoteView.classList.toggle('hidden', !editing);
  if (!editing) elNoteTextarea.focus();
});
elBtnCancelNote.addEventListener('click', () => {
  elPanelNoteEditor.classList.add('hidden');
  elPanelNoteView.classList.remove('hidden');
});
elBtnSaveNote.addEventListener('click', () => void handleSaveNote());
elAddChildForm.addEventListener('submit', (ev) => void handleAddChild(ev));
elInlineRenameForm.addEventListener('submit', (ev) => void handleInlineRenameSubmit(ev));

elBtnAttachCtx.addEventListener('click', () => void handleAttachContext());
elBtnClearContext.addEventListener('click', () => void handleClearContext());
elBtnAdvanceNode.addEventListener('click', () => void handleAdvanceNode(false));
elBtnAdvanceNew.addEventListener('click', () => void handleAdvanceNode(true));

elBtnMultiAttach.addEventListener('click', () => void handleBatchAttachContext());
elBtnMultiAdvance.addEventListener('click', () => void handleBatchAdvance());
elBtnMultiDelete.addEventListener('click', () => void handleBatchDelete());
elBtnMultiClear.addEventListener('click', () => selectNode(null));

// Stage Mouse / Pointer Interactions:
// - Middle button (1) or Space+Left: ALWAYS pan canvas with inertia (works even on top of nodes!)
// - Left button (0) on empty canvas: Marquee Box Selection!
// - Right button (2) on empty canvas: Blade Cut edges!
elStageWrap.addEventListener(
  'wheel',
  (ev) => {
    ev.preventDefault();
    stopInertia();
    const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomAt(factor, ev.clientX, ev.clientY);
  },
  { passive: false },
);

elStageWrap.addEventListener('contextmenu', (ev) => {
  ev.preventDefault();
});

elStageWrap.addEventListener('pointerdown', (ev) => {
  const target = ev.target as Element | null;
  if (
    target &&
    target.closest(
      '.pg-node-panel, .pg-zoom-controls, .pg-file-popover, .pg-bottom-stack, .pg-attached-banner, .pg-radial-wheel, .pg-inline-rename, .pg-multi-bar, .pg-modal-backdrop, .pg-sleep-overlay',
    )
  ) {
    return;
  }

  closeRadialWheel();
  closeInlineRename();
  elFilePopover.classList.add('hidden');
  stopInertia();

  const pt = stageLocalCoords(ev.clientX, ev.clientY);

  // 1. Middle button (1) OR Space+Left: ALWAYS pan canvas regardless of whether over a node!
  if (ev.button === 1 || (ev.button === 0 && spacePressed)) {
    ev.preventDefault();
    isPanning = true;
    panButton = ev.button;
    elStageWrap.classList.add('panning');
    panStart = { x: ev.clientX, y: ev.clientY, camX: cam.x, camY: cam.y };
    panVelocity = { vx: 0, vy: 0, lastX: ev.clientX, lastY: ev.clientY, lastT: performance.now() };
    elStageWrap.setPointerCapture(ev.pointerId);

    if (fxMode === 'rich' && ev.button === 1) {
      fxAnchor.x = pt.x;
      fxAnchor.y = pt.y;
      fxAnchor.active = true;
      spawnRipple(pt.x, pt.y, '#38bdf8', 36);
      scheduleFxLoop();
    }
    return;
  }

  // Node handles its own left-drag / right-click / right-connect
  if (target && target.closest('.pg-node-g')) {
    return;
  }

  // 2. Right button (2) on empty canvas -> Blade Cut (cuts both nodes & edges!)
  if (ev.button === 2) {
    bladeState = {
      lastX: pt.x,
      lastY: pt.y,
      hitNodeIds: new Set(),
      hitEdgeIds: new Set(),
      hitPoints: [],
    };
    elStageWrap.classList.add('blade-cutting');
    elStageWrap.setPointerCapture(ev.pointerId);
    if (fxMode === 'rich') {
      fxTrail.push({ x: pt.x, y: pt.y, alpha: 0.92, cutting: false });
      spawnRipple(pt.x, pt.y, '#818cf8', 26);
      scheduleFxLoop();
    }
    return;
  }

  // 3. Left button (0) on empty canvas -> Luminous Marquee Box Selection!
  if (ev.button === 0) {
    marqueeState = {
      startX: pt.x,
      startY: pt.y,
      curX: pt.x,
      curY: pt.y,
      active: false,
      shiftKey: ev.shiftKey,
      baseSelection: ev.shiftKey ? new Set(selectedNodeIds) : new Set(),
    };
    elStageWrap.setPointerCapture(ev.pointerId);
  }
});

elStageWrap.addEventListener('pointermove', (ev) => {
  // Blade Cut sweep (hits BOTH edges AND nodes!)
  if (bladeState) {
    const pt = stageLocalCoords(ev.clientX, ev.clientY);
    const wA = stageToWorldCoords(bladeState.lastX, bladeState.lastY);
    const wB = stageToWorldCoords(pt.x, pt.y);

    let hitThisStep = false;
    // Check edges
    for (const geom of renderedEdgeGeoms) {
      if (bladeState.hitEdgeIds.has(geom.edgeId)) continue;
      for (let i = 1; i < geom.pts.length; i++) {
        const hit = segmentsIntersect(
          wA.x,
          wA.y,
          wB.x,
          wB.y,
          geom.pts[i - 1].x,
          geom.pts[i - 1].y,
          geom.pts[i].x,
          geom.pts[i].y,
        );
        if (hit) {
          bladeState.hitEdgeIds.add(geom.edgeId);
          geom.el.classList.add('cutting');
          const sHit = worldToStageCoords(hit.x, hit.y);
          bladeState.hitPoints.push(sHit);
          spawnBurst(sHit.x, sHit.y, '#f43f5e', 7);
          hitThisStep = true;
          break;
        }
      }
    }

    // Check visible nodes
    if (currentGraph) {
      const hiddenIds = computeHiddenByCollapse();
      for (const n of currentGraph.nodes) {
        if (hiddenIds.has(n.id) || bladeState.hitNodeIds.has(n.id)) continue;
        const hit = segmentHitsRect(wA.x, wA.y, wB.x, wB.y, n.x, n.y, n.width, n.height);
        if (hit) {
          bladeState.hitNodeIds.add(n.id);
          const nodeEl = elNodesLayer.querySelector(`[data-node-g="${CSS.escape(n.id)}"]`);
          nodeEl?.classList.add('cutting');
          const sHit = worldToStageCoords(n.x + n.width / 2, n.y + n.height / 2);
          bladeState.hitPoints.push(sHit);
          spawnBurst(sHit.x, sHit.y, '#f43f5e', 10);
          hitThisStep = true;
        }
      }
    }

    bladeState.lastX = pt.x;
    bladeState.lastY = pt.y;
    if (fxMode === 'rich') {
      fxTrail.push({
        x: pt.x,
        y: pt.y,
        alpha: 0.95,
        cutting: hitThisStep || bladeState.hitEdgeIds.size > 0 || bladeState.hitNodeIds.size > 0,
      });
      if (fxTrail.length > 36) fxTrail.shift();
      scheduleFxLoop();
    }
    return;
  }

  // Marquee Box Selection
  if (marqueeState) {
    const pt = stageLocalCoords(ev.clientX, ev.clientY);
    marqueeState.curX = pt.x;
    marqueeState.curY = pt.y;
    if (!marqueeState.active && Math.hypot(pt.x - marqueeState.startX, pt.y - marqueeState.startY) >= 5) {
      marqueeState.active = true;
      elMarqueeBox.classList.remove('hidden');
    }
    if (marqueeState.active) {
      const left = Math.min(marqueeState.startX, marqueeState.curX);
      const top = Math.min(marqueeState.startY, marqueeState.curY);
      const width = Math.abs(marqueeState.curX - marqueeState.startX);
      const height = Math.abs(marqueeState.curY - marqueeState.startY);
      elMarqueeBox.style.left = `${left}px`;
      elMarqueeBox.style.top = `${top}px`;
      elMarqueeBox.style.width = `${width}px`;
      elMarqueeBox.style.height = `${height}px`;

      // Live highlight nodes intersecting marquee rectangle
      if (currentGraph) {
        const w1 = stageToWorldCoords(left, top);
        const w2 = stageToWorldCoords(left + width, top + height);
        const hiddenIds = computeHiddenByCollapse();
        const nextSel = new Set(marqueeState.baseSelection);
        for (const n of currentGraph.nodes) {
          if (hiddenIds.has(n.id)) continue;
          const overlaps =
            n.x <= w2.x && n.x + n.width >= w1.x && n.y <= w2.y && n.y + n.height >= w1.y;
          if (overlaps) nextSel.add(n.id);
        }
        selectedNodeIds = nextSel;
        selectedNodeId = nextSel.size === 1 ? [...nextSel][0] : null;
        elNodesLayer.querySelectorAll('.pg-node-g').forEach((nodeEl) => {
          const id = nodeEl.getAttribute('data-node-g');
          if (id) nodeEl.classList.toggle('selected', selectedNodeIds.has(id));
        });
      }
    }
    return;
  }

  // Middle / Space Pan
  if (!isPanning) return;
  const now = performance.now();
  const dt = Math.max(8, now - panVelocity.lastT);
  const dx = ev.clientX - panVelocity.lastX;
  const dy = ev.clientY - panVelocity.lastY;
  panVelocity.vx = (dx / dt) * 16;
  panVelocity.vy = (dy / dt) * 16;
  panVelocity.lastX = ev.clientX;
  panVelocity.lastY = ev.clientY;
  panVelocity.lastT = now;

  cam.x = panStart.camX + (ev.clientX - panStart.x);
  cam.y = panStart.camY + (ev.clientY - panStart.y);
  updateTransform();
});

elStageWrap.addEventListener('pointerup', (ev) => {
  if (bladeState) {
    const state = bladeState;
    bladeState = null;
    elStageWrap.classList.remove('blade-cutting');
    if (state.hitNodeIds.size > 0 || state.hitEdgeIds.size > 0) {
      void handleBladeCut([...state.hitNodeIds], [...state.hitEdgeIds], state.hitPoints);
    }
    return;
  }

  if (marqueeState) {
    const state = marqueeState;
    marqueeState = null;
    elMarqueeBox.classList.add('hidden');
    if (!state.active) {
      const pt = stageLocalCoords(ev.clientX, ev.clientY);
      spawnRipple(pt.x, pt.y, 'rgba(148, 163, 184, 0.7)', 28);
      if (!state.shiftKey) selectNode(null);
    } else {
      renderGraph();
      if (selectedNodeIds.size > 1) {
        showToast(`已框选 ${selectedNodeIds.size} 个节点，可一起拖动、批量改色或附到对话`, 2200);
      }
    }
    return;
  }

  if (!isPanning) return;
  const moved = Math.hypot(ev.clientX - panStart.x, ev.clientY - panStart.y);
  isPanning = false;
  fxAnchor.active = false;
  elStageWrap.classList.remove('panning');

  if (moved < 4 && panButton === 1) {
    fitToView();
  } else if (moved >= 4) {
    startInertia();
  }
});

elStageWrap.addEventListener('dblclick', (ev) => {
  const target = ev.target as Element | null;
  if (target && target.closest('.pg-node-g, .pg-node-panel, .pg-radial-wheel, .pg-inline-rename')) {
    return;
  }
  fitToView();
});

window.addEventListener('keydown', (ev) => {
  const tag = (document.activeElement?.tagName ?? '').toLowerCase();
  const inInput = tag === 'input' || tag === 'textarea';

  if (ev.key === 'Escape') {
    elFilePopover.classList.add('hidden');
    closeRadialWheel();
    closeInlineRename();
    if (inInput) {
      (document.activeElement as HTMLElement).blur();
    } else {
      selectNode(null);
    }
    return;
  }

  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !inInput) {
    ev.preventDefault();
    void handleUndo();
    return;
  }

  if (inInput) return;

  if (ev.code === 'Space' && !spacePressed) {
    ev.preventDefault();
    spacePressed = true;
    elStageWrap.classList.add('space-pan');
  } else if (ev.key === '/') {
    ev.preventDefault();
    elSearchInput.focus();
  } else if (ev.key === 'f' || ev.key === 'F' || ev.key === '0') {
    fitToView();
  } else if (ev.key === 'Delete' && selectedNodeIds.size > 0) {
    ev.preventDefault();
    if (selectedNodeIds.size > 1) {
      void handleBatchDelete();
    } else {
      void handleDeleteSelectedNode();
    }
  }
});

window.addEventListener('keyup', (ev) => {
  if (ev.code === 'Space') {
    spacePressed = false;
    elStageWrap.classList.remove('space-pan');
  }
});

window.addEventListener('resize', () => {
  if (fxCanvasSized) resizeFxCanvas();
  if (currentGraph && !hasFittedOnce && !isSleeping) {
    fitToView();
  }
});

// =============================================================================
// MCP App SDK Initialization (handlers registered BEFORE connect!)
// =============================================================================
const app = new App({ name: 'Project Graph', version: '0.3.0' }, {});

app.ontoolinput = ({ arguments: args }) => {
  const prgPath = args && typeof args.prg_path === 'string' ? args.prg_path : undefined;
  if (!currentGraph) {
    elFileName.textContent = prgPath ? prgPath.split(/[\\/]/).pop() || '加载中...' : '正在加载图谱...';
  }
};

app.ontoolresult = (result) => {
  const payload = result.structuredContent as ToolStructuredPayload | undefined;
  if (payload) {
    applyPayload(payload, false);
  } else if (result.isError) {
    const errText =
      result.content
        ?.map((c) => ('text' in c && typeof c.text === 'string' ? c.text : ''))
        .join(' ')
        .trim() || '加载失败';
    elEmptyTitle.textContent = '加载失败';
    elEmptyDesc.textContent = errText;
    elEmptyState.classList.remove('hidden');
  }
};

app.ontoolcancelled = () => {
  showToast('操作已取消');
};

app.onhostcontextchanged = (ctx) => {
  applyTheme(ctx.theme, ctx.styles?.variables);
  const dims = ctx.containerDimensions;
  if (dims && 'maxHeight' in dims && dims.maxHeight) {
    isInlineView = true;
  }
};

async function boot(): Promise<void> {
  setFxMode(fxMode);
  try {
    await app.connect();
    const ctx = app.getHostContext();
    applyTheme(ctx?.theme, ctx?.styles?.variables);
    // Antigravity sets containerDimensions.maxHeight only on inline chat cards (not aux_pane / global)
    const dims = ctx?.containerDimensions;
    isInlineView = Boolean(dims && 'maxHeight' in dims && dims.maxHeight);
    updateCapabilitiesUI();
    startLiveSync();

    window.setTimeout(() => {
      if (!currentGraph && canCallServerTools) {
        void loadGraphFromServer(undefined, true);
      }
    }, 600);
  } catch (err) {
    elEmptyTitle.textContent = 'MCP App 连接失败';
    elEmptyDesc.textContent = err instanceof Error ? err.message : String(err);
    elEmptyState.classList.remove('hidden');
  }
}

void boot();
