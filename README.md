# AD 病例数据管理

打开站点直接进入工作台。站点使用服务器上的 SQLite 数据库，所有设备访问同一个服务器网址时读取同一套数据。工作台、病例列表和影像资料页在前台打开时约每 10 秒自动同步，正在填写的病例表单保留输入。录入界面按原 V2.2 工作簿保留本院患者主表、分期与 CSVD 双人评估、排除标准、补充临床资料和 ADNI 外部验证，去掉量表版本字段。Excel 源表预先计算且有结果的值可随原表导入，网页当前支持手工录入衍生分数和分期。

## 上传到 GitHub

用本目录作为仓库根目录。提交代码、依赖锁文件、Dockerfile 和 Compose 配置。GitHub Actions 会检查代码、构建容器并访问健康接口。病例数据库、原始工作簿、导出文件及备份独立保管。

## 自有服务器运行

服务器需安装 Docker Engine 和 Compose。克隆自己的仓库，进入仓库根目录：

```sh
docker compose up -d --build
docker compose ps
curl --fail http://127.0.0.1:8796/api/health
```

Compose 默认只把端口绑定到服务器的 `127.0.0.1:8796`。用现有的 HTTPS 反向代理转发到这个端口，保留原始 `Host` 请求头，并在服务器的 `.env` 写入实际地址，例如 `AD_PUBLIC_ORIGIN=https://cases.example.org`。访问真实病例的入口应只向机构内网或现有私有网络开放。站点本身没有密码和账号页面。局域网直接访问可在服务器的 `.env` 中设置 `AD_BIND_IP=192.168.1.20` 和 `AD_PUBLIC_ORIGIN=http://192.168.1.20:8796`，用服务器实际私网 IP 替换示例值。其他设备打开同一个 `AD_PUBLIC_ORIGIN`。使用 HTTPS 域名和反向代理时可保留默认端口绑定。

也可直接在服务器装 Node.js 24，然后执行 `npm ci` 和 `npm start`。`AD_DATABASE` 可设为数据库绝对路径，`PORT` 和 `HOST` 控制监听地址。生产部署可用服务管理器托管进程。

## 迁移历史数据

- 全量迁移使用独立交付的 `病例迁移备份.sqlite`。首次启动容器之前，把备份文件通过私有通道传到服务器。仅针对尚未有病例数据的新部署，可运行以下命令导入数据库文件。

  ```sh
  docker compose build
  docker compose run --rm --user root -v "$PWD/病例迁移备份.sqlite:/transfer/cases.sqlite:ro" cases \
    sh -c 'test ! -e /data/cases.sqlite && install -o node -g node -m 600 /transfer/cases.sqlite /data/cases.sqlite'
  docker compose up -d
  ```

- 服务器已有数据时，从「数据管理」导入历史 Excel 或旧网页 JSON 备份。相同研究编号补充空字段，已有值优先。可在导出的「历史导入原始行」核对来源版本、行号、字段和原值。打开另一台设备保存的旧网页时，可以从该设备取得旧 JSON 备份，再用新版上传。尚无编号或可靠关联的行仍保留在来源归档。
- 从「数据管理」选择「下载带图片的 Excel」。打开 `.xlsx` 后，第一张「病例影像」工作表按研究编号显示工作簿中内嵌的预览图，离线也能查看。主表中的「查看影像」可跳到该病例的影像行。CSV 仅包含数据字段。可编辑数据库的完整备份应使用 SQLite 快照。

## 备份与更新

```sh
docker compose exec cases node server.mjs backup /data/backup-2026-12-04.sqlite
docker compose cp cases:/data/backup-2026-12-04.sqlite ./backup-2026-12-04.sqlite
git pull --ff-only
docker compose up -d --build
```

Compose 将数据库放在独立的 `case-data` 卷内。更新容器会继续使用该数据卷。恢复已有站点时，先保留服务器当前数据库备份，再按运维流程切换数据库。
