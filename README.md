<p align="center">
  <img src="docs/images/wordmark-light.svg#gh-light-mode-only" alt="Throughline" width="356">
  <img src="docs/images/wordmark-dark.svg#gh-dark-mode-only" alt="Throughline" width="356">
</p>

<p align="center"><b>One line of teaching through all your documents.</b><br>A local study app that turns your PDFs and notes into a guided course, taught by Codex.</p>

<p align="center"><b>English</b> · <a href="README.zh-CN.md">简体中文</a></p>

![A lesson in Throughline: the course route on the left, and a lesson taught in steps, each citing its page](docs/images/lesson-en.png)

Throughline organizes several PDFs, slide decks, Word documents and text notes into one source-linked route, then teaches it in your browser: lessons in steps that cite their pages, key points, questions about any passage, the original page beside the explanation, practice checked part by part, review whenever you want it, and a saved place to resume. Codex itself works on the course beside it, in Studio.

The teacher makes instructional judgments from your materials. The program validates state and references; it never decides on its own that you have understood something. Everything runs on your computer, with your own Codex as the teacher.

## Install

Open a terminal (Terminal on macOS, PowerShell on Windows) and run the install script. Throughline ships as a single executable — no Python, `uv`, or Node.js needed:

```sh
# macOS and Linux
curl -fsSL https://raw.githubusercontent.com/keweijun/throughline/stable/install.sh | sh
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/keweijun/throughline/stable/install.ps1 | iex
```

The script downloads and verifies the executable, replaces any earlier 0.x Python install (`uv` or `pipx`), adds the `$throughline` skill, creates your Throughline folder and a **Throughline** launcher in your app menu, and opens Throughline in your browser with a short welcome guide in the terminal. Afterwards, `throughline` in a terminal opens it too. On Windows, if SmartScreen warns about an unrecognized app, choose **More info → Run anyway** (details in [app/install/README.md](app/install/README.md)).

Throughline teaches with Codex (the desktop app or the [CLI](https://learn.chatgpt.com/docs/codex/cli)), signed in or set up with an API key. You can set Codex up before or after installing Throughline: while it is missing or not signed in, the library says what to do.

To **update**, use **Settings → About → Update**: Throughline downloads and verifies the new release itself (no Codex needed) and restarts on the same page. Running the install script again updates it too, including from any 0.x Python install. Your courses are kept either way.

### For Codex: updating Throughline

When a user, or an earlier 0.x Throughline's one-click update, asks you to update Throughline, run these steps yourself, outside the sandbox (they need the network and write outside the workspace). The user should not have to type anything.

Throughline 1.0 is a single native executable (no Python or `uv`). The install script stops any running Throughline, downloads and verifies the executable, removes any older `uv` or `pipx` Python install, puts the new folder first on `PATH` on Windows, and runs `throughline setup`.

1. Run the install script for this operating system with `--no-open` / `-NoOpen` when you are going to start Throughline again on a specific port afterwards (or omit `--no-open` / `-NoOpen` when updating from a user chat with no port to reopen, and add `--language zh-CN` / `-Language zh-CN` if the user writes in Chinese):

   ```sh
   # macOS and Linux
   curl -fsSL https://raw.githubusercontent.com/keweijun/throughline/stable/install.sh | sh -s -- --no-open
   ```

   ```powershell
   # Windows (PowerShell)
   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/keweijun/throughline/stable/install.ps1))) -NoOpen
   ```

2. Run the remaining commands with the newly installed executable directly, because the current shell's `PATH` may not have refreshed yet:
   - macOS and Linux: `"${XDG_BIN_HOME:-$HOME/.local/bin}/throughline"`
   - Windows: `"$env:LOCALAPPDATA\Programs\Throughline\throughline.exe"`
3. If you were asked to start Throughline again for a waiting browser tab, run that reopen command with the newly installed executable (for example `throughline open [course] --no-browser --port <port>`).
4. Tell the user which version is now installed (`throughline --version`, using the newly installed executable).

### Install or update by hand

Download `throughline-<os>-<arch>` (or `throughline-windows-<arch>.exe`) and `SHA256SUMS` from the [GitHub Releases](https://github.com/keweijun/throughline/releases) page, check the SHA-256 digest, stop any running Throughline (`throughline stop`), place the executable at `~/.local/bin/throughline` (macOS/Linux, `chmod +x`) or `%LOCALAPPDATA%\Programs\Throughline\throughline.exe` (Windows), and run `throughline setup` (add `--language zh-CN` for the Chinese welcome guide). If you are upgrading by hand from a 0.x Python install, remove the old package with `uv tool uninstall throughline` (or `pipx uninstall throughline`, and `codex-guided-learning` for versions before 0.5.1).

Each release is tagged on GitHub with its changes in [CHANGELOG.md](CHANGELOG.md), so you can download a specific version from its release tag. Going back to an older version cannot open courses that a newer one has already converted. See [app/install/README.md](app/install/README.md) for Windows SmartScreen / Defender notes and clearing macOS quarantine on manual browser downloads. Run `throughline --version` to see what you have, and `throughline doctor` to check that Codex is found and answers (it sends one tiny message to a small model).

To uninstall, run `throughline stop`, delete `~/.local/bin/throughline` and `~/.local/bin/guided-learning` (or `%LOCALAPPDATA%\Programs\Throughline` on Windows), and delete `~/.agents/skills/throughline` and the launcher. Your courses stay in your Throughline folder until you delete it.

## Create your first course

After installing, Throughline opens in your browser on your course library. **New course** asks what you would like to learn, and **Studio**, Codex working inside Throughline, takes it from there:

1. Drop your PDFs or notes onto the page (or name the folder they are in), and say in a sentence what you want to learn, for example "quantum mechanics up to perturbation theory, for my exam".
2. Codex asks a few quick questions: your goal and deadline, how well you know each prerequisite it found in the files, and how much detail you want. Then it suggests a course name, copies your files into the Throughline folder, builds a route across them and tells you what still needs checking.
3. When it is done, the course opens, with the same chat in its Studio. Next time, open Throughline from the **Throughline** launcher in your app menu.

![All courses: the course to carry on with across the top, and a card for each of the others, each with the cover Codex chose for it](docs/images/library-en.png)

Later courses work the same way: **New course** in the library or in the list under the course's name, or `$throughline` in any Codex chat. **Import a course** opens a `.throughline` file someone shared with you. If your Codex is too old for Studio, the library's buttons open a Codex chat with the request typed in instead.

## How it works

The bar at the top keeps **Studio · Learn · Review** in view, with the place you are in tinted. Click the course's name at its left to switch courses, start a new one or go to All courses; Help and Settings are at its right. The rail down the right edge opens Source, Questions and Notes beside what you read, and searches the course (Ctrl+K, or ⌘K on a Mac). Different courses can stay open in separate browser tabs.

- **Studio** is Codex working on your course. Ask it to add a problem set, rebuild a chapter, check pages, teach a chapter more rigorously, or make you a mock exam or a formula sheet; attach or drop files, mention them with `@`, and approve what Codex asks. You can keep studying while it works: the Studio tab changes colour when it needs you. Beside the chat stand the course's cover and goal, a strip of its chapters filled as you study, your Studio chats, and **How you're taught**: the preferences the teacher follows. Tell Studio how you like to be taught, and it is remembered for the course.
- **Learn** is where lessons, questions and practice happen. They run Codex in the background, so you never need Codex open to study.
- **Review** is where you go over what you have studied, whenever you like (below).

The library is **All courses**: the course you studied last leads with **Continue**, and every other course is a card with a cover Codex chose for it, in a colour of its own. A card's ⋯ menu has **Add files**, which opens that course's Studio with the request filled in, and Share, Rename, Archive and Delete. Open Throughline from the **Throughline** launcher in your app menu (setup adds it), or run `throughline`; **Settings → About** says where the launcher is and can restart or quit Throughline, which keeps running after you close the tab. The library says so if Codex can't answer.

![Studio: Codex has made a formula sheet for the course and says what it put on it](docs/images/studio-en.png)

## Learn

- **The route.** The left rail is the course: chapters, their sections, and how far you are ("Section 4 of 12"). A section opens with **About this section**: the question it answers, what you will be able to do, its steps and its sources.
- **Lessons in steps.** The first lesson of a chapter opens with an overview of the chapter; later sections pick up from the one before. The teacher teaches a step at a time, often ending with a quick check, and **Continue** moves on. The first step of a new course is written in the background as you open it, so it is ready sooner. Text streams in and is saved when complete; you can **Stop** it, or have the section taught again as a new lesson with **Teach again…**.
- **Key points.** Every section ends with its key points: the results, rules and methods to hold, each with when it holds and a common mistake, linked back to the step and page that taught it. A chapter's page gathers them.
- **Linked ideas.** When a lesson leans on an idea taught earlier, the word can be underlined: point at it to see what it is, where it is taught, what it builds on and what uses it. Ask Studio to build the course's concept map; lessons written after that have the links.
- **Questions on the side.** Select a sentence or formula, in a lesson or an exercise, and ask about it; the answer comes in the side panel and the lesson stays where it is. Questions that a later section answers properly are saved for that section.
- **Sources.** Hover a citation to preview the cited page or text; click it to open the exact page or line in the built-in reader. Unchecked sources stay marked "Not checked yet".
- **Practice.** Exercises follow each lesson and are checked part by part. Answer one part at a time or several together, type or add a photo of your work, and leave out steps that only repeat what you already showed. **Hint**, **Key steps**, **Full solution** and **Ask about this** are always there, but help is recorded, so a helped answer never counts as solved on your own. **Another like this**, **Do later** and **Skip** are in an exercise's ⋯; if the exercises don't suit you, ask for different ones and say what should change.
- **Right-click.** A section or chapter in the route, an exercise, a note, a question, a Studio chat, a course card or selected text has a menu of what you can do with it: bookmark a section, add a note, drill it or ask Studio about it without opening it first. Text you are reading with nothing selected keeps your browser's menu.
- **Help.** The question mark at the top right shows what you can do in the section you're reading, the course and the app, with **Show me** to point at each control. The first time you meet something you can't see, like selecting a passage, a short tip says how it works.

<table>
  <tr>
    <td><img src="docs/images/reader-en.png" alt="The PDF reader open beside the lesson at the cited page"></td>
    <td><img src="docs/images/questions-en.png" alt="A side question about a highlighted passage, answered in the side panel"></td>
  </tr>
  <tr>
    <td align="center">The cited page, beside the lesson</td>
    <td align="center">A question about a passage</td>
  </tr>
</table>

## Review

Nothing comes due: **Review** is there whenever you want to go over what you have studied.

- **Go over it, or Test me.** **Go over it** has the teacher explain what you studied again, a section at a time, with a worked example and the mistake to avoid; **Go on** moves to the next. **Test me** asks questions instead, mostly on what you missed and what you haven't practised for a while. **Covering** picks the chapters or sections; type a particular point, or leave it empty for all of them. Ask about anything right there; sessions are kept to come back to.
- **Read.** Your **Key points** for what you are reviewing, your **Mistakes** (what you answered and the feedback, kept with the date once you get it right), and the **sheets** Studio wrote for you, ready to print.
- **Have Studio make it.** A mock exam or a formula sheet: Studio makes it from your key points and mistakes, a mock exam becomes a session you answer in Review, with marks, and a sheet appears under Read.

Before a section that builds on something you studied a while ago, you are offered a short warm-up, and each chapter's page offers a drill of that chapter.

![Review: a box to go over what you studied or be tested on it, then the key points, mistakes and a formula sheet to read, and earlier drill sessions](docs/images/review-en.png)

The interface and new teaching default to English; switch to Simplified Chinese under Settings (the gear at the top right) → Appearance → Language, where you can also choose a colour theme (Navy, Folio or Plum), light or dark, and the text size for reading. Imported materials and earlier records keep their original language. **Settings → Activity** shows when you studied, as a calendar across all your courses. More in [using the interface](docs/learning-ui.md).

## Where things live

- **Courses:** your Throughline folder, `~/Throughline` (`C:\Users\<you>\Throughline` on Windows). It is deliberately outside Documents, which OneDrive and iCloud often sync: a course's database can be corrupted by sync. To use another folder, set `THROUGHLINE_HOME`; if you point it at a synced folder, open each course on only one computer at a time. It holds an `AGENTS.md` that tells Codex how to work there. Each course is one subfolder holding its source files (`inputs/`), snapshots, route, position and learning evidence, and in `backups/` a copy of the course from before each update of its format; to move a course, stop the app and copy its folder.
- **Teacher settings:** open **Settings** (the gear at the top right) → **Teacher** to pick the teacher model, a small model for background preparation and note consolidation, reasoning effort for each, and fast mode; the model lists come from your Codex sign-in. Studio's own model and its access (Library or Full) are chosen in its writing box, as in Codex. They are saved per user in `~/.config/throughline/settings.json` (`%APPDATA%\throughline\settings.json` on Windows), never in a course.

Extracted text does not verify formulas, images or coverage, so citations and the reader mark what has not been checked yet. See [creating and reviewing a course](docs/course-import.md).

## Commands behind the prompts

```sh
throughline setup                 # install or update the Codex skill
throughline open [course] [--no-browser] [--port 8765]
throughline stop
throughline courses               # the library as JSON
throughline export quantum [--level route|lessons|everything]   # quantum.throughline, with its sources
throughline import quantum.throughline [--name copy] [--fresh | --keep-notes]
echo '{"op":"course.status"}' | throughline --course quantum
```

The last form is the operation entry point the skill uses; it reads one JSON request from standard input or `--request file.json` and returns `{ok, result}` or `{ok:false, error}`. `--workspace <folder>` addresses a course outside the library. The skill and its operation references are in [throughline/skill/](throughline/skill/SKILL.md).

## Development

The app is in `app/`: TypeScript on [Bun](https://bun.sh), with a Svelte interface in `app/web/`. The Python app it replaced (`throughline/`, `web/`, `tests/`) stays for now as the reference some tests compare against; only its skill and icons still ship.

```sh
python -m venv .venv
.venv/bin/python -m pip install -e ".[pdf,dev]"    # Windows: .venv\Scripts\python.exe

cd app && bun install
bun run start --library <folder>                   # build the page and serve the courses in a folder
bun run check && bun run build:web && bun test     # type check and tests; some compare with the Python app in .venv
bun scripts/browser-tests.ts                       # browser tests against disposable fixture courses
```

Read [architecture](docs/architecture.md), the [glossary](GLOSSARY.md) and the [decisions](docs/adr/) before larger changes; agent instructions are in [AGENTS.md](AGENTS.md). Tasks live in GitHub Issues. CI runs these checks on every pull request; a version bump merged to `main` is tagged, released with its [CHANGELOG.md](CHANGELOG.md) entry and becomes what learners install ([ADR 0021](docs/adr/0021-releases-are-tagged-from-main.md)).

Throughline is licensed under [MIT](LICENSE); bundled dependencies keep the licenses listed in [third-party notices](THIRD_PARTY_LICENSES.md). Before 1.0 it was a Python package, named `throughline` (`codex-guided-learning` before 0.5.1).
