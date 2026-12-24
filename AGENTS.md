## Language

Write documentation, agent instructions, comments, commit messages, pull requests and issues in English. The UI and generated teaching content default to English; learners may request another teaching language. Preserve the original language of imported sources and existing learning records.

## Domain

Read `GLOSSARY.md` and the relevant ADRs in `docs/adr/` before changing behavior, and use the glossary's terms. If a change conflicts with an ADR, say so and update the ADR rather than silently diverging. Architecture and the HTTP API are in `docs/architecture.md`.

## Working on the code

- Throughline 1.0 lives in `app/` (TypeScript on Bun 1.4.5, Svelte 5 in `app/web/`). The Python app (`throughline/`, `web/`, `tests/`) remains beside it for now as the test reference while tests compare against it, and stops being what is released.
- Type check and unit tests (from `app/`): `bun install`, `bun run check` (`tsc` and `svelte-check`), `bun run build:web` (for host tests), and `bun test`. Prompt and operation comparison tests run the Python reference from `.venv/bin/python` (install with `pip install -e ".[pdf,dev]"`).
- Browser tests (from `app/`): `bun scripts/browser-tests.ts`. CI runs both, and a release waits for them.
- The Python app's own tests do not run in CI, except those of the release script and of the 0.x commands' redirect: `.venv/bin/python -m unittest tests.test_release tests.test_redirect tests.test_setup.Commands`.
- After changing dependencies, `bun scripts/check-licenses.ts` (from `app/`) says which license notices to update.
- UI changes live in `app/web/` and are compiled into the single-file executables at release time (`bun scripts/build.ts`, embedded via `--asset=dist/web`); `app/dist/` is gitignored and never committed.
- A PR that changes what learners see shows before/after screenshots in its description. Take both with one throwaway Playwright spec (same fixture, viewport and steps), first against `origin/main`'s build and then against the branch's, and don't commit the spec or its fixture. Make them look like a learner's real screen: a throwaway fixture with plausible course content and finished answers, never test placeholders, failed or streaming states, or first-visit tips; `deviceScaleFactor: 2`; and crop to the part that changed (a panel, not the whole window) unless the change is about where the page goes. Put the PNGs under `<branch-name>/` on the orphan `pr-screenshots` branch, never on the PR's branch, and embed them from `https://raw.githubusercontent.com/keweijun/throughline/pr-screenshots/<branch-name>/<file>.png`.
- The Codex skill lives in `throughline/skill/` (and launcher icons in `throughline/icons/`) and is embedded into the compiled executable by `app/local/assets.ts`; `throughline setup` installs it. Operation names and semantics in its references are a stable contract (`docs/stability.md`), as are course and package formats, the commands, and per-user files keeping keys they don't know.
- A change that reshapes stored course data needs a migration and a test that starts from the old format (ADR 0007); learners have real courses. Every format keeps a fixture course in `tests/fixtures/courses/` that later versions test against.
- Never commit course materials or learning records; they belong in the course library or ignored `work/`. The exception is the made-up course in `docs/screenshots/`, which the README screenshots are taken in.
- When a change makes the README's screenshots or its description of the app out of date, update them in the same PR; `docs/screenshots/README.md` says how to retake the screenshots.
- Release dry run: `python scripts/release.py publish --dry-run` builds all six executables and `SHA256SUMS`, verifies digests and `CHANGELOG.md` notes, and prints what a release would create without tagging or pushing.

## Versions

Learners install the latest release as a single executable from GitHub Releases (via root `install.sh` / `install.ps1` on `stable`), and are offered a self-update when `stable`'s `app/package.json` version is higher than theirs (Settings → About; ADR 0032, ADR 0021). The single source of truth for the version is `app/package.json`; `pyproject.toml` carries the exact same version (checked by tests and `scripts/release.py check`) only so installed 0.x Python apps detect updates.

A release is a version bump merged to `main`: once CI passes, the `release` job runs `python scripts/release.py publish`, which builds the six executables and `SHA256SUMS`, publishes GitHub release `v<version>` with all seven files attached, and only then fast-forwards `stable`. A change merged without a bump never reaches learners. Every PR into `main` that changes what a learner installs (`app/core/`, `app/local/`, `app/web/`, `app/package.json`, `app/bun.lock`, `app/scripts/build.ts`, `throughline/skill/`, `throughline/icons/`, `install.sh`, `install.ps1`, and license files) bumps the version in `app/package.json` and `pyproject.toml` in the same PR and adds a `## <version>` entry to `CHANGELOG.md`, written for learners; CI fails the PR otherwise (`scripts/release.py check`):

- **Patch** (1.0.0 → 1.0.1): bug fixes and small interface polish.
- **Minor** (1.0.1 → 1.1.0): a new feature or a visible change in behavior, a migration of stored course data, or a change to the skill or its references.
- No bump for changes outside what ships: tests, CI, the READMEs, ADRs and `docs/`.
- **Major** (1.x → 2.0): breaking anything `docs/stability.md` promises. Before 1.0, nothing is a major change.

Bump relative to `main` at merge time, not to where the branch started: if `main` has moved past your bump, bump again on top of it and rename your changelog entry, folding it into any entry already there for that version. State the new version in the PR description.

## Issues

Track tasks in this repository's GitHub Issues with `gh`. Triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. Close an issue only after recording the result and how it was verified.
