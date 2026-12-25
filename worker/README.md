# 晓山青服务端（Cloudflare Worker + D1）

一个 Worker 同时干三件事：

| 路径 | 作用 |
| --- | --- |
| `/v7/*`、`/airquality/*` 等 | **和风天气代理**：把 API Key 留在服务端 |
| `/api/v1/*` | **公开 API**：山峰表、匿名反馈上报 |
| `/api/admin/*` | **后台 API**：山峰增删改查、看板聚合 |
| `/admin` | **后台页面**：一个不用框架的单页 |

它提供**可选**的匿名账号与轨迹同步：没有邮箱、密码、设备号，只有一次性的随机恢复码；
不启用云同步时，它仍然只是代理与公开山峰 / 反馈 API。反馈样本沿用
`src/services/feedback.js` 里的匿名白名单（山、模式、日期、概率、结果、来源、时间），
多余字段在服务端被丢弃。

---

## 一、部署

前置：Cloudflare 账号（免费额度足够：Workers 10 万次/天，D1 免费 5 GB）。

```bash
cd worker
npm install
npx wrangler login
```

### 1. 建库

```bash
npx wrangler d1 create viridiore
```

把返回的 `database_id` 填进 `wrangler.toml` 的 `[[d1_databases]]`。**不填会直接部署失败**——
这是故意的，免得连到一个不存在的库还以为配好了。

### 2. 建表 + 灌数据

```bash
npx wrangler d1 execute viridiore --remote --file=./migrations/0001_init.sql
npx wrangler d1 execute viridiore --remote --file=./migrations/0003_accounts.sql
npx wrangler d1 execute viridiore --remote --file=./migrations/0004_sightings.sql
node scripts/import-mountains.mjs
npx wrangler d1 execute viridiore --remote --file=./migrations/0002_seed_mountains.sql
```

`0001` 是山峰与反馈，`0003` 是账号与轨迹同步，`0004` 是半公开实况打卡；三者互不依赖，顺序无所谓。
`0002` 是生成出来的种子数据，要放在 `0001` 之后。

> 半公开实况打卡（sightings）的设计与隐私边界见 [`docs/半公开实况打卡-隐私方案.md`](../docs/半公开实况打卡-隐私方案.md)：
> 只公开「山 × 光类型 × 看到/白跑 × 日期 × 粗时段 × hasPhoto(0/1)」，对外只给 k-匿名聚合计数，
> 默认 72 小时过期，可凭本地令牌撤回；需要 `0004` 建表，可选环境变量 `SIGHTINGS_MIN_K` / `SIGHTINGS_TTL_HOURS`。

`import-mountains.mjs` 从 `src/data/mountains.js` 生成种子 SQL（当前 12 座山），
用的是 `ON CONFLICT DO UPDATE`，重复执行不会产生重复行。

### 3. 两个 secret

```bash
npx wrangler secret put QWEATHER_KEY    # 和风天气 Key
npx wrangler secret put ADMIN_TOKEN      # 后台口令，自己生成一个长随机串
```

同时改 `wrangler.toml` 里的 `QWEATHER_HOST`（和风控制台「项目管理 → 打开项目」里那串专属域名）。

### 4. 部署

```bash
npm run deploy      # 会先重建后台静态资源再 wrangler deploy
```

自检：

```bash
curl https://viridiore-qweather.<子域>.workers.dev/__health
# {"ok":true,"key":true,"host":true,"rules":6,"db":true}
```

`key` / `host` / `db` 全是 `true` 才算配好。这些字段只报告"配没配"，不回显值。

仓库还提供 `.github/workflows/worker-deploy.yml` 手动部署：先确认 `wrangler.toml` 已填真实 `database_id` 与 `QWEATHER_HOST`，再配置 `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` 两个 GitHub Secret。工作流会跑 `npm ci`、重建后台静态资源再 `wrangler deploy`，不会自动执行迁移。

### 5. 前端接上

```bash
cd ..
echo "VITE_API_BASE=https://viridiore-qweather.<子域>.workers.dev" >> .env
echo "VITE_QWEATHER_PROXY=https://viridiore-qweather.<子域>.workers.dev" >> .env
npm run build
```

两个变量通常填同一个地址（同一个 Worker）。只填 `VITE_QWEATHER_PROXY` 就只用代理不启用后台。

打开 `https://<你的 Worker>/admin`，输入 `ADMIN_TOKEN` 进入。

---

## 二、后台能做什么

**看板**：山峰总数/上架数、反馈样本数、命中率、Brier 分数（按模式拆开）、最近有样本的日期。

Brier 是刻意放进去的：项目的台账体系本来就用它衡量"概率说得准不准"，
后台不显示这个，看板就只是个计数器。

**山峰**：列表、新建、编辑、上下架。字段分两层——

- 提成列：`id / name / area / elevation / lat / lon / difficulty / published / sortOrder`
- 其余（`route / travel / tags / desc / season / valleyElevation` …）原样存进 `payload` JSON

编辑表单里主字段是普通输入框，附加字段是一个 JSON 文本框。这样既不用为嵌套结构做十几个控件，
也不会因为表单没覆盖到而丢字段。

**反馈样本**：最近 100 条，含预测概率与实际结果。

---

## 三、API

```
GET    /api/v1/health               公开   存活与库连通性
GET    /api/v1/mountains            公开   已上架山峰（App 拉取，缓存 60s）
POST   /api/v1/feedback             公开   匿名反馈样本上报（幂等）
GET    /api/admin/mountains         后台   含未上架
POST   /api/admin/mountains         后台   新建
GET    /api/admin/mountains/:id     后台   单条
PUT    /api/admin/mountains/:id     后台   新建或更新（路径 id 是权威）
DELETE /api/admin/mountains/:id     后台   软删
GET    /api/admin/feedback?limit=   后台   最近样本
GET    /api/admin/stats             后台   看板聚合

POST   /api/v1/account              公开   建号，返回恢复码（限流 5 次/小时/IP）
DELETE /api/v1/account              令牌   注销账号并物理删除云端轨迹（不可恢复）
POST   /api/v1/account/rotate       令牌   轮换恢复码（旧码立即失效）
GET    /api/v1/me                   令牌   账号概况
GET    /api/v1/trails?since=        令牌   增量拉取（含删除墓碑）
PUT    /api/v1/trails               令牌   批量推送（≤50 条/次，后写覆盖）
DELETE /api/v1/trails/:id           令牌   软删（生成墓碑）
```

账号与同步用 `Authorization: Bearer <恢复码>`，与后台的 `ADMIN_TOKEN` 是两套东西。

---

## 四、几个刻意的设计

**鉴权失败要往"关"的方向倒。** 没配 `ADMIN_TOKEN` 时后台接口整体返回 503，
而不是"没配就等于不设防"——漏配 secret 导致后台裸奔，是这类项目最常见的翻车方式。

**反馈上报不自动。** 原来的产品设计是「只导出不上传」。加后台没有把这条改成偷偷上传：
上传只发生在用户点设置页那个按钮的时候。谁想改，先想清楚这条边界。

**软删而不是真删。** 真删会让「这座山以前有没有被推荐过」这类问题查不清，
客户端缓存里也可能还留着它的引用。重新写入同 id 会复活这条记录。

**幂等靠唯一索引。** 客户端离线时会重发样本，`(mountain_id, mode, date, ts)` 建了唯一索引，
配合 `INSERT OR IGNORE`，重复上报返回 `{duplicate:true}` 而不是 500。

**山峰校验从严。** `MOUNTAINS` 被追光模型、天气查询、出行档案直接读，坏一条会让 App 崩在
很远的地方。所以坐标越界、id 非法、payload 超 32 KB 都在入口 400 掉，宁可后台填不进去。

---

## 五、账号与轨迹同步

**匿名令牌模型。** 建号只发一个 64 位随机令牌，服务端只存它的 SHA-256，
没有邮箱、没有密码、没有验证码。令牌本身就是恢复码——换设备把它粘过去即可。
库被拖走也反推不出可用令牌。

**生命周期：** `POST /api/v1/account/rotate` 生成新码并替换哈希，旧码立即失效；
`DELETE /api/v1/account` 删除账号与全部云端轨迹（包括墓碑），本机数据不受影响。
这两个操作都需要当前恢复码。设置页提供对应按钮。

**隐私边界：** 轨迹 payload 以应用层明文存入 D1，服务端可见（Cloudflare 基础设施层面有静态加密，但不是端到端加密）。恢复码等于唯一钥匙，丢了找不回，也不要做成可猜测的短口令。

**备份：** 生产库用 D1 Time Travel / `wrangler d1 export` 做备份，并定期演练恢复；包含真实轨迹的导出文件不要提交到仓库。完整的数据边界见 [`PRIVACY.md`](../PRIVACY.md)。

**同步是增量对齐，不是"服务器为准"。** 本地 IndexedDB 始终是主库：

1. 拉 `since=上次同步时间` 的远端变动
2. 按 `updatedAt` 做后写覆盖（LWW），比的是时间戳，不是到达顺序
3. 把本地更新更晚的、以及本地墓碑，推回服务器

**删除靠墓碑传播。** 本地是硬删，另外记一条 `mossy.trail.tombstones`；
同步时作为 `deletedAt` 上传。没有它，A 设备删掉的轨迹会被 B 设备当成
"服务器没有"而重新上传回来——这是同步里最容易翻车的地方。

**时钟偏差是已知限制。** 客户端时钟比服务端慢时，它的改动会被判成旧的而丢弃。
单人多设备场景可以接受；真要更严谨得上向量时钟，那就不值得了。

**限额**：单账号 200 条轨迹、单条 512 KB、单批 50 条。

客户端实现在 [`src/services/sync.js`](../src/services/sync.js)（IO）与
[`src/services/syncMerge.js`](../src/services/syncMerge.js)（纯逻辑，可单测）。

---

## 六、本地开发

```bash
cd worker
cp .dev.vars.example .dev.vars     # 填 QWEATHER_KEY / ADMIN_TOKEN
npm run admin                      # 重建后台静态资源
npm run db:init                    # 本地 D1 建表
npm run db:seed                    # 导入 12 座山
npm run dev                        # http://127.0.0.1:8787
```

本地的 `127.0.0.1:8787` 已在默认来源白名单里，前端把 `VITE_API_BASE` 指过去即可。

改了 `public/admin/` 下的文件后要重跑 `npm run admin`——后台页面是内联进 Worker 的
（生成文件在 `src/admin/page.js`，不要手改）。

---

## 七、安全

**来源白名单只挡浏览器。** 它阻止别的网站借用户浏览器刷你的额度，但挡不住 `curl`。
没有 Origin 的请求是放行的（Capacitor 原生 HTTP 插件就不发 Origin），这是公开 API 的固有代价。

**限流要自己在控制台配。** Worker 内存里的计数器只能挡单实例突发。真正的护栏：

- `Security → WAF → Rate limiting rules`：对 `/v7/*`、`/airquality/*` 设每 IP 每分钟 120 次
- 和风控制台开启配额告警
- 看一眼 D1 每日写入量

**后台页面本身不加密。** 它是空壳，拿不到 `ADMIN_TOKEN` 就打不开任何数据。
但"能打开一个登录框"这件事本身最好也别让所有人看到——建议用
**Cloudflare Access** 把 `/admin*` 整段挡在前面（免费版 50 用户），比页面里写个密码强得多。
`ADMIN_TOKEN` 没有过期时间，泄露后要立即 `wrangler secret put ADMIN_TOKEN` 轮换。

**恢复码与数据删除。** 设置页可以轮换恢复码或注销云端账号；注销会删除账号与全部轨迹行。这是唯一能主动撤销泄露恢复码的方式，也是文档里承诺的“删除”路径。当前客户端启用云同步时会在界面明确提示“轨迹在服务端可见”，不要把同步描述成端到端加密。

---

## 八、代理部分的细节

**透传，不改写。** 上游状态码和 body 一字不改地返回，前端 `qweather.js` 里那套
「403 Invalid Host / 401 Key 停用」的错误翻译才能继续工作。代理一旦开始"友好地"改写错误，
排查线索就断了。

**接口白名单**（其余一律 404）：

| 路径 | 缓存 |
| --- | --- |
| `/v7/weather/{now,24h,7d}` | 5 分钟 |
| `/v7/indices/1d` | 30 分钟 |
| `/v7/astronomy/sun` | 1 小时 |
| `/v2/city/lookup` | 24 小时 |
| `/airquality/v1/current/{lat}/{lon}` | 15 分钟 |
| `/weatheralert/v1/current/{lat}/{lon}` | 5 分钟 |

错误响应不缓存：403 多半是 Host 配错，改完配置应当立刻生效。
缓存键用「客户端路径 + 参数」，**不含 Key**——否则 Key 会以哈希形式散落到缓存和日志里。

---

## 九、排错

| 现象 | 原因 |
| --- | --- |
| 部署报 database_id 相关错误 | `wrangler.toml` 里的占位 UUID 没换成真实值 |
| `/__health` 返回 `db:false` | 没绑 D1，或 `binding` 名字不是 `DB` |
| 后台接口 503 `admin_disabled` | 没 `wrangler secret put ADMIN_TOKEN` |
| 后台接口 401 | 口令不对；页面里改口令需要退出重登 |
| 后台页面 404 | 改了 `public/admin/` 但没跑 `npm run admin` |
| 前台提示"远端山峰数据格式不对" | 后台数据被写坏；App 会退回内置数据，先去看后台那条记录 |
| 反馈样本传不上去 | 客户端没配 `VITE_API_BASE`，或来源不在白名单 |
| 浏览器控制台 `blocked by CORS policy` | 来源不在白名单。加 `ALLOWED_ORIGINS` 或绑自定义域名 |
| 桌面端/网页端"网络错误"，curl 正常 | CSP 没放行域名：`index.html` 与 `desktop/main.cjs` 两处都要加 |

---

## 十、测试

```bash
cd .. && node --test --test-isolation=none test/backend-api.test.js test/backend-client.test.js
```

后台 API 的测试**不用 mock 数据库**：用 `node:sqlite` 起内存库，把 migrations 真跑一遍，
再套一层 D1 形状的适配器。SQL 方言与 D1 一致，所以查得出来的问题线上也躲得掉。

覆盖：鉴权（含漏配 token）、山峰 CRUD 与软删复活、字段校验、payload 往返、
反馈幂等与匿名边界、Brier 计算、405/404/CORS/坏 JSON、入口分流、后台页面 CSP。
