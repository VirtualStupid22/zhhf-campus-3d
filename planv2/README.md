# 华中师范大学珠海附属中学 · 3D 校园漫游（Plan v2）

> 独立隔离目录（位于 `ZHHF/planv2/`，不影响原有 Plan v1 进度）。
> 架构：复用 `zh1z-campus`（MIT 许可）前端漫游与联机引擎 + 自研 Node.js 校园编译器（从 OSM 与实景测绘数据自动生成 `campus.glb` 与配套地图配置）。

## 一键启动（Windows）

双击 [start.cmd](start.cmd)，或在 `planv2/` 目录下运行：

```powershell
.\.venv\Scripts\python.exe start.py
```

启动后自动在浏览器打开 `http://127.0.0.1:18784/`（本机联机 WebSocket 端口 `18785`）。在同一台电脑打开两个标签页即可直接测试多人同屏、公屏聊天、私聊/小群、换装、骑乘同步与东操场踢球。

## 常用命令

| 操作 | 命令 |
|---|---|
| 启动本地漫游与联机服务 | `.\.venv\Scripts\python.exe start.py` |
| 修改楼栋配置或地标后全量重建 | `.\.venv\Scripts\python.exe start.py --rebuild --build` |
| 仅打包前端资源（不启动服务） | `.\.venv\Scripts\python.exe start.py --build` |
| 运行全套地图、足球与联机回归测试 | `.\.venv\Scripts\python.exe start.py --check` |
| 重新抓取 OSM 原始数据 | `node scripts/fetch-osm.mjs` |
| 打开 P0 2D 校准图 | 直接用浏览器打开 `output/map2d.html` |

## 接入外部 `.glb` 地标（混元 3D / Tripo3D / Blender）

1. 将 `.glb` 文件放到 `assets/landmarks/`（规范见 [docs/alumni/landmark-spec.md](docs/alumni/landmark-spec.md)）。
2. 在 [data/manual/landmarks.json](data/manual/landmarks.json) 中将对应条目的 `"enabled"` 改为 `true`，调整 `position`（局部米制 `[x东, y北, z高]`）、`yawDeg` 与 `scale`。
3. 运行 `.\.venv\Scripts\python.exe start.py --rebuild --build` 重新编译 `output/campus.glb` 并打包。

## 目录说明

- `data/raw/osm.json`：OSM 原始底图数据
- `data/manual/buildings.csv`：31 栋楼栋测绘覆盖表 + 架空东操场配置
- `data/manual/landmarks.json`：外部 `.glb` 地标挂点配置
- `scripts/`：`fetch-osm.mjs`、`build-campus-data.mjs`、`glb-writer.mjs`、`build-glb.mjs`
- `src/`：解耦后的 Three.js + `three-mesh-bvh` 前端引擎与自动生成的地图 JSON
- `online/`：Python `websockets` 多人联机房间、东操场足球物理与单元测试
- `docs/alumni/`：校友招募指南与 `.glb` 地标交稿规范
- `output/`：编译生成的 `campus.glb`、`map2d.html` 与打包后的 `site/`

## 许可与署名

- 引擎底座参考并复用 [zh1z-campus](https://github.com/revalue-o/zh1z-campus)（[MIT License](LICENSE)）。
- 校园地理轮廓数据 © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)（ODbL 1.0）。
