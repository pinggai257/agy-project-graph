# Project Graph Pane (`project-graph-pane`)

把 [Project Graph](https://github.com/graphif/project-graph)（`.prg` v2.2.0）无限画布直接搬进 **Antigravity 右侧边栏（`aux_pane`）与左侧全屏栏（`global`）** 的轻量开源 MCP App 插件 —— 让你的脑图变成 Super-Agent 的可视化任务沙盘。

## 核心能力（V0.1）

- **零外部运行时依赖**：纯 TypeScript 实现 `.prg` v2.2.0（ZIP + MessagePack）编解码与防重叠自动排版，打包为单文件 `dist/server.mjs` + 单文件 `dist/app.html`，安装目录无需 `node_modules`。
- **高颜值无限画布**：支持滚轮缩放、鼠标拖动画布、一键居中适应（`F` / 双击空白）、搜索过滤（`/`）、状态色筛选、文件快速切换，并自动跟随 Antigravity 明暗主题（`applyHostStyleVariables` / `onhostcontextchanged`）。
- **所见即所得即时持久化**：点击任意节点弹出操作浮层，可一键切换语义状态色（`urgent` / `active` / `done` / `frozen` / `root` / `default`）、编辑备注或新增子节点，立即写回原生 `.prg` 并自动生成 `.bak` 备份；同时监听文件变化自动刷新。
- **Super-Agent 主窗口双向联动**：
  - **📎 附到对话**（`updateModelContext`）：把选中节点、父级路径、备注与子节点摘要作为上下文 pill 挂载给主窗口。
  - **🚀 推进此节点**（`sendMessage`）：一键向主窗口发送推进指令，或点击 **✨** 在后台新建独立子对话推进。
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
