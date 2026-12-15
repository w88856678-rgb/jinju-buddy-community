# 添加自己的环节与备稿

## 在控台试排，不改变现场

打开「开场前检查备稿」，选择 UTF-8 编码的 CSV 或 JSONL 文件，最大 2 MB。可先用[虚构表格](../examples/prepared/template.csv)练习，不需要预先启动语音服务或加载正式备稿。

检查在浏览器内完成。通过后可以按「上一条」「下一条」看上屏文字和原表行号，实际观众屏的字体可能略有差异。若有错误，页面最多列出前 50 处，不显示部分成功的内容。收起面板或点「清除预览」即可清空。这个操作不会发送或保存备稿，也不会切换现场环节。

正式使用时，按下文将 CSV 转成 JSONL，再配置服务。开场前可在独立彩排环境逐条匹配并确认发送。

在本地创建 `private/prepared.jsonl`，一行一个 JSON 对象。下面是一条虚构的彩排数据。

```json
{"id":"discussion-01","speaker":"嘉宾 A","segment":"小组讨论","segment_order":1,"order":1,"priority":1,"lines":["先把问题写在纸上"],"match_anchor":"先把问题写在纸上","source_context":"我的习惯是先把问题写在纸上，再听大家讨论。"}
```

同一环节的备稿共用 `segment_order`。每条使用独立的 `id`。`lines` 放一至两行可以直接展示的文案，`match_anchor` 须出现在 `source_context` 中。开场前先试一次断行，排不下或找不到原话时，程序会在启动时报出相应问题。

在 `.env` 设置 `BUDDY_PREPARED_FILE=./private/prepared.jsonl` 并重启。控台显示「本环节备稿」。工作人员先选择环节，听准后发送。匹配会利用同一位发言人的相邻片段。临时稿可以提示，任何一条都需要人工点选才上屏。自由发言、粘贴转写和手写可并用。

## 启动控台前批量检查

在项目根目录运行以下命令，不需要启动服务。也可以把路径换成一份或多份自己的备稿文件。

```sh
node scripts/check-prepared.mjs examples/prepared/annual.jsonl examples/prepared/panel.jsonl examples/prepared/volunteer.jsonl
```

检查工具只读取文件。它会一次报告多处错误，指出文件和行号，不回显发言内容。每份文件都通过时退出码为 0，存在错误时为 1，未指定文件时为 2。

请保存为 UTF-8。每条备稿需填写非空的字符串字段 `id`、`speaker`、`segment`、`match_anchor`、`source_context`，并用 `lines` 数组存储一至两行上屏文字。工具复用现场控台的原话与断行检查，还要求 `segment_order` 和 `order` 是正整数，同一环节编号对应同一名称、同一环节内的顺序不能重复。这些编号约定比直接启动控台更严格。

## 从表格导入

用电子表格打开[虚构示例](../examples/prepared/template.csv)，保留十个列名并另存为 UTF-8 CSV。每条备稿一行。环节序号、句序和优先级使用正整数，优先级留空时取 1。第一行须填写，第二行可留空。含英文逗号、双引号或换行的原话由表格软件按 CSV 规则转义。

在项目根目录创建本地 `private` 文件夹，安装依赖后先试用模板。

```sh
npm ci
node scripts/import-prepared.mjs examples/prepared/template.csv private/demo.jsonl
```

转换器会检查重复编号、环节、列数、原话匹配和上屏断行。多行单元格按记录的结束行定位。出错时不会写入备稿，已有目标文件不会被覆盖。确认无误后可将 `BUDDY_PREPARED_FILE` 指向新文件再重启控台。请把真实资料留在 `private` 下，勿用它们覆盖公开示例。

检查编号时会去掉首尾空格并统一全角与半角写法。请避免使用不可见控制字符。检查不会改写原文件。优先级可省略，填写时须为正整数。表格能完整解析时，各行的字段和断行错误会在同一次检查中列出。若引号或列数使表格无法分行，请先修正语法再检查。
