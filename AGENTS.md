# AGENTS.md — ZHHF Campus 3D 项目接管指南

本文件用于指导接管本项目的 AI 助手快速了解项目结构、开发/测试流程以及 Git 协作规范。

## 1. 项目概览

- **项目名称**：华中师范大学珠海附属中学 3D 校园漫游（`zhhf-campus-3d`）
- **GitHub 仓库**：`https://github.com/VirtualStupid22/zhhf-campus-3d`（默认分支 `main`）
- **本地工作区**：`c:\Users\ZHENG\Desktop\ZHHF`

## 2. 目录结构与主次划分

| 目录 / 文件 | 说明 | 是否纳入 Git |
|---|---|---|
| `planv2/` | **当前主力版本**。复用 `zh1z-campus` 前端漫游与联机引擎 + 自研 Node.js 校园编译器，支持多人联机、聊天、换装、骑乘、东操场踢球。 | 是（忽略 `output/`、`local/`、`.venv/`、`node_modules/` 等） |
| `planv1/` | **早期原型版本**。基于 Vite + TypeScript + Three.js 的初版实现，除非用户明确指定，否则新功能与修复优先在 `planv2/` 中进行。 | 是（忽略 `node_modules/`、`dist/` 等） |
| `references/` | 校园实景参考照片（私有资料）。**仅供本地参考，严禁提交到 Git。** | **否**（已在 `.gitignore` 忽略） |
| `zhhf-planv2-handover.zip` | 历史交接压缩包。**严禁提交到 Git。** | **否**（已在 `.gitignore` 忽略） |

## 3. 常用命令

### Plan v2（主力版本，在 `planv2/` 目录下执行）
- 启动本地漫游与联机服务：`.\.venv\Scripts\python.exe start.py`（或双击 `start.cmd`，默认访问 `http://127.0.0.1:18784/`，WebSocket 端口 `18785`）
- 修改楼栋配置或地标后全量重建：`.\.venv\Scripts\python.exe start.py --rebuild --build`
- 仅打包前端资源：`.\.venv\Scripts\python.exe start.py --build`
- 运行回归测试（地图、足球、联机）：`.\.venv\Scripts\python.exe start.py --check`
- 重新抓取 OSM 原始数据：`node scripts/fetch-osm.mjs`

### Plan v1（在 `planv1/` 目录下执行）
- 安装依赖并开发预览：`npm install && npm run dev`
- 类型检查与构建：`npm run build`

## 4. 修改与提交规范

1. **先拉取再修改**：开始新任务前先执行 `git pull origin main`，确保与远端同步。
2. **禁止提交私密/大文件**：不要使用 `git add -f` 强制添加 `references/`、`*.zip`、`planv2/output/`、`node_modules/`、`.venv/` 等已忽略内容；GitHub 单文件限制为 100 MB。
3. **验证后再推送**：修改 `planv2/` 代码或配置后，尽量先跑 `.\.venv\Scripts\python.exe start.py --check` 或构建验证，再执行：
   ```bash
   git add .
   git commit -m "fix/feat: 简述改动"
   git push origin main
   ```
4. **详细文档**：`planv2/` 内部架构、地标 `.glb` 接入规范与校友协作说明详见 `planv2/README.md` 和 `planv2/docs/alumni/`。
