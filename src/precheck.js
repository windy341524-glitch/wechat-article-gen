/**
 * 发布前检查模块
 * 检查标题、封面图、摘要、错别字、排版等
 */
const logger = require('./logger');

// ========== 错别字检测（常见公众号错别词） ==========
const COMMON_TYPOS = [
  ['帐号', '账号'], ['帐户', '账户'], ['登陆', '登录'],
  ['其它', '其他'], ['做案', '作案'], ['藉此', '借此'],
  ['像想', '想象'], ['部份', '部分'], ['人潮', '人流'],
  ['讯息', '信息'], ['连结', '连接'], ['视窗', '窗口'],
  ['位元', '字节'], ['软体', '软件'], ['硬体', '硬件'],
  ['网路', '网络'], ['程式', '程序'], ['记忆体', '内存'],
  ['行动装置', '移动设备'], ['人工智慧', '人工智能'],
];

function checkTypos(text) {
  const issues = [];
  for (const [wrong, correct] of COMMON_TYPOS) {
    if (text.includes(wrong)) {
      issues.push(`疑似用词: "${wrong}" → 建议改为 "${correct}"`);
    }
  }
  return issues;
}

// ========== 摘要优化 ==========
function generateSummary(title, body, maxLength = 60) {
  // Strategy: use first meaningful paragraph, trim to 60 chars
  const lines = body.split('\n').filter(l => {
    const t = l.trim();
    return t && !t.startsWith('#') && !t.startsWith('-') && !t.startsWith('>') && t.length > 15;
  });

  if (lines.length > 0) {
    let summary = lines[0].replace(/\*\*/g, '').trim();
    if (summary.length > maxLength) {
      // Cut at last sentence boundary before maxLength
      const cut = summary.substring(0, maxLength);
      const lastPeriod = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('，'));
      summary = lastPeriod > 20 ? cut.substring(0, lastPeriod + 1) : cut.substring(0, maxLength - 1) + '…';
    }
    return summary;
  }

  // Fallback: use title-based summary
  return title.substring(0, maxLength);
}

// ========== 封面图提取 ==========
function extractImages(htmlContent) {
  const images = [];
  const regex = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi;
  let match;
  while ((match = regex.exec(htmlContent)) !== null) {
    images.push(match[1]);
  }
  return images;
}

// ========== 标签匹配 ==========
const TAG_RULES = [
  { keywords: ['AI', '人工智能', '机器学习', '深度学习', '大模型', 'GPT', 'ChatGPT'], tag: 'AI' },
  { keywords: ['教育', '学习', '课堂', '老师', '学生', '考试'], tag: '教育' },
  { keywords: ['科技', '技术', '编程', '代码', '开发'], tag: '科技' },
  { keywords: ['效率', '工具', '自动化', '办公', '协作'], tag: '效率' },
  { keywords: ['创业', '商业', '投资', '融资', '市场'], tag: '商业' },
  { keywords: ['职场', '工作', '面试', '简历', '升职'], tag: '职场' },
  { keywords: ['健康', '运动', '饮食', '睡眠', '心理'], tag: '健康' },
  { keywords: ['设计', 'UI', 'UX', '产品', '交互'], tag: '设计' },
  { keywords: ['数据', '分析', '统计', '可视化', '图表'], tag: '数据' },
  { keywords: ['远程', '办公', '自由职业', '数字游民'], tag: '远程办公' },
];

function matchTags(title, body, existingTags) {
  const text = (title + ' ' + body).toLowerCase();
  const matched = new Set(existingTags || []);

  for (const rule of TAG_RULES) {
    if (rule.keywords.some(kw => text.includes(kw.toLowerCase()))) {
      matched.add(rule.tag);
    }
  }

  return Array.from(matched);
}

// ========== 主检查函数 ==========
function prePublishCheck({ title, htmlContent, summary, body }) {
  const errors = [];    // Must fix
  const warnings = [];  // Should review
  const info = [];      // FYI

  // 1. 标题检查
  if (!title || title.trim().length === 0) {
    errors.push('标题为空');
  } else if (title.length > 64) {
    warnings.push(`标题过长(${title.length}字)，公众号标题限制64字`);
  } else if (title.length < 5) {
    warnings.push(`标题过短(${title.length}字)，建议10-30字`);
  }

  // 2. 封面图检查
  const images = extractImages(htmlContent || '');
  if (images.length === 0) {
    warnings.push('文章中没有图片，需要手动补充封面图');
  } else {
    info.push(`发现 ${images.length} 张图片，第一张将用作封面`);
  }

  // 3. 摘要检查
  if (!summary || summary.trim().length === 0) {
    warnings.push('摘要为空，将自动生成');
  } else if (summary.length > 120) {
    warnings.push(`摘要过长(${summary.length}字)，公众号限制120字`);
  }

  // 4. 正文检查
  if (body) {
    // 字数
    const charCount = body.replace(/\s/g, '').length;
    if (charCount < 300) {
      warnings.push(`正文过短(${charCount}字)，建议800字以上`);
    }

    // 错别字
    const typos = checkTypos(body);
    if (typos.length > 0) {
      warnings.push(...typos);
    }

    // 排版检查
    const paragraphs = body.split('\n\n').filter(p => p.trim());
    const longParagraphs = paragraphs.filter(p => p.replace(/\s/g, '').length > 200);
    if (longParagraphs.length > 0) {
      info.push(`有 ${longParagraphs.length} 个段落超过200字，建议拆分`);
    }

    // 检查是否有小标题
    const headings = body.match(/^##\s+.+$/gm);
    if (!headings || headings.length === 0) {
      warnings.push('文章没有小标题结构，影响阅读体验');
    }
  }

  // 5. HTML 检查
  if (htmlContent) {
    // 检查是否有外链（公众号会屏蔽）
    const externalLinks = htmlContent.match(/href=["'](?!https?:\/\/mp\.weixin\.qq\.com)[^"']*["']/gi);
    if (externalLinks && externalLinks.length > 0) {
      info.push(`发现 ${externalLinks.length} 个外部链接，公众号可能屏蔽`);
    }

    // 检查是否有脚本标签
    if (htmlContent.includes('<script')) {
      errors.push('HTML 包含 <script> 标签，公众号会拒绝');
    }
  }

  return { errors, warnings, info, images };
}

module.exports = {
  prePublishCheck,
  generateSummary,
  extractImages,
  matchTags,
  checkTypos,
};
