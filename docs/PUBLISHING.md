# 发布到 npm

本仓库的发布走 **Trusted Publishing（OIDC）**：GitHub Actions 用一次性 OIDC 令牌向 npm 换取短期凭证，
仓库里没有 `NPM_TOKEN`，发布时也不需要输入一次性验证码。

---

## 一、一次性配置（只需做一次）

### 1. 账号必须开启 2FA

Trusted Publishing 的注册属于 npm 的敏感操作。自 2026-07 起，
**bypass-2FA 的 Granular Access Token 不能执行这类操作**，会直接返回：

```
403 Granular access tokens that bypass two-factor authentication may not perform this action
```

也就是说，你之前用来发布 1.0.2 的那个令牌**发布可以、配置信任关系不行**。
注册信任关系必须用开启了 2FA 的交互式会话（浏览器 + 验证器/通行密钥）。

开启方式二选一：

- 网页：npmjs.com → 头像 → **Account Settings** → **Two-Factor Authentication** → 启用
- 命令行：`npm profile enable-2fa auth-and-writes`

> 注意：开启后 `npm publish` 会要求 OTP。但**这是最后一次需要 OTP**——
> 配好 Trusted Publishing 之后，日常发版完全由 CI 完成，不再需要任何验证码。

### 2. 注册受信任发布者

```powershell
npm login --auth-type=web
npm trust github dsh-claude-preset-turbo `
  --file release.yml `
  --repo ArstraOBY/dsh-claude-preset-turbo `
  --allow-publish
```

- `--file` 必须是 `.github/workflows/` 下的文件名，本仓库为 `release.yml`
- `--allow-publish` 允许这个工作流直接发布；若只想让它暂存待批，改用 `--allow-stage-publish`
- 想先看效果可加 `--dry-run`，它不会写入任何配置

注册成功后可以核对：

```powershell
npm trust list dsh-claude-preset-turbo
```

---

## 二、日常发版

前提：`package.json` 的版本号与标签一致，且该版本尚未发布。

```powershell
# 1. 改版本号（只改 package.json，CHANGELOG 记得同步）
npm version patch --no-git-tag-version

# 2. 提交并推送
git add package.json CHANGELOG.md
git commit -m "Release 1.0.3"
git push

# 3. 打标签并推送，触发发布
git tag v1.0.3
git push origin v1.0.3
```

`release.yml` 会依次：

1. 校验标签与 `package.json` 版本一致
2. 检查该版本是否已在 npm 上（在则跳过发布，但仍继续后面的打包与 Release）
3. 跑完整测试套件（不通过就不发布）
4. `npm publish --access public --provenance`（OIDC，无需令牌）
5. `npm pack` 打包，并额外复制一份固定名 `dsh-claude-preset-turbo.tgz`
6. 创建或更新 GitHub Release，附上带版本号与固定名两个 `.tgz`
7. 轮询 registry 直到该版本成为 `latest`（staged 放行有延迟，最多等 5 分钟）

固定名那份是给市场目录用的：`catalog-entry.yml` 里的
`releases/latest/download/dsh-claude-preset-turbo.tgz` 必须指向最新一次发布，
否则市场安装会一直拿到旧版本。所以每次发版都必须重建这两个附件。

### 发布失败要重试

标签不能重推，所以工作流留了手动入口：

GitHub → **Actions** → **Release** → **Run workflow** → 填入已存在的标签（如 `v1.0.3`）。

第 2 步的「已存在」检查让重跑有意义：npm 上已有该版本时发布会跳过，
但打包与 Release 步骤照常执行，因此「发布成功但 Release 没建出来」这种半成品可以用重跑补齐。

---

## 三、常见问题

### `403 ... bypass two-factor authentication may not perform this action`

正在用 bypass-2FA 令牌做敏感操作。开启账号 2FA 后重新 `npm login`。

### `EOTP` 或提示输入一次性验证码

`npm trust` 和开启 2FA 后的 `npm publish` 需要交互式 2FA。
**不要用恢复代码当 `--otp`**——npm 会把它当作账号接管信号，可能临时封禁账号。
用浏览器弹出的验证器/通行密钥提示。

### 工作流报 `npm X.Y is too old for trusted publishing`

Trusted Publishing 需要 npm >= 11.5.1。`release.yml` 用 Node 24，自带版本满足要求；
若你改动了 `setup-node` 的版本，需自行确认 npm 版本。

### registry 只显示 `0.0.0-stage`

新包首次发布会先创建占位版本，后台处理完成后自动放行为真实版本。
`release.yml` 的最后一步会轮询等待，不需要手工干预。

### 本地 `git push` 连不上 GitHub

本机 Git 的 HTTPS 通道可能被阻断。可改用 GitHub REST API 推送（见历史提交方式），
或排查代理 / SSL 后端设置。

---

## 四、相关文档

- [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers)
- [npm trust 命令](https://docs.npmjs.com/cli/v11/commands/npm-trust)
- [npm 访问令牌说明](https://docs.npmjs.com/about-access-tokens)
- [bypass-2FA 令牌限制公告](https://github.blog/changelog/2026-07-31-restricting-npm-bypass-2fa-granular-access-tokens/)
