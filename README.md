# 金句 Buddy

把演讲、圆桌和辩论中的发言整理成一两行金句。工作人员点选发送，投影和 LED 大屏同步显示。

[看上屏演示 · 53 秒](https://w88856678-rgb.github.io/jinju-buddy-display/cases/s-summit/) · [看控台截图](docs/control.png) · [本地试用](#本地试用) · [用示例彩排](docs/rehearsal.md)

## 现场怎么用

1. **选句**　粘贴一段发言即可提取候选。接入语音识别和文本模型后，可以边听边提炼。
2. **上屏**　对照原话选一句，或直接手写。预览后点「发送到大屏」，控台会显示有几块屏已展示这句话。
3. **换场**　连续发句时，旧句向上滚出。单句最多显示 10 秒，随后回到待场。活动结束时可发送回顾页二维码。

回执按当前场景统计。观众页在后台收到新场景时，切回前台并完成绘制才回复。重连只核对最新画面，已超时的短句不会补播。回执表示浏览器完成绘制，无法核实投影设备是否亮屏。

第一次试播可以直接选用[年会、圆桌或志愿活动的备稿](docs/rehearsal.md)。粘贴原话、确认匹配、点选发送，全程无需模型密钥。

只想核对备稿文件时，在控台打开[开场前检查备稿](docs/prepared.md)，选择 CSV 或 JSONL。预览只在浏览器中显示，不会改变观众屏。

## 按活动设置

| 想调整什么 | 怎么设置 |
| --- | --- |
| 屏幕画幅 | 在控台「画幅设置」中选择 4∶1 条形屏或 16∶9 投影。先看监看区，再确认应用。取消或收起只会撤销预览。选「沿用样式表」恢复[原设置](public/base.css#L9)。 |
| 活动形象 | 在控台展开「观众屏形象」，上传自己的 PNG、WebP 或 JPEG（最大 4 MB），点「应用形象」。[形象生成参考](https://github.com/Tencent-Hunyuan/HunyuanImage-3.0) |
| 活动备稿 | 按嘉宾和环节导入自己的金句，发言匹配时提醒工作人员。[备稿格式](docs/prepared.md) |
| 语音和模型 | 用 `BUDDY_ADAPTER` 接入自己的语音识别、金句提炼或手写稿润色服务。密钥由服务端管理。[接入示例与模型推荐](docs/adapters.md) |

## 本地试用

安装 Node.js 22.16 或更高版本，然后运行

```sh
git clone https://github.com/w88856678-rgb/jinju-buddy-community.git
cd jinju-buddy-community
npm ci && npm start
```

在运行服务的电脑上打开两个窗口，就可以粘贴一句发言试播。逐字稿和候选保存在本机 SQLite。[现场控台](http://127.0.0.1:4178/control) · [观众屏](http://127.0.0.1:4178/stage)

两台电脑同网时，在 `.env` 设置 `HOST=0.0.0.0` 并重启，观众电脑打开 `http://控台局域网IP:4178/stage`。跨网直播需要双方都能访问的 HTTPS 服务。[网络与控台口令设置](.env.example)

## 现场案例

S 大会选用了 4:1 条形 LED 和定制 Buddy 形象。点图可看打招呼、待场、举花出金句、连续换句和收尾二维码。

[![S 大会观众屏演示，左侧是手持红花的 Buddy，右侧是两行金句。](https://w88856678-rgb.github.io/jinju-buddy-display/assets/stage-poster.png)](https://w88856678-rgb.github.io/jinju-buddy-display/cases/s-summit/)

社区版代码采用 MIT 许可。案例形象与影片由各自权利人保留权利。[许可证](LICENSE)
