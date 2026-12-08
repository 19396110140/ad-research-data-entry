# AD 分期研究病例数据录入系统（Cloudflare Pages + D1 云端版）

## 目录结构
- `public/index.html`：前端完整系统（支持云端自动同步 + 本地离线降级 + 影像压缩上传 + 9表/宽表 Excel 导入导出）
- `functions/api/cases.js`：病例数据云端读写接口（对接 Cloudflare D1）
- `functions/api/images.js`：影像附件云端读写接口（对接 Cloudflare D1，无需 R2，免绑卡）
- `schema.sql`：Cloudflare D1 建表 SQL

## 快速部署步骤
1. 将本文件夹内所有文件推送到你的 GitHub **私有仓库（Private）**。
2. 在 Cloudflare 控制台进入 **Storage & Databases -> D1 SQL Database**，创建名为 `ad-db` 的数据库。
3. 进入 `ad-db` 的 **Console**，只粘贴仓库根目录 `schema.sql` 文件中的 SQL 内容。不要粘贴 Markdown 代码围栏、命令提示符 `>`、Python 输出或部署说明。执行后应看到 `cases`、`case_images` 两张表。
4. 在 Cloudflare 控制台进入 **Workers & Pages -> Create -> Pages -> Connect to Git**，关联你的 GitHub 私有仓库。构建命令留空，**Build output directory 填 `public`**。如果项目设置里有 `npx wrangler deploy`，请删除；这是 Pages Functions 项目，不使用该 Workers 部署命令。
5. 部署完成后，进入该项目的 **Settings -> Bindings -> Add**，选择 **D1 database**，Variable name 填 `DB`，选择 `ad-db`，保存。
6. 切到 **Deployments**，对最新部署点击 **Retry deployment** 使绑定生效。
7. （强烈推荐）在 Cloudflare **Zero Trust -> Access -> Applications** 中为该域名配置白名单邮箱验证，拦截未授权访问。

## 安全审查结论（部署前必读）

- 病例和影像属于敏感临床研究数据。仅把 GitHub 仓库设为 Private 不会保护已部署网站的数据接口。
- API 已支持通过环境变量 `REQUIRE_AUTH=true` 强制检查 Cloudflare Access 注入的 `Cf-Access-Authenticated-User-Email` 请求头。请在 Pages 项目设置中添加该变量，并在 Zero Trust 中将站点配置为邮箱白名单后再录入真实数据。
- 如果 `REQUIRE_AUTH` 未设置为 `true`，API 会保持兼容本地离线演示模式，但任何能访问站点的人都可能读取或修改数据。此模式只适合演示，不能用于真实病例。
- 当前影像使用 Base64 存入 D1，适合小规模研究原型；大量影像建议改用受访问控制的 R2，并限制单用户上传频率。
- 上传前仍应去除姓名、住院号、身份证号等直接标识符；不要把真实病例数据、导出的 JSON 或影像文件提交到 Git 仓库。
