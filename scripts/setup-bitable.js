/**
 * 一次性脚本：创建飞书多维表格「公众号文章管理」+ 数据表「文章库」+ 全部字段
 * 运行: node scripts/setup-bitable.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const client = require('D:/feishu-bot/src/client');
const logger = require('../src/logger');

async function main() {
  try {
    // 1. 创建多维表格
    logger.info('正在创建多维表格「公众号文章管理」...');
    const bitable = await client.post('/bitable/v1/apps', {
      name: '公众号文章管理',
      folder_token: '',
    });
    const appToken = bitable.app.app_token;
    logger.info(`多维表格创建成功! app_token: ${appToken}`);

    // 2. 获取默认数据表
    const tables = await client.get(`/bitable/v1/apps/${appToken}/tables`);
    const tableId = tables.items[0].table_id;

    // 重命名默认表为「文章库」
    await client.patch(`/bitable/v1/apps/${appToken}/tables/${tableId}`, {
      name: '文章库',
    });
    logger.info(`数据表重命名为「文章库」, table_id: ${tableId}`);

    // 3. 创建字段
    logger.info('正在创建字段...');
    const fields = [
      { field_name: '文章标题', type: 1 },
      { field_name: '主题关键词', type: 1 },
      { field_name: '内容摘要', type: 1 },
      { field_name: '飞书文档链接', type: 15 },
      { field_name: '生成时间', type: 5 },
      {
        field_name: '状态', type: 3, property: {
          options: [
            { name: '待审核', color: 0 },
            { name: '已发布', color: 1 },
            { name: '需修改', color: 2 },
            { name: '生成失败', color: 3 },
          ],
        },
      },
      { field_name: '字数', type: 2 },
      { field_name: '标签', type: 1 },
      { field_name: '审核备注', type: 1 },
      { field_name: '生成模型', type: 1 },
      { field_name: '封面图链接', type: 15 },
      { field_name: '微信草稿ID', type: 1 },
    ];

    for (const field of fields) {
      await client.post(`/bitable/v1/apps/${appToken}/tables/${tableId}/fields`, field);
      logger.info(`  字段「${field.field_name}」创建成功`);
    }

    // 4. 输出配置信息
    console.log('\n========== 配置完成 ==========');
    console.log(`BITABLE_APP_TOKEN=${appToken}`);
    console.log(`BITABLE_TABLE_ID=${tableId}`);
    console.log('================================');
    console.log('\n请将以上两行添加到 .env 文件中\n');
    console.log(`飞书多维表格链接: https://feishu.cn/base/${appToken}`);

  } catch (err) {
    logger.error('建表失败:', err.message);
    if (err.response?.data) {
      console.error('API 详情:', JSON.stringify(err.response.data, null, 2));
    }
    process.exit(1);
  }
}

main();
