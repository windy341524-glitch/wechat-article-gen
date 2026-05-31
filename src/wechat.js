const axios = require('axios');
const fs = require('fs');
const FormData = require('form-data');
const path = require('path');
const logger = require('./logger');

const WX_BASE = 'https://api.weixin.qq.com/cgi-bin';

class WeChatClient {
  constructor() {
    this.appId = process.env.WX_APP_ID;
    this.appSecret = process.env.WX_APP_SECRET;
    this.token = null;
    this.tokenExpiry = 0;

    if (!this.appId || !this.appSecret) {
      throw new Error('请在 .env 中配置 WX_APP_ID 和 WX_APP_SECRET');
    }
  }

  async getToken() {
    if (this.token && Date.now() < this.tokenExpiry - 300_000) {
      return this.token;
    }

    logger.info('正在获取微信 access_token...');
    const res = await axios.get(`${WX_BASE}/token`, {
      params: { grant_type: 'client_credential', appid: this.appId, secret: this.appSecret },
    });

    if (res.data.errcode) {
      throw new Error(`获取 access_token 失败: [${res.data.errcode}] ${res.data.errmsg}`);
    }

    this.token = res.data.access_token;
    this.tokenExpiry = Date.now() + res.data.expires_in * 1000;
    logger.info('access_token 获取成功');
    return this.token;
  }

  async request(method, urlPath, data, params) {
    const token = await this.getToken();
    const url = `${WX_BASE}${urlPath}?access_token=${token}`;

    const config = { method, url, timeout: 30000 };
    if (data) config.data = data;
    if (params) config.params = { ...params, access_token: token };

    const res = await axios(config);
    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`微信 API 错误 [${res.data.errcode}]: ${res.data.errmsg}`);
    }
    return res.data;
  }

  /**
   * 上传永久图片素材 → media_id（用作封面图）
   * @param {string} imagePath - 本地图片路径
   */
  async uploadImage(imagePath) {
    logger.info(`上传封面图: ${imagePath}`);
    const token = await this.getToken();
    const form = new FormData();
    form.append('media', fs.createReadStream(imagePath));

    const res = await axios.post(
      `${WX_BASE}/material/add_material?access_token=${token}&type=image`,
      form,
      { headers: form.getHeaders(), timeout: 60000 }
    );

    if (res.data.errcode) {
      throw new Error(`上传图片失败: [${res.data.errcode}] ${res.data.errmsg}`);
    }

    logger.info(`封面图上传成功: ${res.data.media_id}`);
    return res.data.media_id;
  }

  /**
   * 创建草稿
   * @param {object} article - { title, content(HTML), author, digest, thumb_media_id }
   */
  async addDraft({ title, content, author, digest, thumb_mediaId }) {
    logger.info(`创建草稿: "${title}"`);

    const articles = {
      title,
      content,
      author: author || '',
      digest: digest || '',
      content_source_url: '',
      need_open_comment: 0,
      only_fans_can_comment: 0,
    };

    // 封面图是可选的，但有会更好看
    if (thumb_mediaId) {
      articles.thumb_media_id = thumb_mediaId;
    }

    const res = await this.request('POST', '/draft/add', { articles: [articles] });

    logger.info(`草稿创建成功: ${res.media_id}`);
    return res.media_id;
  }

  /**
   * 发布草稿
   * @param {string} mediaId - 草稿的 media_id
   */
  async submitPublish(mediaId) {
    logger.info(`发布草稿: ${mediaId}`);
    const res = await this.request('POST', '/freepublish/submit', { media_id: mediaId });

    logger.info(`发布任务已提交: publish_id=${res.publish_id}`);
    return res.publish_id;
  }

  /**
   * 查询发布状态
   * @param {string} publishId
   */
  async getPublishStatus(publishId) {
    const res = await this.request('POST', '/freepublish/get', { publish_id: publishId });
    return res;
  }
}

module.exports = WeChatClient;
