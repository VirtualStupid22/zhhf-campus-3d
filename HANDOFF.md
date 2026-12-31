# ZHHF 接手说明 · 2026-12-31

主版本 planv2，本地 main 提交 2cb01c5（基线 c6a0ff5）。运行 git show --stat 2cb01c5 查看改动。先读 AGENTS.md，勿用旧 zip 覆盖。

## 实景依据

用户要求先截图核对方向及连接关系，再定方案改模型。[Google Maps 全景](https://maps.app.goo.gl/XSBbq9LGrf5ZfrpX8)（2025 年 4 月）。本机 references/交接-20261231/ 内有：

- [东操场与空中平台对照](references/交接-20261231/东操场与空中平台.jpg)，另有 trackRef.jpg、deckRef.jpg、satZoom.jpg。
- [第一轮修复对照](references/交接-20261231/ZHHF-修复对照.jpg)。同目录 HTML 是修复前的评审，不代表现状。references 仅供本机，禁止提交。

## 改动（相对 planv2）

- scripts/build-glb.mjs：南门石墩改为分色斜面，按双池岸线裁铺装（work 新增 polygon-clipping）。src/water.js 从模型读水位，中心湖 −1.65 m、双池 +0.08 m。src/follow.js 按镜头距离调整近裁面。
- 南门朝向避开花坛。src/campus.js 支持 spawnHeight，避免无符号导航栅格丢失负高度。世界坐标：南门 [23,4.22,306]、连桥 [142,-1.10,60]。建模 [东,北,高] 转世界 [东,高,-北]。
- scripts/build-campus-data.mjs：教工宿舍 A 在生成轮廓前向北退 6 m。build-glb.mjs 中查 buildLakesideTerrace、buildCorridorOrBridge、buildDiningBuilding、buildEastTrack、buildGroundJson。不要只改输出 GLB 或生成 JSON。
- 用户确认操场楼梯从南侧道路向北上到西南凹口；宿舍前黄圈为带方形花池的宽平台，红圈为悬空平台上的浅阶，与餐厅旁地面外梯分开。当前两段各 6 级，每级高 10 cm、深 1.5 m，中间平段 5 m。尺寸与楼体退距是估算值。

## 验证与后续

在 planv2 运行：
~~~powershell
.\.venv\Scripts\python.exe start.py --rebuild --check
.\.venv\Scripts\python.exe start.py --no-open
~~~
若本项目已监听 18784/18785，重建后刷新 http://127.0.0.1:18784/ 即可。最终模型 campus-48bb5202e6c1570f.glb。地图、足球、换装、骑乘、聊天与会话回归已通过。额外浏览器和真实碰撞检查（不含在 --check）：

- 第一轮南门直行 12 秒走满 42.6 m；连桥起步不下坠；三处水面已注册；原机位横移 0/1/2 mm 未见石墩翻色。
- 地图平面坐标：操场 (199.5,-2) ↔ (199.5,22)；平台 (87,35) ↔ (135,35)；餐厅外梯 (135,10) ↔ (135,35)；平台下 (100,34) → (129,34)；转角 (135,39) → (158,39)。均走通。未验证所有跨层自动导航或手机真机。
- 待选：图书馆西翼三层剖视空白（主体在东翼，建议合并剖视）；校名、馆名及校训仍为占位几何。等用户指定下一步。
