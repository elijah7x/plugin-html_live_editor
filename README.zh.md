# HTML Live Editor

[English](README.md) · [简体中文](README.zh.md)

一个在 **Obsidian Live Preview** 模式下直接点击 HTML 块文字进行编辑的插件。

## ✨ 特性

- **点击即编辑** — 点击 HTML 块内的任何文字即可弹出编辑器
- **Enter 保存 / Esc 取消** — 熟悉的快捷键操作
- **自动清理** — 光标离开源码区域自动恢复渲染状态
- **DOM ↔ 源码映射** — 通过 DOM 节点索引对齐源码位置，支持嵌套和重复文本
- **暗色主题** — 适配 Obsidian 原生暗色模式

## 🎯 使用场景

当你需要在 markdown 中嵌入复杂的 HTML 布局（如流程图、卡片、表格等），并频繁调整其中文字内容时：

1. 打开包含 `<div>...</div>` 块的文档
2. 点击你想修改的文字
3. 在弹出的编辑框中输入新内容
4. Enter 保存，Esc 取消

### 示例

下面这段在 Obsidian 里会被插件渲染成可点击的卡片：

<div style="background:#1a1d23;color:#fff;border-radius:12px;padding:20px;">
  <div style="font-size:17px;">DeepSeek 的全部「反常」都从一个自洽的公理系统推导出来</div>
</div>

把这段粘贴进 Live Preview，点击 "DeepSeek" 或 "反常" 即可直接编辑。

## ⚙️ 技术原理

插件在 Live Preview 中提供两条互补的编辑路径：

- **原生 HTML embed 点击编辑** — 不竞争 Obsidian 原生的 `.cm-html-embed.cm-embed-block` widget，而是用 `ViewPlugin` 在捕获阶段监听点击；通过 `caretRangeFromPoint()` + `view.posAtCoords()` 把点击位置映射回 Markdown 源码，在弹出的 popover 里编辑后通过 `view.dispatch({ changes })` 回写。
- **Widget 内联编辑** — 对较大的 HTML 块用 `Decoration.replace` 渲染为可交互 widget，悬停时显示工具栏，点击其中的文字进入内联编辑态。

渲染时所有 HTML 都先经过 Obsidian 内置的 `sanitizeHTMLToDom`（DOMPurify 加持）过滤。

## 📋 兼容性

- **Obsidian**: 1.5.0+
- **平台**: 仅桌面端（`isDesktopOnly`）。点击编辑依赖 `caretRangeFromPoint`，移动端 WebView 行为不稳定。
- **模式**:
  - ✅ Live Preview 模式（推荐）
  - Reading 模式（只读显示）

## 🛠️ 安装

### 从社区插件市场（待发布）

提交到 [Obsidian Plugin Directory](https://publish.obsidian.md/) 后，可在 **Settings → Community Plugins** 中搜索 "HTML Live Editor" 安装。

### 从本地手动安装

1. 克隆此仓库并构建：
   ```bash
   git clone https://github.com/elijah7x/plugin-html_live_editor.git
   cd plugin-html_live_editor
   npm install
   npm run build
   ```
2. 把 `manifest.json`、`main.js`、`styles.css` 三个文件复制到你的 vault 的 `.obsidian/plugins/html-live-editor/` 目录
3. 重启 Obsidian
4. 在 **Settings → Community Plugins** 中启用 "HTML Live Editor"

## 🚧 已知限制

- **命名实体**: `&gt;` / `&amp;` / `&lt;` 可正确编辑；但 `&copy;` / `&mdash;` / `&nbsp;` 等命名实体在源码定位时可能偏移
- **超长内容**: HTML 块 > 5000 字符性能未充分优化
- **嵌套结构**: 极深嵌套的 HTML（超过 10 层）可能影响映射精度

## 🐛 问题反馈

如有 bug 或功能建议，请提交 [Issue](https://github.com/elijah7x/plugin-html_live_editor/issues)。

## 📄 License

本项目采用 MITNC-1.0 许可证。详见 [LICENSE](LICENSE) 与 https://github.com/the-shop/mitnc。

---

Made by Elijah
