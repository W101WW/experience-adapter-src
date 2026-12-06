/**
 * LLM 客户端（OpenAI 兼容协议 + 确定性回退）
 *
 * 为什么要有回退：
 *   生成器的价值是"任意题目 → 现场生成领域包"，
 *   但这条链路不能因为拿不到 key 就完全跑不起来。
 *   回退模式用确定性规则完成同一套 I/O 形状，
 *   让流水线本身可验证、可测试、可演示（并明确标注不是模型生成）。
 *
 * 配置（环境变量，任一时刻生效）：
 *   LLM_BASE_URL   OpenAI 兼容基址，如 https://api.deepseek.com/v1
 *   LLM_API_KEY    对应的 key
 *   LLM_MODEL      模型名，如 deepseek-chat
 *
 * 未配置时自动进入 deterministic 模式，不会静默假装调用了模型。
 */

const BASE_URL = process.env.LLM_BASE_URL || '';
const API_KEY = process.env.LLM_API_KEY || '';
const MODEL = process.env.LLM_MODEL || '';

export const MODE = (BASE_URL && API_KEY && MODEL) ? 'llm' : 'deterministic';

export function describeMode() {
  return MODE === 'llm'
    ? { mode: 'llm', baseUrl: BASE_URL.replace(/\/+$/, ''), model: MODEL }
    : {
      mode: 'deterministic',
      reason: '未配置 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL，使用确定性回退',
      note: '回退模式产出的是规则抽取结果，不等同于模型生成。界面与产物均会标注来源。',
    };
}

/**
 * 单次对话。返回纯文本。
 * @param {string} system
 * @param {string} user
 * @param {{json?: boolean, maxTokens?: number, temperature?: number}} opts
 */
export async function chat(system, user, opts = {}) {
  if (MODE !== 'llm') throw new Error('当前为 deterministic 模式，不应调用 chat()');

  const url = `${BASE_URL.replace(/\/+$/, '')}/chat/completions`;
  const body = {
    model: MODEL,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    temperature: opts.temperature ?? 0.2,
    max_tokens: opts.maxTokens ?? 1600,
  };
  if (opts.json) body.response_format = { type: 'json_object' };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 45000);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`LLM HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('LLM 返回为空');
  }
  return content;
}

/** 严格 JSON 解析：容忍 ```json 包裹与前后噪声 */
export function parseJSON(text) {
  let s = String(text).trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1].trim();
  try {
    return JSON.parse(s);
  } catch {
    const start = s.indexOf('{');
    const end = s.lastIndexOf('}');
    if (start > -1 && end > start) {
      return JSON.parse(s.slice(start, end + 1));
    }
    throw new Error(`无法解析为 JSON：${s.slice(0, 200)}`);
  }
}

/** 并发执行，限制并发数，失败单条不拖垮整体 */
export async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      try {
        results[i] = { ok: true, value: await worker(items[i], i) };
      } catch (e) {
        results[i] = { ok: false, error: e.message };
      }
    }
  });
  await Promise.all(runners);
  return results;
}
