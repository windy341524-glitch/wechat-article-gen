#!/usr/bin/env node
/**
 * 定时任务入口：从 config.json 主题队列中取下一个未执行的主题，运行生成流水线
 *
 * 用法:
 *   node run-scheduled.js                     # 取下一个未执行的主题
 *   node run-scheduled.js --reset             # 重置所有主题为未执行
 *
 * Windows 任务计划程序:
 *   schtasks /create /tn "WeChatArticleGen" /tr "node D:\wechat-article-gen\run-scheduled.js" /sc daily /st 07:00
 */
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const logger = require('./src/logger');

const CONFIG_PATH = path.join(__dirname, 'config.json');

function loadConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
}

function saveConfig(config) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
}

function main() {
  const config = loadConfig();

  // --reset: reset all topics to undone
  if (process.argv.includes('--reset')) {
    config.topicQueue.forEach(t => t.done = false);
    saveConfig(config);
    logger.info('主题队列已重置');
    console.log('已重置所有主题为未执行状态');
    return;
  }

  // Find next undone topic
  const next = config.topicQueue.find(t => !t.done);

  if (!next) {
    // Use fallback topic
    const fallback = config.fallbackTopic || '今日科技热点速递';
    logger.info(`主题队列已耗尽，使用备用主题: "${fallback}"`);
    runPipeline(fallback, '');
    return;
  }

  logger.info(`取下一个主题: "${next.topic}"`);
  runPipeline(next.topic, next.keywords || '');

  // Mark as done
  next.done = true;
  next.executedAt = new Date().toISOString();
  saveConfig(config);
  logger.info(`主题已标记为完成: "${next.topic}"`);
}

function runPipeline(topic, keywords) {
  const args = ['node', path.join(__dirname, 'run.js'), '--topic', `"${topic}"`];
  if (keywords) {
    args.push('--keywords', `"${keywords}"`);
  }

  const cmd = args.join(' ');
  logger.info(`执行流水线: ${cmd}`);

  try {
    execSync(cmd, {
      stdio: 'inherit',
      cwd: __dirname,
      timeout: 300000, // 5 minutes timeout
    });
  } catch (err) {
    logger.error(`流水线执行失败: ${err.message}`);
    // Don't exit - the run.js already handles its own error logging
  }
}

main();
