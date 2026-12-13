# Review starts by going over it

Review's box offered five ways, all of them questions: quick questions, explain it back, an oral quiz and telling confusable ideas apart (ADR 0025, ADR 0026). The plainest way to review, having the material explained again the way a teacher goes over a chapter before an exam, was missing. Learners preparing for exams (the main use) often want that before being tested. The four ways also read as a row of near-identical options: each was a kind of question the teacher could choose on its own.

Review's home also asked where to review twice. The **Covering** picker under the question chose chapters and sections, and the box under it said "What to drill, or leave it empty and the teacher picks", so a learner could choose a chapter in one place and name another in the other. Both are useful, for different things. Covering suits whole chapters, and words suit one particular point.

## Decision

**Two choices: go over it, or be tested.** Review's box offers **Go over it** and **Test me**, and Go over it is the default.

- **Go over it** starts a session with `way: "walkthrough"`. The fast teacher explains instead of asking. It goes through the sections in scope in route order, one section (or a few of its key points) per reply. For each result it says why it holds and when it applies, works one short example, and gives the common mistake, the learner's own when they made it. Then it says what comes next. It explains again what the sections taught and adds nothing new. Sent empty, the session's box reads **Go on**, and the turn says "Walk me through it." The teacher sets questions only when the learner asks to be tested. Its rule in the prompt (`prompts.DRILL_WAYS`) overrides the drill rules where they differ: replies are longer, and nothing is tested from memory.
- **Test me** is the plain drill session (no `way`). Explaining an idea back, telling confusable ideas apart and an oral quiz stop being choices. The drill rules now tell the teacher to mix the first two into its questions where the ideas call for them, and to quiz orally when the learner asks. The review state already gives it the difficulties and open mistakes that confusable pairs come from. Sessions begun with `explain`, `oral` or `confusable` keep their way, their prompt and their name, and the API still accepts those ways.

**One request in one box.** Covering moves inside Review's box, next to the two choices, since it is part of the request (what goes into a message sits inside the composer's frame). The words in the box name a particular point; sent empty, the session covers everything Covering covers. The button reads **Start**. Covering still scopes the key points, the mistakes book and their glimpses on the home, and their pages keep their own Covering button (ADR 0014).

**Fewer Studio links.** "My mistakes on one page" goes from the line under the box, because the mistakes book already is that page. A mock exam and a formula sheet stay. Codex can still write a mistakes sheet when asked (`sheet.save`).

Nothing stored changes shape: `way` already lives on a session, so no migration is needed.

## Not chosen

- **Covering alone, with no box on the home.** A particular point ("the sign convention in 2.3") cannot be chosen with Covering, and opening a session just to say it is a step too many.
- **The box alone, with the teacher working out the scope.** Choosing several chapters by typing them is slower and less certain than ticking them, and the key points and mistakes need a scope they can read.
- **Keeping the four question ways as chips, or behind a "More ways" menu.** They are kinds of question, which the teacher can mix better than a learner can choose ahead.
