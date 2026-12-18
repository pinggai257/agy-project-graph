import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

type StatusPreset = 'urgent' | 'active' | 'done' | 'frozen' | 'root' | 'default';
type NodeStatus = StatusPreset | 'custom';
type RgbaTuple = [number, number, number, number];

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
  toast?: string;
  message?: string;
  changed?: boolean;
}

const STATUS_META: Record<StatusPreset, { label: string; rgb: string; dot: string }> = {
  urgent: { label: '紧急', rgb: 'rgb(145, 36, 44)', dot: '#ef4444' },
  active: { label: '推进中', rgb: 'rgb(140, 88, 22)', dot: '#f59e0b' },
  done: { label: '已完成', rgb: 'rgb(28, 102, 68)', dot: '#10b981' },
  frozen: { label: '冻结', rgb: 'rgb(48, 60, 86)', dot: '#64748b' },
  root: { label: '主题', rgb: 'rgb(74, 48, 118)', dot: '#8b5cf6' },
  default: { label: '默认', rgb: 'transparent', dot: '#94a3b8' },
};

const SVG_NS = 'http://www.w3.org/2000/svg';

// DOM refs
const elFilePickerBtn = document.getElementById('file-picker-btn') as HTMLButtonElement;
const elFileName = document.getElementById('file-name') as HTMLSpanElement;
const elFileStats = document.getElementById('file-stats') as HTMLSpanElement;
const elSearchInput = document.getElementById('search-input') as HTMLInputElement;
const elSearchCount = document.getElementById('search-count') as HTMLSpanElement;
const elBtnFit = document.getElementById('btn-fit') as HTMLButtonElement;
const elBtnLayout = document.getElementById('btn-layout') as HTMLButtonElement;
const elBtnRefresh = document.getElementById('btn-refresh') as HTMLButtonElement;
const elStatusBar = document.getElementById('status-bar') as HTMLDivElement;

const elFilePopover = document.getElementById('file-popover') as HTMLDivElement;
const elOpenPathForm = document.getElementById('open-path-form') as HTMLFormElement;
const elOpenPathInput = document.getElementById('open-path-input') as HTMLInputElement;
const elRecentFilesSection = document.getElementById('recent-files-section') as HTMLDivElement;
const elRecentFilesList = document.getElementById('recent-files-list') as HTMLDivElement;

const elStageWrap = document.getElementById('stage-wrap') as HTMLElement;
const elSvg = document.getElementById('canvas-svg') as unknown as SVGSVGElement;
const elViewport = document.getElementById('viewport') as unknown as SVGGElement;
const elEdgesLayer = document.getElementById('edges-layer') as unknown as SVGGElement;
const elNodesLayer = document.getElementById('nodes-layer') as unknown as SVGGElement;
const elGridPattern = document.getElementById('pg-grid-pattern') as unknown as SVGPatternElement;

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

const elNodePanel = document.getElementById('node-panel') as HTMLElement;
const elPanelBreadcrumb = document.getElementById('panel-breadcrumb') as HTMLDivElement;
const elPanelClose = document.getElementById('panel-close') as HTMLButtonElement;
const elPanelStatusBadge = document.getElementById('panel-status-badge') as HTMLSpanElement;
const elPanelNodeTitle = document.getElementById('panel-node-title') as HTMLHeadingElement;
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

// App state
let currentGraph: GraphDocument | null = null;
let discoveredFiles: DiscoveredFile[] = [];
let selectedNodeId: string | null = null;
let searchQuery = '';
let statusFilter: NodeStatus | null = null;
let hasFittedOnce = false;
let isBusy = false;
let pollInFlight = false;
let toastTimer: number | undefined;

// Host capabilities
let canMessage = false;
let canUpdateModelContext = false;
let canCallServerTools = true;

// Pan & Zoom state
const cam = { x: 0, y: 0, scale: 1 };
let isPanning = false;
let panStart = { x: 0, y: 0, camX: 0, camY: 0 };

function showToast(msg: string, duration = 2600): void {
  elToast.textContent = msg;
  elToast.classList.remove('hidden');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    elToast.classList.add('hidden');
  }, duration);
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

  elBtnAttachCtx.classList.toggle('hidden', !canUpdateModelContext);
  elBtnAdvanceNode.classList.toggle('hidden', !canMessage);
  elBtnAdvanceNew.classList.toggle('hidden', !canMessage);
  elAgentActions.classList.toggle('hidden', !canMessage && !canUpdateModelContext);
}

function updateTransform(): void {
  elViewport.setAttribute('transform', `translate(${cam.x.toFixed(2)}, ${cam.y.toFixed(2)}) scale(${cam.scale.toFixed(4)})`);
  const gridStep = Math.max(12, 28 * cam.scale);
  elGridPattern.setAttribute('width', gridStep.toFixed(2));
  elGridPattern.setAttribute('height', gridStep.toFixed(2));
  elGridPattern.setAttribute('patternTransform', `translate(${(cam.x % gridStep).toFixed(2)}, ${(cam.y % gridStep).toFixed(2)})`);
  elZoomLabel.textContent = `${Math.round(cam.scale * 100)}%`;
}

function fitToView(padding = 60): void {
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
  const rect = elStageWrap.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return;
  const targetScale = Math.max(cam.scale, 0.72);
  cam.scale = Math.min(1.3, targetScale);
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

function computeEdgePath(src: GraphNode, dst: GraphNode): { d: string; midX: number; midY: number } {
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
    };
  }

  const dx = Math.max(45, Math.abs(tx - sx) * 0.45);
  const c1x = tx >= sx ? sx + dx : sx - dx;
  const c2x = tx >= sx ? tx - dx : tx + dx;
  return {
    d: `M ${sx} ${sy} C ${c1x} ${sy}, ${c2x} ${ty}, ${tx} ${ty}`,
    midX: (sx + tx) / 2,
    midY: (sy + ty) / 2,
  };
}

function renderStatusBar(): void {
  if (!currentGraph) {
    elStatusBar.classList.add('hidden');
    return;
  }
  const counts: Record<string, number> = {};
  for (const n of currentGraph.nodes) {
    counts[n.status] = (counts[n.status] ?? 0) + 1;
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
  allChip.textContent = `全部 ${currentGraph.nodeCount}`;
  allChip.onclick = () => {
    statusFilter = null;
    renderStatusBar();
    renderGraph();
  };
  elStatusBar.appendChild(allChip);

  for (const p of visible) {
    const chip = document.createElement('button');
    chip.className = `pg-filter-chip${statusFilter === p ? ' active' : ''}`;
    chip.innerHTML = `<span class="pg-chip-dot" style="background:${STATUS_META[p].dot}"></span>${STATUS_META[p].label} ${counts[p]}`;
    chip.onclick = () => {
      statusFilter = statusFilter === p ? null : p;
      renderStatusBar();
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

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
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

  const nodeById = new Map(currentGraph.nodes.map((n) => [n.id, n]));

  // Render edges
  elEdgesLayer.innerHTML = '';
  for (const edge of currentGraph.edges) {
    const src = nodeById.get(edge.sourceId);
    const dst = nodeById.get(edge.targetId);
    if (!src || !dst) continue;

    const { d, midX, midY } = computeEdgePath(src, dst);
    const isConnectedToSelected =
      selectedNodeId !== null && (edge.sourceId === selectedNodeId || edge.targetId === selectedNodeId);
    const isDimmed =
      hasFilter && !(matchedIds.has(edge.sourceId) || matchedIds.has(edge.targetId));

    const pathEl = document.createElementNS(SVG_NS, 'path');
    pathEl.setAttribute('d', d);
    pathEl.setAttribute(
      'class',
      `pg-edge${isConnectedToSelected ? ' active' : ''}${isDimmed ? ' dimmed' : ''}`,
    );
    if (edge.lineType === 'dashed') {
      pathEl.setAttribute('stroke-dasharray', '6 5');
    }
    pathEl.setAttribute(
      'marker-end',
      isConnectedToSelected ? 'url(#pg-arrow-active)' : 'url(#pg-arrow)',
    );
    elEdgesLayer.appendChild(pathEl);

    if (edge.text) {
      const label = document.createElementNS(SVG_NS, 'text');
      label.setAttribute('x', String(midX));
      label.setAttribute('y', String(midY - 8));
      label.setAttribute('class', 'pg-edge-label');
      label.textContent = edge.text;
      elEdgesLayer.appendChild(label);
    }
  }

  // Render nodes
  elNodesLayer.innerHTML = '';
  for (const node of currentGraph.nodes) {
    const g = document.createElementNS(SVG_NS, 'g');
    const isSelected = node.id === selectedNodeId;
    const isMatch = q.length > 0 && matchedIds.has(node.id);
    const isDimmed = hasFilter && !matchedIds.has(node.id);

    g.setAttribute(
      'class',
      `pg-node-g${isSelected ? ' selected' : ''}${isMatch ? ' match' : ''}${isDimmed ? ' dimmed' : ''}`,
    );
    g.setAttribute('transform', `translate(${node.x}, ${node.y})`);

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
    g.appendChild(rect);

    // Multi-line text support
    const lines = (node.text || '(空节点)').split(/\r?\n/);
    const lineHeight = 28;
    const startY = node.height / 2 - ((lines.length - 1) * lineHeight) / 2;
    lines.forEach((line, i) => {
      const txt = document.createElementNS(SVG_NS, 'text');
      txt.setAttribute('class', 'pg-node-text');
      txt.setAttribute('x', '16');
      txt.setAttribute('y', String(startY + i * lineHeight));
      txt.setAttribute('fill', style.textColor);
      txt.textContent = line;
      g.appendChild(txt);
    });

    // Badges (notes & children count)
    if (node.hasDetails || node.childrenIds.length > 0) {
      const parts: string[] = [];
      if (node.hasDetails) parts.push('📝');
      if (node.childrenIds.length > 0) parts.push(`${node.childrenIds.length}`);
      const badge = document.createElementNS(SVG_NS, 'text');
      badge.setAttribute('class', 'pg-node-badge');
      badge.setAttribute('x', String(node.width - 10));
      badge.setAttribute('y', '16');
      badge.setAttribute('text-anchor', 'end');
      badge.setAttribute('fill', style.textColor);
      badge.setAttribute('opacity', '0.78');
      badge.textContent = parts.join(' ');
      g.appendChild(badge);
    }

    g.addEventListener('click', (ev) => {
      ev.stopPropagation();
      selectNode(node.id);
    });

    elNodesLayer.appendChild(g);
  }

  renderNodePanel();
}

function selectNode(nodeId: string | null): void {
  selectedNodeId = nodeId;
  elPanelNoteEditor.classList.add('hidden');
  elPanelNoteView.classList.remove('hidden');
  renderGraph();
}

function renderNodePanel(): void {
  if (!currentGraph || !selectedNodeId) {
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

  // Notes
  if (node.detailsText) {
    elPanelNoteView.textContent = node.detailsText;
    elPanelNoteView.classList.remove('empty');
  } else {
    elPanelNoteView.textContent = '暂无备注（点击右上角「编辑」补充）';
    elPanelNoteView.classList.add('empty');
  }
  elNoteTextarea.value = node.detailsText;
}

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
  if (node.detailsText) {
    lines.push(`备注：\n${node.detailsText}`);
  }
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
): Promise<T | null> {
  if (!canCallServerTools) {
    showToast('当前宿主不支持调用服务端工具');
    return null;
  }
  const result = await app.callServerTool({ name, arguments: args });
  if (result.isError) {
    const errText =
      result.content
        ?.map((c) => ('text' in c && typeof c.text === 'string' ? c.text : ''))
        .join(' ')
        .trim() || '操作失败';
    showToast(errText, 3500);
    return null;
  }
  return (result.structuredContent ?? null) as T | null;
}

function applyPayload(payload: ToolStructuredPayload | undefined | null, shouldFit = false): void {
  if (!payload) return;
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
    elEmptyDesc.textContent = payload.message || '请输入一个 .prg 文件路径开始可视化与联动。';
    elEmptyState.classList.remove('hidden');
    elStatusBar.classList.add('hidden');
    return;
  }

  if (payload.graph) {
    const isNewFile = !currentGraph || currentGraph.filePath !== payload.graph.filePath;
    currentGraph = payload.graph;
    renderStatusBar();
    renderRecentFiles();

    if (payload.highlightNodeId) {
      selectedNodeId = payload.highlightNodeId;
    }
    renderGraph();

    if (shouldFit || !hasFittedOnce || isNewFile) {
      hasFittedOnce = true;
      requestAnimationFrame(() => fitToView());
    }
    if (payload.toast) {
      showToast(payload.toast);
    }
  }
}

async function loadGraphFromServer(prgPath?: string, shouldFit = false): Promise<void> {
  isBusy = true;
  try {
    const payload = await callTool('app_load_graph', prgPath ? { prg_path: prgPath } : {});
    if (payload) applyPayload(payload, shouldFit);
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
    const payload = await callTool('app_update_node', {
      prg_path: currentGraph.filePath,
      node_id: node.id,
      status: nextStatus,
    });
    if (payload) {
      applyPayload(payload, false);
      showToast(`已更新为「${STATUS_META[nextStatus].label}」并写入 .prg`);
    }
  } finally {
    isBusy = false;
    renderNodePanel();
  }
}

async function handleSaveNote(): Promise<void> {
  if (!currentGraph || !selectedNodeId || isBusy) return;
  isBusy = true;
  try {
    const payload = await callTool('app_update_node', {
      prg_path: currentGraph.filePath,
      node_id: selectedNodeId,
      details_text: elNoteTextarea.value,
    });
    if (payload) {
      applyPayload(payload, false);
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
  if (!text) return;
  isBusy = true;
  try {
    const payload = await callTool('app_add_child', {
      prg_path: currentGraph.filePath,
      parent_id: selectedNodeId,
      text,
      status: 'active',
    });
    if (payload) {
      elAddChildInput.value = '';
      applyPayload(payload, false);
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
    const payload = await callTool('app_auto_layout', { prg_path: currentGraph.filePath });
    if (payload) {
      applyPayload(payload, true);
      showToast('已完成防重叠自动排版并写入 .prg（已备份 .bak）');
    }
  } finally {
    isBusy = false;
  }
}

async function handleAttachContext(): Promise<void> {
  if (!currentGraph || !selectedNodeId || !canUpdateModelContext) return;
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
    elAttachedLabel.textContent = `📎 已附到对话：${node.text}`;
    elAttachedBanner.classList.remove('hidden');
    showToast(`已挂载「${node.text}」上下文，发送下一条消息生效`);
  } catch (err) {
    showToast(`挂载上下文失败: ${err instanceof Error ? err.message : String(err)}`, 3200);
  }
}

async function handleClearContext(): Promise<void> {
  if (!canUpdateModelContext) return;
  try {
    await app.updateModelContext({ content: [] });
    elAttachedBanner.classList.add('hidden');
    showToast('已清除挂载的节点上下文');
  } catch {
    elAttachedBanner.classList.add('hidden');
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
    showToast(
      inNewConversation
        ? `已在后台新对话发起推进：「${node.text}」`
        : `已向主窗口发送推进指令：「${node.text}」`,
    );
  } catch (err) {
    showToast(`发送消息失败: ${err instanceof Error ? err.message : String(err)}`, 3200);
  }
}

// Live sync polling for external edits (agent tools or desktop Project Graph saves)
function startLiveSync(): void {
  window.setInterval(async () => {
    if (
      !currentGraph ||
      pollInFlight ||
      isBusy ||
      !canCallServerTools ||
      document.visibilityState !== 'visible'
    ) {
      return;
    }
    pollInFlight = true;
    try {
      const payload = await callTool('app_poll_changes', {
        prg_path: currentGraph.filePath,
        last_mtime_ms: currentGraph.mtimeMs,
      });
      if (payload?.changed && payload.graph) {
        applyPayload(payload, false);
        showToast('检测到 .prg 更新，已自动同步画布', 1800);
      }
    } catch {
      // Ignore transient poll errors
    } finally {
      pollInFlight = false;
    }
  }, 3000);
}

// Wire DOM events
elFilePickerBtn.addEventListener('click', (ev) => {
  ev.stopPropagation();
  elFilePopover.classList.toggle('hidden');
});

elOpenPathForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const p = elOpenPathInput.value.trim();
  if (!p) return;
  elFilePopover.classList.add('hidden');
  void loadGraphFromServer(p, true);
});

elEmptyOpenForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const p = elEmptyPathInput.value.trim();
  if (!p) return;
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
    }
  }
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

elBtnAttachCtx.addEventListener('click', () => void handleAttachContext());
elBtnClearContext.addEventListener('click', () => void handleClearContext());
elBtnAdvanceNode.addEventListener('click', () => void handleAdvanceNode(false));
elBtnAdvanceNew.addEventListener('click', () => void handleAdvanceNode(true));

// Pan & Zoom interactions on SVG
elStageWrap.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
  zoomAt(factor, ev.clientX, ev.clientY);
}, { passive: false });

elStageWrap.addEventListener('pointerdown', (ev) => {
  const target = ev.target as Element | null;
  if (target && target.closest('.pg-node-g, .pg-node-panel, .pg-zoom-controls, .pg-file-popover, .pg-attached-banner')) {
    return;
  }
  elFilePopover.classList.add('hidden');
  isPanning = true;
  elStageWrap.classList.add('panning');
  panStart = { x: ev.clientX, y: ev.clientY, camX: cam.x, camY: cam.y };
  elStageWrap.setPointerCapture(ev.pointerId);
});

elStageWrap.addEventListener('pointermove', (ev) => {
  if (!isPanning) return;
  cam.x = panStart.camX + (ev.clientX - panStart.x);
  cam.y = panStart.camY + (ev.clientY - panStart.y);
  updateTransform();
});

elStageWrap.addEventListener('pointerup', (ev) => {
  if (!isPanning) return;
  const moved = Math.hypot(ev.clientX - panStart.x, ev.clientY - panStart.y);
  isPanning = false;
  elStageWrap.classList.remove('panning');
  if (moved < 4) {
    selectNode(null);
  }
});

elStageWrap.addEventListener('dblclick', (ev) => {
  const target = ev.target as Element | null;
  if (target && target.closest('.pg-node-g, .pg-node-panel')) return;
  fitToView();
});

window.addEventListener('keydown', (ev) => {
  const tag = (document.activeElement?.tagName ?? '').toLowerCase();
  const inInput = tag === 'input' || tag === 'textarea';
  if (ev.key === 'Escape') {
    elFilePopover.classList.add('hidden');
    if (inInput) {
      (document.activeElement as HTMLElement).blur();
    } else {
      selectNode(null);
    }
    return;
  }
  if (inInput) return;
  if (ev.key === '/') {
    ev.preventDefault();
    elSearchInput.focus();
  } else if (ev.key === 'f' || ev.key === 'F' || ev.key === '0') {
    fitToView();
  }
});

window.addEventListener('resize', () => {
  if (currentGraph && !hasFittedOnce) {
    fitToView();
  }
});

// Initialize MCP App SDK (register handlers BEFORE connect!)
const app = new App({ name: 'Project Graph', version: '0.1.0' }, {});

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
};

async function boot(): Promise<void> {
  try {
    await app.connect();
    const ctx = app.getHostContext();
    applyTheme(ctx?.theme, ctx?.styles?.variables);
    updateCapabilitiesUI();
    startLiveSync();

    // If no tool result arrives within 600ms (e.g. direct reopen), fetch default graph eagerly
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
