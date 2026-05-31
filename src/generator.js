const axios = require('axios');
const fs = require('fs');
const path = require('path');
const logger = require('./logger');

const PROMPTS_DIR = path.join(__dirname, '..', 'prompts');

function loadPrompt(name) {
  return fs.readFileSync(path.join(PROMPTS_DIR, name), 'utf-8').trim();
}

function parseJSON(text) {
  // Try direct JSON.parse first
  try {
    return JSON.parse(text);
  } catch {}
  // Try extracting JSON from markdown code fences
  const match = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (match) {
    try {
      return JSON.parse(match[1].trim());
    } catch {}
  }
  // Try finding first { ... } block
  const braceMatch = text.match(/\{[\s\S]*\}/);
  if (braceMatch) {
    try {
      return JSON.parse(braceMatch[0]);
    } catch {}
  }
  throw new Error('LLM 响应不是有效的 JSON: ' + text.substring(0, 200));
}

async function retry(fn, retries = 1, delayMs = 30000) {
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err) {
      const retriable = ['429', '503', 'timeout', 'ECONNRESET', 'ETIMEDOUT', 'rate limit'];
      const isRetriable = retriable.some(k => err.message.includes(k) || err.code === k);
      if (i < retries && isRetriable) {
        logger.warn(`请求失败，${delayMs / 1000}秒后重试 (${i + 1}/${retries}): ${err.message}`);
        await new Promise(r => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
}

async function generate({ topic, keywords, referenceUrls, referenceText }) {
  const apiUrl = process.env.LLM_API_URL || 'https://api.deepseek.com/v1';
  const apiKey = process.env.LLM_API_KEY;
  const model = process.env.LLM_MODEL || 'deepseek-chat';

  if (!apiKey) throw new Error('请在 .env 中配置 LLM_API_KEY');

  const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf-8'));

  // Assemble prompt
  const systemPrompt = loadPrompt('system.txt');
  const styleGuide = loadPrompt('style-guide.txt');
  const template = loadPrompt('article-template.txt');

  const userPrompt = template
    .replace('{topic}', topic)
    .replace('{keywords}', keywords || '无')
    .replace('{reference}', referenceText || '无额外参考资料')
    .replace('{minWords}', config.article?.minWords || 1500)
    .replace('{maxWords}', config.article?.maxWords || 2500);

  const fullSystem = systemPrompt + '\n\n' + styleGuide;

  logger.info(`正在调用 LLM 生成文章: "${topic}"`, { model });

  const result = await retry(async () => {
    const res = await axios.post(
      `${apiUrl}/chat/completions`,
      {
        model,
        messages: [
          { role: 'system', content: fullSystem },
          { role: 'user', content: userPrompt },
        ],
        max_tokens: config.llm?.maxTokens || 4096,
        temperature: config.llm?.temperature || 0.7,
        response_format: { type: 'json_object' },
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 120000,
      }
    );
    return res.data;
  });

  const content = result.choices?.[0]?.message?.content;
  if (!content) throw new Error('LLM 返回内容为空');

  const article = parseJSON(content);

  // Validate required fields
  const required = ['title', 'summary', 'body'];
  for (const key of required) {
    if (!article[key]) throw new Error(`LLM 响应缺少字段: ${key}`);
  }

  // Compute word count (Chinese chars + English words)
  const body = article.body;
  const chineseChars = (body.match(/[一-鿿]/g) || []).length;
  const englishWords = (body.match(/[a-zA-Z]+/g) || []).length;
  article.wordCount = chineseChars + englishWords;
  article.model = model;

  // Truncate summary to 60 chars for WeChat
  if (article.summary && article.summary.length > 60) {
    const cut = article.summary.substring(0, 60);
    const lastPunct = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('，'));
    article.summary = lastPunct > 20 ? cut.substring(0, lastPunct + 1) : cut.substring(0, 59) + '…';
  }

  logger.info(`文章生成完成: "${article.title}" (${article.wordCount}字)`);
  return article;
}

module.exports = { generate };
