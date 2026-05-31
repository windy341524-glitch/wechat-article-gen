#!/usr/bin/env node
/**
 * 公众号定时发布 - 自动将待审核文章发布到微信公众号
 *
 * 用法:
 *   node publish.js                       # 发布最新待审核文章
 *   node publish.js --login               # 仅登录（首次设置 Cookie）
 *   node publish.js --record-id xxx       # 发布指定记录
 *   node publish.js --list                # 查看待发布文章
 *   node publish.js --headless            # 无头模式（定时任务用）
 *   node publish.js --dry-run             # 仅检查不发布
 */
require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const WeChatBrowser = require('./src/wechat-browser');
const { listArticles, updateBitableRecord, loadArticleLocal, loadArticleFromBitable } = require('./src/storage');
const { notifySuccess, notifyFailure } = require('./src/notifier');
const { prePublishCheck, generateSummary, extractImages, matchTags } = require('./src/precheck');
const logger = require('./src/logger');

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--login') opts.loginOnly = true;
    else if (args[i] === '--record-id' && args[i + 1]) opts.recordId = args[++i];
    else if (args[i] === '--list') opts.list = true;
    else if (args[i] === '--headless') opts.headless = true;
    else if (args[i] === '--dry-run') opts.dryRun = true;
    else if (args[i] === '--help' || args[i] === '-h') {
      console.log(`
公众号定时发布工具

用法:
  node publish.js                       # 发布最新待审核文章
  node publish.js --login               # 仅登录（首次/Cookie过期时）
  node publish.js --record-id xxx       # 发布指定 Bitable 记录
  node publish.js --list                # 查看待发布文章
  node publish.js --headless            # 无头模式（定时任务用）
  node publish.js --dry-run             # 仅检查不发布
      `);
      process.exit(0);
    }
  }
  return opts;
}

async function listPending() {
  logger.info('查询待发布文章...');
  const result = await listArticles(50);
  const items = (result.items || []).filter(item => {
    const status = item.fields['状态'];
    const text = typeof status === 'object' ? status.text : status;
    return text === '待审核';
  });

  if (!items.length) {
    console.log('暂无待审核文章');
    return [];
  }

  console.log('\n待发布文章:');
  console.log('─'.repeat(80));
  for (const item of items) {
    const f = item.fields;
    const time = f['生成时间'] ? new Date(f['生成时间']).toLocaleString('zh-CN') : '-';
    console.log(`  [${item.record_id}] ${f['文章标题'] || '(无标题)'}`);
    console.log(`    主题: ${f['主题关键词'] || '-'}  |  字数: ${f['字数'] || '-'}  |  时间: ${time}`);
    console.log();
  }

  return items;
}

async function main() {
  const opts = parseArgs();

  // --list
  if (opts.list) {
    await listPending();
    return;
  }

  // --login
  if (opts.loginOnly) {
    const wb = new WeChatBrowser();
    try {
      await wb.launch(false);
      await wb.ensureLogin();
      console.log('\n登录成功！Cookie 已保存。后续发布可以使用 --headless 模式。');
    } finally {
      await wb.close();
    }
    return;
  }

  // Find article to publish
  let recordId = opts.recordId;
  let bitableFields;

  if (!recordId) {
    const pending = await listPending();
    if (!pending.length) {
      logger.info('无待审核文章，跳过发布');
      return;
    }
    const latest = pending[0];
    recordId = latest.record_id;
    bitableFields = latest.fields;
  }

  // Load article content (三级兜底)
  let article;
  let dataSource = 'none';

  // 1) 优先读本地快照
  const local = loadArticleLocal(recordId);
  if (local && local.htmlContent) {
    article = {
      recordId,
      title: local.title,
      htmlContent: local.htmlContent,
      body: local.markdown || local.body || '',
      summary: local.summary,
      tags: local.tags || [],
    };
    dataSource = 'local';
    logger.info(`数据来源: 本地快照 articles/${recordId}.json`);
  }

  // 2) 本地没有，尝试从 Bitable 读取正文 HTML
  if (!article) {
    logger.info('本地快照不存在或无正文，尝试从 Bitable 读取...');
    const bitableData = await loadArticleFromBitable(recordId);
    if (bitableData) {
      article = {
        recordId,
        title: bitableData.title,
        htmlContent: bitableData.htmlContent,
        body: '',
        summary: bitableData.summary,
        tags: bitableData.tags,
      };
      dataSource = 'bitable';
    }
  }

  // 3) 都拿不到，报错退出并更新 Bitable 状态
  if (!article || !article.htmlContent) {
    logger.error(`找不到文章正文 HTML (recordId: ${recordId})`);
    logger.error('本地快照和 Bitable 均无可用正文，请先运行 run.js 生成文章');
    try {
      await updateBitableRecord(recordId, {
        '状态': '公众号发布失败',
        '审核备注': `找不到文章正文 HTML (${new Date().toLocaleString('zh-CN')})`,
      });
    } catch {}
    process.exit(1);
  }

  // ========== 发布前检查 ==========
  logger.info('=== 发布前检查 ===');

  // 自动生成摘要（如果没有）
  if (!article.summary || article.summary.trim().length === 0) {
    article.summary = generateSummary(article.title, article.body);
    logger.info(`自动生成摘要: "${article.summary}"`);
  }

  // 提取封面图
  const images = extractImages(article.htmlContent);
  article.coverImage = images.length > 0 ? images[0] : null;

  // 匹配标签
  article.tags = matchTags(
    article.title,
    article.body,
    bitableFields?.['标签'] ? bitableFields['标签'].split(', ') : []
  );

  // 运行预检查
  const check = prePublishCheck(article);

  // 打印检查结果
  if (check.errors.length > 0) {
    console.log('\n❌ 发布检查失败:');
    check.errors.forEach(e => console.log(`  ✗ ${e}`));
    process.exit(1);
  }

  if (check.warnings.length > 0) {
    console.log('\n⚠️ 警告:');
    check.warnings.forEach(w => console.log(`  ! ${w}`));
  }

  if (check.info.length > 0) {
    console.log('\n📋 信息:');
    check.info.forEach(i => console.log(`  · ${i}`));
  }

  console.log('\n✅ 发布前检查通过');
  console.log(`  标题: ${article.title}`);
  console.log(`  摘要: ${article.summary}`);
  console.log(`  正文HTML长度: ${article.htmlContent.length} 字符`);
  console.log(`  封面: ${article.coverImage ? '有' : '⚠️ 无封面图'}`);
  console.log(`  标签: ${article.tags.join(', ')}`);
  console.log(`  数据来源: ${dataSource}`);
  console.log(`  设置: 原创=是 | 留言=开启 | 赞赏=开启 | 广告=插入`);

  // --dry-run: only check, don't publish
  if (opts.dryRun) {
    logger.info('=== DRY RUN 模式：仅检查不发布 ===');
    console.log('\n--- DRY RUN 摘要 ---');
    console.log(`  recordId: ${recordId}`);
    console.log(`  数据来源: ${dataSource}`);
    console.log(`  HTML 字符数: ${article.htmlContent.length}`);
    console.log(`  准备就绪，可执行正式发布`);
    return;
  }

  // ========== 开始发布 ==========
  const startTime = Date.now();
  logger.info('=== 公众号发布流水线启动 ===');

  const wb = new WeChatBrowser();
  try {
    await wb.launch(opts.headless || false);
    await wb.ensureLogin();

    // 创建并发布文章
    const result = await wb.publishArticle({
      title: article.title,
      htmlContent: article.htmlContent,
      summary: article.summary,
      coverImage: article.coverImage,
      original: true,         // 原创
      openComment: true,      // 留言
      fansOnlyComment: false, // 所有人可留言
      openReward: true,       // 赞赏
      insertAd: true,         // 插入广告
      tags: article.tags,
    });

    if (result.success) {
      // 更新 Bitable 状态
      await updateBitableRecord(recordId, {
        '状态': '已发布',
        '审核备注': `已发布到公众号 ${new Date().toLocaleString('zh-CN')} | 标签: ${article.tags.join(', ')}`,
      });

      // 飞书通知
      await notifySuccess({
        title: article.title,
        docUrl: 'https://mp.weixin.qq.com',
        wordCount: article.body ? article.body.length : 0,
        tags: article.tags,
      });

      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      logger.info(`=== 发布完成 (耗时 ${elapsed}s) ===`);
    } else {
      throw new Error(result.message || '发布失败');
    }

  } catch (err) {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    logger.error(`发布失败 (耗时 ${elapsed}s): ${err.message}`);

    try {
      await updateBitableRecord(recordId, {
        '状态': '需修改',
        '审核备注': `发布失败: ${err.message} (${new Date().toLocaleString('zh-CN')})`,
      });
    } catch {}

    await notifyFailure({ title: article.title, error: err.message });
    process.exit(1);

  } finally {
    await wb.close();
  }
}

main();
