# Lessons link the ideas they rely on

A lesson builds on ideas taught chapters earlier ("using the completeness relation…"), and a learner who has forgotten one has to search the route for it. Lessons already link the source pages they cite; they could link earlier ideas the same way.

Before this, a knowledge graph was tried as something to look at: a side panel of boxes in section bands, an Obsidian-style force-directed graph, a full-page drill-down from chapters to core ideas, a folding outline, and a design by another model. None worked: too many labels at once, with no order a learner could follow, and none answered what a learner asks in the middle of a lesson ("what was this again?"). Automatic linking, finding concept names in teaching text, was tried too: it linked too much, often the idea the passage was explaining.

## Decision

- **A course has a concept graph, never drawn.** Its nodes are concepts, ideas a learner can point at in a sentence, each owned by the section that first teaches it, core or supporting, with a one-sentence summary and other names. Edges are `builds_on`, `part_of` and `contrasts`. Codex saves it in Studio a chapter at a time (`concept_graph.save`), as part of building the route; packages carry it with the route (ADR 0020).
- **The teacher links concepts; the app does not find them.** A lesson's prompt lists the concepts of its chapter, what they connect to and every earlier core idea, with whether each is taught (its section comes earlier on the route, or a lesson step already taught it), and asks the teacher to link the ideas a step relies on without explaining them again, as `[words](concept:<id>)`, at most once per lesson, never the idea the step is defining. A course without a graph gets the prompt it had.
- **A link shows a card, as a citation shows its page.** Pointing at a linked word shows the concept's name, its chapter and section, its summary, whether it is taught (a lesson step taught it, or its section has a completed lesson), and what it builds on, what uses it and what it is confused with. A neighbour opens in the same card, with Back. A link to a concept the graph does not know reads as plain words.
- **Each lesson step says which concepts it taught.** Its `<lesson-step>` block lists their ids (`concepts`), read from the step's stored reply, so an idea from an earlier step counts as taught while the lesson is still going on. A concept of the lesson's own section that a later step links counts too, since a step links only what it relies on; this covers steps written before they listed their concepts.

## Consequences

- Lessons written before a course had a graph have no links; a new lesson has them.
- The graph's edges and core levels are kept for the card and for later uses (warm-ups, drills of confused ideas), though nothing draws them.
