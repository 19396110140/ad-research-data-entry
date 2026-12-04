# AD 分期不匹配研究数据平台 v2

这是一个无密码入口的病例数据录入网站。病例、影像和修改记录通过 Cloudflare Worker + D1 保存，换设备访问同一个部署地址即可读取同一份数据。

## 目录

- `public/index.html`：页面结构
- `public/app.js`：路由、病例录入、上传、导出逻辑
- `public/styles.css`：完整 UI 样式
- `worker.js`：D1 API、图片接口、CSV 导出
- `schema.sql`：首次建表
- `migration_no_r2.sql`：旧版本图片表迁移参考
- `wrangler.toml`：Cloudflare 部署配置

## 本地预览

```powershell
npx wrangler dev
```

## 部署前必须做的配置

1. 在 Cloudflare D1 创建数据库 `ad-research-db`。
2. 把 D1 的真实 `database_id` 写入 `wrangler.toml`，替换 `REPLACE_WITH_D1_DATABASE_ID`。
3. 执行 `npx wrangler d1 execute ad-research-db --remote --file=schema.sql`。
4. 执行 `npx wrangler deploy`。

当前版本按你的要求取消密码验证，任何知道部署地址的人都可以新增、修改和删除数据。图片因为没有 R2 权限，暂存为 D1 Base64；单张图片建议控制在 1.8MB 内，病例数量很多时应迁移到对象存储。
