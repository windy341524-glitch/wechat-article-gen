require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const logger = require('./logger');

// Reuse feishu-bot IM module
const im = require('D:/feishu-bot/src/im');

const CHAT_ID = process.env.FEISHU_CHAT_ID;

/**
 * Send a success notification card to the Feishu group
 */
async function notifySuccess({ title, docUrl, wordCount, tags }) {
  if (!CHAT_ID) {
    logger.warn('未配置 FEISHU_CHAT_ID，跳过群通知');
    return;
  }

  logger.info(`发送成功通知: "${title}"`);

  const card = {
    config: { wide_screen_mode: true },
    header: {
      title: { tag: 'plain_text', content: '公众号文章生成完成' },
      template: 'green',
    },
    elements: [
      {
        tag: 'div',
        text: {
          tag: 'lark_md',
          content: [
            `**标题：** ${title}`,
            `**字数：** ${wordCount}字`,
            `**标签：** ${Array.isArray(tags) ? tags.join(', ') : tags}`,
            '',
            '> 文章已保存到飞书文档，请审核后发布',
          ].join('\n'),
        },
      },
      {
        tag: 'action',
        actions: [
          {
            tag: 'button',
            text: { tag: 'plain_text', content: '查看文档' },
            url: docUrl,
            type: 'primary',
          },
          {
            tag: 'button',
            text: { tag: 'plain_text', content: '查看表格' },
            url: `https://feishu.cn/base/${process.env.BITABLE_APP_TOKEN}`,
            type: 'default',
          },
        ],
      },
    ],
  };

  try {
    await im.sendCard(CHAT_ID, card);
    logger.info('成功通知已发送');
  } catch (err) {
    logger.error('发送成功通知失败: ' + err.message);
  }
}

/**
 * Send a failure notification card to the Feishu group
 */
async function notifyFailure({ title, error }) {
  if (!CHAT_ID) {
    logger.warn('未配置 FEISHU_CHAT_ID，跳过群通知');
    return;
  }

  logger.info(`发送失败通知: "${title}"`);

  const card = {
    config: { wide_screen_mode: true },
    header: {
      title: { tag: 'plain_text', content: '公众号文章生成失败' },
      template: 'red',
    },
    elements: [
      {
        tag: 'div',
        text: {
          tag: 'lark_md',
          content: [
            `**主题：** ${title}`,
            `**错误：** ${error}`,
            '',
            '> 已记录到多维表格，请检查后重试',
          ].join('\n'),
        },
      },
      {
        tag: 'action',
        actions: [
          {
            tag: 'button',
            text: { tag: 'plain_text', content: '查看表格' },
            url: `https://feishu.cn/base/${process.env.BITABLE_APP_TOKEN}`,
            type: 'danger',
          },
        ],
      },
    ],
  };

  try {
    await im.sendCard(CHAT_ID, card);
    logger.info('失败通知已发送');
  } catch (err) {
    logger.error('发送失败通知失败: ' + err.message);
  }
}

module.exports = { notifySuccess, notifyFailure };
