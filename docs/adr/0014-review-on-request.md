# Review on request

> Review sets, the prepared set and the chapter quiz described below are replaced by drill sessions (ADR 0025); the review context, recall and apply questions, warm-ups (now short sessions) and the Review place and mistakes book sections still hold.

ADR 0008 brought earlier material back with a fixed schedule: each section that had a passed exercise came due after 1, 3, 7, 21 and 60 days, the review page listed due sections, and **Review** in the top bar counted them. In use it worked against itself:

- The page listed sections, not questions. After a few days away it showed a column of sections, which read as a backlog to clear rather than a few minutes of practice.
- The schedule could not be adjusted. Due counts, a daily cap and "Not now" made review feel mandatory, while the learner had no way to say *what* they wanted to review (before an exam, a topic that felt shaky).
- One question per section tested one idea of the section, yet moved the whole section's interval, and a single `partly_correct` part sent a long interval back to one day.
- Every review waited for a question to be written, then for a written answer to be assessed.
- The question was written from the section's title, core question and objective only, with none of what was taught, the course memory, or earlier reviews.
- A section whose exercises were skipped never became reviewable at all.

Spacing and retrieval practice remain the reasons to review (ADR 0008). What changes is who decides when: the learner asks, and the timing information becomes context for the teacher instead of a schedule. Learners judge poorly what they have forgotten, since material that feels familiar seems known, so the default request lets the teacher choose using that context, rather than leaving the learner to pick.

## Review sets

A **review set** is a group of questions written for one request. The review page lists sets, never sections: current sets first with their progress, then earlier sets, folded, with their results. A set stays current until the learner closes it (**Done**, or **Done for now** with questions unanswered) or, once every question is answered, for a day, so the feedback on its last answer can be read. Nothing is listed until the learner asks.

- **Review for me** asks with no request; the teacher chooses what to review from the review context.
- A **review request** is free text ("the variational method, not the derivations", "chapter 3 before my exam"), optionally with a scope of chapters or sections ticked from the route.
- A set may test only **studied sections** (a completed lesson or any learning evidence; as for the chapter quiz in ADR 0008). Reviewing unstudied material is teaching, not review: when a request reaches beyond studied sections the teacher limits the set and says what it left out, in a short note the page shows with the set.
- The teacher decides how many questions a set has and of which kinds; the host enforces only a sanity cap.

Each question names the sections it tests (`tests_concept_ids`), and so does each part of a multi-part question, so a question can and usually should connect ideas from different sections while a miss still points at the section behind it. A question is one of two kinds:

- **Recall**: a multiple-choice or short-answer question written together with its answer and an explanation for every option, like a check question (ADR 0009), so feedback is instant and needs no model turn. A recall answer is recorded as an interaction (`kind: "review_answer"`) and enters the review context, but it is not learning evidence: a guessed choice says too little.
- **Apply**: a written question answered from memory and assessed part by part (ADR 0011) through the exercise interface: Check my answer, Hint, Key steps, Full solution. Its assessment is evidence for the first section it tests, with `retest_of` set as before, so an unaided pass is `retest_passed`.

Review questions stay on the review page: they never count among a section's open exercises. A question can simply stay unanswered; a set is finished when every question is answered or the learner closes it.

## Review context

Every review request carries the review context, computed when read, as data for the teacher:

- for each studied section: when it was last practised (the latest lesson, assessment or review answer on it), recent misses on it (assessed parts `partly_correct` or `not_yet`, and wrong recall answers), and its exercises set aside with **Do later**;
- course memory: difficulties and taught terms (ADR 0010);
- earlier review questions with their outcomes, so a set does not repeat them;
- source excerpts and the lesson plan of the sections in scope, so questions follow what was taught.

The teacher is asked to prefer sections that are stale or were missed, and to ask again, in a new situation, about what was missed before. No interval or due date is stored.

## Review sets from Studio

A learner may ask Codex in Studio for a review ("20 minutes before tomorrow's test"). Without a way to write a set, Codex wrote a document of questions, registered it as a source and added a chapter for it, so every miss counted against that chapter instead of the sections the questions tested, and none reached later reviews. `review.write` lets Codex save a set of kind `request` with its questions in one step, under the rules above: only studied sections, every question naming the sections it tests, at most the sanity cap, recall questions with an explanation for every option. An invalid question rejects the whole set, since Codex can correct it, where a teacher's malformed recall question is dropped.

## Prepared set

So that **Review for me** opens at once, the host writes one set in the background when the course is open, the host is idle (nothing running, and nothing for preparation of the next section to do), some section is studied, the learner has asked for a review in this course before, and no prepared set is waiting. Learners who never review spend no teacher turns on it. It starts only when idle and runs beside any request made after it. It stays hidden until the learner asks for a review without a request, then becomes an ordinary set; one whose writing failed is closed and replaced then, so a failing teacher is never retried in a loop. A request with text or a scope always writes a new set.

## Warm-up

When the learner opens a section whose lesson has not started and a studied prerequisite of it (curriculum `prerequisites`) has not been practised for about a week, the section page offers **Warm up on what this builds on**: a small review set scoped to those prerequisites, preferring recall questions. It is offered once per section, dismissed with one click, and never gates the lesson.

## After a miss

A missed apply part or a wrong recall answer offers **Revisit**, a side question about that idea with the review question as its passage, answered route-aware like any side question. Misses are review context for later sets, and the assessment's memory note may record a difficulty as for any exercise (ADR 0010).

## Chapter quiz

The chapter quiz becomes a review set scoped to the chapter, whose id is the quiz's; its questions keep `origin: "chapter_quiz"` and name the set in `set_id`. **Take the chapter quiz** on the chapter page creates it, with the composition ADR 0008 defined (earlier exercises asked again, then new questions spanning the chapter's studied sections) and the rule that a new quiz waits until the questions of the last one are answered. It is listed on the chapter page and on the review page.

## The Review place

Added with the review rework (issue #219). Review is a place with several ways of reviewing over one **scope**, since learners prefer different ones and none of them is a preference to set:

- **Scope.** Everything studied (the default), or whole chapters and single sections chosen in a picker that opens from one **Covering** button over the page. It is remembered per course in the learner's browser. A section counts as studied for review when it has a lesson or practice of its own (`review.warm_ups` lists them as `sections`). Key points alone do not count: a shared course brings the sender's (ADR 0020), and the learner's own come with a studied lesson.
- **Key points.** For each chapter in scope, its sheet's paragraph is shown when two or more of its sections are in scope, followed by the points of each studied section (ADR 0024). A point's **Test me on this** starts a drill session on that point in its section.
- **Mistakes**: the mistakes book (below), narrowed to the scope. A mistake's **Try it again** starts a drill session on that idea, asked again in a new situation.
- **Drill**: drill sessions over the scope (ADR 0025), begun from Review's home.

**Review opens on its home**, a page of its own with nothing beside it, so it is never empty once something is studied and never a list to work through:

- **What to go over.** A question, *What shall we go over?*, and one box holding the whole request (ADR 0030): words for a particular point, the Covering button for the chapters and sections, and how, **Go over it** (the default) or **Test me** (**way to review**). Sent empty, the session covers everything Covering covers. What Studio would make instead (a mock exam, a formula sheet) is one line of links under the box, since it leaves Review (ADR 0026).
- **Read**: a way into the key points, the mistakes book and each sheet, side by side. Each shows a glimpse of what it opens, quieter than its name: two points from the section whose points are newest, the latest miss, or the sheet's scope and update date. A formula or table needs the width of the open sheet. They follow the scope.
- **Sessions**: the three latest drill sessions, with when each was last used and how many questions it has, and the rest on request.
- **The course's lines** behind the question, as its cover carries them (ADR 0027), fading out on every side, with the marker's stroke under *go over*. The home is the start of something, as New course is, and is decorated as that page is.

What the home opens takes the page at reading width, laid out as the Studio place is (ADR 0017), so moving between the course's places never moves it: the route rail steps aside, and a column beside a 46rem page lists what there is, as Codex lists its threads. At its top is **Review home**; under **Read**, Key points, Mistakes and each sheet (ADR 0026); under **Sessions**, each drill session, newest first. Each is named at the top of the page, with the Covering button beside the name where the scope applies; a drill session takes the whole page while it is open, its box kept at the window's foot. Review comes back to what was open when the learner returns to it in the same course; another course's Review opens on its home. When the column no longer fits beside the page, **Ways to review** expands the list above the page. Selecting an item folds the list so the learner can read the item immediately. The place has no title of its own: the course's places name it.

**The Covering picker** opens over the page, so choosing never moves what is under it. In a course with more than fourteen studied sections its chapters start folded, each with how many sections it has (or how many of them are chosen), a chapter opens to choose single sections, and a box finds a chapter or section by name. The button names at most two choices, in the course's order, and counts the rest.

Reading key points and mistakes needs no model turn. Questions come from drill sessions with a fast teacher (ADR 0025).

## Mistakes book

Added with the review rework (issue #219). The Review page keeps a **mistakes book**: what the learner missed, with what they answered and the feedback or explanation, newest first. It is worked out from the course's records each time it is read (`mistakes.list`), never stored, so it needs no migration and always agrees with the exercises:

- every exercise part assessed `partly_correct` or `not_yet`: a section's exercise, a chapter quiz question or a written review answer, with the answer and feedback of its latest miss;
- every wrong or unsure recall answer;
- an idea whose check questions were missed twice or more, the point at which course memory also records a difficulty (ADR 0010). A single missed check is a slip and stays out.

An entry the learner later gets right stays, marked **Got right** with the date: a later assessment of the same part, or a later right recall or check answer on the same idea. A retry counts. Those entries fold under **Since got right**. Nothing is counted, cleared or due. An exercise, quiz question or check links back to where it was asked.

## What goes

The schedule (`review.schedule` intervals, due sections, the daily cap), "Not now" (`review.postpone` and `review_postponements`), the count on **Review** in the top bar, and the `daily_reviews` preference with its Settings row. **Review** stays among the course's places as a plain entry (an icon on phone-width screens). **Do later** remains a deferral: set-aside exercises are listed on their section and chapter pages, enter the review context, and are asked again by chapter quizzes.

A migration (ADR 0007) turns existing review questions into review sets (one set per day they were started), turns each chapter quiz into a set scoped to its chapter keeping its `quiz_id`, and drops postponements and `daily_reviews`. Evidence is untouched.

## Not chosen

- **Keeping a schedule without the badge.** Due dates still imply a backlog; what the learner wanted was to decide when to review, with help deciding what.
- **Pure on-demand review without context.** It drifts toward what already feels familiar; the review context and **Review for me** counter that.
- **Storing key ideas per section and scheduling each.** Questions across sections, with sections named per part, attribute misses well enough without a new part of the course plan.
- **Self-ratings.** As in ADR 0008, the teacher's assessment of an actual answer is the evidence; a rating adds little.
