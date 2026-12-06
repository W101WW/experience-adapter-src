# 部署记录

后期完成版从 `master` 分支的 `docs/` 发布到 [看山适配器统一入口](https://w101ww.github.io/experience-adapter-src/)。在仓库根目录运行 `npm run build:kanshan` 可以更新站点文件。

以下是前期原型的部署记录。

## 当前结论

**部署被阻塞，原因是知乎开放平台 Access Secret 失效，不是工程问题。**

工程侧已全部就绪：`deploy.zip` 打好了、资格预检通过了、工具链装好了。
缺的只是一个有效凭据。

---

## 已完成

| 步骤 | 状态 | 证据 |
|---|---|---|
| 工程包准备 | 完成 | `dist-deploy/`：index.html + package.json + server.js |
| 本地服务验证 | 通过 | 启动正常，返回 200，190,699 字节 |
| 目录穿越加固 | 通过 | 6 种穿越变体全部 404（见下） |
| 打包 | 完成 | `deploy.zip` 56KB，MD5 `1ea7bd3d99ec2dcf5747fc4dfe057fde` |
| ZIP 完整性 | 通过 | 3 个条目全部可解压，内容校验正确 |
| 创建项目草稿 | 完成 | `project_id = 814` |
| **部署资格预检** | **通过** | `allowed=true`，额度 0/10，`reason_code` 为空 |
| uploader 工具安装 | 完成 | v0.2.0，`uv run` 可执行，`--version` 正常 |
| MCP 注册 | 已写入配置 | `mcp.system.json` 新增 `zhihu-mediacloud-uploader` |

### 修掉的一个真实漏洞

`server.js` 初版用 `path.join(ROOT, rel)` + `startsWith(ROOT)` 防目录穿越。
这是错的：`path.join` 会先把 `../` 规范化掉，再比较就永远通过。
实测 `/../../package.json` 能读到工程文件。

现在改为先 `posix.normalize` 并拒绝任何残留 `..`，再加白名单和 `resolve` 后前缀校验。
6 种变体全部拦住：

```
/../package.json        → 404
/../../package.json     → 404
/../server.js           → 404
/..%2fpackage.json      → 404
/%2e%2e/package.json    → 404
/./../package.json      → 404
/server.js（非白名单）   → 404
POST /                  → 405
```

---

## 阻塞点

两个 Access Secret 全部失效：

```
环境注入密钥 M3NR...YzM=  verification: invalid
密钥链密钥   af78...5815  verification: invalid
```

业务接口实测：

```
zhihu-cli search zhihu  → {"Code":20001,"Message":"Authorization failed"}
zhihu-cli quota         → {"Code":20001,"Message":"Authorization failed"}
GET /aiworks/v1/me/projects → HTTP 401
```

同一个密钥在 12-04 中午还能正常调用（`me/projects` 返回 200、
`precheck` 返回 `allowed=true`），当晚全部变成 401。
网络本身是通的（直连 `openapi.zhihu.com` 返回 405，是该端点只接受 POST 的正常响应）。

另外发现一个独立问题：**媒体云不接受开放平台 Access Secret**。
在密钥还有效的时段，`upload_object` 就已经返回 `AUTH_INVALID`，
而同一密钥调 `/aiworks/v1/` 是成功的。这说明两套 API 的凭据体系不同，
源码上传可能需要单独的媒体云凭据。

---

## 恢复后的操作步骤

拿到有效 Access Secret 后：

```bash
# 1. 写入凭据
printf '%s' "<新的 Access Secret>" | \
  env -u ZHIHU_ACCESS_SECRET \
  "C:/Users/WWW/.box-agent-kanshan/cli/zhihu/current/zhihu-cli.exe" auth set --secret-stdin

# 2. 确认生效
env -u ZHIHU_ACCESS_SECRET zhihu-cli auth status --verify   # 应为 valid

# 3. 重新打包（源码有改动时）
node scripts/build_cards.js && node scripts/build_standalone.js
cp demo.html dist-deploy/index.html
node scripts/pack_deploy.js          # 输出新的 MD5

# 4. 复查资格
zhihu-cli http request --url \
  "https://openapi.zhihu.com/aiworks/v1/source_upload/precheck?project_id=814"

# 5. 上传源码 ZIP（需要 uploader 的 MCP 工具已连接）
#    参数：scene_name=aiworks, template_name=<平台指派>, calculate_md5=true
#    template_name 的合法值需向官方确认，不要猜

# 6. 创建部署任务
#    POST /aiworks/v1/deploy/tasks
#    { biz_type: "project", biz_id: "814", request_id: <稳定ID>,
#      file_key: <上传返回的 media_key>, file_hash: <ZIP 的 MD5> }

# 7. 轮询任务
#    GET /aiworks/v1/deploy/tasks/{deploy_task_id}
```

---

## 需要向官方确认的两件事

1. **`upload_object` 的 `template_name` 取值**。
   文档只说"由平台分配"，试过 `aiworks` / `source` / `project` / `code` / `zip`
   都因认证先失败而无法验证取值本身。

2. **媒体云是否需要独立凭据**。
   开放平台 Access Secret 被 `upload_object` 拒绝，但能正常调 `/aiworks/v1/`。

---

## 不依赖部署的交付物

即使部署暂时做不了，下面这些是完整可用的：

| 文件 | 说明 |
|---|---|
| `demo.html` / `经验适配器.html` | 自包含单文件，双击即用，零网络请求 |
| `deploy.zip` | 部署包，凭据恢复后可直接上传 |
| `data/generated/*.json` | 3 个现场生成的领域包 |

验证结果（全部在凭据失效后复跑过）：

- 单元 + 数据 + 可点击性 + 生成包：**121 项全绿**
- 单文件冒烟测试：通过，且注入缺陷能被拦住（退出码 1）
- 浏览器真实点击：**45 次全通过**，5 个场景零错误
- 每个场景的「切换有效」与「无关信息不改判」均成立
