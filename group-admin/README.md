# FAST Lab 成员管理

## 本地试用

环境需要 Node.js 22.13 以上、Hugo Extended 0.135.0 和 Go。在仓库根目录运行以下命令。

```sh
npm --prefix group-admin ci
npm --prefix group-admin run preview
```

上述命令打开[身份选择版](http://127.0.0.1:8787/admin/group/)。要试用**实验室账号密码登录**，另开终端在仓库根目录运行以下命令。

```sh
npm --prefix group-admin run preview:password
```

打开[账号密码版](http://127.0.0.1:8788/admin/group/)，在终端打印的 `preview-accounts.txt` 文件中查看初始密码。该文件位于本机临时目录，仅当前系统用户可读，不在网站目录内。每次启动会重新生成五个随机密码。试用时请勿使用真实密码。

| 账号 | 管理范围 |
| --- | --- |
| `lab-admin` | 全部成员及管理员权限 |
| `chao-xu` | 许超组 |
| `fei-gao` | 高飞组 |
| `yanjun-cao` | 曹燕军组 |
| `shengze-cai` | 蔡声泽组 |

账号密码版中，超级管理员可在「管理员权限」中创建账号、重置密码和撤销账号。普通管理员可修改自己的密码。修改或重置密码后，该账号需在所有设备上重新登录。撤销账号后，学生资料保留。两个本地预览独立运行，互不影响。

两个版本均可点击任意公开页面底部的小锁进入，也可直接收藏 `/admin/group/`。已有的 Decap CMS 继续使用 `/admin/`。直接运行 `hugo server` 只提供静态页面，无法保存资料。

- 身份选择版可直接选择老师试用该组管理员。点击右上角的切换身份按钮回到选择页。窄屏上该按钮显示为退出图标。
- 超级管理员可以筛选课题组、变更导师，并在「管理员权限」中增减各组的管理员。每个普通账号对应一组，同一组可授权多个账号。
- 新成员使用英文名生成文件夹，编辑时保留原目录和 Markdown 正文。相同或相近的目录名会提示重名。上传的 PNG 或 JPEG 在浏览器内缩放并转换为 JPEG。
- 点击「设为已毕业」，或在「编辑」中把「学生状态」从「在读」改为「已毕业」。学生会从 Group 和站内导师 Team 的在读名单中移出，保留个人页、头像、导师和培养层次。原先通过「归档」操作的学生也在「已毕业」中，可继续编辑、恢复在读或另行确认永久删除。删除后仍会保留 Git 历史记录。
- 勾选多名学生，可跨页选择或全选当前筛选结果，批量设置毕业、恢复在读或更改培养层次。切换分类、导师或搜索条件会取消勾选，已保存的草稿仍保留。
- 新增、编辑、毕业、恢复和删除先进入草稿。同一个人的多次修改合并为一项，可在「修改明细」中逐人撤销。只有已发布为已毕业的学生才能永久删除。管理员账号和密码操作仍即时生效。
- 点击「预览效果」，可在 Group 学生名单和站内导师 Team 之间切换，对比修改前后。预览展示有权管理的组，复用官网样式，不包含老师的外部网站。右上角「查看 Group」打开的是当前已发布页面。
- 草稿保存在当前浏览器标签页，刷新后可继续。关闭标签页、退出登录或成功提交会清空草稿。每批最多 100 人，含照片的请求最大 4 MiB。
- 「核对并提交」打开明细，确认后才提交。试用时点「应用到本地预览」，再刷新 Group 页面查看 Hugo 的构建结果。

预览仅监听本机，启动时复制网站到临时目录并跳过 `content/authors/Template` 示例。每批只构建一次 Hugo，失败时整批回滚。按 Ctrl+C 停止，重启后将重新从仓库读取，预览修改和模拟授权不保留。可通过 `PORT` 环境变量改端口。

## 验证

在仓库根目录执行以下命令。第二条命令会启动独立的临时预览，验证 API 权限、照片、授权撤销、版本冲突以及 Group 和 Team 的变化。

```sh
npm --prefix group-admin test
node group-admin/preview-check.js
node group-admin/preview-check.js --password
```

## 正式部署

默认配置隐藏官网入口。管理员应用由单独的 Cloudflare Worker 托管。官网上的 `/admin/group/` 会跳转到配置的 Worker 地址，让登录和 API 使用同一来源。Worker 不包含预览服务器，也没有演示身份。学生资料仍以 GitHub 仓库中的 Markdown 和照片为准。D1 保存登录会话和管理员授权，密码模式还保存加盐密码哈希及限流记录。

### 实验室账号密码登录

示例配置默认使用 `AUTH_MODE = "password"`。这一模式关闭 GitHub 用户登录，管理员无需 GitHub 账号。后台仍需 GitHub App 的 `CLIENT_ID`、`INSTALLATION_ID` 和 `PRIVATE_KEY` 读写网站仓库。可跳过下方 GitHub 登录流程中的 OAuth 回调、`CLIENT_SECRET`、`OWNER_IDS` 和按 GitHub 用户名授权步骤。

配置 D1 并执行 `schema.sql` 后，在 `group-admin/` 目录使用 Bash 执行以下命令，首次初始化正式的 `lab-admin`。脚本从标准输入读取密码，生成包含加盐哈希的 SQL。已存在的账号不会被覆盖。测试环境与正式环境应使用独立数据库。发布前请用测试环境验证登录，并确认 Worker 的 CPU 配额能覆盖密码校验。

```bash
(
  set -e
  bootstrap=$(mktemp)
  trap 'rm -f "$bootstrap"' EXIT
  read -rs -p "设置超级管理员密码（12 至 128 位） " password
  printf '\n'
  printf '%s' "$password" | node init-owner.js > "$bootstrap"
  unset password
  npx wrangler@4 d1 execute fastlab-group-admin --remote --file "$bootstrap"
)
```

### GitHub 登录及共用部署步骤

1. 为管理服务确定一个独立的 HTTPS 域名，以下以 `https://admin.example.org/` 为例。注册 [GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)，关闭不需要的 webhook。仅在目标网站仓库安装，授予 Contents 和 Pull requests 读写权限。准备 Client ID、安装 ID 和 App 的 RSA 私钥。选用 GitHub 登录时，另需生成 Client secret，并将回调填为 `https://admin.example.org/auth/callback`。
2. 在 `group-admin/` 内复制 `wrangler.example.toml` 为 `wrangler.toml`。创建 D1 数据库，将返回的数据库 ID 和上一步的非密钥配置填入文件。选用 GitHub 登录时设置 `AUTH_MODE = "github"`，并将超级管理员的 GitHub 数字用户 ID 写入 `OWNER_IDS`，多个 ID 以逗号分隔。上线前建议先配置测试仓库。
3. 在仓库根目录用实际 Worker 地址构建后台前端，检查网域和资源。私钥与 Client secret 仅通过 Worker secrets 设置，不放进仓库、前端或 Hugo 参数。
4. 在 Worker 上登录并验证授权后，把 `config/_default/params.yaml` 的 `groupadmin` 设为同一个 HTTPS 地址，按网站原有流程构建发布。超级管理员在「管理员权限」中创建实验室账号，或在 GitHub 登录模式下按 GitHub 用户名授权。

以下命令用于正式部署，需预先登录 Cloudflare。每次更新前端后也需要重新构建和部署 Worker 静态资源。

```sh
# 仓库根目录
HUGO_PARAMS_GROUPADMIN=https://admin.example.org/ hugo --minify --baseURL https://zju-fast-lab.github.io/
cd group-admin
cp wrangler.example.toml wrangler.toml
npx wrangler@4 d1 create fastlab-group-admin
# 填写 wrangler.toml 中的数据库、仓库、超级管理员和 GitHub App 配置
npx wrangler@4 d1 execute fastlab-group-admin --remote --file schema.sql
# 密码模式在这里运行上面的 lab-admin 初始化脚本
npx wrangler@4 deploy --dry-run
npx wrangler@4 secret put CLIENT_SECRET  # 仅 GitHub 登录需要
npx wrangler@4 secret put PRIVATE_KEY < /path/to/github-app.pem
npx wrangler@4 deploy
```

### 正式名单发布

服务端按账号权限检查每位学生的原导师和目标导师，整批校验通过后，以读取时的 [Git 提交版本](https://docs.github.com/en/graphql/reference/commits) 为基础，将所有资料和照片一次提交到独立分支并发起一个审核请求（PR）。公开仓库中的分支和 PR 在提交时即公开，请仅填写可公开的资料。遇到版本冲突时刷新页面，核对修改明细。撤销标有冲突的条目，再按最新资料编辑，其他草稿可保留。

后台返回 PR 链接。审核合并到 `main` 后，GitHub Actions 会构建并发布官网。刷新后台即可读取已合并的名单。后台授权不会改变账号在 GitHub 上已持有的仓库权限。
