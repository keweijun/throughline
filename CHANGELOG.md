# Changelog

What changed for learners in each release of Throughline, newest first. Each release is tagged `v<version>` on GitHub, and the `stable` branch points at the latest one. Every pull request that bumps the version adds its entry here (AGENTS.md, Versions); CI publishes the entry as the release's notes.

## 1.5.7

- **The lesson stays where you were reading when the side panel opens or closes.** After **Back to the passage**, closing the panel could leave the page well below the passage. The passage now stays where it is on screen, and the same goes for scrolling by hand, resizing the panel and folding the route.

## 1.5.6

- **An idea taught earlier in the same lesson no longer says "Not taught yet".** Its card waited for the whole section to be finished. It now says **Taught** as soon as the step that explains it is done, and the teacher is told so too. In a lesson you have already begun, this covers the ideas its later steps link to.

## 1.5.5

- **A new course's chat no longer turns up inside another course.** If you opened a course while Codex was still working on a new one, that course's Studio could show the new course's chat, with its questions. Each chat now stays where you began it, and the Studio tab only signals work on the course you have open.
- **A course being made has one card in the library, not two.** Once Codex has created the course, its own card says that Codex is making it and opens the chat. It used to offer **Build the route** as well, which would have started a second chat on the same course.
- **Making several courses at once keeps their chats apart.** Each course opens with the chat that made it, and importing or restoring a course meanwhile no longer attracts a chat that had nothing to do with it.
- **A course cannot be deleted while Codex is still making it.**
- **Leaving a course while something is being sent is safe.** A message that fails comes back in the course you wrote it in, and a request to Studio never goes to the course you opened next.

## 1.5.4

- **Waiting for a reply looks tidier.** The sign with its seconds and the moving lines stay; the sentences around them, which said the same thing again, are gone.

## 1.5.3

- **The Studio tab itself now shows what Studio is doing.** While you are in Learn or Review, a dot pulses on the tab when Codex is working, and the tab turns amber when Codex is waiting for your answer. Click it to go straight to that chat. This replaces the separate "Studio working…" button at the right of the top bar.

## 1.5.2

- **Typing can no longer approve something in Studio by accident.** When Codex asked for permission while you were writing, the next space or Enter could approve it. The request now leaves your cursor where it is.
- **What Codex is waiting for stays in view.** Requests and questions that hold up its work open just above the writing box, however far back you are reading, and a button takes you back to the end of the chat.
- **What you add while Codex is working shows in the chat at once**, as a new message already did.
- **Stop says that it is stopping**, and tells you if Codex could not be stopped.
- **Files and skills named in an unsent Studio message still work after a reload.** They turned into plain text that Codex was not given as files.
- **The up and down arrows step through all the messages you sent in Studio**, not only the last one.
- **Studio's model button names the model and effort it really uses** when it follows the teacher's.
- **The "% context" figure is gone from Studio's writing box.** Codex makes room in a long chat by itself.

## 1.5.1

- **Waiting for a reply no longer looks as if Throughline has frozen.** While the teacher or Codex works, the sign has moving dots and counts the seconds, and moving lines hold the place where the reply will appear. After a while it also says that it is still working and that you can keep reading. For exercises, the sign says when the teacher has started writing.
- **A message you send in Studio shows at once,** with "Working…" under it, instead of after Codex has started.
- **A follow-up question scrolls into view when you send it,** so you see that it is being answered even under a long answer.

## 1.5.0

- **You can quote several passages in one question**, to ask how they fit together: two formulas, or the lesson and the page of your notes it comes from. While you are writing a question, select another passage and choose **Add to your question**. The passages are numbered, so you can write "how does 1 lead to 2?", and the teacher is told where each one is from. From three on, each takes one line: point at it to read it whole.
- **A follow-up can quote the lesson, an exercise or a source too.** Once you have started writing a follow-up, a passage you add goes into it. Before, it always started a new question.
- **Click a passage in one of your questions to go to where it is from.** Every lesson passage you quoted is underlined in the lesson and opens the question.

## 1.4.7

- **Source links preview their page everywhere.** Pointing at a link under a section's Sources, or at an exercise's "View source", now shows the page it opens, as citations in a lesson already did.

## 1.4.6

- **"Back to the passage" and "All questions" work while you are in the follow-up box.** With the box open but empty, pressing either button made the box shrink and the button move away, so nothing happened.
- **A quoted passage has a × at its right end to remove it**, in Questions and Notes, instead of a "Remove quote" link below it.
- **Questions, Notes and the list of sources start at the top of the side panel**, without a title: the highlighted icon at the right edge already says which one is open.
- **Page references in the answers to your questions keep working after a reload.** They could turn into "source unverified" although the source was saved with the answer.

## 1.4.5

- **You can drag a PDF source to move around it.** Drag a blank part of the page with the mouse, up and down or, when zoomed in, sideways. Dragging across text still selects it.

## 1.4.4

- **A course's cover has the same colour in Studio as in your library.** Studio could show it in another colour, one that didn't match the mark beside the course's name either.

## 1.4.3

- **Throughline no longer says Codex could not reply when it did.** On Windows, the check of Codex sometimes ended with "EBUSY: resource busy or locked" because its temporary folder was still in use for a moment, even though Codex had answered.

## 1.4.2

- **A long line of code no longer stretches the page.** Wide code blocks and tables scroll sideways in place; before, the whole lesson could run past the edge of its sheet.
- **A lesson's plan no longer shows up as a block of code at its end.** Some teacher models wrote the plan for the next steps in a form Throughline did not recognise, so you saw it, answers included, and the step's check question was missing. Lessons already written stop showing the block. Their check question comes back only if you regenerate the step.

## 1.4.1

- **The license notices cover everything Throughline includes.** Settings → About links to them; some packages were missing or listed at an older version. Nothing else changes in the app.

## 1.4.0

- **Checking an answer is less rigid.** You can leave out work that only repeats what you already showed, such as the same calculation for another component, and just say so: the teacher accepts it and gives you the results you left out. If the part you skipped has something new in it, the teacher names that and asks only for it. A forgotten unit or a typo is pointed out without costing you the part.
- **Doing only some parts of an exercise is fine.** The teacher says yes when you ask, and parts you leave open no longer make an exercise "need another try".
- **The answer box says you can answer one part at a time** when an exercise has several.

## 1.3.4

- **A step's check question no longer goes missing.** If the step finished while the page was still loading its section, the question stayed hidden until you reloaded the page. This was most likely on a slow connection.

## 1.3.3

- **Starting a new course's lesson right after opening it shows its text at once.** If you pressed Start lesson while the page was still loading, the part already written could stay hidden until more arrived.
- **Opening Throughline twice at once on a new computer works.** The two launches could each make their own key, and Throughline then stopped itself and started again.
- **Your own focus in a shared course is taught as a first lesson.** When you asked for a focus instead of opening the lesson that came with the course, the teacher was told you had already studied that section.

## 1.3.2

- **Pictures and pop-up cards no longer flicker while a lesson is being written.** A source figure stays still, the card for a citation or a concept stays open, and text you have selected stays selected as more text arrives. The same goes for answers to your questions.
- A lesson being written no longer disappears for a moment when the connection drops part of it.

## 1.3.1

- **Pointing at a citation shows the page itself for every PDF.** Pages Codex had read were quoted as text instead, which ran a slide's bullets, code and tables together into one paragraph. Text sources such as Markdown are still quoted.
- **Click the page in a citation's preview to open it in the reader.** The preview used to close as you moved the pointer onto it.

## 1.3.0

- **A new course's first lesson is ready sooner.** When you open a course you have not started, the teacher writes the first step of its first section in the background. Start lesson shows it at once, or what is written so far while the rest arrives. If you choose a focus of your own, the teacher writes a lesson for that instead. This uses one lesson step of your Codex usage, even if you never start the course.

## 1.2.7

- **Lessons that came with a shared course open at once.** Start lesson and Continue show the steps already written in the course, as they did before 1.0, instead of having the teacher write them again. Asking for a focus of your own still gets you a new lesson.

## 1.2.6

- **The Studio tab stays on one line in Chinese** when a preference is waiting to be confirmed. The yellow dot now sits in the tab's corner instead of pushing the label onto two lines.
- **Studio marks only the command that failed.** One failure used to turn the dot of every step beside it red. On Windows, Studio now shows the command itself instead of the path to PowerShell.
- **Notes are easier to scan.** A section note shows its words without a repeated "Section note" heading, the green bar beside a highlight is straight, and pointing at a highlight tints it only faintly.

## 1.2.5

- A shared course now waits until you finish a section before showing its key points, even when the package already contains them.
- Notes explain how to mark a passage. Bookmark tips tell you where to find saved pages and sections.

## 1.2.4

- **The bottom of the course switcher fills the menu.** The line above **All courses** and **New course** stopped short of the right edge, and the two buttons were squeezed to the left or onto two lines.

## 1.2.3

- **Studio opens much faster when you have used Codex a lot.** Listing a course's chats made Codex read through every session saved on your computer first, which could take several seconds each time. Chats now show almost at once.
- **A chat that is also open in the Codex app can be read in Studio.** It used to show only "already has an active writer", even after restarting Throughline. Codex lets one app at a time write to a chat, so to carry on in Studio, quit the Codex app first; Studio now says so if you send a message.
- **Check this location in Studio responds at once**, as do Studio's entries in the right-click menus. They used to do nothing visible until Codex had started. An error about one chat also no longer stays on screen when you open another.

## 1.2.2

- **Continue is centred in its box** at the end of a lesson step, instead of sitting at the bottom right beside the last step to come.

## 1.2.1

- **"Not checked yet" on a source opens a small pop-up** that says what it means and offers to check the place in Studio, instead of unfolding above the page and pushing it down.
- **Help no longer has a help entry inside it.** The introduction to Throughline is now **Replay the introduction**, a link at the bottom of Help.
- **The next step's title lines up with Continue** at the end of a lesson step, instead of sitting a little below it.

## 1.2.0

- **The course route no longer says each chapter's number twice.** The circle beside a chapter already shows its number, so the title now stands by itself instead of after "Chapter 3 ·".
- **Clearer outlines for new courses.** Codex now leaves lecture and chapter numbers out of chapter titles, and groups sections by topic across your lectures instead of following each slide deck.

## 1.1.5

- **Codex's questions come one at a time.** When Studio asks about your goal, background and so on, you see one question: click an answer to go to the next, go back with the arrows, or skip one. Once sent, a longer set of answers folds to one line, so the work that follows stays in view.
- **Studio shows that Codex is working after it has asked you something.** The Working… line went missing as soon as Codex asked its questions, and stayed away after you answered.
- **Studio's Stop button is red**, so it stands apart from Send, whose place it takes while Codex works.
- **More room for the chat that makes a new course.** The large New course heading and the Import a course button above it are gone once the chat has begun, so the chat starts right under the top of the window. Importing is still offered before a new chat begins and on All courses.

## 1.1.4

- **No more empty strip across the top of the library.** Scrolling your courses cut them off below a blank bar; they now scroll all the way to the top of the window, with Help and Settings still in the corner.
- **A cleaner writing box.** The row under what you write now holds only controls, in every writing box: the line above it is gone, and Enter to send, Shift+Enter for a new line shows when you point at the send button. Studio's access and model menus have no frame, just an arrow; Full access still shows in amber.
- **The last capsule buttons match the rest.** The related ideas on an idea's card, and the buttons on Python cells in lessons, now have the same corners as every other button.
- **Studio's requests read as plain sentences.** Suggestions and buttons that start a request no longer put `$throughline` in front of it. Studio now tells Codex to use the Throughline skill by itself, including when you write your own first message.

## 1.1.3

- **Throughline keeps its browser data to itself.** Your theme, text size, drafts and where you left off are now stored under Throughline's own name in the browser, so they can't clash with other sites on the same address (as on a university server). They move over by themselves the first time you open 1.1.3; nothing to do.

## 1.1.2

- **Throughline is called Throughline in Chinese too.** The Chinese interface, the first-run tour and the installer's welcome now say Throughline where they said 贯学.

## 1.1.1

- **Pinned Windows shortcuts keep working after updating from 0.x.** Updating from an earlier Python install removes the old Python environment, which left taskbar-pinned, Start menu and desktop copies of the Throughline shortcut pointing at a missing file. Setup now updates those copies to open the installed app while leaving other shortcuts untouched.

## 1.1.0

- **Each course gets its own colour.** Courses in your library now take a colour none of your other courses wears, from ten colours instead of six, so their covers tell apart at a glance. A course keeps the colour it is given, including through the trash and back; a course whose colour was already its own keeps it.
- **The library's scrollbar sits at the window's edge**, instead of in an empty strip beside the course list.

## 1.0.1

- **Studio no longer reads half an answer from a large course.** When Codex asked a large course for its whole plan, the answer could arrive cut off, so Studio's first step failed and it had to work around it. Answers of any length now arrive whole.

## 1.0.0

- **Faster everywhere, especially on large courses.** Opening a course, moving between sections, starting a lesson, answering checks and switching views now respond right away, even in courses with hundreds of lessons. Courses convert to a faster format the first time you open them, with a full backup of the earlier file kept in `backups/` first; listing your library no longer converts courses ahead of time.
- **One-file install, with no Python or `uv`.** Throughline now installs as a single program on macOS, Linux and Windows (~107–134 MB download), with no Python, `uv` or Node.js required. Running the install script over an earlier 0.x install replaces it and keeps all your courses and settings.
- **Updates without Codex.** **Settings → About → Update** now downloads, verifies and installs the new release itself and restarts on the same page, even when Codex is busy or signed out.
- **Studio keeps working after Codex updates itself.** When the Codex app updates in the background, Studio now starts the new version on your next message instead of failing to run commands. **Settings → About** also has **Restart** and **Quit** for Throughline, which keeps running in the background after you close the tab.
- **Keep several courses open at once.** Different courses can stay open in separate browser tabs without one tab switching the course under another.
- **Cleaner layout and more room to read.** The course title at the top left switches between courses, while Help and Settings sit in the top-right corner (with a dot or badge on the Settings gear when an update is ready or needs attention), leaving more space for lessons, Studio and Review.
- **Fewer lost teacher replies with formulas.** Lesson steps, checks, exercises and memory notes that contain LaTeX formulas are no longer dropped when the teacher leaves a backslash unescaped.
- **Built-in PDF reading on every platform.** PDF viewing and page rendering are built into the app everywhere without extra packages.
- **Lessons link the ideas they rely on.** When a lesson leans on an idea taught earlier, the teacher can underline it: point at the word to see what it is, where it is taught, what it builds on and what uses it, and follow those to step back through the course without leaving the lesson. Ask Codex in Studio to build your course's concept map; lessons written after that have the links.
- **What is gone.** Starting new review sets, chapter recaps and chapter quizzes has been removed — Review now uses **Go over it** and **Test me**, while any review sets, recaps and quizzes already in your courses stay readable. The old `throughline-web` command has been removed (use `throughline` or `throughline open`). Single-letter keyboard shortcuts (such as `c` to continue or `s` for sources) and pressing Shift twice to search have been removed, since a stray key could open a panel or move the lesson on; Ctrl+K (⌘K on a Mac) still opens search.
- **Upgrading from 0.x.** Existing courses stay untouched until you open them, when they convert automatically with a backup kept in `backups/`. Older 0.x versions cannot open a course once it has converted.

## 0.76.1

- **Large courses respond quickly again.** In a course with hundreds of lessons, buttons such as Continue, Start lesson and the bookmark used to pause for a second or two before anything happened, and the page could stall while a lesson was written. The app now rebuilds only what changed and looks things up without scanning the whole course, so these respond right away.

## 0.76.0

- **Switch courses without moving the lesson.** Clicking the course name now opens your courses in a list just under it, with the open course ticked and a box to find one by name, instead of widening the sidebar. The lesson stays where it was. Arrow keys and Enter pick a course, and Escape closes the list.
- **One shape for buttons.** Buttons, icon buttons, switches and the Studio · Learn · Review tabs now share the same softly rounded corners, the same as the rest of the app, instead of capsules and circles.
- **Tips and exercise help line up.** A one-time tip now sits on the same edges as the answer box, with its text and Got it centred together. The Stuck? row under an exercise sits closer to the box it belongs to.
- **Studio's questions show formulas.** When Codex asks you something in Studio, maths in the question and its choices is typeset. The box for your own answer appears once you pick Other, rather than sitting under every question.
- **Review counts only what you have studied.** A course someone shared with you brings their key points along; Review no longer treats those sections as studied before you have had a lesson in them.
- **Smaller fixes.** Words in table cells no longer break mid-word. Panels, menus and lists animate at their intended speed again. The Activity calendar no longer squeezes a month's name into a partial first week. Asking a side question before starting the section's lesson now says to start the lesson first.

## 0.75.0

- **Right-click for what you can do with something.** Right-click a section in the route to open it, bookmark it, add a note, start a new lesson, drill it or ask Studio about it, without going to it first. A chapter offers its page, building it, a drill and Studio. A course card, a Studio chat (which you can now rename and archive), an exercise, a note, a question, a key point, a mistake, a sheet's heading and a page of a PDF each have their own menu too.
- **Selected text has a right-click menu.** It offers Ask, Highlight, Add note and Copy; right-click one of your highlights to add a note to it or remove it. Text you are reading with nothing selected keeps your browser's own menu.
- **Every menu item has an icon**, the same one for the same action wherever it appears. The ⋯ menus on course cards and exercises are the same menu, and the Menu key or Shift+F10 opens a menu from the keyboard.

## 0.74.0

- **A new look.** Throughline has been redesigned from end to end. A narrow navy rail on the left is the app itself: All courses, Help and Settings. Click the logo to widen it and see your courses. Along the top, the course bar holds the course's name, Studio · Learn · Review and Search.
- **Lessons read like a book.** The lesson sits on its own raised page, in the serif typeface, while the controls around it step back. A row of short dashes beside "Step 2 of 4" shows how far through the lesson you are.
- **Switch courses from the course's name.** Click it to open your courses, with a box to find one by name. Search now sits with the course, at the right of the course bar, and still opens with Shift Shift or Ctrl+K (⌘K on a Mac).
- **Questions, Source and Notes on the right edge.** Their icons sit in a narrow rail beside the panel they open, with the number of open questions on Questions.
- **Colour themes.** Settings → Appearance now offers Navy (the default), Folio (green) and Plum, alongside light, dark or matching the system. The choice is kept in this browser.
- **Each course has a colour of its own.** It marks the course beside its name and tints its cover, so courses are easier to tell apart. Buttons and links keep your colour theme, so moving between courses never changes the look of the app.
- **One style throughout.** Buttons, cards, menus, dialogs and icons now look and behave the same everywhere, and panels, menus and the place switch move quickly and smoothly. If your system asks for reduced motion, they don't animate.

## 0.73.1

- **Chinese keeps the typeface it is set in.** Titles, lessons and answers set in the serif typeface now show their Chinese in a Song face, and the interface's sans text in a Hei face, wherever such a face is installed. Before, some systems (often Linux) drew Chinese in a sans face beside serif English and formulas.

## 0.73.0

- **Send with a round arrow.** Every writing box (Studio, side questions, Review, practice, the drill, starting a lesson and answering an exercise) now sends with a round button in its corner instead of a worded one. Pointing at it still says what it does, such as Check answer or Start lesson. A note saves with a round check mark, since notes stay with you and go to no one. In a drill, the box now says what sending it empty does: more questions, or going on.
- **One look for corners.** Buttons are capsules throughout, and buttons that hold only an icon are circles. Writing boxes, cards, menus and dialogs share one rounder corner, and fields and rows inside them a smaller one, so nothing sits more rounded than what it is in.
- **Go over it or Test me is a clear switch.** In Review, the two ways to go over something now sit in one switch with the chosen one filled in, as the language and text size switches in Settings do.

## 0.72.0

- **One look for "the teacher is writing".** Lessons, answers to your questions, exercises, practice and drill sessions now all show the same pulsing chip while the teacher writes, with a quiet Stop button right beside it, and the same state chip and button to write it again if it stops unfinished. The pulsing dot is the same colour everywhere, including a chapter being built and Studio at work.
- **Stop, not Pause.** The button that halts a lesson or an answer is now called Stop, as it already was on exercises and in Studio, and what it leaves says "Stopped · unfinished": nothing ever continued from where it was paused, writing it again always starts afresh.
- **Stop while exercises are prepared, or a drill reply is written.** Preparing exercises and the teacher's reply in a drill session can now be stopped like a lesson; try again or ask again when you are ready.
- **A question's Stop sits beside "Answering"** at the top of the question, instead of under an answer that keeps growing, and works with the question folded. A stopped answer says so once, at the top, not twice.
- **"Regenerate answer" for a question.** Writing a question's answer again was called "Answer again", the same as answering an exercise again yourself; it now reads like Regenerate lesson and Regenerate step.

## 0.71.4

- **The PDF reader knows when you are on the last page.** In a narrow side panel, the last page or two of a PDF cannot scroll up to the top of the reader, so going to the last page, or scrolling to the end, showed the page before it in the page box. It now shows the page you are actually on.

## 0.71.3

- **Feedback you folded stays folded.** Folding the teacher's last reply on an exercise and then sending another answer or question used to open that reply again. It now stays as you left it, and only the new reply opens.

## 0.71.2

- **A calmer PDF toolbar.** The page controls sit on the left and the zoom, fit-width and the bookmark and original on the right, instead of spread across the bar. Fit width is a small toggle rather than a highlighted word, the way back to the cited page is a short "↩ p. 2", the page box no longer turns thick and black when you point at it, and the header drops the page number the toolbar already shows. A checked source now says so quietly; only one that still needs checking stands out.
- **The PDF toolbar fits a narrow side panel.** It tightens as the panel narrows, and in the narrowest panel the zoom gets a row of its own instead of the controls wrapping wherever they happen to break.

## 0.71.1

- **Formulas in a note or warning box show correctly.** A formula written over several lines inside a callout (a boxed note, tip or warning) showed the box's `>` markers as stray "greater than" signs at either end. They are gone now.

## 0.71.0

- **Reloading the page keeps your place.** A reload, or closing the page and opening the course again in the same browser, used to start over at the top of your current section. It now comes back to what you had on screen: the section or chapter you were reading (even one before or after where you are in the course), how far down you had scrolled, Studio with the chat you had open, or the Review page you were on, and the side panel as you left it, with its document on the same page and the question you had open.

## 0.70.2

- **The screen no longer shifts up.** Asking about a passage, jumping to an exercise or opening a question near the end of a long section could push the whole window up, cutting off the top of the page and leaving an empty band at the bottom. The page now stays put and only the reading column or the side panel scrolls.

## 0.70.1

- **An open chapter in the route is one capsule.** The chapter's badge and its sections now sit together in one band, instead of a badge with its own halo above a separate band of sections, so it is clearer which sections belong to which chapter. The band is also easier to see in the light theme.

## 0.70.0

- **Review can now go over what you studied, not only test you.** **Go over it**, the new default on Review's home, has the teacher explain the chapters or sections you choose again, a section at a time, each with a worked example and the mistake to avoid (yours, when you made it). **Go on** moves to the next section, and you can ask about anything along the way. **Test me** asks questions as before.
- **Fewer, clearer choices in Review.** The box now holds the whole request: **Covering** for the chapters or sections, words for one particular point (or nothing, for all of them), and **Go over it** or **Test me**. Explain it back, Oral quiz and Tell confusable ideas apart are no longer separate choices: Test me mixes those kinds of question in where they help, and you can ask for an oral quiz in words. Sessions you started with them carry on as before. "My mistakes on one page" left the Studio links, since the Mistakes book is that page.

## 0.69.2

- **Finished chapters in the route have clean badges.** A chapter you had studied to the end showed a thin dark line from the top of its badge down to its number. The badge is now solid.

## 0.69.1

- **Review's "Covering" picker opens where it stays.** On Review's home page the list of chapters and sections opened off to the right and then jumped to the middle. It now opens centred under the button.

## 0.69.0

- **Stop an answer sent too soon.** While the teacher is replying to an exercise answer or a question about an exercise, **Stop** beside "The teacher is responding" takes it back: nothing is recorded, and your answer or question is back in the box to finish and send again. Once the teacher's reply is in, it stands.
- **Enter sends in every writing box, exercise answers included.** Shift+Enter starts a new line, as in Codex and chat apps; Ctrl+Enter (⌘ Enter on a Mac) still sends too. Before, Enter started a new line in an answer and only Ctrl+Enter checked it.

## 0.68.1

- **A source preview keeps a long file name inside its card.** Hovering a citation whose file has a long name made the name, the page number, the cited text and the footer run past the card's right edge. The name is now cut short with "…", and everything else stays inside the card.

## 0.68.0

- **Key points can be highlighted, noted and asked about.** Selecting text in a section's key points, at the end of a lesson, on the chapter page or in Review, now offers Highlight, Note and Ask about this passage, as in a lesson. Highlights stay on the points, and Go to in the Notes tab brings you back to them.
- **So can drill replies and sheets in Review.** The teacher's replies in a drill session and the sheets Studio writes for Review take highlights and notes too, and Go to opens them in Review. The paragraph linking a chapter's key points can be asked about.

## 0.67.0

- **A section's preview now has one move: Study from here.** "Study this, then come back" is gone, along with "Go back" and the route's "You go back here". Previewing a section already shows its lessons without moving, and Study from here takes you to any section, earlier or later.
- **Moving while a lesson step is being written now asks first.** Study from here, Enter next section and Skip to the next chapter used to stop that step without saying so. Now a note beside the button says the move stops it and that you can regenerate it when you come back, and you move only once you confirm.
- **Coming back to a lesson with steps left writes the next one ahead again**, so Continue shows it at once instead of making you wait.
- **Less background work goes to waste when you jump around.** A section that already has a lesson is no longer prepared again, and a section prepared ahead keeps what was prepared until you get there, even if you study somewhere else first.

## 0.66.5

- **Moving to the next lesson step is animated.** Continue, or a right answer to a check, folds away the list of steps to come and glides the page down to the new step, instead of the page lurching. Practice and Up next no longer flash under the lesson for a moment as the new step appears.

## 0.66.4

- **A lesson step no longer jumps while it is written.** The line saying the teacher is reading takes the same room as the text that replaces it, and the first words fade in. When a step finishes, its text no longer moves up as the Pause button goes away. The first step is labelled just "Step 1" until the teacher has planned the steps, instead of showing a count and a title that change when it ends.

## 0.66.3

- **The send button stays at the right end of every writing box.** In narrower boxes, such as an exercise's answer box or a side question, it had slid to the left.

## 0.66.2

- **In Chinese, Review's line under the drill box now names 课程工坊** (或者让课程工坊做) instead of the English "Studio", as everywhere else in the app.

## 0.66.1

- **A drill question in parts now shows its parts.** When a Review drill asked a written question in parts, only its setup appeared, so you were asked to answer (a) and (b) without seeing them. New drill questions show each part under the setup. Questions already in your sessions stay as they were; ask for more questions to get new ones.

## 0.66.0

- **The command is now `throughline`** everywhere: in the app's messages, the Codex skill and the README (`throughline open`, `throughline setup`, `throughline stop`). The old `guided-learning` still works, so nothing you have written or scripted breaks.
- **Settings moved to a folder named after Throughline**: `~/.config/throughline` (`%APPDATA%\throughline` on Windows). The first time this version runs, it copies your settings, Studio's access and chats, and dismissed tips from the old `guided-learning` folder, and leaves that folder as it was.
- **To use another course folder, set `THROUGHLINE_HOME`.** `GUIDED_LEARNING_HOME` is still read when it isn't set.

## 0.65.0

- **Review has a home.** It opens on one page: what to go over, with the drill box at the top; under it, your key points, mistakes and sheets, each showing a glimpse of what is inside; then your drill sessions. It carries the course's own lines, as its cover does.
- **Choose how to drill inside the box**: Quick questions, Explain it back, Oral quiz or Tell confusable ideas apart. Whichever you choose, you can say what to drill, or leave it empty and the teacher picks. If you'd rather have Studio make a mock exam, a formula sheet or your mistakes on one page, the links are just below.
- **Reading and drilling get the whole page.** Key points, mistakes, a sheet or a drill session open at reading width, with a column beside them to move between them and back to **Review home**. A drill session's message box stays at the bottom of the window.
- **What Review covers is one button**, **Covering: Everything studied**. It opens over the page, so nothing moves. In a long course its chapters start folded, a chapter opens to pick single sections, and a box finds a chapter or section by name.
- Drill sessions are named by how they ask and what they cover, for example **Drill · Superposition**.

## 0.64.1

- **Studio asks more calmly.** When Codex has a question for you, it comes on raised paper with a blue edge instead of a warning-coloured card.
- **An empty Studio chat says less**: one line under the question, since the suggestions show what Studio can do. A suggestion now names the course by its title.
- **A course reopens where you were.** Reloading the page, or coming back to a course, opens Studio, Learn or Review, whichever you were in.
- **Narrow windows fit better.** With a document open beside Studio, its writing box keeps the access and model buttons whole; below a wide window, the top bar shows **Update available** and **Studio working…** as a small icon, so they no longer run into Studio · Learn · Review.

## 0.64.0

- **See when you studied.** **Settings → Activity** shows the last six months as a calendar, each day shaded by how long you studied, across all your courses. Choose a day to see what you did in each course: lesson steps, answers, questions, notes and drill messages. Below that, each course shows when you last studied it and roughly how long you have spent on it. Your history is already there, worked out from what your courses recorded; time is an estimate. There are no streaks or goals to keep up.

## 0.63.0

- **Studio can tell you when it's done.** Turn on **Settings → Teacher → Studio → Notifications**, and while you're in another tab or app Throughline notifies you when Studio finishes or needs your answer. Click the notification to go straight to that chat.
- **Choose a text size for reading.** **Settings → Appearance → Text size** makes lessons, exercises, key points and notes smaller or larger without zooming the whole window.
- **Find your courses on disk.** **Settings → About** shows your Throughline folder, with **Open folder**.
- Each category in Settings now opens at its top, rather than scrolled to where the last one was.

## 0.62.2

- **Settings is easier to scan.** Each category opens with its title, and its choices sit in labelled groups: on Teacher, **Lessons and answers** (model, reasoning effort, Fast mode) and **Background work** (the small model and its effort). **Saved** now appears beside the group you changed, and About keeps updates, opening Throughline next time and credits apart.

## 0.62.1

- **Exercises are calmer.** Under the answer box are only the ways to get help: Hint, Key steps, Full solution and Ask about this. **Another like this**, **Do later** and **Skip** are in the ⋯ at the top right of the exercise. The answer box has a shorter prompt.
- **A section opens with one card under its title**: the question the section answers, and **About this section**, which opens to its goal, steps, connections and sources. The separate Goal and Next step lines are gone; what to do next is where you do it (the lesson's Continue, Practice and Up next).
- **The side panel's headings match the top bar:** Questions, Notes and Sources.
- **Settings → Teacher sets both models the same way.** The teacher's model and the small model each have a model and a reasoning effort under it, chosen with the same buttons; the small model's starts at **Same as the teacher**.
- **The welcome no longer changes size from step to step**, so Next and Back stay where they are.
- **Fewer things compete for attention while you study.** Under a finished lesson, **Teach again…** opens the request box when you want it. The route no longer carries Studio links; Studio's suggestions and the ⋯ on a course's card do that. A course without chapters lists its sections under **All sections**, not under a chapter named after the course, and Review stops offering that chapter as a choice. Tips are quieter, and a warm-up no longer outranks **Start lesson**.
- **The side panel explains itself less.** Questions and Notes say how to start only until you have one, and offer Section, Chapter and All only when that would change the list.
- **The course switcher marks the open course with a tinted row** instead of a tick.
- **Studio's column reads more easily.** The ⋯ on the cover is always visible, a course without chapters says how many sections you have studied, How you're taught explains itself while it is empty and keeps the explanation behind a **?** once it lists preferences, and a chat started a moment ago is "just now".
- **Enter sends.** In Studio, questions, notes and the other writing boxes, Enter sends and Shift+Enter starts a new line, as in Codex. An exercise or review answer is the exception: Enter starts a new line there, and Ctrl+Enter (⌘ Enter on a Mac) checks it, so a half-written answer is never checked by accident.
- **All courses says more with less.** The course to carry on with shows how far along it is ("Section 3 of 12"), and a course Codex has not given a cover yet shows its title on the cover instead of a blank pattern.
- **A course card's ⋯ menu opens above the card's links**, so its first item is no longer covered. New course drops its extra "← All courses"; All courses in the top bar goes back.

## 0.62.0

- **All courses is redesigned.**
  - **The course you last studied leads the page**, with **Continue**. Your other courses follow as cards; click anywhere on a card to open its course.
  - **Each card shows less:** the title and the section you are at. The folder name, counts, date and goal are gone, and **Add files** moved into the card's ⋯ menu with Rename, Archive and Delete.
  - **A card tells you when Studio is working in its course or needs your answer**, so a chat you left is easy to find again.
- **Starting a course has its own page.** New course, and Throughline before your first course, now asks **What would you like to learn?** with the writing box right under the question and four suggestions: prepare for an exam, learn a subject, practise problems, or read a paper. Drop your files anywhere on the page.
- **A new chat in Studio starts the same way** in every course: the question, the box under it and a few suggestions of what Studio can do. When you send, the box moves to the bottom and the chat begins.
- **Studio looks calmer.** The white sheet appears when a chat begins rather than standing empty. The column beside it opens with the course's cover, and lists your chats and how you're taught more quietly; a chat's time is no longer cut off by a long title. In a course of many chapters, the chapter strip stays inside the column, which no longer scrolls sideways.
- **The course switcher in the top bar is redrawn.** It is a lighter list with the open course ticked, and **New course** is there with **All courses**. In Studio, the course's title is no longer repeated under its cover; Share… and Rename are on the cover's corner.
- **Studio's writing box follows Codex.** The model and effort sit beside Send. While Codex works, that button is **Stop**; write something and it becomes **Add**.
- **Share… on a course's card opens below the card's row**, with room for its choices, and the card stays where it is.
- **Courses have covers.** A cover is the subject's short name, such as 物化 or DS, over a pattern of thin lines that suits the subject. Codex chooses both when it makes a course. A course you already have shows a pattern alone until Codex next works on it; to get its cover now, or a different one, ask in the course's Studio, for example "give this course a cover" or "call it P-Chem on the cover".

## 0.61.0

- **Overview is now Studio.** The top bar reads **Studio · Learn · Review**. Studio, Codex working on your course, now runs from just under the top bar to the bottom of the window, so long chats, questions and work are easier to read back. Beside it stand the course's title and goal, the strip of its chapters, your Studio chats and **How you're taught**. `d` opens it; `m` is gone.
- **Sources open beside Studio.** A page a Studio reply cites, or anything you open with **Source**, opens in the same side panel as in Learn and Review. When it needs the room, the column beside Studio folds away and your chats become a menu above the chat.
- **Share a course from its card in the library, or from Studio.** **Share…** sits in the card's ⋯ menu beside Rename and Archive, and works whether or not the course is open. In an open course, the ⋯ beside its title in Studio has **Share…** and **Rename** too. It used to be a tab on the Overview, as were the course's Sources, which are all under **All sources** in the reader.
- **Export notes is gone.** Your notes stay with the course, and a package at the Everything level carries them. To have them as one page, ask Studio to write them out.
- **How you're taught has a × on each preference** to delete it. To change one, tell Studio.

## 0.60.0

- **Common mistakes in lessons get their own box.** New lessons mark a common mistake with an amber **Caution** (注意) box and keep green **Important** (重点) for key results and the conditions they need. A red **Warning** (警告) is kept for real harm, such as a lab hazard. Lessons that already use Caution or Warning boxes show them with the new colours.
- **Note, tip and important boxes in lessons, and first-visit tips, have rounded corners on every side**, like the other cards in the app.

## 0.59.0

- **A short welcome the first time Throughline opens.** Choose your language (it starts in the one you installed in), see how Throughline works in three steps (make a course from your files, learn, review), find out what Studio can do and how much it may do without asking (Full access unless you choose Library access), and learn how to open Throughline next time. Every step can be skipped, and Help → **How Throughline works** shows it again.
- **Keeping Throughline one click away.** "Opening Throughline next time" now offers **Add to Dock** on macOS and on GNOME, and on Windows shows the four clicks that pin it to the taskbar, in place of the unclear Show launcher.
- **Clearer Chinese throughout.** The Simplified Chinese interface was reworded to read naturally and use one term for each thing: 讲解 for a lesson, 提问 for side questions, 自测 for drills, 复习页 for sheets, 贯学 for Throughline. A few mistranslations were fixed too, such as 个章节 where sections were counted.

## 0.58.1

- **The Questions · Source · Notes switch in the top bar stays put.** Notices such as **Update available** and **Studio working…** now appear before it instead of pushing it aside.

## 0.58.0

- **Key points.**
  - **Every section you study ends with its key points:** the results, rules and methods to hold from it. Each says when it holds and gives a common mistake, often one you made, and links back to the lesson step and page that taught it.
  - **Where they show:** at the end of the lesson, at the top of the section when you come back, and gathered on the chapter page with a short paragraph on how they connect. This replaces the chapter recap; recaps you already have stay, folded.
  - **Sections you studied before** get their key points in the background.
  - **To change a point, ask Codex** with **Ask Codex to change them**. When the section is taught again, the changes you asked for are kept.
- **Review is now a place with several ways to review.**
  - It opens on the key points of what you choose to review: everything you studied, or some chapters or sections. Throughline remembers the choice for the course.
  - **Mistakes** collects what you missed, with what you answered and the feedback. Entries you later get right stay, marked with the date, under **Since got right**.
  - **Sheets** holds what Studio wrote for you.
- **Drills replace review sets.**
  - **Drill me** starts a quick back-and-forth with a fast teacher. It asks a few questions at a time, mostly on what you missed and what you haven't practised for a while, and you answer them right there.
  - Ask for **More questions**, ask about an answer, or say what to drill next.
  - Nothing is due and nothing needs finishing: sessions stay under **Earlier sessions**.
  - **Other ways:** **Explain it back**, **Oral quiz** and **Tell confusable ideas apart**.
  - **Drill this chapter** on the chapter page replaces the chapter quiz.
  - The warm-up before a section is a short drill.
  - **Test me on this** under a key point, and **Try it again** under a mistake, drill just that.
  - Your answers count as before, and review sets and quizzes you already have stay readable.
- **Hand things to Studio without leaving what you're doing.**
  - **Offers:** when a drill can't do what you ask, such as a cheat sheet or collecting a problem set, the teacher offers it to Studio under its reply. Review also offers a **Mock exam**, a **Formula sheet** and **My mistakes on one page**, and a chapter offers a **One-page summary in Studio**.
  - **Sending:** one click sends the request, with what you were reviewing. A suggested course change is now sent the same way. With full access Studio starts straight away; without it, Throughline asks once.
  - **Results:** the card shows Studio working, then **Done** with **Open it**, which opens what Studio made. Mock exams become sessions you answer in Review, with marks, and sheets appear under **Sheets**, ready to print. Studio can read your mistakes book, so what it makes focuses on what you get wrong.
- **Meet Studio.** The first course you open says what Studio is, with three things it could do for that course, each one click away.
- **GPT-6.1 Terra is the default small model.** Unless you chose another, it runs the drill teacher and background work, because it's two to three times faster. Choose **Same as the teacher model** in Settings to keep the old behaviour.
- **Tidier cards.**
  - The cards below put what they say on the left and the action on the right: **Next step** under a lesson, the warm-up (now with a close button), skipping a chapter, and the chapter drill.
  - **Back to current section** sits beside the chapter's name.

## 0.57.0

- **A note on a passage is written in Notes.** Select text and choose **Note**: the passage waits in the box at the foot of the Notes panel, as **Ask** puts it in Questions. That box offers LaTeX as you type `\`, shows a preview of your formulas, and takes images you attach, paste or drop, such as a photo of your working. Before, the note on a passage was written in a small box on the page, with none of these. **Remove quote** turns it back into a note on the section.
- **Add note** and **Edit note** on a highlight open its note for editing in Notes too.

## 0.56.0

- **The Overview on a wide window** puts the course's title, progress and tabs in a column on the left. Studio and an open document start at the top of the page and reach the bottom of the window, and Sources, Your notes and Share sit beside the column instead of at the far left of an empty page. On a narrower window the header stays above the tabs, as before.
- **New course** gives Studio the page: it is wider, the chat sits in one centred column as on the Overview, and the box reaches the bottom of the window.
- **A long list of how you're taught** scrolls beside Studio rather than running past the bottom of the window, and its entries take less room.
- **Going back to Learn from the Overview** returns you to where you were reading. Before, after opening a document on the Sources tab, Learn could come back scrolled to another place in the lesson.

## 0.55.4

- If you updated while an older Throughline (0.54.0 or earlier) was still running, the launcher and `guided-learning open` now stop it and start the new version, and `guided-learning stop` stops it. Before, the browser opened on the old version without signing in, and the old one could not be stopped.
- On Windows, the host key and the host's output log are now readable by your account alone, as they already were on macOS and Linux. Before, they took the permissions of your Throughline folder.
- After a document of a course is updated, Codex can save a chapter again with its links moved to the new version of the document. Before, that save was refused.
- "Back to the passage" on a side question now unfolds an earlier lesson that a new lesson replaced, and shows the passage in it.

## 0.55.3

- Stop in Studio no longer leaves Studio busy when Codex agrees to stop but keeps working. If the turn has not ended a few seconds after Stop, Throughline restarts Codex, so you can update Throughline, delete a course and start a new chat again. Your chats are kept.
- Throughline now finds a Codex you installed with npm when it is opened from Finder, Spotlight or an app menu even if `node` lives in a different folder from `codex` (as with nvm, Homebrew or Volta). Run setup again (or update) to pick this up.
- After you run setup again and it finds Codex somewhere new, an open Throughline uses the new Codex right away instead of the old one until it is restarted.

## 0.55.2

- A course whose deletion was cut short, because Throughline was closed or the computer shut down at that moment, works again the next time you open it or change it. Before, it stayed in the library but refused every change, telling you to restore it from a trash that did not hold it.
- Setup moving your courses from where an earlier version kept them now waits for anything Codex is saving in a course to finish, so nothing is left behind in the old folder. On Windows a course that is still open somewhere stays where it is, whole, instead of being half copied. And a course archived in one old location no longer archives a different course of the same name.
- A copy of a course folder you made yourself is now its own course to Throughline: a tab still showing the original reloads instead of saving your notes into the copy or downloading the copy when you export.

## 0.55.1

- A course with a very long text source, such as a full transcript, can now be imported from its package. Before, the import could refuse a package Throughline had just exported, so a backup of such a course could not be restored.
- Exporting a course whose saved copy of a source is damaged now says so and asks you to register that source again, instead of making a package that would not import.
- Exporting the same course twice at once to the same file, say once to share and once as a backup, no longer mixes the two: a Route package can no longer pick up your notes or progress from the other export.
- Importing a Route and lessons package made by Throughline 0.54.0 or earlier no longer carries the sender's own wording of their lesson requests, or the teacher's notes about them, into your course.
- A whole-course package now holds only the images attached to your answers, questions and notes, not every image the course folder kept.

## 0.55.0

- A section you have studied can be taught again as a **new lesson**. Below the lesson, choose New lesson instead of Another pass: the teacher plans the section afresh in steps, from what it covers now, and knows what your earlier lesson taught. Ask for only what the last lesson skipped, more rigour or the proofs, or leave it empty for the whole section. The earlier lesson stays folded above the new one, with your answers and notes, and the section stays studied.
- A lesson you have not finished can be started over the same way, with "Start a new lesson instead" below it. You no longer have to finish a lesson you have moved past.
- When Codex fixes a section you have already studied, it now asks you to take a new lesson on it, instead of adding extra sections to get the new material taught.
- A shared course carries only each section's current lesson, not the ones a new lesson replaced.

## 0.54.6

- On a Mac, opening Throughline from Finder, Spotlight or the Dock now finds a Codex you installed only for the terminal (the `codex` command), so lessons and Studio work there too. Before, Throughline could say Codex was not found unless the Codex app was installed. This also applies to app-menu launchers on Linux. Run setup again (or update) to pick up where your Codex is.

## 0.54.5

- Running two versions of Throughline side by side, or a command while Throughline is open, no longer loses settings, Studio chats or archived courses. Before, when both saved at the same moment, one could overwrite what the other had just saved: a chat could drop out of a course's Studio list, or a course you archived could show up again.

## 0.54.4

- If Codex stops responding in Studio, Stop now works: Throughline restarts Codex and says so, instead of leaving the chat working until you quit. Before, a stuck Codex also kept you from updating Throughline or deleting a course. Your chats are kept; send a message to carry on.

## 0.54.3

- After you update a document that one chapter uses, Codex can still build or fix the other chapters. Before, saving any chapter failed until every mapping to the old version of that document had been redone.

## 0.54.2

- A page left open on one course no longer writes into another. If you opened a different course since, in another tab say, a note, answer or other change sent from the old page is no longer saved into the course that is open now: the page reloads into the course that is open instead. The same goes for downloading a course package from Share, which could hand out the other course's file.

## 0.54.1

- Sharing a course at Route and lessons no longer passes on what you asked your teacher in your own words, or what the teacher noted about you. The person you share it with sees the lessons as if they had pressed Start lesson and Continue themselves.
- A course someone shared with you keeps its lessons when you share it on.
- A backup made while Codex was adding a document now always holds that document's saved copy. Throughline refuses to export a course that is missing one, and to import a package that is, instead of making a course with a gap you would find only later.
- Deleting a course while Codex is saving something to it waits for Codex to finish, and Codex can no longer save into a course on its way to the trash.
- Setup no longer loses courses in the trash of a library at an old location: they move to your library's trash with the rest, and archived courses stay archived.
- The address that opens Throughline no longer contains your key. The launcher signs your browser in with a code that works once, and the key is replaced when you update, since earlier versions wrote it to a log file. Open Throughline from its launcher once after updating.

## 0.54.0

- Look after your courses from the library: each course has a **⋯** menu beside Open, with **Rename**, **Archive** and **Delete…**. Renaming changes the title you see; the course stays where it is and keeps its Studio chats.
- **Archive** a course you are done with to take it out of the list and the course switcher. Nothing in it changes: find it under **Archived courses** below the list, where you can still open it or unarchive it.
- **Delete** asks first, right on the card, then moves the course to the trash with its progress, notes and questions. **Undo** brings it straight back, and **Deleted courses** below the list restores it later. Throughline never empties the trash; to free the space, delete folders from it yourself (**Show the trash folder** opens it). A course that is writing a lesson or that Studio is working on waits until it is done.
- Skipping a chapter, deleting a note, removing a highlight that has a note and deleting something from How you're taught now ask for confirmation right where you clicked, instead of in a browser popup.
- When Codex stops right as a lesson starts, because it isn't signed in say, the message now says what Codex reported instead of "Broken pipe".

## 0.53.2

- The library notices every change to a course's title, route or sources, also two made within a moment of each other. Before, such a change could go unseen until the course changed again.
- Going to another section right after a side question is answered no longer shows an error in the page.

## 0.53.1

- Running an older and a newer Throughline side by side, or going back a version, no longer loses settings the newer one saved: your teacher settings, Studio's access and chats, dismissed tips, and a course's preferences.
- Throughline now installs only versions of the libraries it runs on that it is known to work with, so a future release of one of them can't break it.

## 0.53.0

- When a lesson can't start because of Codex, the message now says what to do: your usage limit is reached, Codex isn't signed in, there's no internet connection, or your account can't use the chosen model. When Codex isn't installed, it says how to install it.
- Throughline now keeps a log of problems in your library's `.throughline/host.log`, with what Codex reported when it failed. The log never grows past a few megabytes. `guided-learning doctor` shows where it is, along with your system and Python version, which helps when you report a problem.

## 0.52.0

- Only you can use Throughline on your computer. It now opens with a key that only your account can read. Other people's programs on a shared computer can no longer read your courses or start Codex through it. Open Throughline from its launcher or with `guided-learning open` as before. A browser opened another way shows how to get in.
- On Windows, Studio no longer gives Codex full access by itself when Codex's sandbox isn't set up. It asks first: set the sandbox up once (Windows may ask for permission), or choose Full access.
- On a Mac, a link in Studio to an app or installer shows it in Finder instead of starting it.
- On Windows, no other program can take over the port Throughline listens on.

## 0.51.0

- On the Overview, Studio now uses the width of a large screen and reaches the bottom of the window. Its conversation stays in one centred column that is easy to read.
- A document chosen on the Overview's Sources tab opens right there and fills the page, with the list of sources in a column beside it. Links to a source in Studio open there too. The Overview no longer shows the side panel: Source opens the Sources tab, and Questions and Notes take you back to Learn with that panel open.
- The reader's header takes one line: the document, the place in it, and whether it was checked. The note on a location not yet checked opens from its status, and Bookmark and Open original sit with the PDF's page and zoom controls.
- A document you open on the Overview now opens at its cited page when you show it in Learn's panel. A Markdown source no longer scrolls the page around it when it opens.

## 0.50.2

- A PDF in the reader stays on the line you were reading when you zoom it or change the panel's width. Before, it jumped to another place in the document, further the deeper you were in it.
- Zooming a long PDF no longer leaves pages blank: every page in view is drawn again at the new size.

## 0.50.1

- "Back to the passage" in a side question now lands on the passage you asked about and briefly marks it, including a passage from a section you were previewing, from a lesson's check question or from an exercise. Before, a passage from an earlier section took you to the current section instead, and one in a check question or an exercise brought back only roughly where you had been reading.
- An open question now always shows **All questions** under its answers, beside "Back to the passage", to go back to the list. Before, the only way back was the close button in the writing box, which is hidden while the box is empty.

## 0.50.0

- Share a course with someone, or keep a copy, from the course's Overview → **Share**: choose the route alone, the route with the lessons and exercises written so far (never your answers, progress or what the teacher remembers about you), or everything. The file always holds the course's source documents.
- **Import a course** on the library, or drop a `.throughline` file on it, shows what the file holds and asks how to take it: continue where it was left (your own course from another computer, or a backup), start fresh, or start fresh keeping the sender's notes and questions to read. A shared lesson is shown step by step as you study it, with no wait for the teacher, and every section starts unstudied.
- A shared course says what goal it was built for and offers to tell Studio yours. With Full access on, Studio warns that the course came from someone else.
- From the command line: `guided-learning export <course> --level route|lessons|everything` and `guided-learning import <file> --fresh` or `--keep-notes`.

## 0.49.3

- A course made in Studio on the library page now always finds the chat that made it in its own Studio. Before, if the page was reloaded or closed while Codex built the course, or the chat was opened again later, the chat stayed with the library and the course's Studio showed no chats.

## 0.49.2

- When Throughline closes, it now waits for its last check for changes Codex made, so it never quits with a course's database still open.

## 0.49.1

- Changes Codex makes while a lesson is streaming now always show in the open course. Since 0.48.2 one could be missed when Codex saved at the same moment as the app, and the app's own saves could reload the course for nothing.

## 0.49.0

- A figure in a lesson keeps showing the same figure after Codex reads its page again. Before, reading a page again could make an earlier lesson show a different figure from that page, when the new reading listed the figures in another order or added or left one out. Correcting a figure's crop still fixes it in every lesson that shows it.
- Reviews now count a question that tests several sections part by part: a missed part counts against its own section only, and answering the question counts as practice of every section it tests, not just the first.

## 0.48.3

- Attaching two files with the same name in Studio at the same moment no longer deletes one of them; the second is saved as `name (2)`.
- When setup moves courses from where earlier versions kept them, it now waits until Throughline has really let go of each course, and leaves a course it cannot take where it is instead of moving it while open.
- If Throughline stops just as a lesson, a side question or a "remember this" request finishes, what that turn asked course memory to keep is now recorded the next time the course opens, instead of being lost.

## 0.48.2

- Exercises, review sets, course memory and page readings that Codex saves in Studio, or in another Codex session, now show in the open course right away, instead of only after something else reloaded it.

## 0.48.1

- Code in a runnable Python cell can no longer use Throughline itself: it runs in a sealed-off part of the page, so a cell cannot read your course, turn on Studio's Full access or send Codex a message. Cells run as before, numpy and the other packages included.

## 0.48.0

- When a course file moves, or you add your own copy of a file that an imported course already has, Throughline now keeps the existing source, with its page readings and its place in the route, instead of adding a second one. Two copies you register on purpose still stay two sources.

## 0.47.0

- A whole course can be saved to one file and opened again as a new course, with its progress, course memory, notes and sources: `guided-learning export <course>` writes `<course>.throughline`, and `guided-learning import <file>` adds it to the library. Use it to back a course up or move it to another computer; Codex can do it from Studio when asked. The file holds only the course, not Codex's working files, so it is far smaller than the course folder.

## 0.46.0

- Before updating a course to a new storage format, Throughline now keeps a copy of it as it was in the course's `backups/` folder. If an update goes wrong, the copy and the earlier Throughline version bring the course back (see ADR 0007). A course that cannot be copied, on a full disk for example, is not updated.
- One damaged course no longer stops the library from listing the others; it is listed with what went wrong, and Throughline no longer keeps its file open, so on Windows it can be replaced while Throughline runs.
- When the library or a course cannot be loaded, the page says why and offers Try again, instead of waiting forever or staying blank.
- Unsent text (side questions, notes, exercise answers, Studio messages) now stays with its own course, and is kept after the browser is closed.

## 0.45.0

- Installing and updating now fetch the latest release (the `stable` branch) instead of whatever is on `main`, so learners only ever get a version that passed the tests on Linux, macOS and Windows. Each release is tagged, so `@v0.45.0` in place of `@stable` installs a particular version.
- The update check in Settings → About compares with the latest release.
- The license notices of the bundled interface code, including CodeMirror's, now ship inside the installed package.
- On Windows, `guided-learning setup --language zh-CN` no longer stops before the Chinese welcome guide when its output goes to Codex: the command now always writes UTF-8.

## Earlier versions

Versions before 0.45.0 were not tagged; their changes are in the [merged pull requests](https://github.com/keweijun/throughline/pulls?q=is%3Apr+is%3Amerged).
