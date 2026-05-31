#!/usr/bin/env node
/**
 * 公众号文章自动生成 - 主入口
 *
 * 用法:
 *   node run.js --topic "AI在教育中的应用" --keywords "个性化学习,智能辅导"
 *   node run.js --topic "测试主题" --dry-run          # 仅生成，不写飞书
 *   node run.js --list                                 # 查看最近文章列表
 */
require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const { generate } = require('./src/generator');
const { format } = require('./src/formatter');
const { saveDoc, saveBitable, listArticles, saveArticleLocal, updateBitableRecord } = require('./src/storage');
const { notifySuccess, notifyFailure } = require('./src/notifier');
const { prePublishCheck, generateSummary, matchTags } = require('./src/precheck');
const WeChatBrowser = require('./src/wechat-browser');
const logger = require('./src/logger');

// ========== CLI Argument Parsing ==========

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = {};

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--topic' && args[i + 1]) opts.topic = args[++i];
    else if (args[i] === '--keywords' && args[i + 1]) opts.keywords = args[++i];
    else if (args[i] === '--reference' && args[i + 1]) opts.referenceText = args[++i];
    else if (args[i] === '--dry-run') opts.dryRun = true;
    else if (args[i] === '--publish') opts.publish = true;
    else if (args[i] === '--list') opts.list = true;
    else if (args[i] === '--help' || args[i] === '-h') {
      console.log(`
公众号文章自动生成工具

用法:
  node run.js --topic <主题> [--keywords <关键词>] [--reference <参考资料>] [--dry-run] [--publish]
  node run.js --list

参数:
  --topic       文章主题（必填，除非 --list）
  --keywords    关键词，逗号分隔（可选）
  --reference   参考资料文本（可选）
  --dry-run     仅生成文章，不写入飞书（可选）
  --publish     生成后自动发布到公众号（可选）
  --list        查看最近生成的文章列表
      `);
      process.exit(0);
    }
  }

  return opts;
}

// ========== Pipeline Steps ==========

async function stepGenerate(ctx) {
  logger.info('Step 1/5: 生成文章内容...');
  const article = await generate({
    topic: ctx.topic,
    keywords: ctx.keywords,
    referenceText: ctx.referenceText,
  });
  return { ...ctx, ...article };
}

async function stepFormat(ctx) {
  logger.info('Step 2/5: 格式化为微信公众号 HTML...');
  const { htmlContent, plainText } = format(ctx);
  return { ...ctx, htmlContent, plainText };
}

async function stepSaveDoc(ctx) {
  logger.info('Step 3/5: 保存到飞书文档...');
  try {
    const doc = await saveDoc({
      title: ctx.title,
      htmlContent: ctx.htmlContent,
    });
    return { ...ctx, ...doc };
  } catch (err) {
    logger.error('飞书文档创建失败: ' + err.message);
    return { ...ctx, docError: err.message };
  }
}

async function stepSaveBitable(ctx) {
  logger.info('Step 4/5: 写入多维表格...');
  const status = ctx.docError ? '生成失败' : '待审核';
  try {
    const record = await saveBitable({
      title: ctx.title || ctx.topic,
      topic: ctx.topic,
      keywords: ctx.keywords,
      summary: ctx.summary,
      docUrl: ctx.docUrl,
      wordCount: ctx.wordCount,
      tags: ctx.tags,
      model: ctx.model,
      status,
      error: ctx.docError || '',
    });
    return { ...ctx, ...record, status };
  } catch (err) {
    logger.error('Bitable 写入失败: ' + err.message);
    return { ...ctx, bitableError: err.message, status };
  }
}

async function stepNotify(ctx) {
  logger.info('Step 5/6: 发送群通知...');
  if (ctx.docError || ctx.bitableError || ctx.genError) {
    await notifyFailure({
      title: ctx.title || ctx.topic,
      error: ctx.genError || ctx.docError || ctx.bitableError,
    });
  } else {
    await notifySuccess({
      title: ctx.title,
      docUrl: ctx.docUrl,
      wordCount: ctx.wordCount,
      tags: ctx.tags,
    });
  }
  return ctx;
}

async function stepPublish(ctx) {
  logger.info('Step 6/6: 发布到公众号...');

  // Pre-publish check
  const check = prePublishCheck(ctx);
  if (check.errors.length > 0) {
    logger.error('发布前检查失败: ' + check.errors.join(', '));
    return ctx;
  }

  const summary = ctx.summary || generateSummary(ctx.title, ctx.body);
  const tags = matchTags(ctx.title, ctx.body, ctx.tags);
  const images = check.images;

  const wb = new WeChatBrowser();
  try {
    await wb.launch(false);  // headed mode so user can see
    await wb.ensureLogin();

    const result = await wb.publishArticle({
      title: ctx.title,
      htmlContent: ctx.htmlContent,
      summary,
      coverImage: images.length > 0 ? images[0] : null,
      original: true,
      openComment: true,
      fansOnlyComment: false,
      openReward: true,
      insertAd: true,
      tags,
    });

    if (result.success) {
      await updateBitableRecord(ctx.recordId, {
        '状态': '已发布',
        '审核备注': `已发布到公众号 ${new Date().toLocaleString('zh-CN')}`,
      });
      logger.info('公众号发布成功，Bitable 状态已更新');
    }
  } catch (err) {
    logger.error('公众号发布失败: ' + err.message);
    try {
      await updateBitableRecord(ctx.recordId, {
        '状态': '需修改',
        '审核备注': `发布失败: ${err.message}`,
      });
    } catch {}
  } finally {
    await wb.close();
  }

  return ctx;
}

// ========== Main Pipeline ==========

async function run() {
  const opts = parseArgs();

  // --list mode
  if (opts.list) {
    logger.info('查询最近文章列表...');
    try {
      const result = await listArticles(20);
      const items = result.items || [];
      if (!items.length) {
        console.log('暂无文章记录');
        return;
      }
      console.log('\n最近生成的文章:');
      console.log('─'.repeat(80));
      for (const item of items) {
        const f = item.fields;
        const status = typeof f['状态'] === 'object' ? f['状态'].text : f['状态'];
        const time = f['生成时间'] ? new Date(f['生成时间']).toLocaleString('zh-CN') : '-';
        console.log(`  [${status}] ${f['文章标题'] || '(无标题)'}`);
        console.log(`    主题: ${f['主题关键词'] || '-'}  |  字数: ${f['字数'] || '-'}  |  时间: ${time}`);
        if (f['飞书文档链接']) {
          const url = typeof f['飞书文档链接'] === 'object' ? f['飞书文档链接'].link : f['飞书文档链接'];
          console.log(`    文档: ${url}`);
        }
        console.log();
      }
    } catch (err) {
      logger.error('查询失败: ' + err.message);
      process.exit(1);
    }
    return;
  }

  // Validate required args
  if (!opts.topic) {
    console.error('错误: 必须指定 --topic 参数\n');
    console.error('用法: node run.js --topic "你的主题" [--keywords "关键词"]');
    process.exit(1);
  }

  const startTime = Date.now();
  logger.info('=== 公众号文章生成流水线启动 ===');
  logger.info(`主题: ${opts.topic}`);
  logger.info(`关键词: ${opts.keywords || '(无)'}`);
  logger.info(`模式: ${opts.dryRun ? 'DRY RUN（仅生成不存储）' : '完整流水线'}`);

  let ctx = {
    topic: opts.topic,
    keywords: opts.keywords || '',
    referenceText: opts.referenceText || '',
  };

  try {
    // Step 1: Generate
    ctx = await stepGenerate(ctx);

    // Step 2: Format
    ctx = await stepFormat(ctx);

    if (opts.dryRun) {
      logger.info('=== DRY RUN 模式：跳过飞书写入 ===');
      console.log('\n===== 生成的文章 =====');
      console.log(`标题: ${ctx.title}`);
      console.log(`摘要: ${ctx.summary}`);
      console.log(`字数: ${ctx.wordCount}`);
      console.log(`标签: ${ctx.tags?.join(', ')}`);
      console.log(`小标题: ${ctx.subHeadings?.join(' | ')}`);
      console.log('\n--- 正文预览 (前500字) ---');
      console.log(ctx.body?.substring(0, 500) + '...');
      console.log('\n--- CTA ---');
      console.log(ctx.cta);
      console.log('\n--- HTML 预览 (前500字符) ---');
      console.log(ctx.htmlContent?.substring(0, 500) + '...');
    } else {
      // Step 3: Save to Feishu Doc
      ctx = await stepSaveDoc(ctx);

      // Step 4: Save to Bitable
      ctx = await stepSaveBitable(ctx);

      // Step 4.5: Save local snapshot for publishing pipeline
      if (ctx.recordId) {
        try {
          const snapshotPath = saveArticleLocal(ctx.recordId, ctx);
          // Update Bitable with local snapshot path (non-blocking)
          updateBitableRecord(ctx.recordId, {
            '本地快照路径': `articles/${ctx.recordId}.json`,
          }).catch(err => logger.warn('更新Bitable快照路径失败: ' + err.message));
        } catch (err) {
          logger.warn('保存本地快照失败（不影响主流程）: ' + err.message);
        }
      }

      // Step 5: Notify
      ctx = await stepNotify(ctx);

      // Step 6: Auto-publish to WeChat (if --publish flag)
      if (opts.publish && ctx.recordId) {
        ctx = await stepPublish(ctx);
      }
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    logger.info(`=== 流水线完成 (耗时 ${elapsed}s) ===`);

    if (ctx.docUrl) {
      logger.info(`飞书文档: ${ctx.docUrl}`);
    }
    if (ctx.recordId) {
      logger.info(`Bitable 记录: ${ctx.recordId}`);
    }

  } catch (err) {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    logger.error(`流水线失败 (耗时 ${elapsed}s): ${err.message}`);

    // Try to save failure record to Bitable
    if (!opts.dryRun) {
      ctx.genError = err.message;
      try {
        ctx = await stepSaveBitable(ctx);
        await stepNotify(ctx);
      } catch (saveErr) {
        logger.error('保存失败记录也出错: ' + saveErr.message);
      }
    }

    process.exit(1);
  }
}

run();
