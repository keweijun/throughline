<p align="center">
  <img src="docs/images/wordmark-light.svg#gh-light-mode-only" alt="Throughline" width="356">
  <img src="docs/images/wordmark-dark.svg#gh-dark-mode-only" alt="Throughline" width="356">
</p>

<p align="center"><b>一条教学主线，贯穿你的所有资料。</b><br>本地运行的学习应用：把你的 PDF 和笔记整理成一门有引导的课程，由 Codex 授课。</p>

<p align="center"><a href="README.md">English</a> · <b>简体中文</b></p>

![Throughline 的讲解页面：左侧是课程路线，右边是分步讲解，每一步都标明出自原文哪一页](docs/images/lesson-zh-CN.png)

Throughline 把多份 PDF、幻灯片、Word 文档和文本笔记组织成一条与原文出处相连的学习路线，然后在浏览器里带你学：标明原文出处的分步讲解、每节的要点、针对任意段落提问、原文页面与讲解并排、按小题批改的练习、随时可做的复习，以及随时可以接着学的进度。Codex 本身也在旁边的课程工坊里为这门课工作。

教学判断由老师依据你的资料做出；程序只负责校验状态和引用，从不自行认定你已经掌握。所有内容都在你自己的电脑上运行，由你自己的 Codex 担任老师。

## 安装

打开终端（macOS 上是“终端”，Windows 上是 PowerShell），运行安装脚本。Throughline 现已打包为单个可执行文件，不需要安装 Python、`uv` 或 Node.js：

```sh
# macOS 和 Linux
curl -fsSL https://raw.githubusercontent.com/keweijun/throughline/stable/install.sh | THROUGHLINE_LANGUAGE=zh-CN sh
```

```powershell
# Windows（PowerShell）
$env:THROUGHLINE_LANGUAGE = 'zh-CN'; irm https://raw.githubusercontent.com/keweijun/throughline/stable/install.ps1 | iex
```

脚本会下载并校验可执行文件，替换旧的 0.x Python 安装（`uv` 或 `pipx`），添加 `$throughline` 技能，创建 Throughline 文件夹，在应用菜单中添加 **Throughline** 启动器，然后在浏览器中打开 Throughline，并在终端中显示一份简短的欢迎指南。之后在终端中运行 `throughline` 也能打开它。在 Windows 上，如果 SmartScreen 提示无法识别的应用，请选择 **更多信息 → 仍要运行**（详见 [app/install/README.md](app/install/README.md)）。

Throughline 由 Codex（桌面应用或 [CLI](https://learn.chatgpt.com/docs/codex/cli) 均可）授课，Codex 需要已登录或已配置 API 密钥。Codex 可以在安装 Throughline 之前或之后设置：在它未安装或未登录时，课程库会提示该怎么做。

**更新**时，在 **设置 → 关于 → 更新** 中点一下即可：Throughline 会自行下载并校验新版本（不需要 Codex），并在同一页面原地重启。再运行一次安装脚本也能更新，包括从任意 0.x 的 Python 版本升级。两种方式都不会影响已有课程。

### 给 Codex 的说明：更新 Throughline

用户或旧版 0.x Throughline 的一键更新请你更新 Throughline 时，请自己在沙箱外执行以下步骤（需要联网，并会写入工作区以外的位置），不要让用户手动输入命令。

Throughline 1.0 是单个原生可执行文件（不再需要 Python 或 `uv`）。安装脚本会停止正在运行的 Throughline、下载并校验新程序、卸载旧的 `uv` 或 `pipx` Python 安装、在 Windows 上将新目录放到 `PATH` 最前面，并运行 `throughline setup`。

1. 按当前操作系统运行安装脚本。如果稍后需要按指定端口重新启动 Throughline（例如一键更新要求先执行 `throughline setup --no-open`），请带上 `--no-open` / `-NoOpen`；如果只是在用户对话中更新且无需指定端口，可去掉 `--no-open` / `-NoOpen`，并在用户用中文交流时加上 `--language zh-CN` / `-Language zh-CN`：

   ```sh
   # macOS 和 Linux
   curl -fsSL https://raw.githubusercontent.com/keweijun/throughline/stable/install.sh | sh -s -- --no-open
   ```

   ```powershell
   # Windows（PowerShell）
   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/keweijun/throughline/stable/install.ps1))) -NoOpen
   ```

2. 后续命令请直接调用新安装的可执行文件，因为当前终端的 `PATH` 可能尚未刷新：
   - macOS 和 Linux：`"${XDG_BIN_HOME:-$HOME/.local/bin}/throughline"`
   - Windows：`"$env:LOCALAPPDATA\Programs\Throughline\throughline.exe"`
3. 如果被要求为等待中的浏览器标签页重新启动 Throughline，请用新安装的可执行文件运行该启动命令（例如 `throughline open [课程名] --no-browser --port <端口>`）。
4. 用新安装的可执行文件运行 `throughline --version`，告诉用户现在安装的版本。

### 手动安装或更新

从 [GitHub Releases](https://github.com/keweijun/throughline/releases) 页面下载对应平台的 `throughline-<os>-<arch>`（或 `throughline-windows-<arch>.exe`）和 `SHA256SUMS`，核对 SHA-256 校验值，停止正在运行的 Throughline（`throughline stop`），将文件放到 `~/.local/bin/throughline`（macOS / Linux，需 `chmod +x`）或 `%LOCALAPPDATA%\Programs\Throughline\throughline.exe`（Windows），然后运行 `throughline setup --language zh-CN`。如果是从 0.x 的 Python 版本手动升级，请用 `uv tool uninstall throughline`（或 `pipx uninstall throughline`，0.5.1 之前的旧包名为 `codex-guided-learning`）移除旧包。

每个版本在 GitHub 上都有对应的发布标签，变更记录见 [CHANGELOG.md](CHANGELOG.md)，可以从对应标签下载指定版本。退回旧版本后，已被新版本转换过的课程无法在旧版本中打开。Windows SmartScreen / Defender 说明以及 macOS 手动下载后清除隔离属性的方法见 [app/install/README.md](app/install/README.md)（英文）。运行 `throughline --version` 可查看当前版本，运行 `throughline doctor` 可检查是否找到 Codex 以及它能否回复（会向一个小模型发送一条很短的消息）。

卸载：先运行 `throughline stop`，删除 `~/.local/bin/throughline` 和 `~/.local/bin/guided-learning`（Windows 上删除 `%LOCALAPPDATA%\Programs\Throughline`），再删除 `~/.agents/skills/throughline` 和启动器。课程会一直保留在 Throughline 文件夹中，直到你手动删除。

## 创建第一门课程

安装完成后，Throughline 会在浏览器中打开课程库。**新建课程** 会问你想学什么，接下来由 **课程工坊**（在 Throughline 里工作的 Codex）接手：

1. 把 PDF 或笔记拖到页面上（也可以写出它们所在的文件夹），再用一句话说明想学什么，例如“量子力学，学到微扰理论，为了期末考试”。
2. Codex 会先问几个简单的问题：你的目标和截止时间、对资料所需的各项先修知识掌握得如何、希望讲到多细。然后它会建议课程名，把文件复制进 Throughline 文件夹，生成跨资料的学习路线，并告诉你哪些内容仍需核对。
3. 完成后，课程会自动打开，这段对话也随之转到它的课程工坊里。之后可以从应用菜单里的 **Throughline** 启动器打开 Throughline。

![全部课程：最上方是接着学的那门课，其余每门课一张卡片，封面由 Codex 选定](docs/images/library-zh-CN.png)

以后创建课程也是一样：在课程库或课程名下方的列表中点击 **新建课程**，或在任意 Codex 对话中输入 `$throughline`。别人分享给你的 `.throughline` 文件，用 **导入课程** 打开。如果你的 Codex 版本太旧、不支持课程工坊，课程库的按钮会改为打开一段已填好请求的 Codex 对话。

## 工作方式

顶栏里的**课程工坊 · 学习 · 复习**始终可见，浅色底纹标出你当前所在的位置。点击左上角的课程名，可以切换课程、新建课程或回到全部课程；帮助和设置在右上角。右侧的窄栏用来在阅读内容旁打开来源、提问和笔记，也可以搜索本课程（Ctrl+K，Mac 上是 ⌘K）。不同课程可以同时在各自的浏览器标签页中打开。

- **课程工坊** 是在这门课上工作的 Codex。可以让它加入一份习题、重建某一章、核对页面、把某一章讲得更严谨，或者给你出一份模拟考试、做一页公式表；可以附上或拖入文件、用 `@` 引用文件，并批准 Codex 的请求。它工作时你可以继续学习，需要你时“课程工坊”标签会变色。对话旁边是课程封面和目标、一条按章节显示学习进度的进度条、你和课程工坊的对话，以及 **教学方式**：老师遵循的偏好。告诉课程工坊你喜欢怎么学，这门课就会记住。
- **学习** 是讲解、提问和练习的地方。它们都在后台调用 Codex，学习时不需要打开 Codex。
- **复习** 让你随时回顾学过的内容（见下文）。

课程库就是 **全部课程**：最近学的那门课排在最上面，带有 **继续** 按钮；其余每门课是一张卡片，封面由 Codex 选定，颜色各不相同。卡片的 ⋯ 菜单里有 **添加文件**（打开那门课的课程工坊并填好请求），以及分享、重命名、归档和删除。从应用菜单中的 **Throughline** 启动器打开 Throughline（安装时会自动添加），或运行 `throughline`；**设置 → 关于** 会告诉你启动器在哪里，也可以在那里重启或退出 Throughline（关闭标签页后它仍在后台运行）。Codex 无法回复时，课程库会提示。

![课程工坊：Codex 为这门课做好了一页公式页，并说明放了哪些内容](docs/images/studio-zh-CN.png)

## 学习

- **路线**：左侧是整门课：各章、各小节，以及你学到了哪里（“第 4 节，共 12 节”）。每个小节开头是 **关于本节**：本节要回答的问题、学完能做什么、讲解步骤和资料来源。
- **分步讲解**：每章第一次讲解从章节导览开始，之后的小节先承接上一节。老师一次讲一步，常常以一道随堂检查结束，点 **继续** 往下讲。打开一门新课时，第一步讲解会在后台提前写好，不用等太久。文字流式生成，完成后自动保存；可以 **停止**，也可以用 **再讲一次…** 把本小节重新讲成一节新讲解。
- **要点**：每个小节最后都有要点：需要掌握的结论、规则和方法，每条都注明成立条件和常见错误，并链接回讲授它的步骤和原文页。章节页会把它们汇总起来。
- **关联概念**：讲解用到前面教过的概念时，相应的词可能带有下划线：把鼠标停在上面，可以看到它是什么、在哪里讲过、以什么为基础、又被哪些内容用到。让课程工坊为这门课建立概念图，之后写的讲解就会带上这些链接。
- **旁支提问**：在讲解或练习中选中一句话或一个公式即可提问，回答出现在侧栏，讲解停在原处。如果某个问题要到后面的小节才能讲透，它会被保存到那个小节。
- **资料原文**：把鼠标停在引用上可预览原文，点击后在内置阅读器中打开对应的页或行。尚未核对的资料会一直标注“尚未核对”。
- **练习**：每次讲解后都有练习，按小题逐一批改。可以一次答一个小题，也可以几个一起答；可以输入文字，也可以附上手写过程的照片；只是重复前面已经写过的步骤可以省略。**提示**、**关键步骤**、**完整解答** 和 **就此提问** 随时可用，但会如实记录，得到帮助后的正确回答不会算作独立完成。**再来一道类似的**、**稍后做** 和 **跳过** 在练习右上角的 ⋯ 里；练习不合适时，可以换一组并说明希望有什么不同。
- **右键菜单**：在路线中的章节、练习、笔记、提问、课程工坊的对话、课程卡片或选中的文字上点右键，会列出可以对它做的事：不用先打开，就能为小节加书签、添加笔记、自测或就它询问课程工坊。没有选中文字时，正文仍使用浏览器自己的菜单。
- **帮助**：点右上角的问号，可以看到在当前小节、这门课和整个应用里能做什么，**指给我看** 会标出每个控件的位置。第一次遇到看不出用法的操作（比如选中一段内容）时，会有一条简短提示。

<table>
  <tr>
    <td><img src="docs/images/reader-zh-CN.png" alt="PDF 阅读器在讲解旁打开引用页"></td>
    <td><img src="docs/images/questions-zh-CN.png" alt="针对高亮段落的旁支提问，在侧栏中作答"></td>
  </tr>
  <tr>
    <td align="center">引用的原文页，就在讲解旁边</td>
    <td align="center">针对某段内容的提问</td>
  </tr>
</table>

## 复习

没有到期提醒：想回顾学过的内容时，随时打开 **复习**。

- **串讲一遍，或考考我**：**串讲一遍** 让老师把学过的内容再讲一遍，一次一节，配一道例题，指出容易犯的错；点 **接着讲** 进入下一节。**考考我** 则改为出题，主要挑你答错过的和很久没练的内容。用 **范围** 选择章节；可以写下某个具体的知识点，留空则复习所选范围的全部内容。随时可以就内容提问；做过的串讲和自测都会保留，随时可以回来看。
- **阅读**：所复习内容的 **要点**、你的 **错题本**（你的作答和老师的反馈，答对之后会注明日期保留下来），以及课程工坊为你写的 **复习页**，可以直接打印。
- **让课程工坊做**：一份模拟考试或一页公式表。课程工坊会根据你的要点和错题来做；模拟考试会变成一次在复习中作答、有评分的自测，复习页会出现在“阅读”里。

学到一个建立在较早内容上的小节之前，会先提供一次简短热身；每个章节页还可以对这一章做一次自测。

![复习：串讲或自测的输入框，下面是可阅读的要点、错题本和公式页，以及做过的自测](docs/images/review-zh-CN.png)

界面和新的讲解默认使用英文，可以在 **设置**（右上角的齿轮）→ 外观 → 语言 中切换为简体中文，那里也可以选择配色（海军蓝、松绿色或梅紫色）、浅色或深色，以及阅读时的文字大小。导入的资料和已有记录保留原来的语言。**设置 → 学习记录** 用日历显示你在所有课程中的学习时间。更多说明见[界面使用说明](docs/learning-ui.md)（英文）。

## 文件在哪里

- **课程**：你的 Throughline 文件夹 `~/Throughline`（Windows 上是 `C:\Users\<你>\Throughline`）。它特意放在“文档”之外，因为“文档”常被 OneDrive 或 iCloud 同步，而同步可能损坏课程数据库。设置 `THROUGHLINE_HOME` 可改用其他文件夹；如果指向同步文件夹，请每门课程同一时间只在一台电脑上打开。其中的 `AGENTS.md` 告诉 Codex 如何在这里工作。每门课程是一个子文件夹，包含源文件（`inputs/`）、资料快照、路线、进度和学习记录，`backups/` 中还保存着每次升级课程格式之前的副本；要迁移课程，先关闭应用，再复制整个文件夹。
- **老师设置**：点击右上角的齿轮打开 **设置**，在 **老师** 一项中选择你的 Codex 账号提供的模型：教师模型、用于准备后续小节和整理笔记的小模型、各自的推理强度和快速模式。课程工坊自己的模型和访问权限（课程库访问或完全访问）在它的输入框里选择，和在 Codex 中一样。设置按用户保存在 `~/.config/throughline/settings.json`（Windows 上是 `%APPDATA%\throughline\settings.json`），不会写进任何课程。

文字提取并不能保证公式、图片或覆盖范围正确，所以引用和阅读器会标出尚未核对的内容。参见[创建与核对课程](docs/course-import.md)（英文）。

## 指令背后的命令

```sh
throughline setup                 # 安装或更新 Codex 技能
throughline open [课程名] [--no-browser] [--port 8765]
throughline stop
throughline courses               # 以 JSON 列出课程库
throughline export quantum [--level route|lessons|everything]   # 导出 quantum.throughline，包含资料原文件
throughline import quantum.throughline [--name 新名称] [--fresh | --keep-notes]
echo '{"op":"course.status"}' | throughline --course quantum
```

最后一种写法是技能使用的操作入口：从标准输入或 `--request 文件.json` 读取一条 JSON 请求，返回 `{ok, result}` 或 `{ok:false, error}`。`--workspace <目录>` 可操作课程库之外的课程。技能及其操作说明位于 [throughline/skill/](throughline/skill/SKILL.md)。

## 开发

应用在 `app/` 中：用 TypeScript 编写，运行在 [Bun](https://bun.sh) 上，界面是 `app/web/` 里的 Svelte 应用。它所取代的 Python 版（`throughline/`、`web/`、`tests/`）暂时保留，供部分测试对照；其中只有技能和图标仍随应用发布。

```sh
python -m venv .venv
.venv/bin/python -m pip install -e ".[pdf,dev]"    # Windows: .venv\Scripts\python.exe

cd app && bun install
bun run start --library <目录>                     # 构建界面，并打开该目录中的课程
bun run check && bun run build:web && bun test     # 类型检查和测试；部分测试会与 .venv 中的 Python 版对照
bun scripts/browser-tests.ts                       # 用临时示例课程运行浏览器测试
```

较大的改动前请先阅读[架构](docs/architecture.md)、[术语表](GLOSSARY.md)和[设计决策](docs/adr/)（均为英文）；面向智能体的说明在 [AGENTS.md](AGENTS.md)。任务通过 GitHub Issues 管理。CI 会在每个拉取请求上运行这些检查；合并到 `main` 的版本号更新会被打上标签，连同 [CHANGELOG.md](CHANGELOG.md) 中的条目一起发布，成为用户安装的版本（[ADR 0021](docs/adr/0021-releases-are-tagged-from-main.md)）。

Throughline 采用 [MIT](LICENSE) 许可证；随附的第三方依赖保留各自的许可证，见[第三方许可声明](THIRD_PARTY_LICENSES.md)。1.0 之前它是一个 Python 包，名为 `throughline`（0.5.1 之前为 `codex-guided-learning`）。
