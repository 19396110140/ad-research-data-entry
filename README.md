# AD 分期研究病例数据录入系统（Cloudflare Pages + D1 云端版）

## 目录结构
- `public/index.html`：前端完整系统（支持云端自动同步 + 本地离线降级 + 影像压缩上传 + 9表/宽表 Excel 导入导出）
- `functions/api/cases.js`：病例数据云端读写接口（对接 Cloudflare D1）
- `functions/api/images.js`：影像附件云端读写接口（D1 保存索引，私有 R2 保存图片）
- `schema.sql`：Cloudflare D1 建表 SQL

## 快速部署步骤
1. 将本文件夹内所有文件推送到你的 GitHub **私有仓库（Private）**。
2. 在 Cloudflare 控制台进入 **Storage & Databases -> D1 SQL Database**，创建名为 `ad-db` 的数据库。
3. 进入 `ad-db` 的 **Console**，只粘贴仓库根目录 `schema.sql` 文件中的 SQL 内容。不要粘贴 Markdown 代码围栏、命令提示符 `>`、Python 输出或部署说明。执行后应看到 `cases`、`case_images` 两张表。
4. 在 Cloudflare 控制台进入 **Workers & Pages -> Create -> Pages -> Connect to Git**，关联你的 GitHub 私有仓库。构建命令留空，**Build output directory 填 `public`**。如果项目设置里有 `npx wrangler deploy`，请删除；这是 Pages Functions 项目，不使用该 Workers 部署命令。
5. 部署完成后，进入该项目的 **Settings -> Bindings -> Add**，选择 **D1 database**，Variable name 填 `DB`，选择 `ad-db`，保存。
6. 在同一生产环境添加 **R2 bucket** 绑定，变量名为 `IMAGES`，关联私有存储桶，再重新部署使绑定生效。
7. （强烈推荐）在 Cloudflare **Zero Trust -> Access -> Applications** 中为该域名配置白名单邮箱验证，拦截未授权访问。

## 安全审查结论（部署前必读）

- 病例和影像属于敏感临床研究数据。仅把 GitHub 仓库设为 Private 不会保护已部署网站的数据接口。
- 在 Zero Trust 为站点设置邮箱白名单，并在 Pages 生产环境添加 `ACCESS_ISSUER`（完整的 `https://团队名.cloudflareaccess.com`）和 `ACCESS_AUD`（Access 应用的 AUD 标签）。API 使用团队公钥校验 Access 令牌的签名、签发者、受众和有效期。
- 认证配置缺失时 API 拒绝请求。`REQUIRE_AUTH=false` 仅用于本机回环地址上的开发。
- 新影像写入私有 R2，旧版保存在 D1 的 Base64 影像可继续读取。图片读取经过同一套 Access 校验，JSON 完整快照仍会内嵌图片。
- 上传前仍应去除姓名、住院号、身份证号等直接标识符；不要把真实病例数据、导出的 JSON 或影像文件提交到 Git 仓库。
