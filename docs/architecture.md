# 项目结构

在仓库根目录运行所有 npm 命令。项目共用一份 `package.json` 和锁文件。浏览器从 [apps/web/index.html](../apps/web/index.html) 进入，[app.ts](../apps/web/src/app.ts) 按网址加载驾驶页、交通图或模型展厅。

## 按任务找代码

| 我要改什么 | 从哪里开始 |
| --- | --- |
| 驾驶操作、设置、回放界面 | [pages/drive](../apps/web/src/pages/drive/) |
| 交通图、模型展厅 | [pages/city](../apps/web/src/pages/city/) 和 [pages/showroom](../apps/web/src/pages/showroom/) |
| 训练车、其他车辆和行人 | [models](../apps/web/src/models/) 下的 `ix3/`、`vehicles/`、`people/` |
| 摄像机、后视镜、路牌绘制、场景里的车辆更新 | [rendering](../apps/web/src/rendering/) |
| 雷根斯堡地图：坡度、桥梁、标志推理、路面网格、起点 | [core/regensburg](../packages/core/regensburg/)。`build.ts` 离线生成 `public/regensburg.json`，`city.ts` 在页面里读取 |
| 按区域加载的 3D 路面 | [rendering/tiles.ts](../apps/web/src/rendering/tiles.ts) |
| 引擎测试用的小型虚构路网（彩虹城） | [core/practice](../packages/core/practice/)。页面不再使用 |
| 道路、交通、题库的数据类型及标志目录 | [core/data](../packages/core/data/) |
| 本地 HTTP 接口 | [apps/api/src](../apps/api/src/) |
| PostgreSQL、SQL 迁移、下载缓存、快照发布 | [packages/storage](../packages/storage/) |
| 导入、导出、生成、校验、数据库命令 | [scripts](../scripts/) 下的 `import/`、`export/`、`build/`、`check/`、`db/` |
| 自动化测试、离线样本 | [tests](../tests/) 按功能分组，共用样本放在 [fixtures](../tests/fixtures/) |

旧题库和地图浏览器保留在 [legacy](../apps/web/src/legacy/)。当前入口没有加载这两个页面。

## 算法按领域分组

在 [packages/core/algorithms](../packages/core/algorithms/) 下按功能添加文件。这里的代码可以在 Node 中离线运行，保持它独立于页面、Three.js 和数据库。

| 目录 | 职责 |
| --- | --- |
| `roads/` | 道路几何、车道、路口、路网、路线搜索和限速规则 |
| `traffic/` | 信号周期、交通参与者移动、让行 |
| `driving/` | 驾驶状态、视线方向、练习场景和考试导航 |
| `assessment/` | 车道纪律、逆行、观察动作、评分和回放校验 |
| `signs/` | 路牌与道路的匹配、证据判断和缺失路牌推断 |

例如，新增车型时，在 [vehicles](../apps/web/src/models/vehicles/) 创建外观，在 [catalog.ts](../apps/web/src/models/catalog.ts) 注册。车流保持间距时使用的长宽由 [trafficFootprint.ts](../packages/core/algorithms/traffic/trafficFootprint.ts) 定义。若要让新车型出现在展厅，还要更新展厅的模型选择器和 [showroomModel.ts](../apps/web/src/pages/showroom/showroomModel.ts)。

## 前端、后端和管理端

跨目录导入使用 [package.json](../package.json) 中的 `#core/`、`#storage/`、`#web/`，保留文件扩展名。模块内部优先使用相对路径。

- **训练端** `apps/web` 使用 `#core/` 的数据和算法。模型只负责外观，渲染层把模拟结果放进场景。
- **后端** `apps/api` 目前只有本地接口。配置数据库后，根目录的 [Vite 配置](../vite.config.ts) 将它挂到开发和预览服务器。将来独立部署时，可在此添加服务入口、身份验证和权限检查。数据库连接与凭据留在服务端。
- **管理端**（Admin Panel）计划放在 `apps/admin`，等开始开发时再创建。它可以复用 `#core/` 中的道路和交通数据类型，通过 API 读写数据。

## 数据与验证

`public/` 是数据工具和训练端共用的静态目录。Vite 将它复制到根目录的 `dist/`。运行 `npm run data:regensburg` 会从 `city.json`、`traffic.json`、`roadside.json`、`south.json` 和 `terrain.json` 重新生成地图。`npm run data:south` 从 OpenStreetMap 更新 `south.json`（南到 Bad Abbach 的区域），不需要数据库。`npm run data:roadside` 从 OpenStreetMap 更新 `roadside.json`（人行道、自行车道、公交车道、安全岛），不需要数据库。`npm run data:surroundings` 用同样方式更新 `surroundings.json`（建筑、树木、地标），缺少这个文件时训练端照常运行。`npm run data:landscape` 从 OpenStreetMap 更新 `landscape.json`（火车站到 Bad Abbach 沿途的指路牌、地名、隔音墙、高压线、铁轨和土地用途），同样可以缺少。文件里只存道路编号和轮廓，立杆位置在页面加载时按当时的路宽计算。`npm run data:lod2 -- <存放目录>` 读取巴伐利亚测绘局的 LoD2 建筑模型（CityGML，约 350 MB，目录里没有的图幅会自动下载），取出 Hauptbahnhof 到 Bad Abbach 沿路约 260 米内的建筑（路线在 [surveyRoute.ts](../scripts/import/surveyRoute.ts)，包括 B 16 和 16 路公交的走法），写成 `lod2.json`。这个文件同样可以缺少；有它时，实测的墙体和屋顶会取代对应的 OpenStreetMap 轮廓。原始文件不要放进仓库。`npm run data:terrain -- <存放目录>` 读取同一机构的 DGM1 地形模型（1 米激光扫描，336 个 1 公里图幅，约 850 MB，目录里没有的会自动下载），写成 `terrain.json`：12.5 米网格的地面高度、沿每条道路中心线的路面高度，以及哪些格子像水面一样平。同时写出 `relief.json`：`public/ground/index.json` 所列 160 米区域内的 5 米细网格，存的是与 12.5 米网格的差值，在区域外缘归零，所以地面没有台阶。页面缺少这个文件时照常运行，只是路边的坡面较粗。DGM1 不含桥面，所以桥和隧道的高度仍由 [elevation.ts](../packages/core/regensburg/elevation.ts) 推算；缺少图幅的地方沿用 `city.json` 里的旧高度，这份旧数据由 `npm run data:elevation` 更新。换了道路数据后要先重新运行这个命令，否则改过的路段只能用网格高度。`npm run data:ground` 从巴伐利亚测绘局下载火车站到 Bad Abbach 沿途的航拍图，每个 160 米区域一张，放在 `public/ground/`，已有的文件不会重复下载。[groundPhotos.ts](../apps/web/src/rendering/groundPhotos.ts) 把图铺在地面上，没有图的区域保持原样。`npm run data:aerial` 从航拍图读取屋顶颜色、树木位置和地面类型，也能把路边线画到图上检查对齐，结果放在 `reports/aerial/`。`npm run data:trees -- <存放目录>` 用测绘局的地表模型（DOM20）减去地形模型（DGM1），再对照航拍图，找出沿途每棵树和灌木的位置、高度、树冠大小和颜色，写成 `trees.json`。目录里没有的图幅会自动下载（每平方公里约 45 MB），原始文件不要放进仓库。识别方法在 [canopy.ts](../packages/core/regensburg/canopy.ts)。有这个文件的区域用实测的树代替 OpenStreetMap 的树，其他区域不变。加上 `--check -28_24` 会把找到的树冠画在航拍图上，结果放在 `reports/trees/`。运行 `npm run data:practice` 会校验配对快照并重新生成 [course.json](../packages/core/practice/course.json)。生成逻辑在 [practiceReference.ts](../packages/core/practice/practiceReference.ts)。

运行 `npm test` 执行所有测试，或用 `node --test "tests/traffic/*.test.ts"` 单独检查交通模拟。运行 `npm run build` 检查类型并构建前端。修改道路或快照后，可用 `npm run data:validate` 离线重放试点路线。
