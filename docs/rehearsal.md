# 用一段发言彩排上屏

三套虚构备稿各有 3 个环节、6 条原话。任选一套就能试播，无需连接麦克风或模型。请在独立的本机环境中彩排，避免连接正在使用的现场屏幕。

| 场景 | 备稿文件 | 首个环节 | 主持人第一句 |
| --- | --- | --- | --- |
| 年会 | [annual.jsonl](../examples/prepared/annual.jsonl) | 年终开场 | 先听一个客户的故事。 |
| 圆桌 | [panel.jsonl](../examples/prepared/panel.jsonl) | 开场提问 | 哪一步最让新人犯难。 |
| 志愿活动 | [volunteer.jsonl](../examples/prepared/volunteer.jsonl) | 社区见面 | 先问邻居需要什么。 |

## 启动本机彩排

安装 Node.js 22.16 或更高版本，在仓库根目录运行 `npm ci`。如果已在运行正式服务，请在不同的项目副本里使用空闲端口，避免沿用正式配置。

在 macOS 或 Linux 中运行

```sh
BUDDY_DATA_DIR=private/rehearsal-data BUDDY_PREPARED_FILE=examples/prepared/annual.jsonl npm start
```

在 Windows PowerShell 中运行

```powershell
$env:BUDDY_DATA_DIR="private/rehearsal-data"
$env:BUDDY_PREPARED_FILE="examples/prepared/annual.jsonl"
npm start
```

## 试播年会开场

1. 分别打开[现场控台](http://127.0.0.1:4178/control)和[观众屏](http://127.0.0.1:4178/stage)。
2. 在「本环节备稿」选择「主持人 · 年终开场」。发言人填「主持人」，粘贴「先听一个客户的故事。」并点「提取候选」。
3. 备稿应显示「已匹配」。此时观众屏应保持原画面。核对原话后点击这条备稿的「发送」，观众屏应显示「先听一个客户的故事」。
4. 回到待场，按 Ctrl+C 结束彩排。切换活动时更换启动命令中的文件名，重启后选择表格中的对应环节。Windows 用户结束彩排后可关闭该 PowerShell 窗口，避免沿用彩排变量。

## 换成自己的备稿

把一份示例复制到 `private/prepared.jsonl`，按[备稿说明](prepared.md)修改环节、发言人和原话。现场使用前核对语义、授权与投影效果。逐字稿、名单和密钥请留在本机。

开场前运行[备稿检查](prepared.md#启动控台前批量检查)，根据提示修正对应行。检查通过后，再把启动命令中的示例路径改为自己的文件路径。

```sh
node scripts/check-prepared.mjs private/prepared.jsonl
```

## 验证彩排流程

`npm test` 会在本机临时目录中启动测试服务，逐条核验三套示例的 18 段原话。测试在匹配后检查画面版本保持不变，模拟工作人员确认后再核对观众端返回的文字。要单独运行这组测试，可执行 `node --test test/prepared-examples.test.js`。

## 分页核对已发送金句

已登录的控台可以读取 `GET /api/sent-quotes`。按版本号从新到旧返回最多 50 句。若 next 有值，在下次请求加 `?before=` 和该数值，直到 next 为空。返回内容只含版本号、发送时间和金句，排除候选、逐字稿和发言人字段。此记录表示控台已经发送，不能代替观众屏的实际回执。

在控台展开「上屏记录」，点击「选择已发送金句」。默认不勾选任何内容。勾选后可以修改下载副本，空白文字会自动排除。下载的纯文本只保留所选文字，最早发送的排在最前。关闭面板会清除当前选择，不改变数据库。请先在本机核对正文里的个人信息和分享权限。

整理期间若有新金句上屏，可直接点「载入新记录」。它会把新句补到顶部，保留已加载的旧记录、勾选状态和所有编辑。新增记录仍需自行勾选。列表底部的「加载更早记录」可以继续向前翻页。下载前请核对已加载和已选数量。

若补录中途读取失败，已经选好的内容仍可下载。重试会从原来的位置开始。若控台找不到上次的记录，请先下载已核对的副本，确认连接的是同一场活动后再重新打开列表。

### 浏览器彩排验收

安装本机 Playwright 和对应的 Chromium 后，运行 `node checks/control.mjs`。测试会在本机临时目录启动独立服务，检查预览取消、画幅切换、刷新、窄屏与导出副本。它只用虚构文字，不连接正在使用的控台。可通过 TEST_CHROMIUM 指定测试浏览器。

运行 `node checks/recap.mjs` 可单独验证跨页补录、读取中断后重试、编辑副本的顺序及清空后迟到的响应。测试会在临时目录创建独立的虚构活动。
