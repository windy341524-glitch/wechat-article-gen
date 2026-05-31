const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const logger = require('./logger');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const COOKIES_PATH = path.join(__dirname, '..', '.wechat-cookies.json');
const USER_DATA = path.join(__dirname, '..', '.chrome-user-data');
const DEBUG_DIR = path.join(__dirname, '..', 'debug');

class WeChatBrowser {
  constructor() {
    this.browser = null;
    this.page = null;
  }

  async launch(headless = false) {
    this.browser = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless,
      userDataDir: USER_DATA,
      defaultViewport: { width: 1280, height: 900 },
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--lang=zh-CN'],
    });

    this.page = await this.browser.newPage();
    this.page.setDefaultTimeout(30000);
    this.page.setDefaultNavigationTimeout(60000);

    if (fs.existsSync(COOKIES_PATH)) {
      const cookies = JSON.parse(fs.readFileSync(COOKIES_PATH, 'utf-8'));
      await this.page.setCookie(...cookies);
      logger.info('已加载保存的 Cookie');
    }

    return this;
  }

  async saveCookies() {
    const cookies = await this.page.cookies();
    fs.writeFileSync(COOKIES_PATH, JSON.stringify(cookies, null, 2));
  }

  async ensureLogin() {
    logger.info('正在检查登录状态...');
    await this.page.goto('https://mp.weixin.qq.com/', { waitUntil: 'networkidle2' });

    const url = this.page.url();
    if (url.includes('/cgi-bin/bizlogin') || url.includes('login')) {
      logger.info('需要登录，请用微信扫码...');
      console.log('\n========================================');
      console.log('  请用微信扫码登录公众号后台');
      console.log('  浏览器窗口已打开，60秒内完成扫码');
      console.log('========================================\n');

      try {
        await this.page.waitForFunction(
          () => window.location.href.includes('/cgi-bin/home') || document.querySelector('.weui-desktop-sidebar'),
          { timeout: 120000 }
        );
      } catch {
        throw new Error('登录超时，请重试');
      }

      await this.saveCookies();
      logger.info('登录成功!');
    } else {
      logger.info('已登录（使用保存的会话）');
    }

    await this.saveCookies();
  }

  /**
   * 从当前页面 URL 提取 token
   */
  async extractToken() {
    const url = this.page.url();
    const match = url.match(/token=(\d+)/);
    if (match) return match[1];

    return await this.page.evaluate(() => {
      for (const a of document.querySelectorAll('a[href*="token="]')) {
        const m = a.href.match(/token=(\d+)/);
        if (m) return m[1];
      }
      return '';
    });
  }

  /**
   * 创建并配置文章（含封面、原创、留言、赞赏、标签等）
   */
  async publishArticle({
    title,
    htmlContent,
    summary,
    coverImage,
    original = true,
    openComment = true,
    fansOnlyComment = false,
    openReward = true,
    insertAd = true,
    tags = [],
  }) {
    logger.info(`开始创建文章: "${title}"`);

    // 1. 进入图文编辑页
    const token = await this.extractToken();
    await this.page.goto(
      `https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit&action=edit&type=77&token=${token}`,
      { waitUntil: 'networkidle2', timeout: 60000 }
    );
    await this.sleep(3000);
    await this.debugScreenshot('01-editor-loaded');
    await this.diagnoseSelectors();
    await this.diagnoseEditableElements();

    // 2. 填写标题
    await this.fillTitle(title);
    await this.debugScreenshot('02-title-filled');

    // 3. 填写正文
    await this.fillEditorContent(htmlContent);
    await this.sleep(2000);

    // 验证正文是否真正写入
    const wordCount = await this.getWordCount();
    logger.info(`页面正文字数显示: ${wordCount}`);
    if (wordCount === 0) {
      logger.error('正文字数为 0！正文可能写入了错误的区域。请查看 debug/wechat-03-content-filled.png');
      return { success: false, message: '正文写入失败：正文字数为 0' };
    }

    await this.debugScreenshot('03-content-filled');

    // 4. 设置封面图
    if (coverImage) {
      await this.setCoverImage(coverImage);
    } else {
      logger.warn('无封面图，请手动补充');
    }

    // 5. 设置摘要
    if (summary) {
      await this.setDigest(summary);
    }

    // 6. 设置原创
    if (original) {
      await this.setOriginal();
    }

    // 7. 设置留言
    if (openComment) {
      await this.setComment(fansOnlyComment);
    }

    // 8. 设置赞赏
    if (openReward) {
      await this.setReward();
    }

    // 9. 设置广告
    if (insertAd) {
      await this.setAd();
    }

    // 10. 设置标签
    if (tags.length > 0) {
      await this.setTags(tags);
    }

    // 11. 保存草稿前截图
    await this.debugScreenshot('04-before-save');

    // 12. 保存草稿（带验证）
    const saveResult = await this.saveDraft(title);

    if (saveResult.confirmed) {
      logger.info(`草稿保存确认: ${saveResult.reason} — ${saveResult.detail || ''}`);
      return { success: true, message: `文章已保存为草稿 — ${saveResult.reason}` };
    } else {
      logger.error(`草稿保存未确认: ${saveResult.reason} — ${saveResult.detail || ''}`);
      logger.error('请查看 debug/wechat-05/06/07 截图排查原因');
      return { success: false, message: `草稿保存未确认: ${saveResult.reason}` };
    }
  }

  /**
   * 诊断页面上所有可编辑元素，输出位置和内容信息
   * 用于判断标题/作者/正文区域的实际位置
   */
  async diagnoseEditableElements() {
    logger.info('=== 可编辑元素诊断 ===');
    const info = await this.page.evaluate(() => {
      const results = [];
      // 主页面 contenteditable
      document.querySelectorAll('[contenteditable="true"]').forEach((el, i) => {
        const r = el.getBoundingClientRect();
        results.push({
          index: i, scope: 'main', tag: el.tagName, id: el.id || '',
          className: (el.className || '').substring(0, 60),
          text50: (el.textContent || '').substring(0, 50),
          placeholder: el.getAttribute('data-placeholder') || el.getAttribute('placeholder') || el.getAttribute('aria-placeholder') || '',
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        });
      });
      // iframe 内 contenteditable
      const frame = document.querySelector('#ueditor_0');
      if (frame && frame.contentDocument) {
        frame.contentDocument.querySelectorAll('[contenteditable="true"]').forEach((el, i) => {
          const r = el.getBoundingClientRect();
          results.push({
            index: i, scope: 'iframe', tag: el.tagName, id: el.id || '',
            className: (el.className || '').substring(0, 60),
            text50: (el.textContent || '').substring(0, 50),
            placeholder: el.getAttribute('data-placeholder') || el.getAttribute('placeholder') || '',
            rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          });
        });
      }
      return results;
    });

    for (const el of info) {
      logger.info(`  [${el.scope}:${el.index}] <${el.tag}> id="${el.id}" class="${el.className}" ` +
        `pos=(${el.rect.x},${el.rect.y},${el.rect.w}x${el.rect.h}) ` +
        `placeholder="${el.placeholder}" text="${el.text50}"`);
    }
    logger.info('=== 可编辑元素诊断结束 ===');
    return info;
  }

  // ========== 标题 ==========
  async fillTitle(title) {
    logger.info(`填写标题: "${title}"`);
    const filled = await this.page.evaluate((text) => {
      // 优先用 #title contenteditable div
      const el = document.querySelector('#title');
      if (el && el.isContentEditable) {
        el.textContent = text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return 'contenteditable';
      }
      // 按 placeholder 匹配标题
      const editables = document.querySelectorAll('[contenteditable="true"]');
      for (const ed of editables) {
        const ph = ed.getAttribute('data-placeholder') || ed.getAttribute('placeholder') || ed.textContent || '';
        if (/标题|title/i.test(ph)) {
          ed.textContent = text;
          ed.dispatchEvent(new Event('input', { bubbles: true }));
          return 'placeholder-match';
        }
      }
      // Fallback: input
      const input = document.querySelector('input[name="title"], .title_input input, [data-placeholder*="标题"] input');
      if (input) {
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return 'input';
      }
      return null;
    }, title);

    if (filled) {
      logger.info(`标题已填入 (${filled})`);
    } else {
      logger.warn('未找到标题输入框，运行 editable 诊断...');
      await this.diagnoseEditableElements();
    }
  }

  // ========== 正文编辑器 ==========
  async fillEditorContent(htmlContent) {
    logger.info('填写正文...');

    // 先诊断可编辑元素
    const editableInfo = await this.diagnoseEditableElements();

    // 在 iframe 中找到正文专用的 editable body
    let bodyEditor = null;
    for (const el of editableInfo) {
      if (el.scope === 'iframe' && el.tag === 'BODY' && el.rect.w > 300 && el.rect.h > 100) {
        bodyEditor = el;
        break;
      }
    }

    // 在主页找正文 contenteditable（排除标题区和作者区）
    if (!bodyEditor) {
      for (const el of editableInfo) {
        if (el.scope === 'main') {
          const ph = el.placeholder.toLowerCase();
          const text = el.text50.toLowerCase();
          // 排除标题
          if (/标题|title/.test(ph) || /标题|title/.test(text)) continue;
          // 排除作者
          if (/作者|author/.test(ph) || /作者|author/.test(text)) continue;
          // 正文特征：大区域或正文 placeholder
          if (/正文|写正文|内容|从这里开始/i.test(ph) || el.rect.w > 300) {
            bodyEditor = el;
            break;
          }
        }
      }
    }

    // 找到了 iframe body editor
    if (bodyEditor && bodyEditor.scope === 'iframe') {
      const frameEl = await this.page.$('#ueditor_0');
      if (frameEl) {
        const frame = await frameEl.contentFrame();
        if (frame) {
          // 尝试 UEditor 官方 API
          try {
            await frame.evaluate((html) => {
              if (typeof UE !== 'undefined' && UE.getEditor) {
                const ue = UE.getEditor(0);
                if (ue && ue.setContent) {
                  ue.setContent(html);
                  return 'ue-api';
                }
              }
              // Fallback: 直接设置 iframe body，触发完整事件序列
              document.body.innerHTML = html;
              document.body.dispatchEvent(new Event('input', { bubbles: true }));
              document.body.dispatchEvent(new Event('change', { bubbles: true }));
              document.body.dispatchEvent(new Event('compositionend', { bubbles: true }));
              return 'innerHTML';
            }, htmlContent);
          } catch (e) {
            logger.warn(`iframe 写入异常: ${e.message}`);
          }

          // 验证字数
          const wordCount = await frame.evaluate(() => {
            const body = document.body;
            return (body.innerText || body.textContent || '').replace(/\s+/g, '').length;
          });
          logger.info(`iframe 内正文字数: ${wordCount}`);
          if (wordCount > 50) {
            logger.info('内容已写入 UEditor iframe');
            return;
          }
          logger.warn(`iframe 正文字数不足 (${wordCount})，可能写入位置错误`);
        }
      }
    }

    // 找到了主页 contenteditable body editor
    if (bodyEditor && bodyEditor.scope === 'main') {
      const success = await this.page.evaluate((html) => {
        const editables = document.querySelectorAll('[contenteditable="true"]');
        for (const el of editables) {
          const ph = (el.getAttribute('data-placeholder') || el.getAttribute('placeholder') || el.textContent || '');
          if (/正文|写正文|内容|从这里开始/i.test(ph) || (el.getBoundingClientRect().width > 300 && el.getBoundingClientRect().height > 100)) {
            el.innerHTML = html;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          }
        }
        return false;
      }, htmlContent);

      if (success) {
        const count = await this.page.evaluate(() => {
          const wordCountEl = document.querySelector('.js_word_count, [class*="word_count"]');
          return wordCountEl ? wordCountEl.textContent : 'unknown';
        });
        logger.info(`内容已写入主页编辑器，字数: ${count}`);
        return;
      }
    }

    logger.error('未找到正文编辑器区域，请查看 editable 诊断日志');
    await this.debugScreenshot('editor-not-found');
  }

  // ========== 封面图 ==========
  async setCoverImage(imageUrl) {
    logger.info('设置封面图...');
    try {
      // 点击封面图区域
      const coverArea = await this.page.$('.js_cover, .cover_area, [class*="cover"], .appmsg_thumb_area');
      if (coverArea) {
        await coverArea.click();
        await this.sleep(2000);

        // 如果弹出图片选择对话框
        // 尝试从文章图片中选择第一张
        const imgItems = await this.page.$$('.img_item, .img_list img, [class*="image-item"]');
        if (imgItems.length > 0) {
          await imgItems[0].click();
          await this.sleep(1000);

          // 点击确定/裁剪按钮
          const confirmBtn = await this.findButton(['确定', '完成', '裁剪']);
          if (confirmBtn) await confirmBtn.click();
          await this.sleep(1000);
          logger.info('封面图设置完成');
          return;
        }

        logger.warn('图片素材库中无图片，请手动上传封面图');
      }
    } catch (err) {
      logger.warn('封面图设置失败: ' + err.message);
    }
  }

  // ========== 摘要 ==========
  async setDigest(summary) {
    if (!summary || summary.length === 0) return;

    // 限制120字
    const digest = summary.substring(0, 120);
    logger.info(`设置摘要: "${digest.substring(0, 30)}..."`);

    try {
      const selectors = [
        'textarea[name="digest"]',
        '#digest',
        '[data-placeholder*="摘要"]',
        '.digest_textarea textarea',
        'textarea.appmsg_digest',
      ];

      for (const sel of selectors) {
        try {
          await this.page.waitForSelector(sel, { timeout: 3000 });
          await this.page.click(sel, { clickCount: 3 });
          await this.page.type(sel, digest, { delay: 15 });
          logger.info('摘要设置完成');
          return;
        } catch {}
      }

      logger.warn('未找到摘要输入框');
    } catch (err) {
      logger.warn('摘要设置失败: ' + err.message);
    }
  }

  // ========== 原创声明 ==========
  async setOriginal() {
    logger.info('设置原创声明...');
    try {
      // 找到原创开关
      const switches = await this.page.$$('.weui-desktop-switch, [class*="switch"]');
      for (const sw of switches) {
        const label = await sw.evaluate(el => {
          const parent = el.closest('.weui-desktop-form__label, .form_group, [class*="form"]');
          return parent ? parent.textContent : '';
        });
        if (label.includes('原创')) {
          const isChecked = await sw.evaluate(el => el.classList.contains('weui-desktop-switch_on') || el.querySelector('.weui-desktop-switch__input:checked'));
          if (!isChecked) {
            await sw.click();
            await this.sleep(1000);

            // 可能弹出确认对话框
            const confirm = await this.findButton(['确定', '同意并继续']);
            if (confirm) await confirm.click();
            await this.sleep(1000);
          }
          logger.info('原创声明已开启');
          return;
        }
      }

      // Fallback: try checkbox
      const checkboxes = await this.page.$$('input[type="checkbox"]');
      for (const cb of checkboxes) {
        const label = await cb.evaluate(el => {
          const parent = el.closest('label, .form_group, tr');
          return parent ? parent.textContent : '';
        });
        if (label.includes('原创')) {
          const checked = await cb.evaluate(el => el.checked);
          if (!checked) await cb.click();
          logger.info('原创声明已开启 (checkbox)');
          return;
        }
      }

      logger.warn('未找到原创设置（可能需要先完成其他设置）');
    } catch (err) {
      logger.warn('原创设置失败: ' + err.message);
    }
  }

  // ========== 留言 ==========
  async setComment(fansOnly = false) {
    logger.info('设置留言...');
    try {
      const labels = await this.page.$$('label, .weui-desktop-form__label, .form_group');
      for (const label of labels) {
        const text = await label.evaluate(el => el.textContent);
        if (text.includes('留言') || text.includes('评论')) {
          // 找到留言相关的开关/checkbox
          const switchEl = await label.$('.weui-desktop-switch, input[type="checkbox"]');
          if (switchEl) {
            const isChecked = await switchEl.evaluate(el =>
              el.classList?.contains('weui-desktop-switch_on') || el.checked
            );
            if (!isChecked) await switchEl.click();
            await this.sleep(500);

            // 如果需要设置仅关注可留言
            if (fansOnly) {
              const radios = await this.page.$$('input[type="radio"]');
              for (const radio of radios) {
                const radioLabel = await radio.evaluate(el => {
                  const parent = el.closest('label');
                  return parent ? parent.textContent : '';
                });
                if (radioLabel.includes('关注')) await radio.click();
              }
            }

            logger.info('留言设置完成');
            return;
          }
        }
      }
      logger.warn('未找到留言设置');
    } catch (err) {
      logger.warn('留言设置失败: ' + err.message);
    }
  }

  // ========== 赞赏 ==========
  async setReward() {
    logger.info('设置赞赏...');
    try {
      const labels = await this.page.$$('label, .weui-desktop-form__label, .form_group');
      for (const label of labels) {
        const text = await label.evaluate(el => el.textContent);
        if (text.includes('赞赏')) {
          const switchEl = await label.$('.weui-desktop-switch, input[type="checkbox"]');
          if (switchEl) {
            const isChecked = await switchEl.evaluate(el =>
              el.classList?.contains('weui-desktop-switch_on') || el.checked
            );
            if (!isChecked) await switchEl.click();
            logger.info('赞赏已开启');
            return;
          }
        }
      }
      logger.warn('未找到赞赏设置（可能未开通）');
    } catch (err) {
      logger.warn('赞赏设置失败: ' + err.message);
    }
  }

  // ========== 广告 ==========
  async setAd() {
    logger.info('设置广告插入...');
    try {
      const labels = await this.page.$$('label, .weui-desktop-form__label, .form_group');
      for (const label of labels) {
        const text = await label.evaluate(el => el.textContent);
        if (text.includes('广告') || text.includes('流量主')) {
          const switchEl = await label.$('.weui-desktop-switch, input[type="checkbox"]');
          if (switchEl) {
            const isChecked = await switchEl.evaluate(el =>
              el.classList?.contains('weui-desktop-switch_on') || el.checked
            );
            if (!isChecked) await switchEl.click();
            logger.info('广告插入已开启');
            return;
          }
        }
      }
      logger.warn('未找到广告设置（可能未开通流量主）');
    } catch (err) {
      logger.warn('广告设置失败: ' + err.message);
    }
  }

  // ========== 标签/合集 ==========
  async setTags(tags) {
    logger.info(`设置标签: ${tags.join(', ')}`);
    try {
      // 向下滚动到标签区域
      await this.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await this.sleep(1000);

      const tagArea = await this.page.$('.tag_area, [class*="tag"], .appmsg_tags');
      if (tagArea) {
        for (const tag of tags) {
          const input = await tagArea.$('input');
          if (input) {
            await input.click();
            await input.type(tag, { delay: 30 });
            await this.page.keyboard.press('Enter');
            await this.sleep(500);
          }
        }
        logger.info('标签设置完成');
      } else {
        logger.warn('未找到标签设置区域，请手动添加标签');
      }
    } catch (err) {
      logger.warn('标签设置失败: ' + err.message);
    }
  }

  // ========== 保存草稿 ==========
  async saveDraft(title) {
    logger.info('保存草稿...');
    try {
      // 记录点击保存前的 URL，用于对比变化
      const urlBeforeSave = this.page.url();
      logger.info(`保存前 URL: ${urlBeforeSave}`);

      // 检查正文字数，超长内容提前告警
      const wordCount = await this.getWordCount();
      logger.info(`保存前正文字数: ${wordCount}`);
      if (wordCount > 20000) {
        logger.warn(`正文字数 ${wordCount} 超过 20000，微信公众号可能无法保存`);
      }

      // 滚动回顶部
      await this.page.evaluate(() => window.scrollTo(0, 0));
      await this.sleep(500);

      const btn = await this.findSafeDraftButton();
      if (!btn) {
        logger.error('未找到安全的保存草稿按钮，停止操作以避免误点发布按钮');
        return { confirmed: false, reason: 'safe-draft-button-not-found' };
      }

      const btnText = await btn.evaluate(el => el.textContent.trim());
      logger.info(`找到安全草稿按钮: "${btnText}"`);

      // 点击前注入 MutationObserver，捕获即将出现的 toast/提示/对话框
      // 长文本保存可能需要更长时间，等待 10 秒
      const toastPromise = this.page.evaluate(() => {
        return new Promise((resolve) => {
          const texts = [];
          const collect = (t) => {
            if (t && t.length < 500 && !texts.includes(t)) texts.push(t);
          };
          const obs = new MutationObserver(() => {
            // toast 类元素
            document.querySelectorAll('.page_tips, .weui-desktop-toast, [class*="toast" i]').forEach(el => {
              collect(el.textContent.trim());
            });
            // 对话框 / 弹窗 / 模态框
            document.querySelectorAll('.weui-desktop-dialog, .weui-desktop-dialog__bd, [class*="dialog" i], [class*="modal" i], [class*="popup" i]').forEach(el => {
              collect(el.textContent.trim());
            });
            // 错误提示
            document.querySelectorAll('[class*="error" i], [class*="warn" i], [class*="alert" i]').forEach(el => {
              const t = el.textContent.trim();
              if (t && t.length < 500 && t.length > 2) collect(t);
            });
          });
          obs.observe(document.body, { childList: true, subtree: true, characterData: true });
          // 长文本保存需要更多时间，等待 10 秒
          setTimeout(() => { obs.disconnect(); resolve(texts); }, 10000);
        });
      });

      // 监听浏览器原生 alert/confirm 对话框（用 once 避免重复绑定）
      let dialogMessage = null;
      const dialogHandler = async (dialog) => {
        dialogMessage = dialog.message();
        logger.info(`浏览器对话框: [${dialog.type()}] ${dialogMessage}`);
        await dialog.dismiss();
      };
      this.page.once('dialog', dialogHandler);

      // 点击保存
      await btn.click();

      // 立即截图
      await this.debugScreenshot('05-after-save-click');

      // 等待 10 秒并收集 toast 和对话框内容
      const capturedToasts = await toastPromise;
      logger.info(`保存后捕获的提示 (${capturedToasts.length} 条): ${JSON.stringify(capturedToasts)}`);
      if (dialogMessage) {
        capturedToasts.push(`[dialog] ${dialogMessage}`);
      }

      await this.debugScreenshot('06-after-save-wait');

      // 检查 URL — 对比点击前后的变化
      const currentUrl = this.page.url();
      logger.info(`保存后页面 URL: ${currentUrl}`);

      // 分析捕获到的 toast
      const allTexts = capturedToasts.join('|');
      const successKeywords = ['保存成功', '已保存', '草稿已保存', '保存为草稿成功', 'saved'];
      const failureKeywords = [
        '请先输入', '参数错误', '权限不足', '登录过期', '请登录',
        '保存失败', '操作失败', '保存出错', '请检查', '无法保存',
        'error', 'failed', 'fail', '错误', '失败',
      ];
      // 长文本相关错误关键词（仅匹配明确的长文本错误，避免误匹配页面模板文本）
      const longTextKeywords = [
        '内容过长', '字数过多', '字数超出', '超出限制', '内容太长', '文本过长',
        '字符数超出', '请缩减', '字数限制', '字数超限',
        'content too long', 'exceed.*limit', 'maximum.*length',
      ];
      const foundSuccess = successKeywords.filter(kw => allTexts.includes(kw));
      const foundFailure = failureKeywords.filter(kw => allTexts.includes(kw));
      const foundLongTextError = longTextKeywords.filter(kw => allTexts.includes(kw));

      // 检查 URL 是否新增了 appmsgid（对比点击前）— 最可靠的成功指标
      const hadAppmsgIdBefore = urlBeforeSave.includes('appmsgid=');
      const hasAppmsgIdNow = currentUrl.includes('appmsgid=');
      const appmsgIdAdded = !hadAppmsgIdBefore && hasAppmsgIdNow;
      logger.info(`URL appmsgid 变化: 之前=${hadAppmsgIdBefore}, 现在=${hasAppmsgIdNow}, 新增=${appmsgIdAdded}`);
      if (appmsgIdAdded) {
        logger.info('保存成功 — URL 新增了文章 ID');
        return { confirmed: true, reason: 'url-gained-appmsgid', detail: currentUrl };
      }

      // URL 没变 → 检查是否有明确的错误提示
      if (foundLongTextError.length > 0) {
        logger.error(`检测到长文本错误: ${foundLongTextError.join(', ')}`);
        return { confirmed: false, reason: 'long-text-error', detail: `长文本保存失败: ${foundLongTextError.join(', ')}` };
      }

      if (foundFailure.length > 0) {
        logger.warn(`弹窗显示错误: ${foundFailure.join(', ')}`);
        return { confirmed: false, reason: 'page-shows-error', detail: foundFailure.join(', ') };
      }

      if (foundSuccess.length > 0) {
        logger.info(`弹窗确认保存成功: ${foundSuccess.join(', ')}`);

        // toast 确认成功 + URL 有 appmsgid → 直接确认（最可靠的组合）
        if (hasAppmsgIdNow) {
          logger.info('toast + URL appmsgid 双重确认，保存成功');
          return { confirmed: true, reason: 'toast-and-url-confirmed', detail: `toast: ${foundSuccess.join(', ')}, url: ${currentUrl}` };
        }

        // URL 没有 appmsgid → 等待后再次检查
        await this.sleep(5000);
        const urlAfterWait = this.page.url();
        if (!urlBeforeSave.includes('appmsgid=') && urlAfterWait.includes('appmsgid=')) {
          logger.info('等待后 URL 已包含文章 ID，保存成功');
          return { confirmed: true, reason: 'url-has-appmsgid-after-wait', detail: urlAfterWait };
        }

        // URL 仍无 appmsgid → 去草稿列表验证
        const verified = await this.verifyDraftSaved(title);
        if (verified.confirmed) return verified;
        logger.warn('toast 显示保存成功，但 URL 和列表验证均未确认');
        return { confirmed: false, reason: 'toast-success-but-unverified', detail: `toast: ${foundSuccess.join(', ')}` };
      }

      // 页面无明确反馈，但 URL 已包含 appmsgid（可能是编辑已有草稿）
      if (hasAppmsgIdNow) {
        logger.info('URL 已包含 appmsgid（可能是编辑已有草稿），保存可能成功');
        const verified = await this.verifyDraftSaved(title);
        if (verified.confirmed) return verified;
      }

      // 页面无明确反馈，尝试去草稿列表验证
      logger.info('弹窗无明确反馈，尝试导航到草稿列表验证...');
      const verified = await this.verifyDraftSaved(title);
      if (verified.confirmed) return verified;

      logger.warn('保存按钮已点击，但未能确认草稿出现在公众号后台');
      return { confirmed: false, reason: 'unable-to-verify', detail: '点击保存后页面无反馈，草稿列表中也未找到文章' };

    } catch (err) {
      logger.error('保存草稿失败: ' + err.message);
      return { confirmed: false, reason: 'exception', detail: err.message };
    }
  }

  /**
   * 验证文章是否真的保存到了草稿箱
   * 导航到公众号后台的草稿列表页面，搜索文章标题
   */
  async verifyDraftSaved(title) {
    logger.info(`验证草稿是否已保存: "${title}"`);
    try {
      // 提取 token
      const token = await this.extractToken();
      if (!token) {
        logger.warn('无法提取 token，跳过草稿列表验证');
        return { confirmed: false, reason: 'no-token' };
      }

      // 导航到素材管理/草稿列表页面
      const draftListUrl = `https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_list&action=list&type=77&token=${token}&lang=zh_CN`;
      logger.info(`导航到草稿列表: ${draftListUrl}`);
      await this.page.goto(draftListUrl, { waitUntil: 'networkidle2', timeout: 30000 });
      await this.sleep(3000);

      await this.debugScreenshot('07-draft-list');

      // 获取页面可见文本
      const pageText = await this.page.evaluate(() => document.body.innerText || '');
      logger.info(`草稿列表页面文本长度: ${pageText.length} 字符`);

      // Unicode 归一化后精确匹配
      const normalizedPage = pageText.normalize('NFC');
      const normalizedTitle = title.normalize('NFC');
      if (normalizedPage.includes(normalizedTitle)) {
        logger.info(`草稿列表中找到标题: "${title}"`);
        return { confirmed: true, reason: 'found-in-draft-list', detail: '草稿列表中找到文章标题' };
      }

      // 标题可能被截断，尝试搜索前20个字符
      const shortTitle = normalizedTitle.substring(0, 20);
      if (shortTitle !== normalizedTitle && normalizedPage.includes(shortTitle)) {
        logger.info(`草稿列表中找到标题(截断): "${shortTitle}"`);
        return { confirmed: true, reason: 'found-in-draft-list', detail: '草稿列表中找到文章标题(截断匹配)' };
      }

      // 模糊匹配：去掉所有标点和特殊字符后比较
      const normalizeForMatch = (s) => s.replace(/[^a-zA-Z0-9一-鿿]/g, '').toLowerCase();
      const fuzzyTitle = normalizeForMatch(title);
      const fuzzyPage = normalizeForMatch(pageText);
      logger.info(`模糊匹配: title="${fuzzyTitle.substring(0, 30)}..." page="${fuzzyPage.substring(0, 100)}..."`);
      if (fuzzyTitle.length >= 8 && fuzzyPage.includes(fuzzyTitle)) {
        logger.info(`草稿列表中找到标题(模糊匹配)`);
        return { confirmed: true, reason: 'found-in-draft-list', detail: '草稿列表中找到文章标题(模糊匹配)' };
      }

      // 也尝试搜索标题的前10个汉字
      const first10Chars = fuzzyTitle.substring(0, 10);
      if (first10Chars.length >= 5 && fuzzyPage.includes(first10Chars)) {
        logger.info(`草稿列表中找到标题(纯文本匹配): "${first10Chars}"`);
        return { confirmed: true, reason: 'found-in-draft-list', detail: '草稿列表中找到文章标题(纯文本匹配)' };
      }

      logger.warn(`草稿列表中未找到标题: "${title}"`);
      logger.info(`草稿列表页面前500字符: ${pageText.substring(0, 500)}`);
      return { confirmed: false, reason: 'not-in-draft-list', detail: '草稿列表中未找到该标题' };

    } catch (err) {
      logger.warn(`草稿列表验证出错: ${err.message}`);
      return { confirmed: false, reason: 'verify-error', detail: err.message };
    }
  }

  // ========== 安全工具方法 ==========

  /**
   * 截图调试：保存当前页面截图到 debug/ 目录
   */
  async debugScreenshot(name) {
    if (!fs.existsSync(DEBUG_DIR)) fs.mkdirSync(DEBUG_DIR, { recursive: true });
    const filePath = path.join(DEBUG_DIR, `wechat-${name}.png`);
    await this.page.screenshot({ path: filePath, fullPage: true });
    logger.info(`调试截图已保存: ${filePath}`);
    return filePath;
  }

  /**
   * 诊断当前页面的关键选择器是否存在
   * 输出到日志，方便定位选择器过时问题
   */
  async diagnoseSelectors() {
    const checks = [
      { label: '标题-input[name="title"]', sel: 'input[name="title"]' },
      { label: '标题-#title', sel: '#title' },
      { label: '标题-.title_input', sel: '.title_input input' },
      { label: '标题-contenteditable', sel: '.title_editor [contenteditable="true"], .title [contenteditable="true"]' },
      { label: '编辑器-#ueditor_0', sel: '#ueditor_0' },
      { label: '编辑器-.ProseMirror', sel: '.ProseMirror' },
      { label: '编辑器-.ql-editor', sel: '.ql-editor' },
      { label: '编辑器-#js_editor_area', sel: '#js_editor_area' },
      { label: '编辑器-[contenteditable]', sel: '[contenteditable="true"]' },
      { label: '摘要-textarea[name="digest"]', sel: 'textarea[name="digest"]' },
      { label: '摘要-#digest', sel: '#digest' },
      { label: '摘要-data-placeholder', sel: '[data-placeholder*="摘要"]' },
    ];

    logger.info('=== 选择器诊断 ===');
    for (const { label, sel } of checks) {
      const found = await this.page.$(sel);
      logger.info(`  ${found ? '✓' : '✗'} ${label}`);
    }
    logger.info('=== 诊断结束 ===');
  }

  /**
   * 获取页面底部显示的正文字数
   */
  async getWordCount() {
    return this.page.evaluate(() => {
      const el = document.querySelector('.js_word_count, [class*="word_count"], .fold_tips_value');
      return el ? parseInt(el.textContent, 10) || 0 : -1;
    });
  }

  /**
   * 判断按钮文本是否危险（黑名单）
   * 包含以下任意关键词则视为危险，绝对禁止点击
   */
  isDangerousButtonText(text) {
    const blacklist = ['群发', '发布', '发表', '推送', '发送', 'publish', 'send', 'mass', 'broadcast'];
    const lower = text.toLowerCase();
    return blacklist.some(kw => lower.includes(kw));
  }

  /**
   * 判断按钮文本是否为安全的草稿保存按钮（白名单）
   * 优先匹配明确的草稿关键词，精确匹配"保存"也允许
   */
  isSafeDraftButtonText(text) {
    const trimmed = text.trim();

    // 优先：明确包含"草稿"关键词
    const draftKeywords = ['保存草稿', '存为草稿', '保存为草稿', '仅保存', 'save draft'];
    if (draftKeywords.some(kw => trimmed.includes(kw) || trimmed.toLowerCase().includes(kw))) {
      return true;
    }

    // 谨慎：文本完全等于"保存"或"Save"（不能包含其他字符）
    if (trimmed === '保存' || trimmed.toLowerCase() === 'save') {
      return true;
    }

    return false;
  }

  /**
   * 查找安全的草稿保存按钮
   * 只返回通过白名单且不触发黑名单的按钮，找不到则返回 null
   */
  async findSafeDraftButton() {
    const buttons = await this.page.$$('button, .weui-desktop-btn, a.weui-desktop-btn, [role="button"]');
    for (const btn of buttons) {
      const text = await btn.evaluate(el => el.textContent.trim());
      if (!text) continue;

      // 黑名单拦截
      if (this.isDangerousButtonText(text)) {
        logger.warn(`跳过危险按钮: "${text}"`);
        continue;
      }

      // 白名单匹配
      if (this.isSafeDraftButtonText(text)) {
        return btn;
      }
    }
    return null;
  }

  /**
   * 通用按钮查找（带黑名单保护）
   * 注意：此方法仅用于非发布场景（封面确认、原创确认等）
   */
  async findButton(texts) {
    const buttons = await this.page.$$('button, .weui-desktop-btn, a.weui-desktop-btn, [role="button"]');
    for (const btn of buttons) {
      const text = await btn.evaluate(el => el.textContent.trim());
      if (!text) continue;

      // 黑名单保护：任何场景都不应点击危险按钮
      if (this.isDangerousButtonText(text)) {
        logger.warn(`跳过危险按钮: "${text}"`);
        continue;
      }

      if (texts.some(t => text.includes(t))) {
        return btn;
      }
    }
    return null;
  }

  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async close() {
    if (this.browser) {
      await this.browser.close();
    }
  }
}

module.exports = WeChatBrowser;
