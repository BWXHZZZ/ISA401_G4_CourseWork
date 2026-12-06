# STRIDE · 跑步手表交互原型 V4

在原有 V1–V3 演示的基础上改造：跑前个人偏好、天气表盘、语音 + 震动提醒、手机地图选区自动规划路线、跑后心率阶段报告、接入火山方舟的 AI 语音助手，手表内文案全部改为英文。

![手表首页](docs/screenshots/watch-home.png)

## 快速开始

推荐用内置的本地服务（静态页面 + AI 代理，两者都要）：

```bash
# 在本 README 所在目录（stride-demo）执行
node server.cjs
# 打开 http://127.0.0.1:8765
```

只用静态页面也可以（AI 助手会自动降级为本地教练规则）：

```bash
python -m http.server 8765 --bind 127.0.0.1 --directory dist
```

浏览器打开 `dist/index.html` 同样可用（个别浏览器会限制 `file://` 下的语音与存储）。

## 8 项要求的实现位置

| # | 要求 | 实现 | 在哪里看 |
|---|---|---|---|
| 1 | 跑前个人偏好 | 手表 **Prefs** 页：提醒时机（Auto / Key moments / Manual）、提醒方式（Visual / Voice / Haptic）、是否采用上次计划（Use last plan）、教练语言（EN / ZH）；保存在 `localStorage` 的 `stride-prefs-v4`。首次访问会写入一条示例计划并标注 **Sample plan**，保存真实计划后自动替换 | 手表第 3 页；跑前首页会显示当前采用的上次计划 |
| 2 | 保留天气、空气质量 | 天气成为表盘背景：Sunny / Cloudy / Light rain 三套天空、太阳、云、雨丝与山脊；玻璃卡显示温度、天气、风力、湿度、AQI 等级。跑中保留天气条，跑后总结显示当次天气与 AQI | 首页表盘；跑中数据页顶部；控制台「天气与空气质量」可实时切换 |
| 3 | 语音自动提醒 | 起跑、每公里分段、半程、心率持续偏高、暂停 / 继续、目标达成、结束复盘都会产生 cue；按偏好选择是否朗读（`speechSynthesis`，en-US） | 跑中 **Cues** 页；Prefs 页「Preview a cue」；控制台「语音 / 震动提醒」直达演示 |
| 4 | 手机地图选区自动规划路线 | 右侧模拟手机地图拖拽框选区域，松手后由 `core.planRoute` 在选区内生成环线，计算距离、面积、预计用时；手表自动跳到 **ROUTE** 页并把目标改成该距离。另有公园 / 河边 / 街区三个预设 | 拖动手机地图；手表 ROUTE 页；`docs/screenshots/phone-map-route.png` |
| 5 | 跑后心率图可视化 | 共享时间轴的分区背景（Z1–Z5）+ 心率曲线 + 平均线；四阶段（Warm up / Cruise / Push / Finish）时间范围、阶段均值、最大值；各区间时间占比 | 跑后 **Heart rate** 页；控制台「跑后心率报告」一键直达 |
| 6 | 语音助手接入 AI | 语音提问（Web Speech）→ 本地代理 `/api/ai/chat` → 火山方舟 Ark → 回答并语音播报；文字输入兜底。AI 不可用时自动走本地教练规则，并在页头标注「AI 降级 · 本地教练」 | 跑后 **Running partner** 页；控制台「AI 与语音」可选择模型、刷新模型、测试连接 |
| 7 | 提醒方式加入震动 | `navigator.vibrate` 的不同节奏（提示 / 警告 / 达成）；设备不支持时用手表抖动动画模拟；Cues 页显示每条提醒实际用了哪些通道 | Prefs 页「Haptic buzz」；跑中 Cues 页图标（👁 / 🔊 / 📳） |
| 8 | 表内文字改为英语 | 表内所有标题、按钮、状态、提示、toast、教练话术、AI 回答均为英文；页面外（手机、控制台、AI 设置）保留中文说明 | 全部手表页面；`check-ui-state.cjs` 会断言表内 HTML 不含中文 |

## 演示路径

1. 打开页面：天气表盘 + **Start run**，第三页调整偏好，首页可看到 **Sample plan · 5 km · Moderate**。
2. 在右侧手机地图按住拖出一个区域：手表自动规划环线、跳到 **ROUTE** 页并显示距离 / 预计用时 / 面积；点 **Set as goal** 或 **Clear**。
3. 点 **Start run** → 3 秒倒计时 → 跑中数据页（距离、配速、心率、目标进度、最近一条提醒）。
4. 控制台「心率持续偏高」→ 快进 1 分钟，等到教练卡片弹出 → **Take the suggestion**，观察目标与配速变化。
5. 左滑到 **Controls** 暂停 / 继续，或直接 **Finish**。
6. 跑后依次为 Summary → **Heart rate**（分区曲线、阶段均值、区间占比）→ Recovery → Next plan（感受 + 目标，保存）→ Running partner（语音或文字提问）。
7. 控制台「一键演示」：`跑后心率报告` / `语音 / 震动提醒` / `AI 语音助手` 可直接跳到对应页面，方便验收。

## 截图

| 偏好 | 路线 | 心率报告 |
|---|---|---|
| ![](docs/screenshots/watch-prefs.png) | ![](docs/screenshots/watch-route.png) | ![](docs/screenshots/watch-hr.png) |

| 手机选区 → 自动规划 | AI 助手 |
|---|---|
| ![](docs/screenshots/phone-map-route.png) | ![](docs/screenshots/watch-assistant.png) |

## AI 接入说明

链路：`dist/ai-client.js` → `POST /api/ai/chat`（`server.cjs`）→ `https://ark.cn-beijing.volces.com/api/v3/chat/completions`。

- 浏览器直连 Ark 会被 CORS 拦截，因此由本地 Node 代理转发，**API Key 只放在服务端**。
- 配置项（环境变量优先）：
  - `ARK_API_KEY`：优先读取环境变量，否则读取本机 `ark-config.local.json` 的 `apiKey` 字段。该文件已排除 Git 提交，不放入前端目录。
  - `ARK_MODEL`：优先环境变量，其次本机 `ark-config.local.json` 的 `model` 字段。目前配置使用已验证可用的推理接入点；无配置时回退为 `doubao-seed-2-1-lite-260915`。
  - `ARK_BASE_URL`、`PORT`（默认 8765）、`HOST`（默认 127.0.0.1）。
- 2026-11-19 修复后实测：本机配置的推理接入点可返回真实模型回复。客户端保留接入点 ID，避免被上游响应中的模型名称覆盖，保证连续提问。直接使用未开通的模型名称仍可能返回 `ModelNotOpen`。
- 未启动 `server.cjs`（例如用 `python -m http.server` 打开）时，助手同样走本地规则，不会报错中断。

代理使用 Node 自带的 HTTP/HTTPS 接口，兼容本机 Node 14，无需安装 fetch 或 AbortController 补丁。运行 `node check-ai-transport.cjs` 可验证请求、错误透传及超时处理。

若出现 `ModelNotOpen`，说明请求已到达方舟，但账号尚未开通所选模型；更换密钥并不会自动开通模型。开通后可在页面「AI 与语音」选择模型并点击「测试 AI 连接」。

## 文件

```
dist/index.html      页面结构：手表 + 模拟手机 + 演示控制台
dist/core.js         纯逻辑：目标、进度、配速、心率分区、阶段汇总、路线规划
dist/v4.js           手表交互：页面、偏好、cue（语音/震动）、模拟、AI 对话、手机地图
dist/v4.css          手表与页面样式（天气表盘、图表、手机、控制台）
dist/ai-client.js    AI 客户端（/api/ai/*，失败降级）
server.cjs           静态服务 + Ark 代理（/api/ai/health | models | chat）
check-v3.cjs         既有 core 回归测试
check-ui-state.cjs   V4 状态 / 渲染 / 英文文案 / 偏好 / 路线 / 心率 / AI 兜底测试
docs/screenshots/    验收截图
```

`dist/` 下 V1–V3 的旧脚本（`app.js`、`experience.js`、`watch-ui.js`、`v3.js` 等）保留作历史参考，V4 不再加载。

## 测试与验收

```bash
node --check dist/v4.js
node check-v3.cjs        # core 回归
node check-ui-state.cjs  # V4 状态与渲染断言
```

- `check-ui-state.cjs` 覆盖：路线边界 / 面积 / 用时、心率分区与阶段汇总、缺失数据、表内无中文、
  提醒时机与通道、语音与震动 cue、天气切换、手机选区同步路线、起跑 / 暂停 / 分段、心率建议、
  复盘总结、心率报告、计划保存与读取、AI 本地兜底、演示入口。
- 另用 headless Edge + CDP 做了真实浏览器验收（23 项）：起跑倒计时、暂停后计时停止、手机拖拽选区、
  手表跳到路线页并同步目标、天气切换、助手问答、偏好持久化，全部通过；上面的截图均来自该浏览器。

## 已知限制

- 心率、配速、天气、空气质量、地图与路线均为模拟数据，不读取真实传感器 / GPS，也不用于健康判断。
- 语音依赖 `speechSynthesis`，可用音色取决于系统；震动依赖 `navigator.vibrate`（桌面浏览器会用手表抖动动画代替）。
- 地图是 SVG 示意而非真实地图，路线由选区几何生成环线，不做真实道路寻路。
- Ark 账号需要先开通模型；模型未开通时自动降级，不会阻塞演示。
- 界面文案：表内英文，页面外的操作说明保持中文，便于课堂演示。

## 历史版本

- `README-V3.md`、`CHANGELOG-V3.x.md`：V3 及之后的小版本记录。
- V4 变更见 `CHANGELOG-V4.md`。
