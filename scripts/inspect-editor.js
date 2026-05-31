/**
 * 诊断脚本：抓取微信公众号编辑页面的真实 DOM 结构
 * 用法: node scripts/inspect-editor.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const COOKIES_PATH = path.join(__dirname, '..', '.wechat-cookies.json');
const USER_DATA = path.join(__dirname, '..', '.chrome-user-data');
const OUTPUT_DIR = path.join(__dirname, '..', 'debug');

async function main() {
  if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR);

  console.log('启动浏览器...');
  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: false,
    userDataDir: USER_DATA,
    defaultViewport: { width: 1280, height: 900 },
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--lang=zh-CN'],
  });

  const page = await browser.newPage();
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(60000);

  // Load cookies
  if (fs.existsSync(COOKIES_PATH)) {
    const cookies = JSON.parse(fs.readFileSync(COOKIES_PATH, 'utf-8'));
    await page.setCookie(...cookies);
    console.log('已加载 Cookie');
  }

  // 1. Go to MP home
  console.log('进入公众号后台...');
  await page.goto('https://mp.weixin.qq.com/', { waitUntil: 'networkidle2' });
  console.log('当前 URL:', page.url());

  const url = page.url();
  if (url.includes('login') || url.includes('bizlogin')) {
    console.log('\n========================================');
    console.log('  请用微信扫码登录');
    console.log('========================================\n');
    await page.waitForFunction(
      () => !window.location.href.includes('login') && !window.location.href.includes('bizlogin'),
      { timeout: 120000 }
    );
    await new Promise(r => setTimeout(r, 3000));
    // Save cookies
    const cookies = await page.cookies();
    fs.writeFileSync(COOKIES_PATH, JSON.stringify(cookies, null, 2));
    console.log('登录成功，Cookie 已保存');
  }

  console.log('登录后 URL:', page.url());

  // 2. Extract token — try multiple methods
  let token = '';

  // Method 1: from current URL
  const urlToken = page.url().match(/token=(\d+)/);
  if (urlToken) token = urlToken[1];

  // Method 2: from page links
  if (!token) {
    token = await page.evaluate(() => {
      // Check all links
      for (const a of document.querySelectorAll('a[href*="token="]')) {
        const m = a.href.match(/token=(\d+)/);
        if (m) return m[1];
      }
      // Check all scripts/inline data
      for (const script of document.querySelectorAll('script')) {
        const m = script.textContent.match(/token[\"']?\s*[:=]\s*[\"']?(\d+)/);
        if (m) return m[1];
      }
      // Check window.wx.commonData or similar
      try {
        if (window.wx && window.wx.commonData && window.wx.commonData.data && window.wx.commonData.data.token) {
          return String(window.wx.commonData.data.token);
        }
      } catch {}
      return '';
    });
  }

  // Method 3: from cookies
  if (!token) {
    const cookies = await page.cookies();
    for (const c of cookies) {
      if (c.name === 'slave_sid') {
        // Sometimes token is embedded in session
      }
    }
  }

  // Method 4: navigate to appmsg list page first to get token
  if (!token) {
    console.log('URL 和页面中未找到 token，尝试从图文消息列表获取...');
    // Click "图文消息" link if on home page
    const newUrl = page.url();
    if (newUrl.includes('/cgi-bin/home')) {
      // Try to navigate to the appmsg page via sidebar link
      const appmsgLink = await page.evaluate(() => {
        const links = document.querySelectorAll('a[href*="appmsg"]');
        for (const l of links) {
          if (l.href.includes('token=')) return l.href;
        }
        // Try sidebar menu items
        const menuItems = document.querySelectorAll('.weui-desktop-sidebar__item a, .menu_item a');
        for (const item of menuItems) {
          if (item.href.includes('token=')) return item.href;
        }
        return '';
      });
      if (appmsgLink) {
        const m = appmsgLink.match(/token=(\d+)/);
        if (m) token = m[1];
      }
    }
  }

  if (!token) {
    console.error('无法提取 token');
    console.log('当前 URL:', page.url());
    // Save page HTML for debugging
    const html = await page.content();
    fs.writeFileSync(path.join(OUTPUT_DIR, 'home-page.html'), html.substring(0, 50000), 'utf-8');
    await page.screenshot({ path: path.join(OUTPUT_DIR, 'home-page.png'), fullPage: false });
    console.log('已保存首页 HTML 和截图到 debug/');
    await browser.close();
    return;
  }
  console.log('Token:', token);

  // 3. Navigate to article editor
  console.log('进入图文编辑页...');
  await page.goto(
    `https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit&action=edit&type=77&token=${token}`,
    { waitUntil: 'networkidle2', timeout: 60000 }
  );
  await new Promise(r => setTimeout(r, 5000));

  // Take screenshot
  await page.screenshot({ path: path.join(OUTPUT_DIR, 'editor-page.png'), fullPage: false });
  console.log('截图已保存: debug/editor-page.png');

  // 4. Dump DOM structure for key areas
  const domInfo = await page.evaluate(() => {
    const info = {};

    // Title area
    const titleSelectors = [
      'input[name="title"]', '#title', '.title_input input',
      '[data-placeholder*="标题"]', '.title_editor', '#js_title',
      '.title-wrap', '[class*="title"] input', '[class*="title"] [contenteditable]'
    ];
    info.titleArea = {};
    for (const sel of titleSelectors) {
      const el = document.querySelector(sel);
      if (el) {
        info.titleArea[sel] = {
          tag: el.tagName,
          id: el.id,
          className: el.className,
          contentEditable: el.contentEditable,
          placeholder: el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || '',
          type: el.type || '',
        };
      }
    }

    // Editor area
    const editorSelectors = [
      '#ueditor_0', '.ProseMirror', '.ql-editor', '#js_editor_area',
      '.edui-body-container', '#js_editor', '.weui-desktop-form__content [contenteditable]',
      '[contenteditable="true"]', '.editor-container', '.edit_area'
    ];
    info.editorArea = {};
    for (const sel of editorSelectors) {
      const els = document.querySelectorAll(sel);
      if (els.length > 0) {
        info.editorArea[sel] = {
          count: els.length,
          first: {
            tag: els[0].tagName,
            id: els[0].id,
            className: els[0].className.substring(0, 200),
            contentEditable: els[0].contentEditable,
            childCount: els[0].children.length,
          }
        };
      }
    }

    // All contenteditable elements
    const editables = document.querySelectorAll('[contenteditable="true"]');
    info.contentEditables = [];
    for (const el of editables) {
      info.contentEditables.push({
        tag: el.tagName,
        id: el.id,
        className: el.className.substring(0, 150),
        parentId: el.parentElement?.id || '',
        parentClass: el.parentElement?.className?.substring(0, 100) || '',
        rect: el.getBoundingClientRect(),
      });
    }

    // Digest / summary area
    const digestSelectors = [
      'textarea[name="digest"]', '#digest', '[data-placeholder*="摘要"]',
      '.digest_textarea', 'textarea.appmsg_digest', '[class*="digest"]',
      '#js_digest', '.summary-area'
    ];
    info.digestArea = {};
    for (const sel of digestSelectors) {
      const el = document.querySelector(sel);
      if (el) {
        info.digestArea[sel] = {
          tag: el.tagName,
          id: el.id,
          className: el.className.substring(0, 150),
          placeholder: el.getAttribute('placeholder') || '',
        };
      }
    }

    // Buttons on the page
    info.buttons = [];
    const btns = document.querySelectorAll('button, .weui-desktop-btn, a.weui-desktop-btn, [role="button"]');
    for (const btn of btns) {
      const text = btn.textContent.trim().substring(0, 50);
      if (text) {
        info.buttons.push({
          tag: btn.tagName,
          text,
          className: btn.className.substring(0, 100),
          id: btn.id || '',
        });
      }
    }

    // Form sections / labels
    info.formLabels = [];
    const labels = document.querySelectorAll('.weui-desktop-form__label, label, .form_group');
    for (const label of labels) {
      const text = label.textContent.trim().substring(0, 80);
      if (text) {
        info.formLabels.push({
          tag: label.tagName,
          text,
          className: label.className.substring(0, 100),
        });
      }
    }

    // Iframes
    const iframes = document.querySelectorAll('iframe');
    info.iframes = [];
    for (const iframe of iframes) {
      info.iframes.push({
        id: iframe.id,
        name: iframe.name,
        src: iframe.src?.substring(0, 200) || '',
        className: iframe.className,
      });
    }

    // Cover image area
    const coverSelectors = [
      '.js_cover', '.cover_area', '[class*="cover"]',
      '.appmsg_thumb_area', '#js_cover', '.thumb-area'
    ];
    info.coverArea = {};
    for (const sel of coverSelectors) {
      const el = document.querySelector(sel);
      if (el) {
        info.coverArea[sel] = {
          tag: el.tagName,
          id: el.id,
          className: el.className.substring(0, 150),
        };
      }
    }

    return info;
  });

  fs.writeFileSync(
    path.join(OUTPUT_DIR, 'editor-dom.json'),
    JSON.stringify(domInfo, null, 2),
    'utf-8'
  );
  console.log('DOM 结构已保存: debug/editor-dom.json');

  // Print summary
  console.log('\n===== DOM 诊断摘要 =====');
  console.log('\n标题区域:', Object.keys(domInfo.titleArea).length ? domInfo.titleArea : '未找到');
  console.log('\n编辑器区域:', Object.keys(domInfo.editorArea).length ? domInfo.editorArea : '未找到');
  console.log('\ncontenteditable 元素数量:', domInfo.contentEditables.length);
  for (const ce of domInfo.contentEditables) {
    console.log(`  ${ce.tag}#${ce.id}.${ce.className.substring(0, 60)} (w:${Math.round(ce.rect.width)} h:${Math.round(ce.rect.height)})`);
  }
  console.log('\n摘要区域:', Object.keys(domInfo.digestArea).length ? domInfo.digestArea : '未找到');
  console.log('\niframe 数量:', domInfo.iframes.length);
  for (const iframe of domInfo.iframes) {
    console.log(`  ${iframe.id || iframe.name || '(unnamed)'} src=${iframe.src.substring(0, 100)}`);
  }
  console.log('\n封面图区域:', Object.keys(domInfo.coverArea).length ? domInfo.coverArea : '未找到');
  console.log('\n按钮:', domInfo.buttons.length, '个');
  for (const btn of domInfo.buttons.slice(0, 20)) {
    console.log(`  [${btn.tag}] "${btn.text}" .${btn.className.substring(0, 60)}`);
  }
  console.log('\n表单标签:', domInfo.formLabels.length, '个');
  for (const label of domInfo.formLabels.slice(0, 20)) {
    console.log(`  [${label.tag}] "${label.text}"`);
  }

  console.log('\n===== 诊断完成 =====');
  console.log('截图: debug/editor-page.png');
  console.log('JSON: debug/editor-dom.json');

  await browser.close();
}

main().catch(err => {
  console.error('诊断失败:', err.message);
  process.exit(1);
});
