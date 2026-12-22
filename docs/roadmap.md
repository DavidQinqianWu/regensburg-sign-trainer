# 雷根斯堡驾驶模拟器开发路线图

**从 [#2](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/2) 开始**，先固定可离线验证的道路样本。进度以 [总任务 #1](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/1) 的清单为准。这里记录目标、依赖和验收顺序。原型已有功能见 [README](../README.md)，证据和评分规则见 [数据与验收设计](data-and-validation.md)。

## 练习目标

在雷根斯堡真实路网上自由驾驶，练习看懂路口、判断路权、及时观察并安全行动。街道名称、连接方向和环岛位置尽量贴合可追溯的本地记录。优先保证驾驶决策所依赖的信息，建筑、树木和路名牌只用来认路，暂缓材质和精细车模。

| 模式 | 城市与交通配置 | 反馈 |
| --- | --- | --- |
| 道路熟悉 | 同一快照下保持稳定。推断标志可关闭，信号周期标为模拟 | 自由探索，提示和评分可关闭 |
| 强化训练 | 同一路口可在不同练习中生成不同的完整配置，单局内保持一致 | 即时提示、错误定位和同场景重练 |
| 模拟考试 | 经过验证的路线与场景，德语指令 | 途中隐藏答题提示，结束后按时间和地点复盘 |

## 开发顺序

P0 先做好基础地图和交通规则。P1 完成可练习、可记录的驾驶过程。P2 增加动态交通、完整考试与个性化复练。每项任务都有单独验收标准，依赖列只列直接前置项。

## P0 · Phase 0　工程与数据库基础

升级和回退均经过隔离验证，断网可重建一致快照。

| 任务 | 直接依赖 |
| --- | --- |
| [#2](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/2) 固定离线回归样本，拆分数据、渲染与驾驶判断职责 | 可直接开始 |
| [#3](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/3) 为 PostgreSQL 18 引入版本迁移与 PostGIS，验证备份恢复 | [#2](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/2) |
| [#4](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/4) 分离原始快照、人工修正和场景，保证离线导出一致 | [#3](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/3) |

## P0 · Phase 1　真实道路网络

试点的行驶方向、可达出口、车道和标线能从 2D 追踪到 3D。

| 任务 | 直接依赖 |
| --- | --- |
| [#5](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/5) 构建有向路网，处理通行权限、转向限制与立交 | [#4](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/4) |
| [#6](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/6) 建立路口、环岛与进出口之间的连接关系 | [#5](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/5) |
| [#7](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/7) 补齐车道连接、标线、地形与过街几何 | [#6](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/6) |

## P0 · Phase 2　交通设施与证据

能从驾驶来向检查每块牌和每组灯的证据与适用范围。

| 任务 | 直接依赖 |
| --- | --- |
| [#8](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/8) 将交通标志关联到正确的来向、道路与车道 | [#7](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/7) |
| [#9](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/9) 关联信号灯组、停止线、让行线与过街设施 | [#7](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/7) |
| [#10](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/10) 在地图中检查证据、覆盖缺口和人工修正 | [#8](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/8)、[#9](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/9) |

## P0 · Phase 3　交通规则与补全

四类试点均有回归结果，全城检查能隔离未决冲突。

| 任务 | 直接依赖 |
| --- | --- |
| [#11](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/11) 建立可解释的路权、通行与限速规则 | [#10](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/10) |
| [#12](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/12) 按法规和同类路口证据补全交通标志 | [#11](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/11) |
| [#13](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/13) 验证整段交通逻辑并完成四类试点验收 | [#12](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/12) |

## P1 · Phase 4　驾驶模式与场景

模式切换不污染基础地图，同一配置可重放。

| 任务 | 直接依赖 |
| --- | --- |
| [#14](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/14) 提供道路熟悉、强化训练和模拟考试三种模式 | [#13](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/13) |
| [#15](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/15) 实现可复现的专项练习和临时交通场景 | [#14](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/14) |

## P1 · Phase 5　驾驶操作与实时评估

能从操作记录复现判定结果，并解释不评分原因。

| 任务 | 直接依赖 |
| --- | --- |
| [#16](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/16) 补全驾驶控制与带时间戳的观察动作 | [#14](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/14) |
| [#17](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/17) 让实时考官按驾驶动作和适用规则判断错误 | [#15](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/15)、[#16](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/16) |

## P2 · Phase 6　动态交通

交通参与者与考官共享信号状态和通行规则。

| 任务 | 直接依赖 |
| --- | --- |
| [#18](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/18) 按路口模拟独立信号周期和安全相位 | [#15](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/15) |
| [#19](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/19) 加入遵守规则的机动车、自行车、行人及突发危险 | [#17](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/17)、[#18](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/18) |

## P2 · Phase 7　模拟考试与复盘

能完整回放模拟考试并从薄弱项进入复练。

| 任务 | 直接依赖 |
| --- | --- |
| [#20](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/20) 生成德语考试路线并提供完整驾驶复盘 | [#19](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/19) |
| [#21](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/21) 分析迟疑与观察时机，生成针对性复练 | [#20](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/20) |

## 提交与验收

实施 PR 关联对应 Issue，附上复现步骤、数据版本、测试结果和已知限制。修改道路、标线或设施时附同一位置的地图与驾驶视角对照。完成单项任务后更新总任务，避免在多个文件中手动维护进度。
