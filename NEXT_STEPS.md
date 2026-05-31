# 下一步任务

核心流程已跑通，以下是后续低优先级优化任务。

## 1. ~~验证长文本保存修复~~ ✅ 已完成
2026-05-31 验证通过：
- 长文本（1494字）正确保存到草稿箱
- 日志正确显示保存状态（toast "已保存" + 草稿列表验证成功）
- 修复了 Unicode 匹配失败导致的误判问题
- 修复了 toast 捕获页面模板文本导致的误判问题

## 2. 清理 publish.js 死代码
publish.js 第 175-222 行的 `saveDraft` 函数调用了不存在的 `wb.clickSaveButton()`，属于死代码。`main()` 使用的是 `wb.publishArticle()` → `this.saveDraft()`。应删除该死代码避免混淆。

## 3. 适配原创声明选择器
微信公众号后台 UI 已变更，当前 `setOriginal()` 中基于 `.weui-desktop-switch` + label 文本匹配的方式找不到原创开关。需要查看最新页面结构，更新选择器。

## 4. 适配赞赏设置
同上，`setReward()` 的选择器需要适配。

## 5. 适配广告设置
`setAd()` 存在 ElementHandle 兼容性问题（"Node is either not clickable or not an Element"）。需改用 page.evaluate() 直接操作 DOM。

## 6. 增加封面图自动生成或上传
当前文章若无图片，封面图区域为空。可选方案：
- 在 formatter.js 中自动生成一张带标题的封面图
- 或通过微信公众号 API 上传本地图片作为封面

## 7. 最终完整生产测试
所有选择器适配完成后，用全新 topic 跑一次完整的 `node run.js --publish`，验证全部功能（包括原创、赞赏、广告、封面图）后，确认公众号草稿箱内容正确。
