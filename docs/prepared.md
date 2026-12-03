# 添加自己的环节与备稿

在本地创建 `private/prepared.jsonl`，一行一个 JSON 对象。下面是一条虚构的彩排数据。

```json
{"id":"discussion-01","speaker":"嘉宾 A","segment":"小组讨论","segment_order":1,"order":1,"priority":1,"lines":["先把问题写在纸上"],"match_anchor":"先把问题写在纸上","source_context":"我的习惯是先把问题写在纸上，再听大家讨论。"}
```

同一环节的备稿共用 `segment_order`。每条使用独立的 `id`。`lines` 放一至两行可以直接展示的文案，`match_anchor` 须出现在 `source_context` 中。开场前先试一次断行，排不下或找不到原话时，程序会在启动时报出相应问题。

在 `.env` 设置 `BUDDY_PREPARED_FILE=./private/prepared.jsonl` 并重启。控台显示「本环节备稿」。工作人员先选择环节，听准后发送。匹配会利用同一位发言人的相邻片段。临时稿可以提示，任何一条都需要人工点选才上屏。自由发言、粘贴转写和手写可并用。
