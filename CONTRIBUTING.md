# 贡献指南（Contributing）

欢迎大家提出建议、修复 Bug、优化 3D 场景或补充校园建筑/地标！

## 1. 提出建议或反馈问题

如果你有想法、发现建筑位置偏差或遇到 Bug，可以直接在仓库的 **Issues** 中点击 **New issue**，选择模板填写说明即可。

## 2. 拉取代码并提交修改（Pull Request 流程）

1. 点击本仓库右上角的 **Fork**，将项目复制到你的 GitHub 账号下。
2. 克隆你 Fork 后的仓库到本地：
   ```bash
   git clone https://github.com/<你的用户名>/<仓库名>.git
   cd <仓库名>
   ```
3. 新建一个功能分支：
   ```bash
   git checkout -b feat/你的修改内容
   ```
4. 在本地完成修改并测试通过（`planv2` 可运行 `python start.py --check` 进行回归检查）。
5. 提交并推送到你的仓库：
   ```bash
   git add .
   git commit -m "feat: 简述你的修改"
   git push origin feat/你的修改内容
   ```
6. 回到本仓库页面，点击 **Compare & pull request** 发起 Pull Request，说明改动内容，审核合并后即生效。
