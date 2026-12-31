# 外部 `.glb` 地标模型贡献规范（P2）

如果你使用 **Blender、Hunyuan3D（混元3D）、Tripo3D、Meshy** 等工具制作了华师珠海附中的地标小模型（如南门校名立体字牌、图书馆广场雕塑、校训石等），按以下规范导出后即可在编译时自动嵌入 `output/campus.glb`。

## 1. 导出硬性要求

| 项目 | 要求 |
| :--- | :--- |
| 文件格式 | 二进制 glTF 2.0（`.glb`），不要提交 `.obj`/`.fbx`/`.blend` |
| 坐标轴 | **Y 轴向上（Y-up）**，右手坐标系（Blender 导出勾选 `+Y Up`） |
| 单位比例 | **1 单位 = 1 米（m）**，真实物理尺寸 |
| 原点位置 | **底部中心 `(0, 0, 0)`**（模型最低点贴合 `y = 0`） |
| 三角面数 | 单个地标建议 **< 30,000 tris**（手机端流畅优先） |
| 材质 | 标准 PBR `Metallic-Roughness`（支持 `baseColorFactor` / `roughnessFactor` / `metallicFactor` / `alphaMode: BLEND`） |
| 推荐命名 | 小写字母+下划线，例如 `sculpture.glb`、`gate_sign.glb` |

> **Blender 导出提示**：选中模型 → `Ctrl+A` 应用缩放与旋转 → 导出 glTF 2.0（`.glb`）→ 勾选 **+Y Up**、**Selected Objects**、**Apply Modifiers**。

## 2. 放入目录并注册挂点

1. 将 `.glb` 文件放入：`planv2/assets/landmarks/`（例如 `planv2/assets/landmarks/sculpture.glb`）。
2. 打开 `planv2/data/manual/landmarks.json`，找到对应条目（或新增一条），设置 `enabled: true` 和 `url`：

```json
{
  "id": "library_sculpture",
  "name": "图书馆前广场雕塑",
  "url": "assets/landmarks/sculpture.glb",
  "enabled": true,
  "position": [-52, 8, 0],
  "yawDeg": 0,
  "scale": 1
}
```

- `position`: 校园局部米制坐标 `[x东, y北, z高]`，编译时会自动转换为 Three.js Y-up `(x, z, -y)`。
- `yawDeg`: 绕竖直轴逆时针旋转角度（度）。
- 当 `id === "library_sculpture"` 且模型成功加载后，编译器会自动隐藏程序化占位的图书馆雕塑。

## 3. 重新编译与校验

在 `planv2/` 目录下运行：

```bash
node scripts/build-glb.mjs
```

看到控制台输出 `[external-glb] merged ...` 即表示外部地标已成功合入 `output/campus.glb` 与 `output/campus.glb.gz`。
