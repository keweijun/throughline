// What setup installs that is not code: the Codex skill and the launcher icons. They are read from the Python app's
// folders (throughline/skill, throughline/icons), the one copy until cut-over, and embedded in the compiled binary by
// these imports, so the installed program needs no files beside it.

import skillMd from '../../throughline/skill/SKILL.md' with { type: 'text' };
import openaiYaml from '../../throughline/skill/agents/openai.yaml' with { type: 'text' };
import courseOperations from '../../throughline/skill/references/course-operations.md' with { type: 'text' };
import practice from '../../throughline/skill/references/practice.md' with { type: 'text' };
import curriculum from '../../throughline/skill/references/curriculum.md' with { type: 'text' };
import learningApp from '../../throughline/skill/references/learning-app.md' with { type: 'text' };
import conceptGraph from '../../throughline/skill/references/concept-graph.md' with { type: 'text' };
import icns from '../../throughline/icons/throughline.icns' with { type: 'file' };
import png from '../../throughline/icons/throughline.png' with { type: 'file' };
import ico from '../../throughline/icons/throughline.ico' with { type: 'file' };

/** The skill's files by path inside the skill folder. A file added to throughline/skill needs a line here too:
 * tests/setup.test.ts checks the two lists agree. */
export const SKILL_FILES: Record<string, string> = {
  'SKILL.md': skillMd,
  'agents/openai.yaml': openaiYaml,
  'references/course-operations.md': courseOperations,
  'references/practice.md': practice,
  'references/curriculum.md': curriculum,
  'references/learning-app.md': learningApp,
  'references/concept-graph.md': conceptGraph,
};

/** Paths to the icons: in a checkout, the files; in a compiled binary, Bun's embedded copies (read with Bun.file). */
export const ICONS = { icns, png, ico } as Record<'icns' | 'png' | 'ico', string>;
