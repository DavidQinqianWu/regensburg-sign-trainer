# 德国路权、限速与场景补全

规则版本 `de-2026-12-19.1`，核对日期 2026-12-19。适用于普通小客车的模拟训练。模型只处理下表列出的条件。实地行驶须观察当时的交通管制、现场标志和其他交通参与者。以下样本没有经过现场测绘。

## 按来向判断

调用 `priorityRule` 之前，先确定方向、适用车道、信号组和标志组合。仅对证据已经核实或已经验证的训练配置设置 `verified`。输入未核实会得到 `unknown`，不会据此扣分。信号停用时重新检查标志。模型不处理交警指挥、特殊放行箭头、铁路和有轨电车冲突。遇到这些情况应关闭该项评分。

| 判断 | 前提与限制 | 核对依据 |
| --- | --- | --- |
| 信号控制 | 正常工作的适用信号优先。红灯、红黄灯按停止处理。黄灯还需判断能否安全停车，模块不自动扣分。绿灯仍须观察转弯冲突 | [StVO §37](https://www.gesetze-im-internet.de/stvo_2013/__37.html) · [§9](https://www.gesetze-im-internet.de/stvo_2013/__9.html) |
| 特殊入口 | 从私人出入口、降低路缘石或交通安宁区进入要排除对他人造成危险。田间、林间道路驶入不适用一般右方优先。高速汇入时主线优先 | [§10](https://www.gesetze-im-internet.de/stvo_2013/__10.html) · [§8(1)](https://www.gesetze-im-internet.de/stvo_2013/__8.html) · [§18(3)](https://www.gesetze-im-internet.de/stvo_2013/__18.html) |
| 让行和优先道路 | 206 停车并让行，205 让行。301 仅适用于下一路口，306 适用于有效优先道路。调用者必须先处理 307 等终止条件。冲突组合不评分 | [StVO Anlage 2](https://www.gesetze-im-internet.de/stvo_2013/anlage_2.html) · [Anlage 3](https://www.gesetze-im-internet.de/stvo_2013/anlage_3.html) |
| 普通无牌路口 | 仅当已核实为普通来向、无特殊路权管制、传入的有效优先标志列表明确为空时可判断右方优先 | [§8(1)](https://www.gesetze-im-internet.de/stvo_2013/__8.html) |
| 标准环岛 | 入口 205 下方配 215，环内车辆优先，进入时禁止使用转向灯。单独 215 或仅有圆形几何都不足以评分 | [§8(1a)](https://www.gesetze-im-internet.de/stvo_2013/__8.html) · [VwV-StVO 关于 215 的 I、III、V](https://www.verwaltungsvorschriften-im-internet.de/bsvwvbund_26012001_S3236420014.htm) |

## 限速

- `roadLimit` 读取 OSM 路段属性，按原始方向解析 `maxspeed:forward/backward`，兼容逆序导出的 `oneway=-1`。处理数字、20/30 区域、湿路条件、每日时间段及周一至周五时间段。星期一为 1，时间按当地午夜后的分钟数传入。缺少条件、格式不支持或仅有建议速度时不判超速。路段数字默认仅供参考。德国高速推荐速度不能作为强制限速牌的依据。[Autobahn-Richtgeschwindigkeits-V §1](https://www.gesetze-im-internet.de/babrigeschwv_1978/__1.html)
- `signedLimit` 只接收当前车道和方向上、按行驶里程排序的有效限速事件。支持 274、带 1053-35 的湿路条件、指定结束里程、274.1/274.2 区域和 278/282 路段解除。解除后只恢复可证实仍有效的区域限速。未处理的附加条件、危险结束位置或适用范围不明确时应传入未核实状态。[StVO Anlage 2 关于 274 至 282 的规定](https://www.gesetze-im-internet.de/stvo_2013/anlage_2.html)
- 用 [VzKat 编号索引，2025 年 4 月版](https://www.vzkat.de/2017/Anhang/Anhang.htm) 辅助核对牌面及变体编号。该索引由第三方维护，法律含义依上列官方条文。121-10 表示右侧变窄，121-20 表示左侧变窄。施工练习使用 123、274-30、121-20 和重新标出的 274-50。[StVO Anlage 1](https://www.gesetze-im-internet.de/stvo_2013/anlage_1.html)

## 证据和生成边界

地图观测、推断和训练配置分别保留。候选记录规则版本、源道路和节点、方向及选取原因。牌位在路肩外约 0.65 米，沿入口末段向路口前方回退至多 4 米，或从匝道起点顺行至多 4 米。位置和朝向均属近似值。切换模式时丢弃场景覆盖层。

- 先检查原有证据。STOP 与让行牌即便相距不足 7 米，也只有类别、道路、可靠朝向和观测时间同时符合才允许共用显示。三年时间窗相对于导出数据最新观测日期。Schwabelweiser Weg 的 OSM 节点 3151780410 与 Mapillary 889740245273168 的候选道路不同，估算来向差约 105°，分别保留。
- 在熟悉模式中，仅对闭合且至少有三个非服务道路入口的环岛尝试补全 205 和 215，排除有冲突的来向。现有交通数据不能完整核实中央岛、轨道交通和现场例外，推断标志仅作可选提示。不给普通支路自动添加 STOP。[VwV-StVO 关于 206 和 215](https://www.verwaltungsvorschriften-im-internet.de/bsvwvbund_26012001_S3236420014.htm)
- 330.1 需要实际入口语境。熟悉模式还要求起点直接连通普通道路，跳过匝道中途和高速互通。单独的 `motorway_link` 不能确定入口或具体限速。出口不补 330.1。直接过渡到机动车专用道路等情况会影响结束标志，暂不自动补 330.2。[VwV-StVO 关于 330.1 和 330.2](https://www.verwaltungsvorschriften-im-internet.de/bsvwvbund_26012001_S3236420014.htm)
- 强化训练可安排普通居民区无牌路口，或在明确标有 `priority_road=designated` 的主路旁生成支路让行练习。没有现场无牌样本时，不计算实地出现频率。随机种子的奇偶只用于切换有无冲突车辆，施工练习固定保持本方向畅通。

## 离线复核

运行 `npm run data:inference` 按路口形状、道路类型、方向输出留出样本数、预测数和冲突数。该命令逐个隐藏能关联到同一道路后续路口的 OSM 停车或让行控制，不传入标志点，再检查是否生成同类控制。方向沿用本地快照的导出方向。缺少标志的数据不计为无牌样本。

在快照 `5c8d3e7ba9e6` 的 166 条可比记录中，10 条环岛入口产生了可比预测，均与 OSM 的让行类别相符，156 条未推断。这里只核对已记录控制的类别，没有验证实地缺失率、测绘位置或其他牌种。可选图层另外生成了 27 个位置、45 块牌面。新导出后请以脚本输出为准。

运行 `node --test tests/roads/roadRules.test.ts tests/signs/signEvidence.test.ts tests/signs/signInference.test.ts tests/driving/scenario.test.ts` 复查来向切换、湿路与时段、错误合并、环岛、高速入口、施工结束和同种子重放。
