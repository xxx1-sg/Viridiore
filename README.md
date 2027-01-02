# 晓山青 Viridiore

一款为华南户外爱好者做的**追光工具**：告诉你明早几点、去哪座山、多大几率看到云海，并把走过的路变成一张能保存的卡片。

四端同源（浏览器 PWA / Windows / Android / iOS）。

![version](https://img.shields.io/badge/version-2.6.13-5c946e) ![license](https://img.shields.io/badge/license-MIT-e9a95e) ![platform](https://img.shields.io/badge/platform-Windows%20%7C%20PWA%20%7C%20Android%20%7C%20iOS-0a1710)

<p align="center">
  <img src="https://raw.githubusercontent.com/xxx1-sg/Viridiore/main/docs/screenshots/cover.png" alt="晓山青 Viridiore" width="720" />
</p>

### 界面

<p align="center">
  <img src="https://raw.githubusercontent.com/xxx1-sg/Viridiore/main/docs/screenshots/desktop-home.png" alt="首页 · 今天值不值得上山" width="48%" />
  <img src="https://raw.githubusercontent.com/xxx1-sg/Viridiore/main/docs/screenshots/desktop-chase.png" alt="追光 · 概率与逐项证据" width="48%" />
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/xxx1-sg/Viridiore/main/docs/screenshots/mobile-home.png" alt="移动端 · 首页" width="24%" />
  <img src="https://raw.githubusercontent.com/xxx1-sg/Viridiore/main/docs/screenshots/mobile-weather.png" alt="移动端 · 天气" width="24%" />
</p>

## 下载

最新版 **v2.6.13**（Windows / Android）。点文件名直接下载：

- **Windows 安装版（推荐，支持应用内自动更新）**：[XiaoShanQing-2.6.13-Setup-x64.exe](https://github.com/xxx1-sg/Viridiore/releases/download/v2.6.13/XiaoShanQing-2.6.13-Setup-x64.exe)
- **Windows 便携版（免安装，需手动更新）**：[XiaoShanQing-2.6.13-Portable-x64.exe](https://github.com/xxx1-sg/Viridiore/releases/download/v2.6.13/XiaoShanQing-2.6.13-Portable-x64.exe)
- **Android（debug 签名，安装前允许「未知来源」）**：[XiaoShanQing-2.6.13-android-debug.apk](https://github.com/xxx1-sg/Viridiore/releases/download/v2.6.13-android/XiaoShanQing-2.6.13-android-debug.apk)

全部版本见 [Releases](https://github.com/xxx1-sg/Viridiore/releases)。iOS 需 Apple 开发者账号 + macOS 自签，暂不提供 ipa。

<!-- SCORECARD:START -->
## 回测记分牌

> 真值 = ERA5 再分析；判的是「气象条件是否成立」，不是「有人看到」。本表由 `npm run ledger:scorecard` 从 `data/ledger.json` 自动生成。

| 指标 | 数值 |
| --- | --- |
| 已记录预测 | 14721 条 |
| 已对账 | 3636 条（61 天） |
| 待对账 | 0 天 |
| 命中率 | 18% |
| **Brier** | **0.141**（越低越好，0.25 = 永远说 50%） |
| 命中率 95% CI | 17% – 19%（Wilson） |
| Brier 95% CI | 0.133 – 0.150（bootstrap 1000×，n=3636） |
| 覆盖月份 | 3 个（2026-11、2026-12、2027-01） |
| 逆温验证 | 未经再分析验证；有模式归档交叉核验（720/3636） |
| 对账截至 | 2027-01-01 |

按提前量：

| 提前量 | 样本 | 平均预测 | 实际成立 | Brier |
| --- | --- | --- | --- | --- |
| 当天/次日 | 1104 | 17% | 17% | 0.141 |
| 提前 2–3 天 | 1056 | 17% | 19% | 0.146 |
| 提前 4–6 天 | 1476 | 17% | 18% | 0.138 |

按模式：

| 模式 | 样本 | 平均预测 | 实际成立 | Brier |
| --- | --- | --- | --- | --- |
| 云海 | 1020 | 12% | 4% | 0.052 |
| 日出 | 1020 | 32% | 27% | 0.195 |
| 星空 | 1596 | 10% | 21% | 0.164 |

<!-- SCORECARD:END -->

> **口径说明（v2.6.11）**：上表是 `RULE_VERSION 2` 时代的历史结果。`v2.6.11` 起星空夜间窗口改为连续窗口（`RULE_VERSION 3`），旧星空对账样本被整批排除；在重新对账并刷新记分牌之前，星空相关数字不再代表当前模型，详见 [模型与回测档案 §4.1](docs/AI模型与回测.md)。

---

## 一、这个版本只做三件事

v2.0 之前它想做的事情太多：SOS、队友位置、气压计、装备清单、路书、AI 助手……十个功能没有一个是真正能用的。这个版本做了减法。

### 1. 追光 —— 唯一有差异化的功能

天气 App 满街都是，但"明早哪座山、几点、多大几率看到云海"没人做好。这一版把它做成了一个**可以被证伪的概率**，而不是一个 100 分制的评分。

模型不是拍脑袋的线性权重，而是从物理量出发：

| 判据 | 怎么算 | 为什么 |
| --- | --- | --- |
| 云层位置 | 抬升凝结高度 `LCL ≈ 125 m/℃ × (T − Td)` 得云底，加云层厚度得云顶，与山顶海拔比较 | 云海的定义是"云在你脚下"，这件事可以被算出来 |
| 露点差 | 直接用 API 给出的露点，算 `T − Td` | T−Td 是判断是否接近饱和的直接指标 |
| 逆温强度 | **925 hPa 与 850 hPa 的实际温度直减率**（`(T低 − T高) / Δz`），低于 6.5 ℃/km 即偏稳定，为负就是逆温 | 逆温层是云海存续的前提。不再是代理估算：温度随高度升高就是逆温，可以手算复核 |
| 低云覆盖率 | `cloud_cover_low` 层数据，> 25% 才算成片 | 散云不叫"海"。天空通透时算出的云顶再低也没有意义 |
| 风力 | 风速越大越容易把逆温层搅散 | 3 级以上明显减分 |
| 海拔 | 山越高越容易穿出云层 | 对 800 m 以上的峰给小幅加成 |
| 月度基准率 | 华南云海集中在 11—3 月 | 不问月份的模型都是耍流氓 |

输出结构是 `logit(P) = logit(月度基准率) + Σ 各项证据`，最后转回概率。界面上同时展示**基准率**和**置信度**，并把每一项加减拉出来给人看——用户有权反驳。

**反馈校准**：用户每次上山后点一下「看到了 / 白跑一趟」，就是一条带标签的样本。样本用收缩估计（`n/(n+8)`）逐步修正概率，全部存在本机 IndexedDB，不上传、不需要账号。这是这个产品唯一的数据飞轮。

**出行方案**：在追光页选定山头后，会给出「出发地 → 登山口 → 山顶」的时间线、自驾 / 公共交通 / 打车三种方式与参考里程耗时，以及随天气变化的装备与安全提示。出发时间由**真实日出 / 日落倒推**，装备与预警按当天降水概率、风力、山顶温度自动追加。距离按坐标直线距离折算、耗时按城市道路平均速度估算，公交 / 地铁站点为人工整理，界面明确标注「仅供参考，以导航与实时班次为准」——不接实时班次，也不写会过期的线路号。

### 2. 轨迹

- GPS 记录走 Web Worker，距离用 haversine，爬升用三点滑动平均 + 2 m 阈值过滤抖动，路径按最大 400 点简化
- 后台计算，切页面不中断
- 导出 GPX
- **光之卡片**：Canvas 手绘 1080×1350 的图，带时间、海拔、坐标、当时的天气和一句话叙事，可保存、可系统分享

### 3. 天气

- **Open-Meteo**（ECMWF / GFS 数值模式）实时 / 24 小时 / 7 日预报，含 850 / 925 hPa 气压层
- 免费、无需注册、无需 Key，装完打开就是真实预报
- **"现在"取 15 分钟实况**，不是拿最近整点的预报值冒充。温度、湿度、体感、风、气压都是观测时次的插值场，界面右上角标出实况时刻，可以拿去和窗外对
- **24 小时温度曲线**按逐格数据点绘制，不是装饰图；每格另附降水概率与风力
- **空气质量按中国国标（HJ 633-2012）自算**：由 PM2.5、PM10、O₃、NO₂、SO₂、CO 六项浓度取分指数最大值，与国内天气 App 同口径；卡片里六项浓度和各自的分指数条全部摊开
- 可选接入和风天气，补上中国气象预警与官方 AQI
- **没有演示数据，也没有回退占位**：取数失败就显示"取数失败"并给重试按钮，不拿编造的天气充数
- 气象预警以横幅形式并入天气页（原先是独立页面，但预警只有被看见才有价值）

---

## 二、"AI"在哪

没有 AI 聊天框。聊天框是一个承诺，兑现不了就是负资产。

AI 以四层能力存在：

| 层 | 位置 | 做什么 | 用什么实现 |
| --- | --- | --- | --- |
| 预测层 | `src/services/chase.js` + `atmos.js` | 把气象量折算成概率 | 物理模型 + 贝叶斯更新，**不调模型** |
| 决策层 | `src/services/intent.js` | 把"周六带 6 岁孩子，2 小时能来回"解析成 `{时长<2h, 难度≤2, 亲子}`，返回 3 条路线 | 规则解析，20 行内可读、零延迟、离线可用 |
| 叙事层 | `src/services/narrative.js` | 轨迹 + 天气 + 时间 → 一句可转发的话 | 模板拼装，不臆断用户看到了什么 |
| 陪伴层 | `src/services/companion.js` | 每天一句可追溯到真实数据的话；保存轨迹后说「第 N 次上这座山」 | 模板 + 真实轨迹统计，**不调模型** |

决策层刻意挂在首页的输入框上，而不是一个独立页面——用户不会为了问一句话点开新页面，但会顺手打一行字。

叙事层不用大模型做主路径的理由：数据本来就是结构化的，模板的信息密度更高；山上没信号；**户外内容一旦编造，"记得住"就变成"不可信"**。

预测层的**完整档案**（设计取舍、公式结构、因子权重、数据口径、实测性能、已知硬伤）见 [docs/AI模型与回测.md](docs/AI模型与回测.md)。

---

## 三、快速开始

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # 产出 dist/
npm run preview    # 预览构建产物
npm test                 # 218 个 Node 单测（CI 同款，Node 22+）
npm run test:no-isolation # 关闭子进程隔离，适合受限环境；仅 Node 24+
npm run test:e2e         # 8 条 Playwright 冒烟 / 可访问性测试（需先 build；首次 npx playwright install chromium）
```

要求 Node 22.19+（Wrangler 4 的最低要求；Electron 45 最低 22.12；`.nvmrc` 固定在 22）。

---

## 四、外部数据源

**默认不需要任何配置**。预报走 [Open-Meteo](https://open-meteo.com/)，免费、不用注册、没有 Key，唯一要求是能联网。此时「现在」是 ECMWF/GFS 模式插值，通常比气象站实测偏热、偏干。

和风天气是**可选增强**，但填了 Key 后它会成为**天气页的主显示源**：实况取国内站点观测（与手机自带天气同源），预报用中国区域预报；追光所需的高空层结仍从 Open-Meteo 的中国气象局 GRAPES 模式（`cma_grapes_global`）获取。想开的话：

**Key 和 Host 要一起填，只填 Key 用不了。**

2024 年之后注册的和风账号都会分配一个**专属 API Host**（形如 `https://abcdefg.re.qweatherapi.com`），旧公共域名 `devapi.qweather.com` 对新账号一律返回 `403 Invalid Host`。Host 在控制台「项目管理 → 打开项目」页顶部，复制过来时不用管有没有 `https://`，程序会自己补。

**方式 A：自建代理（推荐，Key 不落到客户端）**

把 Key 放在 Cloudflare Worker 里，客户端只拿到代理地址。完整步骤见 [`worker/README.md`](worker/README.md)，概括起来三步：

```bash
cd worker && npm install && npx wrangler login
npx wrangler secret put QWEATHER_KEY    # Key 只进 secret，不进仓库
npx wrangler deploy                     # 记下输出的 https://*.workers.dev 地址
```

把地址写进 `.env` 的 `VITE_QWEATHER_PROXY`，再 `npm run build`。之后安装包被解包也扒不到 Key，换 Key 只改 Worker、不用重新发版，设置页会自动隐藏 Key / Host 输入框。

代理只放行 App 真正用到的 8 个接口（预报、指数、日出日落、空气质量、预警、城市搜索），带白名单、来源校验和响应缓存；Key 由 Worker 注入，缓存键里不含 Key。

**方式 B：App 内填写（最省事，适合自用）**

进入「设置 → 和风天气」，粘贴 Key 与 Host，点「测试连接」。两个值只保存在本机 `localStorage`，优先级最高，换机器才需要重填。

**方式 C：构建时注入（只在自己机器上用）**

```bash
cp .env.example .env
# 编辑 .env，填入 VITE_QWEATHER_KEY 与 VITE_QWEATHER_HOST
npm run build
```

> **安全提醒**：方式 B / C 的 Key 一定会被打进产物，**装到别人机器上的安装包尤其如此**——拿到 exe 的人解包就能看到。要对外分发，请走**方式 A（代理）**；退而求其次也得在和风控制台设置**域名白名单**并开启**用量告警**。

不填 Key 不影响追光和天气——追光的逆温判据本来就依赖 Open-Meteo 的气压层数据，和风给不了。

### 自建后台（可选）

`worker/` 里那个 Worker 除了做代理，还能当后台用：

- **山峰数据**从源码搬进 D1，在 `/admin` 页面增删改，App 启动时拉取（拉不到就用内置数据，山区没信号照常可用）
- **匿名反馈样本**可在设置页手动上传，后台看板显示命中率与 Brier 分数
- **轨迹云同步**：设置页启用后拿到一个恢复码，换设备粘过去即可取回；可轮换恢复码、注销账号并删除云端轨迹。本地始终是主库，按修改时间做后写覆盖，删掉的轨迹也会在别的设备上一起消失。轨迹坐标在服务端明文可见
- 部署步骤见 [`worker/README.md`](worker/README.md)

接上它需要两个环境变量，通常填同一个 Worker 地址：

```bash
VITE_QWEATHER_PROXY=https://<worker 地址>   # 和风走代理，Key 不进客户端
VITE_API_BASE=https://<worker 地址>         # 启用后台：远端山峰 + 样本上传
```

**两个都留空时，行为和没有后台时完全一致**：照样离线可用，照样只读内置山峰表。

> 后台不要求账号，也不采集设备号。只有你在设置页主动启用「云同步」后，
> 才会创建匿名恢复码并上传轨迹（轨迹坐标以明文保存在你的 Worker 的 D1，服务端可见）；
> 反馈样本仍按 `src/services/feedback.js` 的匿名白名单手动上传，服务端会再丢弃一次多余字段。

> 如果所在网络连不上 Open-Meteo，应用不会退化成假数据，而是显示"取数失败"和重试按钮。

---

## 五、打包成安装包

### Windows（本机可直接出包）

```bash
npm run desktop:build
```

产物在 `release/`：

- `XiaoShanQing-<version>-Setup-x64.exe` —— NSIS 安装包，中文界面、可选安装目录、桌面与开始菜单快捷方式
- `XiaoShanQing-<version>-x64.exe` —— 单文件绿色版，双击即用

> 构建脚本设了 `signAndEditExecutable: false`，改由 `scripts/after-pack.cjs` 在打包后直接调用 `rcedit-x64.exe` 写图标与版本信息。原因：electron-builder 内置流程要下载含 macOS 符号链接的 `winCodeSign` 资源包，在无符号链接权限的 Windows 上必然失败。这样改完无需网络镜像，纯离线可重复构建。
>
> 代码签名、Android 正式签名和 iOS 发布步骤统一见 [`docs/发布与签名.md`](docs/发布与签名.md)。未配置证书时仍可正常产出未签名安装包。

### 应用内更新

- **桌面（Windows）**：内置 `electron-updater`，从 **GitHub Releases** 的 `latest.yml` 检查更新——发现新版本后台下载，完成后弹「重启安装」。仅 **NSIS 安装版** 支持自动更新；**Portable 绿色版不支持**（需手动下载覆盖）。发版时 `.github/workflows/release.yml` 会把 `latest.yml` 与 `*.blockmap` 一并上传。
- **手机**：iOS 不允许 App 绕过 App Store 自更新原生，**只能热更新网页层或上架商店**；Android / 通用在这里用「**应用内检查更新 + 一键去下载**」（源为仓库最新 Release）。设置页「更新 → 检查更新」可手动触发，启动时也会静默检查一次（点「稍后」会记住该版本不再打扰）。
- **未签名提醒**：没有配置 `WINDOWS_CSC_LINK` 时，安装包无代码签名，首次安装 / 更新时 Windows SmartScreen 会提示「未知发布者」，选「仍要运行」即可；配置后发布工作流会自动签名。
- **（可选）手机静默热更新（Capgo，已接好骨架）**：Android + iOS 都能在应用内**静默更新网页层**（JS/CSS/HTML）；原生/插件/权限变更仍需重新发版。

  ```bash
  npm i @capgo/capacitor-updater   # 与 Capacitor 6 匹配，用 v6.x
  npx cap sync
  ```

  代码已就位：[`src/services/liveupdate.js`](src/services/liveupdate.js)（启动 `notifyAppReady()` + 静默检查下载，下次启动生效）、[`capacitor.config.json`](capacitor.config.json) 的 `CapacitorUpdater` 配置、设置页「检查更新」在原生端走它。
  更新包发布（GitHub Pages，免费）：

  ```bash
  npm run build
  cd dist && zip -r "../site/ota/bundle-2.6.13.zip" . && cd ..
  node scripts/live-update/manifest.mjs --version 2.6.13 --zip site/ota/bundle-2.6.13.zip
  # 提交 site/ota/；Pages 会发布 https://xxx1-sg.github.io/Viridiore/ota/updates.json
  ```

  `updates.json` 含 `version/url/checksum`；App 端比对版本后 `download + next`，**下次冷启动生效**，不打扰当前使用。

  > 托管建议：`updates.json` 与 zip 放在**明确带 CORS 头**的静态托管（Cloudflare Pages / jsDelivr 读 GitHub Release），或用 Capgo 官方服务；GitHub Pages 的 CORS 头不保证，跨域取清单可能失败（代码已用 CapacitorHttp 原生请求兜底）。

### Android

不想自己编译，可直接下载预编译 APK（debug 签名，安装前允许「未知来源」即可）：见 [Release v2.6.13-android](https://github.com/xxx1-sg/Viridiore/releases/tag/v2.6.13-android)。正式签名包用 `android-release` 工作流，步骤见 [`docs/发布与签名.md`](docs/发布与签名.md)。自己出包则需要装有 Android Studio 的机器：

> 仓库里提交的 `android/app/src/main/assets/public` 与 `ios/App/App/public` 只是旧构建快照。打包前务必先 `npm run mobile:sync`（已包含 `npm run build`），否则会把旧网页打进原生包。

```bash
npm run build
npx cap sync android
npx cap open android     # 用 Android Studio 打开
```

在 Android Studio 里 `Build → Generate Signed Bundle / APK`。定位权限已在 `android/app/src/main/AndroidManifest.xml` 声明。

### iOS

需要 macOS + Xcode：

```bash
npm run build
npx cap sync ios
npx cap open ios
```

在 Xcode 里设置 Team 与 Bundle Identifier，然后真机运行或 `Product → Archive`。`Info.plist` 里的定位用途描述已经写好，缺了会被审核拒绝。签名与发布步骤见 [`docs/发布与签名.md`](docs/发布与签名.md)。

### PWA

`npm run build` 后用任意静态服务器托管 `dist/`。`sw.js` 由 `scripts/generate-sw.mjs` 在构建后生成，策略是：

| 资源 | 策略 |
| --- | --- |
| 静态资源（JS/CSS/图标） | Cache First |
| 页面导航 | Network First，失败回落缓存 |
| 天气 API | Network First，5 秒超时回落最近一次结果 |

iOS 需要用 Safari「添加到主屏幕」，系统不提供 `beforeinstallprompt`。

---

## 六、目录结构

```
src/
├─ main.js                  入口：注册页面、启动、注册 SW
├─ router.js                hash 路由（file:// 与 app:// 下都可靠）
├─ state.js                 全局状态：位置、天气、当前山峰
├─ config.js                运行时配置（localStorage 覆盖 env 覆盖默认值）
├─ styles/
│  ├─ tokens.css            设计令牌：苔藓绿 × 破晓琥珀，含暗色主题
│  ├─ base.css              重置与启动动画
│  ├─ components.css        卡片、按钮、表单、弹层、Toast
│  ├─ layout.css            顶栏、底栏、栅格、断点
│  └─ pages.css             页面级样式
├─ core/                    dom / icons / db / store / format / modal / toast / theme
├─ data/mountains.js        12 座山 + 15 个城市
├─ services/
│  ├─ atmos.js              大气物理量：露点、LCL、层结直减率、逆温判定
│  ├─ chase.js              追光概率模型（核心）
│  ├─ calibration.js        本地反馈校准
│  ├─ feedback.js           反馈样本：匿名化 / 校验 / 汇总 / 合并
│  ├─ checkin.js            打卡实拍：照片只存本机 + 写 feedback 校准 + 匿名导出
│  ├─ photoInput.js         图片压缩为 DataURL（最长边 1280px）
│  ├─ companion.js          陪伴层：每日一句 + 山记得你
│  ├─ intent.js             决策层：自然语言 → 路线
│  ├─ narrative.js          叙事层：轨迹 → 一句话
│  ├─ sharecard.js          Canvas 光之卡片
│  ├─ weather.js            天气加载、缓存、多源编排
│  ├─ openmeteo.js          Open-Meteo 客户端（主源，含气压层）
│  ├─ aqi.js                中国 AQI 算法（HJ 633-2012 分段插值）
│  ├─ qweather.js           和风天气 API（可选增强，需专属 Host）
│  ├─ sun.js                日出日落方位角、月相（NOAA）
│  ├─ geo.js                定位、方位、电池
│  ├─ tracker.js            GPS 记录器（Worker 客户端）
│  └─ exporter.js           GPX / 分享 / 剪贴板
├─ workers/trail.worker.js  距离、爬升、难度、剖面、路径简化
├─ components/
│  ├─ mapview.js            自绘 Canvas 地图（无外部依赖，离线可用）
│  └─ shell.js              外壳：导航与数据来源标识
└─ pages/
   └─ home.js  chase.js  trail.js  weather.js  settings.js

site/                       官网（纯静态，独立于应用构建）
├─ index.html               落地页
├─ styles.css  app.js       手写样式与交互，零依赖
├─ assets/                  界面截图与图标
├─ app/                     网页版应用（由 dist/ 复制而来）
└─ download/                Windows 安装包副本（已 gitignore）
```

规模：`src/` 下 64 个 JS 文件约 1.43 万行，CSS 约 3,500 行。运行时依赖只有 3 个（Capacitor 本地通知 / Capgo Updater / electron-updater）；构建与测试工具链 5 个（Vite / Electron / electron-builder / Capacitor CLI / Playwright）。

### 官网的发布方式

官网 `site/` 是纯静态目录；**网页版应用由 GitHub Actions 在发布时现构建**：

- `.github/workflows/pages.yml` 在 `main` 上改动 `site/`、`src/`、`index.html` 或 `vite.config.js` 时触发：`npm ci && npm run build`，把 `dist/` 覆盖进 `site/app`，再整体发布到 GitHub Pages。
- 所以线上网页版始终跟 `main` 一致，不需要手动同步；仓库里提交的 `site/app` 只是本地预览用的快照。

本地预览最新网页版：

```bash
npm run build
rm -rf site/app && cp -r dist site/app     # 想在本地看最新网页版时手动同步一次
python -m http.server -d site              # 或 npx serve site
```

直接双击 `site/index.html` 也能看——落地页没有用 ES module，`file://` 下正常。Windows 安装包仍走 Release（`release.yml`），不放进 Pages。

---

## 七、数据与存储

**默认**全部数据在本机，没有账号，没有同步。只有主动启用可选的云同步后，才会创建匿名恢复码，把轨迹上传到你自己部署的 Worker；本地始终是主库，服务端可见轨迹内容，启用前请确认这一点。

IndexedDB `mossy-dawn`（v2）：

| store | 用途 |
| --- | --- |
| `trails` | 轨迹点、统计、剖面 |
| `feedback` | 追光反馈样本（校准用） |
| `cache` | 天气缓存，带 TTL |
| ~~`roadbooks` / `gear` / `contacts` / `pressure`~~ | 下架模块遗留，v2.4.2 起数据库升级到 v3 时已删除 |

偏好存在 `localStorage['mossy.prefs']`，API 配置存在 `localStorage['mossy.config']`；可选云同步的账号凭证存在 `localStorage['mossy.account']`（只在本机，不上传）。`localStorage['mossy.diagnostics']` 保存最近 300 条本机诊断事件（类型、成功 / 失败、耗时、错误摘要），不上传，可在设置页查看或清空。

「设置 → 导出全部数据」可以把轨迹、反馈样本和偏好导成 JSON。

### 反馈样本：导出与汇总（basis: user）

App 里的反馈只在本机，样本很少。为了能让真实样本汇总成规模，加了一条**离线、无账号**的通道：

1. 用户在「设置 → 导出反馈样本（匿名）」导出 JSON——只含山峰 id、模式、日期、预测概率、结果、时间戳，**不含轨迹坐标、设备或账号**；
2. 把 JSON 放进 `data/inbox/feedback/`，运行 `npm run ledger:feedback` → 校验、按 `sampleKey` 去重、合并进 `data/feedback/merged.json`；
3. `npm run ledger:report` / `ledger:scorecard` 会把「用户打卡」单列成 **basis: user**，与 ERA5 再分析的 **basis: reanalysis** 分开统计，绝不合并成一个数字。

匿名化的字段白名单写死在 `src/services/feedback.js` 的 `toAnonymousSample()` 里，多余字段一律丢弃；同一个文件导入两次也不会重复计数。

### 预测台账（仓库里的 `data/`）

App 里的反馈校准只对**你自己**有效，样本永远很少。所以另有一条不进 App 数据目录的对账线：

- `data/forecast/<日期>.json`：每晚把 12 座山 × 3 种模式 × 7 天的概率写成一份文件，附**输入快照**
  （云量分层、LCL、云底/云顶、925/850 hPa 温湿、风、降水）。写完不再修改。
- `data/verified/<日期>.json`：用 **ERA5 再分析**回判那天条件是否成立。同样只增不改。
- `data/ledger.json` / `data/ledger.md`：校准曲线、Brier、按提前量和按山的拆分，外加一份「模型体检」。

关键约定：真值只取再分析，**不用预报的 `past_days`**（那是同一套模式自己验自己）；
判的是「气象条件成立」，不是「有人看到」；用户打卡单列 `basis: user`，与再分析分开统计（见上一节）。

跑了才知道的事：`data/ledger.md` 的「模型体检」当场就暴露了一个结构性偏差——梧桐山的
天气格点海拔 798 m，而山顶只有 943 m，扣掉最小云厚 160 m 后余量是 **-15 m**，
"云顶低于山顶"这条判据在任何天气下都不可能满足。详见该文件的体检表。

CI 在 `.github/workflows/ledger.yml`：21:30 记预测，08:30 对账，自动提交。

---

## 八、已知局限

写在这里而不是藏起来：

- **高空数据来自数值模式同化场，不是本地探空实测**。925 / 850 hPa 的温湿给出的是网格平均，山区实际层结会与它偏差几度；逆温的"有 / 无"判得住，"精确到哪一米"判不住。
- **Open-Meteo 是境外服务**，个别网络环境下连不上。这时应用会显示取数失败并给重试按钮，不会退化成假数据。
- **气象预警只有接了和风 Key 才有**。Open-Meteo 不提供中国气象局的预警，没有 Key 时预警区就是空的——空着比编一条假的强。
- **空气质量是模式场，不是监测站实测**。Open-Meteo 的浓度来自 CAMS 全球模式（0.4° 网格），把整个珠三角平均到一个格子里；国内手机上的 AQI 来自环境监测总站的点位实测。两者差一倍是常态，尤其 SO₂ / NO₂ 在沿海城市会被模式高估。界面上标了"模式估算"，填和风 Key 可换成官方值。
- **气压显示的是海平面气压**。手机气压计读的是本站气压，两者差值等于海拔带来的压差（约 12 hPa / 100 m）。深圳市区相差 6～8 hPa 是对的，不是数据错。界面上两个值都给，并标出格点海拔。
- **山谷地形未建模**。云底以"谷底海拔与天气格点海拔取低"为参考面起算（v2.4.1 修正了旧版误用格点海拔、导致梧桐山云海永不成立的 bug），但仍未考虑山体具体起伏，"山顶以下 130 米"这类数字仍有几百米量级的误差。
- **月度基准率是经验值**，不是本地气候统计年鉴。必须靠用户反馈校准。
- **决策层只认 10 类标签**（日出/日落/云海/星空/海景/溪谷/城市/夜爬/越野跑/重装）。山峰数据集里没有停车场、门票、水源字段，所以不会假装能按这些条件筛选——问到了会直说"暂未收录"。
- **出行方案不含实时交通**：距离与耗时是从坐标估算的参考值，公交 / 地铁只给站点与换乘方式，不提供班次、票价与实时路况；出行前请以导航与官方信息为准。
- **叙事层是模板**，不是生成式。想更好看需要接大模型，但那样会引入"编造细节"的风险，暂不做。
- **Windows 安装包默认没有代码签名**，首次运行会被 SmartScreen 提示"未知发布者"。配好 `WINDOWS_CSC_LINK` / `WINDOWS_CSC_KEY_PASSWORD` 后发布工作流会自动签名；证书与发布检查见 [`docs/发布与签名.md`](docs/发布与签名.md)。
- **模型已有再分析回测，但仍有未关闭的硬伤**：ERA5 对账显示总账 Brier 约 0.13、云海排序能力 AUC 0.766（v2.4.1+ 口径）。校准参数已按版本分桶重估，并新增 3 / 6 / 12 个月分桶校准（`data/calibration.json` 的 `buckets`，月数 < 3 仍拒绝写盘、台账带 `monthsGuard`），但**当前只覆盖约 2 个自然月**。**逆温维度无法用再分析验证**（ERA5 归档不提供 850/925 hPa 温度，实测全 null，记 `unvalidated: ["inv"]`）；已加一层**数值模式归档交叉核验**（ECMWF IFS 0.25°，写 `invTruth`，`available` 为 0 表示尚未拉到），但这是同化场、不是实测探空，只能作旁证、不进主判定链。`v2.6.11` 起星空夜间窗口改为连续窗口（`RULE_VERSION 3`），旧星空样本被排除，**星空校准参数当前标记 `stale`、沿用上一版**，待重新对账后重估。详见 [docs/AI模型与回测.md](docs/AI模型与回测.md)。
- **用户打卡靠手动收件箱汇总**，没有自动上报。愿意贡献的用户导出 JSON、再手动 `npm run ledger:feedback` 合并；样本量取决于有多少人愿意发来，这一点没有捷径。
- **云同步不是端到端加密**：启用后轨迹坐标与名称以应用层明文存入你的 Worker 的 D1，服务端可见；恢复码是唯一凭证，丢了找不回。设置页提供恢复码轮换和注销云端数据，详见 [`docs/发布与签名.md`](docs/发布与签名.md)。
- **光污染是粗估**：天文卡片里的 Bortle 等级按「到最近大城市中心的直线距离」估算，未考虑山体遮挡与局部灯源，仅作参考、非实测。
- **海况不含潮位**：Open-Meteo Marine 免费接口不提供潮位曲线，只给浪高 / 浪向 / 周期 / 海表温度；涉水、出海请以官方潮汐表为准。海岸山坐标常落在陆地格点，程序会向近岸海域采样并标注距离。
- **多模式对比是"看分歧"不是"取平均"**：三家模式各算一遍只用于判断不确定性大小，最终显示的主概率仍来自单一主源，不做集合平均（集合平均需要更多标定，暂不做）。

---

## 九、更新日志

### v2.7.0（开发中，未发版）

- **多源降级链**：主数据源（和风 / Open-Meteo best_match）失败时，自动依次切换到 CMA GRAPES、GFS 备用模式，仍失败才用过期缓存并标注「离线」——不再"一家挂了就全白"。（`src/services/weather.js`）
- **多模式集合对比**：追光页「七天窗口」新增「多模式对比」，把 ECMWF / GFS / 中国气象局 GRAPES 各用同一套物理判据算一遍，逐日显示三家概率与分歧（小 / 中 / 大）。分歧本身就是最诚实的不确定性。（`src/services/ensemble.js`）
- **加入日历（.ics 导出）**：出行方案新增「加入日历」，一键生成含出发 / 登山口 / 到顶时间与 30 分钟提醒的日历事件，跨 PWA / Windows / Android / iOS 由系统可靠提醒——补齐 Web 通知"关了就不响"的短板。（`src/services/calendar.js`）
- **上山当天安全闭环**：`上山中`页新增「已过下撤时间」红色横幅 + 一次性系统通知；并支持「沿线偏航提醒」——在上山起点与上次轨迹起点接近（同一条路）时，实时显示偏离上次轨迹的距离。（`src/pages/hike.js`、`src/services/route.js`）
- **天文深度（星空模式）**：追光页星空模式新增「银河与流星」卡片——银河核心最高高度与时刻（恒星时实时计算）、活跃流星雨（IMO 固定峰值 + 辐射点高度）、月光干扰、光污染粗估（按距最近城市中心距离）。（`src/services/astronomy.js`）
- **海岸山海况**：海岸山（海景标签）新增「海况」卡片——浪高 / 浪向 / 周期 / 海表温度 / 近 7 日最大浪（Open-Meteo Marine，自动向近岸海域采样）。**免费接口不含潮位，不编造潮汐曲线。**（`src/services/marine.js`）
- **离线等高线地形图层**：轨迹页底图新增「等高线」（OpenTopoMap），与高德 / 卫星 / OSM 同样走 Service Worker 离线瓦片缓存，山野辨向更实用。（`src/components/mapview.js`、`scripts/generate-sw.mjs`、`index.html` CSP）
- **可访问性与多源标识**：来源 / 实况时次 / 离线标识在首页与天气页统一呈现（延续 v2.6.13 的对比度、模态焦点陷阱修复）。
- **打卡实拍飞轮**：追光页反馈卡新增「打卡带照片」——把「看到了 / 白跑」升级成带一句话与照片的打卡；照片压缩后只存本机，同时写一条 feedback 样本喂本地校准。设置页新增「导出打卡样本（匿名）」，只导出 `hasPhoto(0/1)` 计数与概率结果，**不含照片、坐标与一句话原文**。（`src/services/checkin.js`、`src/services/photoInput.js`、`src/pages/chase.js`、`src/pages/settings.js`）
- **半公开实况打卡（原型）**：打卡弹层新增「公开这次实况（匿名）」勾选（默认关闭，仅自建后台可用）。公开的只有「山 × 光类型 × 看到/白跑 × 日期 × 粗时段 × hasPhoto(0/1)」，对外只给 **k-匿名聚合计数**（样本 < 3 一律 withheld），默认 **72 小时过期**、可凭本地令牌撤回；照片/坐标/原文永不公开。追光页新增「近 72 小时实况」聚合卡。（`src/services/sightings.js`、`worker/src/api/sightings.js`、`worker/migrations/0004_sightings.sql`、[隐私方案](docs/半公开实况打卡-隐私方案.md)）
- **记分牌对外背书**：`data/ledger.json` 新增 Brier / 命中率的 95% 置信区间（bootstrap 固定种子 + Wilson）、覆盖月份、逆温验证状态；README 记分牌自动展示区间，避免把点估计当成铁数。（`scripts/forecast/stats.mjs`、`scripts/forecast/report.mjs`、`scripts/forecast/scorecard.mjs`）
- **逆温交叉核验脚手架**：ERA5 归档给不出 850 / 925 hPa 温度，改用 ECMWF IFS 0.25° 历史预报归档按观测窗算逆温旁证，写入 `verified` 的 `invTruth` 并汇总为 `inversionCrossCheck`——**明确标注数值模式同化场、非实测探空，不进 ERA5 主判定链**。（`scripts/forecast/inversion.mjs`、`scripts/forecast/verify.mjs`）
- **分桶校准**：`calibrate.mjs` 新增按最近 3 / 6 / 12 个月分桶的 platt / 分位数 / Brier（`data/calibration.json` 的 `buckets`），月数或样本不足的桶标 `insufficient` 并沿用上一版参数，用来观察「样本越厚、参数是否越稳」。（`scripts/forecast/calibrate.mjs`）
- **测试**：新增 checkin / forecast-stats / forecast-scorecard / forecast-calibrate / forecast-inversion 五组 + 半公开实况的 sightings 客户端 / 服务端两组单测（共 32 项），叠加此前的 astronomy / calendar / route / ensemble / marine，`node --test` 总数 243 → 275 全过。

### v2.6.13（云同步、运行诊断与工程化）

- **自建 Worker 增加匿名账号与轨迹云同步**：恢复码可轮换、账号可注销并删除云端轨迹；本地仍是主库，同步需在设置页主动启用
- **设置页新增本机运行诊断**：最近 24h 天气取数成功率、缓存命中、启动耗时、更新失败与错误摘要，只存本机、不上传，可复制摘要或清空
- **发布链路统一**：版本只取自 `package.json`，发布工作流自动解析 tag / 发布说明；新增版本一致性检查、Worker lockfile 与手动部署工作流
- **质量护栏**：8 条 Playwright 冒烟 / 可访问性测试、Dependabot / CodeQL、CI 升级 Node 22；Electron 升级到 45
- **签名与分发**：Windows / Android 条件化签名配置、Android 正式包工作流与发布检查清单，见 [`docs/发布与签名.md`](docs/发布与签名.md)
- **隐私说明**：新增 [`PRIVACY.md`](PRIVACY.md)，写清默认本机、云同步明文边界、诊断与删除路径

### v2.6.12（把窗口补成一次完整出行）

- **新增山峰 tab**：12 座山按当天概率排序；云海 / 日出 / 星空切换；支持搜山名、标签；榜单 / 地图双视图，地图标记按概率着色
- **新增单山详情**：概率与「明天的依据」、海拔 / 爬升 / 路线 / 参考用时 / 难度、登山口 / 自驾 / 停车 / 门票 / 水源 / 厕所、你去过几次
- **新增上山中**：沉浸式全屏，距日落倒计时、必须下撤时间、GPS 精度与点数、报平安、结束并保存回到轨迹页
- **新增离线包**：按山下载瓦片与预报快照，写进 Service Worker 的 `mossy-tiles` 缓存；支持更新 / 删除与容量估算
- **修复 CSP 与轨迹会话**：放行瓦片域名，轨迹改为全局会话，详情页底栏高亮归属「山峰」tab

### v2.6.11（修复与可信度）

- **修复夜间窗口跨午夜切分**：夜间窗口改为**连续**的 `D 20:00 → D+1 06:00`。此前在单个日历日里各取 00–06 与 20–24，拼出两个不相邻的半晚——对清晨事件把"当天日出之后的晚上"当成前夜（引入未来信息），对星空又混入前一夜的凌晨。模型输入（`starNight*`）与 ERA5 对账窗口同源，`RULE_VERSION` 升到 3。
- **星空校准参数不再静默断供**：口径升级后旧 `stars` 对账样本被整批排除，校准脚本现在沿用上一版参数并显式标记 `stale`，等重新对账后再重估——既不假装是新拟合，也不让线上突然退化。
- **修复离线地图随更新归零**：Service Worker 的离线瓦片缓存改为固定缓存名 + 容量裁剪，不再绑定构建版本号，每次更新不再清空已浏览区域。
- **和风 Key 不再落入缓存**：和风响应不再写入 Cache Storage（Key 在 URL query 里），只缓存无 Key 的 Open-Meteo。
- **本地反馈校准空间对齐**：本地 `offset` 改在**校准后**概率上施加，与反馈样本里记录的 `predicted` 同一空间，避免校准前/后两种偏差互相污染。
- **Web 端补 CSP**：GitHub Pages 上的 PWA 与 Electron 同口径的 `Content-Security-Policy`。
- **措辞与死代码**：`judge` 失败时给出实测说明（如「总云量 45%（需 < 30%）」）而非判据键名；删除已废弃的绝对阈值分级 `gradeOf`。
- **测试**：新增夜间窗口、Service Worker、三模式 `assessDay`、校准空间等单元测试，测试总数 89 → 104。

### v2.6.10（四端通用 · 本地优先）

- **追光提醒**：设置页可开启，明早有好窗口时提前一晚提醒。Android / iOS 原生端已接入 `@capacitor/local-notifications`，**App 关闭也能按时提醒**（需在原生工程执行 `npx cap sync` 打包）；浏览器 / 桌面端退化为 Web 通知，仅在应用打开或后台存活时生效
- **分钟级降水**：天气页新增「未来 2 小时降水」，取 Open-Meteo 的 15 分钟一档；地区不支持时按逐小时近似
- **数据导入 / 恢复**：与「导出全部数据」配套的「导入 / 恢复备份」，换机、误删可找回（账号云同步需后端，v2.6.13 起已落地）
- **自定义山峰 + 就近推荐**：可添加自己的山头，并按当前位置推荐最近的山
- **昨日打卡 + 成就 + 照片墙**：次日主动询问「去看了吗」并写入反馈；成就由真实轨迹 / 反馈推导；照片只存本机
- **离线地图**：浏览过的瓦片由 Service Worker 缓存，无信号时可显示已缓存区域；轨迹页可「缓存当前视野」
- **上山计划分享卡**：追光页可生成一张「哪座山 / 几点出发 / 多大几率」的分享图
- **登山口信息**：出行页展示停车 / 门票 / 水源 / 厕所（人工整理，未收录的明确写「暂无」）

> 说明：原生端的追光提醒已落地（Capacitor 本地通知）；账号云同步已在 v2.6.13 落地（可选，需自建 Worker）；服务端 Web Push、雷达瓦片、系统桌面小组件仍依赖服务端 / 原生能力，未落地，已在对应位置标注为后续项。

### v2.6.9

- **启动闪屏「破晓山谷」**：`index.html` 内联关键 CSS 绘制山谷 / 日出加载动画，首帧即渲染、无样式闪烁，并遵循系统「减少动态效果」设置
- **Android 2.6.9**：CI 构建侧载 APK 时移除 `@capgo/capacitor-updater` 原生插件（其依赖 `androidx.work` 要求 compileSdk 35，本项目为 34），不影响 debug 侧载包

### v2.6.3

- **桌面应用内更新**：内置 `electron-updater`，从 GitHub Releases 检查并后台下载、重启安装（NSIS 安装版；便携版需手动更新）
- **手机端**：应用内检查更新 + 一键下载；可选 Capgo 静默热更新网页层（Android / iOS）
- **追光分级改为「按模式可行区间」**：云海 / 星空的高位也能显示「值得去」，概率数值本身不变
- **台账新增先验重估机制**：`npm run ledger:prior`（样本达标才生效），先验由 `src/data/priors.js` 单一数据源提供
- 新增 版本比较 / 更新 / 先验 相关单元测试（测试总数 73）

### v2.5.0

- **Android APK 构建上线**：新增 `.github/workflows/android-apk.yml`，在 CI 用 Capacitor 构建可侧载的 debug APK 并发布到 Release（`v2.5.0-android`）；官网手机端新增 APK 下载入口
- **官网文案修正**：逆温说明改为「925 / 850 hPa 模式层结」口径（此前误写为「估算 / 拿不到 850 hPa」）；补 `canonical` / `og:url`；版本号升到 2.5.0
- **清理下架模块死代码**：删除 `src/pages/experimental/`、`src/services/experimental/`、`src/data/experimental/`（11 个文件、约 2,000 行）与 `core/store.js` 里对应的路书 / 装备 / 联系人 / 气压仓库；IndexedDB 升到 v3，升级时删除这些遗留 object store
- **回测记分牌**：README 顶部新增「回测记分牌」自动区块（`scripts/forecast/scorecard.mjs`），从 `data/ledger.json` 渲染 Brier / 命中率 / 按提前量拆分；无对账数据时只写「样本积累中」，台账 CI 对账后自动刷新
- **单元测试与 CI**：新增 `test/`（atmos / chase / forecast / feedback 共 4 组 `node:test`），新增 `.github/workflows/ci.yml` 在 push / PR 跑 `npm test`
- **反馈样本匿名导出**：设置页新增「导出反馈样本（匿名）」；新增 `src/services/feedback.js`（白名单匿名化 / 校验 / 汇总 / 幂等合并）与 `scripts/forecast/ingest-feedback.mjs`（把导出文件并入 `data/feedback/merged.json`，`npm run ledger:feedback`）；用户打卡以 `basis: user` 在台账与记分牌中单列，与 ERA5 再分析分开
- **官网**：`site/` 通过 GitHub Pages 发布（`.github/workflows/pages.yml`），仓库补齐 LICENSE、description、topics 与界面截图

### v2.4.1

- **修复云海判据的参考面错误（结构性 bug）**：`cloudGeometry` 原先用**天气格点海拔**起算云底。梧桐山的格点被网格抬到 798 m、山顶仅 943 m，扣掉最薄云层 160 m 后余量恒为 **-15 m**，"云顶低于山顶"这条判据在任何天气下都不可能成立——整座山永远判不出云海。改为以 **min(格点海拔, 谷底海拔)** 为参考面（云海是谷地抬升形成的，云底应从谷底起算）。梧桐山干燥余量由 -15 m 转正为 **+723 m**，体检"结构性不可能"由 **7/84 降到 0/84**，其云海条目 `margin ≥ 0` 由 0/7 升到 5/7
- **新增陪伴层**（`src/services/companion.js`）：首页每天给出**一句能追溯到真实数据**的话（真实预报窗口 / 真实轨迹间隔 / 未来降水），没数据就直说；保存轨迹后生成「山记得你」——第 N 次上同一座山、比第一次快多少、多爬多少米，全部来自本地真实历史，不编造
- **和风天气升为天气页主显示源**：填了 Key 后，实况用国内站点观测（与手机自带天气同源）、预报用中国区域预报；追光所需的高空层结仍取中国气象局的 GRAPES 模式（`cma_grapes_global`）。Open-Meteo 保留为默认源与回退
- **预测台账与 CI 上线**：`data/forecast/` 每日预测快照（含输入快照）、`data/verified/` 用 ERA5 再分析对账、`data/ledger.md` 汇总校准曲线与模型体检；`.github/workflows/ledger.yml` 每天 21:30 记预测、08:30 对账并自动提交
- **新增 `valleyElevation` 字段**：12 座山补上登山口 / 谷底海拔，供云底参考面与台账体检使用

### v2.4.0

- **接上和风新版空气质量接口**：`/v7/air/now` 与 `/v7/warning/now` 已被官方下线（返回 `403 Deprecated`），改用 `/airquality/v1/current/{lat}/{lon}` 与 `/weatheralert/v1/current/{lat}/{lon}`。此前填了 Key 也拿不到官方 AQI，界面一直停在 CAMS 模式估算值
- **空气质量换成国控站实测**：填了和风后，AQI、六项浓度、首要污染物全部来自生态环境部国控站发布值，卡片底部标注「国控站实测 · 未经二次计算」，不再写「模式估算」
- **六项污染物补齐**：PM2.5 / PM10 / O₃ / NO₂ / SO₂ / CO 全部显示，各自带分指数进度条，不再只有两项
- **预警换用新版接口**：`weatheralert/v1` 的 minor–extreme 等级映射到原有配色与排序
- **设置页「测试连接」变成两步验证**：先取深圳实况，再单独验一次空气质量接口——实况能通、AQI 接口被下线的情况现在会明确提示
- **403 空响应单独识别**：专属 Host 子域写错时和风返回 403 空 body（老域名返回的是 JSON `Invalid Host`），现在两种都能识别成「Host 填错了」，不再误报成 Key 失效
- 本地 `.env` 可只预置 Host（非机密），Key 仍由使用者在设置页填

### v2.3.1

- **修好和风天气接不上的问题**：2024 年后注册的账号必须用专属 API Host（`xxx.re.qweatherapi.com`），旧域名一律 403。现在 Key 与 Host 缺一不可，只填 Key 会被判成「未配置」而不是静默失败
- **报错说人话**：Host 填错时不再只显示「接口返回 403」，而是直接告诉你去控制台哪个位置复制
- **Host 自动规范化**：控制台复制出来的裸域名（没有 `https://`）可以直接粘贴
- **GeoAPI 落点自适应**：专属 Host 走 `/geo/v2/city/lookup`，老账号走 `geoapi.qweather.com`
- 设置页区分「没填 Key」和「填了 Key 还缺 Host」两种状态
- **发布版不内置 Key**：安装包与网页版都会公开下载，Key 打进产物等于公开。改为装好后在设置页粘贴一次，只存本机

### v2.3.0

- **"现在"改用 15 分钟实况**（`current` 参数），不再拿最近整点的预报值冒充。之前 09:40 显示的是 09:00 的预报，温度差 1℃、湿度差 7%，和手机自带天气一比处处对不上
- **新增 24 小时温度曲线**：逐点绘制的 SVG 折线 + 数据点 + 温度标注，替代原来只有数字没有走势的表格感
- **逐小时补上降水概率与风力**两行，信息密度向原生天气 App 看齐
- **空气质量重做**：不再用欧洲 EAQI（原来那个 `EAQI 76` 徽标还错放在"7 日预报"标题旁边），改为按 HJ 633-2012 由六项浓度自算中国 AQI，独立成卡片
- 新增 `src/services/aqi.js`：分段线性插值算 IAQI，取最大值定 AQI 与首要污染物
- **修正逐日 UV 恒为 0**：原先把日出窗口的平均 UV 当成当日 UV，那时太阳还没出来；改用 `uv_index_max`
- **修正逐日降水概率**：原先用日出窗口平均，改用全天最大值
- **气压加 3 小时变压**（上升 / 下降 / 平稳），并同时给出海平面与本站气压，标注格点海拔
- 数据说明区列明实况时次、气压口径、AQI 标准，让每个数字都可追溯

### v2.2.0

- **数据源换成 Open-Meteo**：免费、无需注册、无需 Key。装完打开就是真实预报，不再需要先填 Key 才有数据
- **逆温从估算变实算**：接入 925 hPa / 850 hPa 的温度与位势高度，用实际温度直减率判定逆温，不再用昼夜温差代理
- **云底用真实露点算**：不再由相对湿度反解露点，LCL 直接吃 API 的 `dew_point_2m`
- **低云判据改为分层数据**：`cloud_cover_low` > 25% 才算成片，散云不再被当成云海
- **删除演示数据模块**（`src/services/demo.js`）与全部回退逻辑：取数失败显示错误与重试按钮，不编造天气
- 和风天气降级为可选增强，只补气象预警与国内口径 AQI；界面上欧洲 EAQI 明确标注口径不同
- 生活指数改由实时温湿风云推导，不再取外部指数接口
- 置信度算法调整：缺高空层结时自动降档

### v2.1.0

- 追光从 100 分制线性权重改为概率模型：LCL 云层高度判据、露点差、逆温估算、月度基准率、log-odds 合成
- 新增本地反馈校准（IndexedDB `feedback`，收缩估计）
- 新增决策层自然语言入口（首页「问一句」）
- 新增叙事层与 Canvas 光之卡片（可保存 / 系统分享）
- 新增"没看到"的补偿提示：直接给下一个窗口，而不是道歉
- 首页重做为"今天值不值得上山"，只保留一个核心数字
- 移除 SOS / 队友 / 气压 / 装备 / 路书 / AI 聊天页，归档到 `experimental/`（该目录已于 v2.4.2 彻底删除）
- 气象预警并入天气页横幅
- 修复和风 7 日预报 `pop` 字段恒为 0 的 bug
- 演示数据在顶栏与设置页明确标注
- 配置里移除未使用的 amap / sos / sync / llm 项

### v2.0.0

- 从 16,500 行单文件拆分为 Vite + ES modules 工程
- 重做视觉语言（苔藓绿 × 破晓琥珀），支持暗色主题
- 自绘 Canvas 地图，移除高德依赖，地图离线可用
- Electron + Capacitor 四端打包

---

## 许可

MIT（见 [LICENSE](LICENSE)）。山峰坐标与路线数据仅供参考，出行前请以官方信息为准。

数据处理的实现说明见 [PRIVACY.md](PRIVACY.md)。

无痕山林：只带走照片，只留下脚印。
