require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const logger = require('./logger');

// Reuse feishu-bot modules
const client = require('D:/feishu-bot/src/client');
const bitable = require('D:/feishu-bot/src/bitable');
const docs = require('D:/feishu-bot/src/docs');

const APP_TOKEN = process.env.BITABLE_APP_TOKEN;
const TABLE_ID = process.env.BITABLE_TABLE_ID;

/**
 * Create a Feishu Doc with the article HTML content
 */
async function saveDoc({ title, htmlContent }) {
  logger.info(`正在创建飞书文档: "${title}"`);

  // 1. Create document
  const docResult = await docs.createDocument(title);
  const documentId = docResult.document.document_id;
  logger.info(`文档创建成功: ${documentId}`);

  // 2. Convert HTML to Feishu blocks
  const blocks = htmlToFeishuBlocks(htmlContent);

  // 3. Write blocks in batches (API limit: 50 blocks per request)
  const BATCH_SIZE = 50;
  for (let i = 0; i < blocks.length; i += BATCH_SIZE) {
    const batch = blocks.slice(i, i + BATCH_SIZE);
    await docs.createBlock(documentId, documentId, batch);
    logger.info(`写入第 ${i + 1}-${i + batch.length} 个块`);
  }

  const docUrl = `https://feishu.cn/docx/${documentId}`;
  logger.info(`文档写入完成: ${docUrl}`);
  return { documentId, docUrl };
}

/**
 * Convert WeChat HTML string to Feishu document blocks
 */
function htmlToFeishuBlocks(html) {
  const blocks = [];

  // Split by HTML tags and extract content
  const lines = html.split('\n');

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // H2 heading (block_type: 4 = heading2 in Feishu API)
    const h2Match = trimmed.match(/^<h2[^>]*>(.+?)<\/h2>$/);
    if (h2Match) {
      blocks.push({
        block_type: 4,
        heading2: {
          elements: [{ text_run: { content: stripTags(h2Match[1]) } }],
          style: {},
        },
      });
      continue;
    }

    // Blockquote (render as styled text)
    const bqMatch = trimmed.match(/^<blockquote[^>]*>(.+?)<\/blockquote>$/);
    if (bqMatch) {
      blocks.push({
        block_type: 2,
        text: {
          elements: [{ text_run: { content: '  ' + stripTags(bqMatch[1]) } }],
          style: {},
        },
      });
      continue;
    }

    // HR / Divider (not supported via create API, use styled separator text)
    if (trimmed.startsWith('<hr')) {
      blocks.push({
        block_type: 2,
        text: {
          elements: [{ text_run: { content: '——————————————————' } }],
          style: {},
        },
      });
      continue;
    }

    // CTA section
    const sectionMatch = trimmed.match(/^<section[^>]*>(.+?)<\/section>$/);
    if (sectionMatch) {
      blocks.push({
        block_type: 2,
        text: {
          elements: [{ text_run: { content: '  ' + stripTags(sectionMatch[1]) } }],
          style: {},
        },
      });
      continue;
    }

    // List item
    const liMatch = trimmed.match(/^<li[^>]*>(.+?)<\/li>$/);
    if (liMatch) {
      blocks.push({
        block_type: 12,  // bullet list
        bullet: {
          elements: [{ text_run: { content: stripTags(liMatch[1]) } }],
          style: {},
        },
      });
      continue;
    }

    // Paragraph
    const pMatch = trimmed.match(/^<p[^>]*>(.+?)<\/p>$/);
    if (pMatch) {
      blocks.push({
        block_type: 2,
        text: {
          elements: parseTextElements(pMatch[1]),
          style: {},
        },
      });
      continue;
    }

    // Fallback: treat as plain text
    const text = stripTags(trimmed);
    if (text) {
      blocks.push({
        block_type: 2,
        text: {
          elements: [{ text_run: { content: text } }],
          style: {},
        },
      });
    }
  }

  return blocks;
}

function stripTags(html) {
  return html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function parseTextElements(html) {
  // Handle <strong> tags as bold text runs
  const elements = [];
  const parts = html.split(/(<strong[^>]*>.*?<\/strong>)/g);

  for (const part of parts) {
    const strongMatch = part.match(/^<strong[^>]*>(.+?)<\/strong>$/);
    if (strongMatch) {
      elements.push({
        text_run: {
          content: stripTags(strongMatch[1]),
          text_element_style: { bold: true },
        },
      });
    } else {
      const text = stripTags(part);
      if (text) {
        elements.push({ text_run: { content: text } });
      }
    }
  }

  return elements.length ? elements : [{ text_run: { content: stripTags(html) } }];
}

/**
 * Write a record to the Bitable tracking table
 */
async function saveBitable({ title, topic, keywords, summary, docUrl, wordCount, tags, model, status, error }) {
  logger.info(`正在写入 Bitable 记录: "${title}"`);

  const fields = {
    '文章标题': title,
    '主题关键词': [topic, keywords].filter(Boolean).join(' | '),
    '内容摘要': summary || '',
    '飞书文档链接': docUrl ? { link: docUrl, text: '查看文档' } : undefined,
    '生成时间': Date.now(),
    '状态': status || '待审核',
    '字数': wordCount || 0,
    '标签': Array.isArray(tags) ? tags.join(', ') : (tags || ''),
    '审核备注': error || '',
    '生成模型': model || '',
    '封面图链接': undefined,
    '微信草稿ID': undefined,
  };

  // Remove undefined fields
  Object.keys(fields).forEach(key => {
    if (fields[key] === undefined) delete fields[key];
  });

  const result = await bitable.createRecord(APP_TOKEN, TABLE_ID, fields);
  const recordId = result.record?.record_id;
  logger.info(`Bitable 记录创建成功: ${recordId}`);
  return { recordId };
}

/**
 * Query recent records from Bitable
 */
async function listArticles(pageSize = 20) {
  return bitable.listRecords(APP_TOKEN, TABLE_ID, {
    page_size: pageSize,
  });
}

/**
 * Update a Bitable record
 */
async function updateBitableRecord(recordId, fields) {
  logger.info(`更新 Bitable 记录: ${recordId}`);
  return bitable.updateRecord(APP_TOKEN, TABLE_ID, recordId, fields);
}

/**
 * Save article snapshot to local file (for publishing pipeline)
 */
function saveArticleLocal(recordId, ctx) {
  const articlesDir = path.join(__dirname, '..', 'articles');
  if (!fs.existsSync(articlesDir)) fs.mkdirSync(articlesDir);

  const data = {
    recordId,
    title: ctx.title,
    summary: ctx.summary || '',
    markdown: ctx.markdown || ctx.body || '',
    htmlContent: ctx.htmlContent || '',
    plainText: ctx.plainText || '',
    tags: ctx.tags || [],
    docUrl: ctx.docUrl || '',
    createdAt: new Date().toISOString(),
    status: ctx.status || '待审核',
  };
  const filePath = path.join(articlesDir, `${recordId}.json`);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
  logger.info(`文章快照已保存到本地: ${filePath}`);
  return filePath;
}

/**
 * Load article snapshot from local file
 * Returns null if not found; handles old 5-field format gracefully
 */
function loadArticleLocal(recordId) {
  const filePath = path.join(__dirname, '..', 'articles', `${recordId}.json`);
  if (!fs.existsSync(filePath)) return null;

  const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));

  // Normalize: old format used "body" instead of "markdown"
  if (!raw.markdown && raw.body) {
    raw.markdown = raw.body;
  }
  // Ensure htmlContent exists (the only field publish actually needs)
  if (!raw.htmlContent) {
    raw.htmlContent = '';
  }

  return raw;
}

/**
 * Try to load article HTML from a Bitable record.
 * Returns { htmlContent, title, summary, tags, source: 'bitable' } or null.
 */
async function loadArticleFromBitable(recordId) {
  try {
    const result = await bitable.getRecord(APP_TOKEN, TABLE_ID, recordId);
    const fields = result.record?.fields;
    if (!fields) return null;

    const htmlContent = fields['正文HTML'] || fields['htmlContent'] || '';
    if (!htmlContent || htmlContent.trim().length === 0) {
      logger.warn(`Bitable 记录 ${recordId} 无正文HTML字段`);
      return null;
    }

    const title = typeof fields['文章标题'] === 'object' ? fields['文章标题'].text : (fields['文章标题'] || '');
    const summary = fields['内容摘要'] || '';
    const tags = fields['标签'] ? fields['标签'].split(', ') : [];

    logger.info(`从 Bitable 记录 ${recordId} 读取到正文HTML (${htmlContent.length} 字符)`);
    return { htmlContent, title, summary, tags, source: 'bitable' };
  } catch (err) {
    logger.warn(`从 Bitable 读取记录 ${recordId} 失败: ${err.message}`);
    return null;
  }
}

module.exports = { saveDoc, saveBitable, listArticles, updateBitableRecord, saveArticleLocal, loadArticleLocal, loadArticleFromBitable };
