import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import {
  COLOR_PRESETS,
  encodeMsgPack,
  decodeMsgPack,
  estimateNodeSize,
  textToSlateDetails,
  autoLayoutPrg,
} from '../src/server/prg.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const tutorialTree = {
  text: '🗺️ Project Graph 新手练习场',
  status: 'root',
  details:
    '欢迎使用 agy-project-graph！\n这是一张专门用于体验和开发测试的沙盘图谱。\n你可以放心拖动、改色、拉线、斩断连线或删除节点，随时在左上角菜单一键「重置练习场」还原。',
  children: [
    {
      text: '🖱️ 鼠标三键肌肉记忆',
      status: 'active',
      details: '左键框选/拖动 · 中键全画布平移 · 右键色环/拉线/光刃断线',
      children: [
        {
          text: '左键空白拖动：拉出选框批量多选',
          status: 'default',
          details: '框选多个节点后，底部会浮出多选条，支持批量改色、整组一起拖动、批量附到对话。',
        },
        {
          text: '中键任意处拖动：丝滑惯性平移画布',
          status: 'active',
          details: '压在节点上按中键也能平移！轻点中键一键居中；触控板用户可用「空格 + 左键」平移。',
        },
        {
          text: '右键轻点我：弹出环形快捷色盘',
          status: 'urgent',
          details: '现在就用鼠标右键轻点本节点，把鼠标划到绿色「完成」松手试试看！',
        },
        {
          text: '右键按住拖向另一节点：直接拉新连线',
          status: 'default',
          details: '在任意节点上按住右键拖动，会出现青色发光预览线，吸附到目标节点松手即可连线。',
        },
        {
          text: '👉 试试空白处右键光刃，斩断这条线！',
          status: 'urgent',
          edgeText: '⚔️ 右键划过我',
          details: '在空白处按住右键划过这条连线，连线会变红并被一刀斩断（按 Ctrl+Z 可立刻撤销）。',
        },
      ],
    },
    {
      text: '✨ 交互手感与编辑技巧',
      status: 'done',
      details: '所有编辑都会立即持久化到 .prg 文件，并自动维护 .bak 备份。',
      children: [
        {
          text: '双击任意节点：原地修改标题',
          status: 'done',
        },
        {
          text: '按住左键拖动节点：自由微调位置',
          status: 'done',
        },
        {
          text: '点右上角 ▾ 徽章：折叠/展开子树',
          status: 'done',
          children: [
            {
              text: '藏在子树里的彩蛋节点 🎉',
              status: 'root',
              details: '点父节点右上角的 ▾ 徽章就可以把我们收起来，大图谱瞬间清爽！',
            },
            {
              text: '点我再按 Del 删除试试（可撤销）',
              status: 'default',
              details: '删掉我后，点顶部 ↩️ 或按 Ctrl+Z 就能把我变回来！',
            },
          ],
        },
        {
          text: '误操作别慌：顶部 ↩️ 或 Ctrl+Z 一键撤销',
          status: 'active',
        },
      ],
    },
    {
      text: '🤖 Super-Agent 双向联动',
      status: 'urgent',
      details: '在右侧边栏打开时自动启用对话联动按钮；在左侧全屏视图自动隐藏。',
      children: [
        {
          text: '📎 附到对话：挂载节点路径与备注上下文',
          status: 'urgent',
          details: '选中本节点后点右下角「📎 附到对话」，你发送下一条消息时 Agent 就能精准读到这里的全部内容。',
        },
        {
          text: '🚀 推进此节点：直接派给主窗口开工',
          status: 'active',
          details: '点「🚀 推进此节点」后，节点与连线会亮起蓝青色呼吸灯，等 Agent 更新状态后自动变绿庆祝。',
        },
        {
          text: '✨ 后台新对话：并行拆活不打断当前聊天',
          status: 'frozen',
        },
      ],
    },
    {
      text: '⚙️ 双模式与 Markdown + 公式',
      status: 'frozen',
      children: [
        {
          text: '顶部「✨ 灵动 / ⚡ 极简」一键切换动效',
          status: 'frozen',
        },
        {
          text: '**点我看 Markdown** 与 `KaTeX` 离线公式',
          status: 'active',
          details:
            '### 节点备注支持完整 Markdown + 公式\n- [x] 支持 **加粗**、*斜体*、`行内代码` 与表格\n- [ ] 点这个复选框可以直接勾选并保存回 `.prg`！\n\n> 摄影测量共线条件方程示例：\n$$x - x_0 = -f \\frac{a_1(X - X_S) + b_1(Y - Y_S) + c_1(Z - Z_S)}{a_3(X - X_S) + b_3(Y - Y_S) + c_3(Z - Z_S)}$$\n\n行内公式也没问题：$E = mc^2$，在 Project Graph 官方桌面版打开时自动降级为干净纯文本，100% 无损兼容。',
        },
        {
          text: '左上角菜单：一键导出 / 导入 Markdown 大纲',
          status: 'done',
        },
      ],
    },
  ],
};

function flatten(node, items, parentIdx = null) {
  const idx = items.length;
  const [r, g, b, a] = COLOR_PRESETS[node.status ?? 'default'] ?? COLOR_PRESETS.default;
  const est = estimateNodeSize(node.text);
  items.push({
    _: 'TextNode',
    details: node.details ? textToSlateDetails(node.details) : [],
    uuid: crypto.randomUUID(),
    text: node.text,
    collisionBox: {
      _: 'CollisionBox',
      shapes: [
        {
          _: 'Rectangle',
          location: { _: 'Vector', x: 0, y: 0 },
          size: { _: 'Vector', x: est.width, y: est.height },
        },
      ],
    },
    color: { _: 'Color', r, g, b, a },
    fontScaleLevel: 0,
    sizeAdjust: 'auto',
  });

  if (parentIdx !== null) {
    items.push({
      _: 'LineEdge',
      associationList: [{ $: `/${parentIdx}` }, { $: `/${idx}` }],
      color: { _: 'Color', r: 0, g: 0, b: 0, a: 0 },
      targetRectangleRate: { _: 'Vector', x: 0.01, y: 0.5 },
      sourceRectangleRate: { _: 'Vector', x: 0.99, y: 0.5 },
      uuid: crypto.randomUUID(),
      text: node.edgeText ?? '',
      lineType: 'solid',
    });
  }

  for (const child of node.children ?? []) {
    flatten(child, items, idx);
  }
}

const stage = [];
flatten(tutorialTree, stage);

const stageBytes = encodeMsgPack(stage);
const verified = decodeMsgPack(stageBytes);
if (!Array.isArray(verified) || verified.length !== stage.length) {
  throw new Error('Failed MsgPack round-trip for welcome-playground.prg');
}

const zipped = zipSync(
  {
    'stage.msgpack': stageBytes,
    'tags.msgpack': encodeMsgPack([]),
    'reference.msgpack': encodeMsgPack({ sections: {}, files: [] }),
    'metadata.msgpack': encodeMsgPack({ version: '2.2.0' }),
  },
  { level: 6 },
);

const outPaths = [
  path.join(rootDir, 'examples', 'welcome-playground.prg'),
  path.join(rootDir, 'plugin', 'assets', 'welcome-playground.prg'),
];

for (const outPath of outPaths) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, zipped);
  // Apply clean non-overlapping auto-layout and remove any .bak
  autoLayoutPrg(outPath);
  const bak = `${outPath}.bak`;
  if (fs.existsSync(bak)) fs.unlinkSync(bak);
  console.log(`Generated ${outPath}`);
}
