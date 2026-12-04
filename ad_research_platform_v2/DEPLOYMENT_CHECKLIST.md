# 部署核对清单

- [ ] `wrangler.toml` 已填写真实 D1 `database_id`
- [ ] 已执行 `npx wrangler d1 execute ad-research-db --remote --file=schema.sql`
- [ ] 已执行 `npx wrangler deploy`
- [ ] 打开 `/api/health` 返回 `database: true`
- [ ] 新增病例后刷新，病例仍存在
- [ ] 上传图片后刷新，图片仍可显示
- [ ] 换设备访问相同 Worker 地址，能读取相同病例
- [ ] 数据管理页下载 CSV 成功
