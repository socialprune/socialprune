# Should SocialPrune carry a design skill?

**Decision, 2026-12-15:** the maintainer chose a visual comparison without installation (C-2456 A), then chose the [draft layout](#the-same-preview-before-and-after) for the web app (D2 A). At 320 px the draft shows the full notice and the control for expanding the sample without scrolling. No design skill was installed, activated or copied into SocialPrune.

Suggested candidate entry for Workflow Lab BL-0042.4, under `WPC-2026-09-27-PuppyPrep-impeccable-design-skill`: **`socialprune` (React, Phase 2b), [BL-003](../BACKLOG.md#bl-003-decide-on-a-design-skill-for-the-web-app). Compared the Fokus marking preview on generated data using written design guidance only. No local skill adoption. Screens in `docs/research/design-skill.md`.** The owner register itself has not changed.

## The job a skill has to improve

Can someone read a reply in context, keep an exception and see precisely what the final click will mark? A suggestion, a rule holding an entry back, a person's decision and an actual deletion must remain distinct. The browser, local review and desktop share that task. The [Fokus amendment](../architecture/adrs/ADR-032-review-feed.md#amended-2026-10-24-by-the-maintainers-decision-design-h-c) supersedes the earlier side summary. Use the [product brief](../design/PRODUCT.md) and [current tokens](../../apps/web/src/styles/tokens.css), not the older 680 px example in the design specification. The reading column now tops out at 760 px, with 18 px post text and 44 px controls.

| Candidate | What it adds here | What it misses or costs |
| --- | --- | --- |
| Existing Fokus brief, galleries and browser checks | Already exercises [one reading column, focus and undo](../../apps/web/e2e/focus-design.spec.ts), [the count at 320 px](../../apps/web/e2e/focus-preview.spec.ts) and [Instagram context](../../apps/web/e2e/focus-instagram.spec.ts). No new dependency. | A passing geometry check cannot say whether someone notices that an entry was held back. A person still needs to compare the screens and count the steps. |
| [Impeccable](https://github.com/pbakaus/impeccable) 4.4.0, Workflow Lab copy, Apache-2.0 | Its Operate mode fits review and settings. The audit and adaptation guidance covers keyboard traps, contrast, long translations and theme changes. Best candidate for finding competing actions or a buried explanation. | The full procedure adds 56 files including a signed engine. Its launcher can download a binary, image generation has a paid path, and full critique expects separate reviewers and stored snapshots. Reading the guidance alone is a smaller proposal, not the tested procedure. |
| [No Slop UI](https://github.com/LeoStehlik/no-slop-ui), MIT per the 2026-12-13 catalog snapshot | A narrower check: can the person find the exception and the count with the same filters and entries on phone and desktop? Compare the smallest change against the same data. | No local Kilo trial or evidence it checks keyboard recovery, offline behavior or the difference between marking and deleting. No reason to add another package for that question. |
| [LLM UI Smells](https://gist.github.com/birep/bb865b2799d3f86d55fde62d7911afbb), article, 2026-12-07 | Useful for spotting repeated frames and labels describing internal state instead of the person's next action. | Removing every badge would lose decision evidence. No license identified in the catalog, so treat it as reading only. |

## Evidence and limits

The Workflow Lab's `docs/SHELL_MEASUREMENTS.md`, section “Impeccable design skill, with and without” (2026-10-06), resolves the open benchmark question. Without an extra instruction the skill loaded in 8 of 8 UI runs per model and none of eight negative controls. The maintainer preferred the skill 12 to 3 with Opus 5.5 and 4 to 7 with GPT-6 Astra, with five Astra ties. The report's Opus tie count conflicts with its total of 31 pairs, so these are the decisive votes, not a pooled win rate. Median Opus input rose from 2.8 to 5.0 million tokens. The tasks used an Astro site and a React dashboard without a product brief. They did not measure this feed, interactive use or a text-only review. [LL-2026-10-003](../LESSONS_ARCHIVE.md) records the maintainer's earlier request to use Impeccable for design work. That request does not settle whether to vendor an executable.

Sources inspected locally on 2026-12-15: SocialPrune `415a71e`, the Lab's candidate record, measurements and `impeccable` 4.4.0 `SKILL.md`, `reference/audit.md` and `reference/critique.md`. The two lighter alternatives come from catalog entries `F-02570000-0000-4000-8000-000000000146` (116 GitHub stars on December 13, push date, not a release) and `F-02570000-0000-4000-8000-000000000117` (568 gist stars on December 7). No live upstream, license or signature recheck. Popularity does not measure fit.

## The same preview before and after

From the Suggested tab, keep the first of three suggestions, then open the preview. Two clicks in both versions. The same two posts remain in the preview. The rule holds one other post back, two have been kept and two are unclear. The test stops short of confirming. Opening the sample takes one more click.

The draft applies Impeccable's written Operate guidance on familiar controls, type and restrained color. It keeps the title, system font, buttons and explicit confirmation. The No Slop UI review question from the December 13 catalog entry was whether you can tell what the click does without scrolling or changing the selection. The draft moves the sample up beside the criteria, lines up the three excluded counts under “Nicht dabei” and keeps the explanation of what happens on X beside the action. Both suggestions informed one draft, so the comparison cannot separate their effects.

| Before (`d6e83e1`) | Approved draft (`3521e33`) |
| --- | --- |
| [![Desktop, 1280 × 800, current preview](design-skill/current-1280.png)](design-skill/current-1280.png) | [![Desktop, 1280 × 800, draft preview](design-skill/draft-1280.png)](design-skill/draft-1280.png) |
| [![Phone, 390 × 844, current preview](design-skill/current-390.png)](design-skill/current-390.png) | [![Phone, 390 × 844, draft preview](design-skill/draft-390.png)](design-skill/draft-390.png) |
| [![Narrow phone, 320 × 844, current preview cuts off the notice](design-skill/current-320.png)](design-skill/current-320.png) | [![Narrow phone, 320 × 844, draft shows the whole notice and sample control](design-skill/draft-320.png)](design-skill/draft-320.png) |

At 1280 px the original dialog left 185 px between the bottom of the notice and the top of the red button. The draft leaves 16 px. At 390 px the gap drops from 81 to 12 px. Both versions already show everything needed at these widths. The difference is clearest in the last pair. In German at 320 px, the original notice cut off after “Auf X wird dabei noch” and the sample control fell below the scroll area. The draft needs 8 px more height there, but both fit. The sample itself still starts closed.

### How to check it

The six PNGs preserve the original comparison. At `3521e33` the capture test opened the existing preview, changed only the presentation in that same browser tab and took the second picture before any scroll. The test-only restyling and its separate config retired when the maintainer chose the draft.

Run `pnpm --filter @socialprune/web exec playwright test e2e/focus-preview.spec.ts --project chromium` to check the [implemented preview](../../apps/web/src/review/feed/MarkPreview.tsx). The [browser test](../../apps/web/e2e/focus-preview.spec.ts) restores the same [generated workspace](../../apps/web/e2e/feed-fixture.ts) and writes fresh captures to Playwright's test results, not over the comparison. The platform notice now sits outside the scrolling content. The counts come from the preview plan, not from counting the displayed sample. A replacement preview closes the old sample and shows the new terms from the top.

On 2026-12-15, all four headless Chromium cases passed on Windows against the app at `d6e83e1`. The three pictured cases use German, light at 1280 and 390 px and dark at 320 px. At 320 px in English with forced colors, only the sample control started out of view in the original. The draft showed both. With reduced motion, the draft kept the heading, notice and mark button visible after opening the sample and scrolling. Escape returned focus to the trigger. Neither layout overflowed horizontally, both buttons were at least 44 px tall and the network check saw no request outside the local origin. All six images were inspected as well as the measurements ([LL-2026-10-007](../LESSONS_ARCHIVE.md)).

The original comparison covered one X preview with one rule. It did not measure speed, screen reader behavior, other browsers, the Instagram card, multiple rules or an actual skill run. The implemented labels distinguish one enabled rule from several. The decision concerns this layout only.

On 2026-12-15 the implemented preview passed all ten `focus-preview` cases in Chromium. The German screenshots at 320, 390 and 1280 px match the approved arrangement. Keeping the first suggestion and opening the preview still took two clicks. With zero or two rules at 320 × 568, the notice and action stayed visible and scrolling reached the last count. The connected feed tests also checked the Instagram notice and a changed plan after another tab kept an entry. They used generated data only.

**Decision D2, 2026-12-15:** “Dennis, sollen wir „Nicht dabei“ und den Hinweis direkt über den Knöpfen übernehmen, damit du auch auf einem schmalen Handy ohne Scrollen siehst, wie viele Einträge ausgenommen sind und dass auf X noch nichts gelöscht wird?” The maintainer chose A, “Entwurf übernehmen”.
