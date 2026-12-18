# Project Graph Pane (`project-graph-pane`)

把 [Project Graph](https://github.com/graphif/project-graph)（`.prg` v2.2.0）无限画布直接搬进 **Antigravity 右侧边栏（`aux_pane`）与左侧全屏栏（`global`）** 的轻量开源 MCP App 插件 —— 让你的脑图变成 Super-Agent 的可视化任务沙盘。

## 核心能力（V0.2）

- **完全独立运行，零外部依赖**：内置 `.prg` v2.2.0（ZIP + MessagePack）编解码与防重叠自动排版，打包为单文件 `dist/server.mjs` + 单文件 `dist/app.html`，**无需安装 Project Graph 桌面版**即可新建、查看、编辑和持久化 `.prg` 文件（安装目录无需 `node_modules`）。
- **「✨ 灵动 / ⚡ 极简」一键双模式**：
  - **✨ 灵动模式**：复刻 Project Graph 标志性解压交互手感 —— 左键点击涟漪 + 弹性回弹、中键/拖拽画布惯性阻尼滑行（中键单击一键居中）、右键节点弹出**环形快捷色盘**、空白处右键光轨、删除受限或空提交时的**边界弹性震动（Shake）**，以及 Agent 推进态呼吸灯与连线流光动画。
  - **⚡ 极简模式**：一键关闭动效，低开销零干扰，适合在窄侧边栏配合 Agent 专注写代码。
- **直接操作与所见即所得持久化**：
  - 支持直接拖拽节点保存坐标、双击节点原地改标题、右上角徽章一键折叠/展开子树、顶部任务进度条、搜索过滤（`/`）、状态色筛选、删除节点（`Del`）与一键撤销（`Ctrl+Z` / `↩️`，基于 `.bak` 双向切换）。
  - 所有改动立即写回原生 `.prg` 并自动维护 `.bak` 备份，同时监听磁盘变化自动同步。
- **Super-Agent 主窗口双向联动**：
  - **📎 附到对话**（`updateModelContext`）：把选中节点、父级路径、备注与子节点摘要作为上下文 pill 挂载给主窗口。
  - **🚀 推进此节点**（`sendMessage`）：一键向主窗口发送推进指令（节点自动亮起推进态流光），或点击 **✨** 在后台新建独立子对话推进。
  - **📄 打开关联文件**（`com.google.antigravity/toggle-aux-pane`）：自动识别节点中的本地文件路径，一键在侧边栏新开标签页查看对应代码或文档。
  - 严格检查 `getHostCapabilities()`，在左侧全屏 `global` 视图自动隐藏不可用的对话按钮。

## 暴露的 MCP 工具

| 工具名 | 可见性 | 说明 |
| --- | --- | --- |
| `open_graph(prg_path?)` | `model`, `app` | 打开/刷新 `.prg` 画布，挂在 `aux_pane` 与 `global` 入口；空参数 `{}` 自动打开最近或自动发现的 `.prg` 文件 |
| `update_node_status(prg_path?, node_text_or_id, status, auto_layout?)` | `model`, `app` | 修改节点状态色并写回 `.prg`（自动备份 `.bak`） |
| `add_child_node(prg_path?, parent, text, status?, details?, edge_text?)` | `model`, `app` | 新增子节点并自动防重叠排版写回 `.prg`（自动备份 `.bak`） |
| `app_load_graph` / `app_update_node` / `app_add_child` / `app_auto_layout` / `app_poll_changes` | `app` | 仅前端画布可调用，用于即时持久化、自动重排与磁盘同步 |

## 构建与安装

需要 Node.js 20+：

```bash
npm install
npm run install:plugin
```

命令会自动构建 `dist/server.mjs` 与 `dist/app.html`，并将最小运行包安装至：

```text
~/.gemini/config/plugins/project-graph-pane/
```

Antigravity 会自动发现该插件，无需重启即可在：
- 右侧边栏 **`+` 菜单 -> Project Graph** 打开侧边任务沙盘；
- 左侧边栏 **Project Graph** 打开全屏画布；
- 或直接在对话中让 Agent 调用 `open_graph`。

## 开发热加载 UI

调试前端界面时，可设置环境变量 `PROJECT_GRAPH_APP_HTML` 指向 `dist/index.html`，执行 `npm run build:ui` 后重新打开侧边栏即可即时生效，无需重启 MCP Server。

## License

MIT
