# 纸镜 PaperLens 发布指南

用户从[最新稳定版](https://github.com/alphaply/PaperLens/releases/latest)下载 `PaperLens-X.Y.Z.xpi`。0.1.0 缺少 `applications.zotero.update_url`，Zotero 10.0.10 会拒绝安装。请在「工具 → 插件」的齿轮菜单中选择「从文件安装插件」，手动安装一次 [0.1.1](https://github.com/alphaply/PaperLens/releases/download/v0.1.1/PaperLens-0.1.1.xpi)。之后启用插件自动更新，由 Zotero 原生更新机制检查并安装兼容版本。

## 维护者发布稳定版

1. 选择比已发布稳定版更高的 `X.Y.Z`，每段为十进制整数，无前导零、预发布后缀或构建标记。只有负责发布的维护者推送标签。建议在仓库规则中限制 `v*` 标签的创建、移动和删除权限。
2. 使用 Node.js 22.14+（22.x）运行以下检查。仓库已是 0.1.1 时直接检查。以后升级版本时，在检查前运行例如 `npm version --no-git-tag-version 0.1.2`，由 npm 和项目的 `version` 脚本同步 `package.json`、`package-lock.json` 和 `addon/manifest.json`。

   ```sh
   npm ci
   npm run check
   ```

3. 检查产物和终端打印的 SHA-256。以 0.1.1 为例，产物为 `dist/PaperLens-0.1.1.xpi` 和 `dist/updates.json`。将版本变更、更新说明和工作流随源码一起审阅并合入主分支，勿提交 `dist/`。
4. 在已确认的发布提交上打标签。以下命令以 0.1.1 为例，**推送标签即触发公开发布**。每次仅推送目标标签。

   ```sh
   git tag -a v0.1.1 -m "纸镜 PaperLens 0.1.1"
   git push origin refs/tags/v0.1.1
   ```

5. 查看 [Release PaperLens 运行记录](https://github.com/alphaply/PaperLens/actions/workflows/release.yml)。成功后确认[最新稳定版](https://github.com/alphaply/PaperLens/releases/latest)指向本次标签，再按下文校验下载。GitHub 自动提供的源码归档不属于工作流上传的附件。

### 工作流与失败处理

[发布工作流](../.github/workflows/release.yml)仅处理主仓库新建的稳定版标签。只读构建任务先检查标签和包版本，再运行 `npm ci` 与 `npm run check`。只有发布任务拥有 `contents: write`，使用 GitHub Actions 内置令牌，无需个人令牌。发布任务不检出或执行项目代码。

发布任务串行运行，复核下载的两个文件、标签指向和已有 Release。遇到同名版本（包括草稿）或更高的稳定版会停止。通过后新建草稿，上传指定的 XPI 和 `updates.json`，确认附件名称、数量、上传状态与非零大小，再把同一草稿公开为稳定版并标为 Latest。

- 构建或网络失败时先检查运行日志和 Releases。若没有同名 Release，且标签仍指向原提交，可在 Actions 中重跑整个工作流。
- 如有遗留草稿，先核对标签、创建者和附件。仅在确认是本次失败遗留的未公开草稿后，由负责人移除该草稿，保留原标签，再重跑。工作流不会自动删除或覆盖已有文件。
- 若发布请求超时，先确认是否已公开。已公开的版本请直接校验。需要改动源码或修复错误附件时，递增版本并发布新标签，避免同一链接出现不同字节。

## Zotero 原生更新清单

XPI 中的 `manifest.json` 固定使用插件 ID `paperlens@paperlens.local` 和更新地址 [https://github.com/alphaply/PaperLens/releases/latest/download/updates.json](https://github.com/alphaply/PaperLens/releases/latest/download/updates.json)。兼容范围为 `10.0` 至 `10.0.*`。每份清单由构建脚本根据本次 XPI 生成，Zotero 按插件 ID 读取 `addons["paperlens@paperlens.local"].updates[0]`。

| 字段 | 0.1.1 的内容 |
| --- | --- |
| `version` | `0.1.1`，不含标签前缀 `v` |
| `applications.zotero.strict_min_version` | `10.0` |
| `applications.zotero.strict_max_version` | `10.0.*` |
| `update_link` | `https://github.com/alphaply/PaperLens/releases/download/v0.1.1/PaperLens-0.1.1.xpi` |
| `update_hash` | `sha256:` 后接该 XPI 的 64 位小写十六进制 SHA-256 |

清单入口跟随 Latest，清单内的下载地址固定到对应标签。后续发布请保留插件 ID 和清单入口，确保已安装版本能找到更新。

## 校验下载

从同一个 Release 下载 XPI 和 `updates.json` 到同一目录。在该目录打开 PowerShell，按目标版本修改第一行后运行。脚本只读取本地文件，验证版本、下载地址和文件内容是否与清单一致。

```powershell
$version = '0.1.1'
$name = "PaperLens-$version.xpi"
$manifest = Get-Content -LiteralPath './updates.json' -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
$entries = @($manifest.addons.'paperlens@paperlens.local'.updates)
$link = "https://github.com/alphaply/PaperLens/releases/download/v$version/$name"
$hash = (Get-FileHash -LiteralPath $name -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
if ($entries.Count -ne 1 -or $entries[0].version -cne $version -or
    $entries[0].update_link -cne $link -or $entries[0].update_hash -cne "sha256:$hash") {
    throw '版本、下载链接或 SHA-256 不匹配，请勿安装'
}
Write-Output "校验通过  $name  sha256:$hash"
```

macOS 可运行 `shasum -a 256 PaperLens-0.1.1.xpi`，Linux 可运行 `sha256sum PaperLens-0.1.1.xpi`，将结果与同版清单中 `update_hash` 去掉 `sha256:` 后的值逐字比较。还可与对应 Actions 构建日志中的 SHA-256 交叉核对。
