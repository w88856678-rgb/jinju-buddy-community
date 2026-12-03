# 给控台接上自己的语音和模型

一块屏也能用没有云账户的模式彩排。先粘贴一句完整发言，控台会给出放得下的原文摘录。现场收音或改写金句时，再接入自选服务。适配器运行在 Node.js 服务进程里，浏览器只和自己的控台服务通信。

## 接入约定

将模块放入 `private/adapter.mjs`，在项目根目录复制 `.env.example` 为 `.env`，设置 `BUDDY_ADAPTER=./private/adapter.mjs` 并重启。各项能力可以分别提供。鉴权和供应商连接由你的适配器在服务端处理。

| 模块导出 | 输入 | 返回 |
| --- | --- | --- |
| `openTranscription({sampleRate,onPartial,onFinal,onError})` | 单声道 16 kHz、16 位有符号小端 PCM。回调参数为 `{speaker,text}`，例如 `{speaker:"发言人 2", text:"我们改成每周回访。"}`。 | `{write(buffer), end()}`，方法可以返回 Promise。暂定稿触发 `onPartial`，确认的整段只触发一次 `onFinal`。暂停时应先交付尾句，再结束 `end()`。连接中断调用 `onError`。 |
| `extractQuote({text,speaker,signal})` | 一位发言人的完整定稿、发言人名称、5 秒取消信号。 | `{quote:"回访改为每周一次", evidence:"回访改为每周一次。"}`。证据须是定稿中的连续原文。确实没有独立观点时返回 `null`。 |
| `polishDraft({text,signal})` | 操作员停笔或粘贴后的手写原稿。 | 返回 `{lines:["第一行","第二行"]}` 或 `{clarify:true}`。控台保留原稿，只在操作员采用后更新输入框。 |

例如，先把下面的模块放进 `private/adapter.mjs` 就能试通模型返回格式。

```js
export async function extractQuote({ text }) {
  const evidence = text.match(/[^。！？]*[。！？]/u)?.[0]?.trim();
  if (!evidence) return null;
  return { quote: evidence, evidence };
}
```

切换到自己的模型时，要求模型一次返回短句和原话。建议从这条提示开始：「从这一位发言人的话中找一个可以独立理解的观点。允许去掉重复和口头铺垫，保留数字、否定、条件与立场。提供一句适合两行展示的短稿，以及支持它的连续原话。没有完整观点就返回空。」模型超时、证据未命中或排不下时，控台会尝试同段里的完整原句。每一张卡都由工作人员选择并发送。

## 模型怎么选

| 现场条件 | 可以先试 | 彩排里重点听什么 |
| --- | --- | --- |
| 嘉宾讲中文，需要边说边看到临时稿 | 腾讯云实时语音识别，或部署 Qwen3-ASR 的流式识别 | 第一批字出现的时间、定稿时间、人名、数字、发言人切换。部分方案需要单独接说话人区分。 |
| 想在自己的机器上提炼 | Qwen3 小参数指令模型的非思考模式 | 同一批原声里有多少观点能在说完后 5 秒内直接发，导播需要改几次字。 |
| 已有组织提供的快速文本模型 | 选能短输出、遵守上述格式的模型适配 `extractQuote` | 在真实排队负载下量延迟，同时检查数字、观点和所属发言人。 |

本项目没有绑定付费账户。各家能力和支持语种以供应商当前文档为准。可查阅[腾讯云语音识别产品](https://cloud.tencent.com/product/asr)、[Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR) 和 [Qwen3](https://github.com/QwenLM/Qwen3)。
