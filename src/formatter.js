const logger = require('./logger');

// WeChat-compatible inline styles (简洁大方风格)
const STYLES = {
  h2: 'font-size:17px;font-weight:bold;color:#333;border-left:3px solid #333;padding-left:10px;margin:25px 0 12px;',
  p: 'font-size:15px;line-height:1.9;color:#3f3f3f;margin:12px 0;',
  strong: 'color:#333;',
  blockquote: 'border-left:3px solid #ddd;background:#f7f7f7;padding:12px 15px;margin:15px 0;font-size:14px;color:#666;line-height:1.8;',
  li: 'font-size:15px;line-height:1.9;color:#3f3f3f;margin:6px 0;',
  hr: 'border:none;border-top:1px solid #e5e5e5;margin:25px 0;',
  cta: 'background:#f7f7f7;color:#333;padding:18px 20px;border-radius:4px;margin:25px 0;text-align:center;font-size:14px;line-height:1.8;',
};

function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function mdLineToHtml(line) {
  // Bold
  line = line.replace(/\*\*(.+?)\*\*/g, `<strong style="${STYLES.strong}">$1</strong>`);
  // Inline code
  line = line.replace(/`(.+?)`/g, '<code style="background:#f5f5f5;padding:2px 6px;border-radius:3px;font-size:13px;color:#e74c3c;">$1</code>');
  // Links
  line = line.replace(/\[(.+?)\]\((.+?)\)/g, '<a href="$2" style="color:#576b95;text-decoration:none;">$1</a>');
  // Images (centered)
  line = line.replace(/!\[(.+?)\]\((.+?)\)/g, '<section style="text-align:center;margin:15px 0;"><img src="$2" alt="$1" style="max-width:100%;border-radius:4px;"/></section>');
  return line;
}

function markdownToWeChatHtml(markdown) {
  const lines = markdown.split('\n');
  const html = [];
  let inList = false;
  let inBlockquote = false;
  let blockquoteLines = [];

  function closeBlockquote() {
    if (inBlockquote && blockquoteLines.length) {
      const content = blockquoteLines.map(l => mdLineToHtml(l)).join('<br/>');
      html.push(`<blockquote style="${STYLES.blockquote}">${content}</blockquote>`);
      blockquoteLines = [];
      inBlockquote = false;
    }
  }

  function closeList() {
    if (inList) {
      html.push('</ul>');
      inList = false;
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    // Empty line
    if (!line) {
      closeBlockquote();
      closeList();
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(line)) {
      closeBlockquote();
      closeList();
      html.push(`<hr style="${STYLES.hr}"/>`);
      continue;
    }

    // Heading (## only, as h2 for WeChat)
    if (line.startsWith('## ')) {
      closeBlockquote();
      closeList();
      const text = mdLineToHtml(line.slice(3));
      html.push(`<h2 style="${STYLES.h2}">${text}</h2>`);
      continue;
    }

    // Heading (# as bold paragraph)
    if (line.startsWith('# ')) {
      closeBlockquote();
      closeList();
      const text = mdLineToHtml(line.slice(2));
      html.push(`<p style="${STYLES.p}font-size:17px;font-weight:bold;color:#333;">${text}</p>`);
      continue;
    }

    // Blockquote
    if (line.startsWith('> ')) {
      closeList();
      inBlockquote = true;
      blockquoteLines.push(line.slice(2));
      continue;
    }

    // List item
    if (/^[-*]\s/.test(line)) {
      closeBlockquote();
      if (!inList) {
        html.push('<ul style="padding-left:20px;margin:15px 0;">');
        inList = true;
      }
      const text = mdLineToHtml(line.slice(2));
      html.push(`<li style="${STYLES.li}">${text}</li>`);
      continue;
    }

    // Numbered list
    if (/^\d+\.\s/.test(line)) {
      closeBlockquote();
      closeList();
      const text = mdLineToHtml(line.replace(/^\d+\.\s/, ''));
      html.push(`<p style="${STYLES.p}padding-left:15px;">${mdLineToHtml(line.match(/^\d+/)[0] + '.')} ${text}</p>`);
      continue;
    }

    // Regular paragraph
    closeBlockquote();
    closeList();
    html.push(`<p style="${STYLES.p}">${mdLineToHtml(line)}</p>`);
  }

  closeBlockquote();
  closeList();

  return html.join('\n');
}

function format(article) {
  logger.info('正在将文章转换为微信公众号 HTML...');

  const bodyHtml = markdownToWeChatHtml(article.body);

  // CTA block
  const ctaHtml = article.cta
    ? `\n<section style="${STYLES.cta}">${mdLineToHtml(article.cta)}</section>`
    : '';

  const htmlContent = bodyHtml + ctaHtml;

  // Plain text version (strip HTML)
  const plainText = htmlContent
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  logger.info(`HTML 转换完成 (${htmlContent.length} 字符)`);
  return { htmlContent, plainText };
}

module.exports = { format, markdownToWeChatHtml };
