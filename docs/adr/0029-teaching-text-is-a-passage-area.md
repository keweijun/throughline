# Teaching text is a passage area

Learners select text to ask about it, highlight it and note it (ADR 0005), and every Ask opens a side question. Each kind of text got this one at a time, when someone remembered: lessons, sources, side-question answers, exercises, check questions. Key points (ADR 0024) shipped without it, and learners found they could not mark up the page made for coming back to. Every new kind of text would have had the same gap, because nothing said which text should have it.

## Decision

Which text offers what follows from what the text is for, not from the component that shows it.

- **Ask, Highlight and Note**: text the teacher or the course materials wrote for the learner to learn from and come back to, kept in the course where the learner can return to it. Lessons (with earlier chapter recaps), side-question answers, exercises (the question and its feedback), sources, key points, drill replies, and sheets Studio wrote for Review.
- **Ask only**: teaching text the learner acts on rather than keeps, or that is rewritten without their asking, so a highlight would quietly disappear. Check questions and review recall questions, which are answered once, and the chapter sheet's paragraph, which the idle job rewrites whenever its points change.
- **Nothing**:
  - the learner's own writing: answers, notes, questions and memory entries;
  - the app's own text;
  - previews of text shown in full elsewhere: Review's card glimpses, the citation peek, the mistakes book's copies of exercises. The learner selects in the original, so each highlight has one home.
  - Studio chats. They are the learner's working conversation with Codex, not course text, and Ask would take a passage out of Studio into Learn's side questions.

### Passage areas

Text that offers Ask is a **passage area**. A component declares one by putting `use:passage` (`web/src/lib/passage.svelte.ts`) on the element around the text, with three things:

- the **section** a highlight or question there is filed under;
- the **anchor** a highlight there is kept under, one of `turn_id` (a lesson, side-question answer or drill reply), `task_id` (an exercise), `key_points` (the section's key points) or `sheet_id` (a sheet); or none, for text that can only be asked about;
- whether it can be highlighted, for anchored text that is ask-only, such as a check question.

The selection toolbar reads the area from the element, and the action paints the learner's highlights in it. Lessons and sources were areas before this, and keep their own painting (a lesson's margin marks, a PDF page's text layer), but follow the same rule.

A highlight in text that can change (key points, a sheet Codex rewrites) is found again by its passage in the text as it now reads. When a rewrite drops the passage, the highlight and its note stay in the Notes tab, unpainted, like a highlight whose lesson was replaced.

Text that covers several sections, such as a drill reply or a sheet, files its highlights under the first section it covers, in route order. That is the section the drill turn is built for, and a sheet's first.

### New text says which it is

Every block of rendered Markdown (`use:markdown`) states whether it is in a passage area: `passage` is a required option, so text added without a decision does not type-check. Text that says it is in one but is not raises an error when it is shown, which the browser tests catch. A new kind of teaching text therefore gets Ask, Highlight and Note by declaring an area, and leaving it out is a decision someone writes down.

## Not chosen

- **Every rendered block selectable.** The learner's own answers and notes, and previews of text shown elsewhere, would collect highlights that belong to the original or mean nothing.
- **Highlights on the chapter sheet's paragraph.** It is rewritten in the background when the points under it change, so highlights would disappear without the learner doing anything.
- **A section per drill reply or sheet chosen by the learner.** It would ask a question on every highlight for little gain; the Notes tab's chapter and course scopes show them either way.
- **A list of exemptions checked by a script.** Making the choice part of each block's options keeps it next to the text it is about, and the type checker already runs in CI.
