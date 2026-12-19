# Concept graph

A course's concept graph lists the ideas it teaches and how they connect. The app never draws it: lessons link its concepts, and pointing at a linked word shows the idea's definition, where it is taught, what it builds on and what uses it. Use the same JSON entrypoint as [course operations](course-operations.md).

Save a chapter's concepts after you build or rebuild the chapter. When the learner asks for a graph for a course that has none, build it for every built chapter, in route order, so edges into earlier chapters find their concepts.

## Concepts

A concept is one idea a learner can point at in a sentence: a term, a quantity, a result, a rule, a method or a model, such as "Born rule", "normalization" or "expectation value". It is not a section, a page or a statement.

```json
{"id": "born-rule", "name": "Born rule", "section": "wavefunction", "level": "core",
 "summary": "The probability density of finding the particle at x is |ψ(x)|².", "aliases": ["probability interpretation"]}
```

- `id`: lowercase letters, digits and hyphens, kept across rebuilds, since lessons link to it.
- `name`: as a student would say it, in the teaching language, a few words.
- `section`: the learning section (its id in the route) that first teaches it.
- `level`: `core` for a chapter's few main ideas, `supporting` for the terms, quantities and steps they need.
- `summary`: one sentence saying what it is, readable before the learner has studied it. Formulas in LaTeX.
- `aliases`: other names the sources use for it.

Take concepts from what each section's pages teach, usually several per section.

## Edges

- `builds_on`: `from` needs `to` first. Page or route order alone is not a reason.
- `part_of`: `from` is a part or a kind of `to`; a step of a method is part of it.
- `contrasts`: two ideas learners mix up, when the sources compare them or the learner has confused them. No direction.

Edges may cross chapters.

## Operations

- `concept_graph.save {nodes, edges, chapter_id?, handoff_id?}`: with `chapter_id`, replaces that chapter's concepts and the edges leaving them; edges into a concept the save removed are dropped (`dropped_edges` counts them). A chapter's save sends only edges from its own concepts. Without `chapter_id`, replaces the whole graph. Pass the `handoff_id` the context names when the app handed the request off.
- `concept_graph.view`: the graph.
