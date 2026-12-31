# ZHHF Campus 3D（华中师范大学珠海附属中学 3D 校园漫游）

本项目包含华中师范大学珠海附属中学 3D 校园漫游的两个演进版本，欢迎校友与开发者提出建议、提交 Issue 或直接提交 Pull Request 共同完善！

## 目录结构

- **`planv2/`（推荐，当前主力版本）**：基于 `zh1z-campus` 前端漫游与联机引擎 + 自研 Node.js 校园编译器，支持多人联机、公屏/私聊、换装、骑乘同步与东操场踢球。详细说明见 [planv2/README.md](planv2/README.md)。
- **`planv1/`（早期原型）**：基于 Vite + TypeScript + Three.js 的初版 3D 校园探索。

## 快速开始

### 运行 Plan v2（推荐）

```bash
cd planv2
# Windows 可直接双击 start.cmd，或使用 Python 启动：
python start.py
```

### 运行 Plan v1

```bash
cd planv1
npm install
npm run dev
```

## 参与贡献与提建议

- **提建议 / 反馈问题**：直接在 GitHub 仓库的 **Issues** 页面新建 Issue。
- **修改代码 / 贡献地标模型**：请阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 了解如何拉取代码、本地调试并提交 Pull Request。
