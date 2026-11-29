# ADR-030: Instagram post context as its own workspace record

- **Status:** Accepted on 2026-10-16 by the maintainer (card IG-4, version 3)
- **Date:** 2026-10-15, amended 2026-10-18 (IG-8: a post confirmed through the comments list, schema version 6), 2026-10-26 (IG-LIKES A: the confirmed comment's like count, schema version 11) and 2026-11-29 (list and renamed-account confirmations, schema version 14)
- **Hard constraints touched:** 2 (the records and their files stay in the workspace; a backup carries the records, not the files), 4 (the journal records every signed-in Instagram read, [ADR-023](ADR-023-acting-in-own-account.md) PA-6), 6 (tests build their workspaces from generated data)
- **Supersedes in part, on acceptance:** [ADR-005](ADR-005-browser-storage.md), [ADR-006](ADR-006-workspace-event-log.md), [ADR-007](ADR-007-review-data-worker.md), [ADR-015](ADR-015-cli-storage-node-baseline.md). The section "Changes to other records" gives the new wording. It builds on the journal of [ADR-027](ADR-027-x-deletion-browser.md), accepted on 2026-10-25, and on schema version 4 of [ADR-029](ADR-029-signed-in-originals-pass.md), accepted on 2026-10-24. If either is built with other numbers, this record takes the next free number for the document, the IndexedDB database and the SQLite layout, and the build notes which.
- **Related:** [ADR-028](ADR-028-instagram-signed-in-session.md), which decides how a comment is found and confirmed and what is kept; [ADR-017](ADR-017-shared-workspace-service.md); [ADR-026](ADR-026-x-originals-fetch.md); spike [S5](../../spikes/S5.md)

**Amended 2026-10-23 by the maintainer's decision IG-OWNER A** (21:28:47Z, "Ja, continue accordingly nach deiner Empfehlung"). This implements his decision of 2026-10-16, IG-4 v3 item 5, to confirm owner-less comments by three checks and mark them owner-unchecked, with the reading checks in [ADR-028](ADR-028-instagram-signed-in-session.md)'s IG-OWNER A amendment. The record gains required `ownerCheck: 'matched-export' | 'not-in-export'`. An owner-less confirmation keeps `confirmedBy: 'post'`, the comment ID and exact permalink time, sets `ownerCheck: 'not-in-export'`, and stores the account actually read from the post in `post.owner`; a reader accepts it only for an item without an exported owner, with nonempty text and a comment time within 60 seconds of its export time. A `list` confirmation always requires `matched-export` and an exported owner equal to `post.owner`, as does an owner-bearing `post` confirmation. These rules supersede section 5's unconditional exported-owner requirement and extend section 1's record without erasing either historical description. The workspace document, SQLite layout and IndexedDB database move from version 7 to 8, writers write 8 and portable readers accept 1 to 8; existing records gain `matched-export` without changing their `post` or `list` kind, and a version-5 record also gains its formerly implicit `post` kind. SQLite acquires `BEGIN EXCLUSIVE`, copies the database file before its first migration write, rewrites the records and recreates both write-once triggers in the same transaction; a read-only open of version 7 projects the new field without modifying the file. IndexedDB rewrites records by cursor in its upgrade transaction and aborts on failure. Both backup readers migrate older evidence, retain version-8 owner-unchecked evidence and reject missing version-8 markers regardless of property order; backups still omit media files. The review keeps its two owner-matched sentences and adds an honest German and English sentence for owner-unchecked post evidence. The maintainer's real workspace migrates only through the parent's package step after a dated backup; the implementation and migration proofs use generated data only.

**Version amendment, 2026-10-24, ADR-DEL A point 3.** The maintainer's version-skew decision supersedes the current-writer and reader-ceiling sentences in the IG-OWNER A amendment above. Workspace documents, SQLite layouts, IndexedDB databases and portable writers now use version 9; portable readers accept versions 1 to 9. Version 8 still names the owner-check migration and its mandatory marker. From 8 to 9 no Instagram record changes and no warning classification is invented. SQLite copies before writing, creates the warning/acknowledgement tables under `BEGIN EXCLUSIVE` and retains the context write-once triggers; IndexedDB changes metadata in its atomic upgrade transaction. A version-8 installed package refuses the migrated workspace and its portable backup, as [ADR-027](ADR-027-x-deletion-browser.md)'s version boundary requires.

**Amended 2026-11-29 by the maintainer's decision of 2026-11-24 13:44 local.** His words on deletion: "Das ist Blödsinn. Sie sollten auch gelöscht werden, wenn der Beitrag halt nicht gefunden worden ist. Das heißt halt vermutlich, dass der Beitrag gelöscht worden ist, aber Kommentar gibt's noch im System." On reading: "Nein, das ist einfach nur etwas, was ich nicht bedacht habe. Das solltest du auch hinzufügen accordingly." [ADR-028](ADR-028-instagram-signed-in-session.md) sections 4 and 10 give the reading and deletion rules. For this record:

- `ownerCheck` gains `account-differs`: the post's account differs from the exported owner, as after a rename. It is allowed only with `confirmedBy: 'post'`, an exported owner, and a stored `post.owner` that differs from it.
- A `list` confirmation may carry `not-in-export` for an item without an exported owner. This supersedes the IG-OWNER A sentence above, "A `list` confirmation always requires `matched-export` and an exported owner equal to `post.owner`", which stays as the earlier rule.
- A journal attempt may carry `post: { kind, code }` only on an `unconfirmed` reading attempt with code `not-shown`, `several` or `text`, so the click list can link the post the run opened. It may carry `listEvidence` exactly on a `not-listed` attempt with the new code `not-visible`, holding `readbackMatched: true` and zero rows on the day before, the day and the day after (revised the same day before any release: `readbackMatched: true`, `widenedDays: 1` and the row counts `{ first, widened }` of the two reads, as [ADR-028](ADR-028-instagram-signed-in-session.md) section 4 rule 4 now says). A `delete-comment` attempt may carry `route: 'list'`.
- Workspace documents, SQLite layouts, IndexedDB databases and portable writers move from version 13 to 14; portable readers accept 1 to 14. The 13 to 14 step changes no record and invents no classification; SQLite copies its file before the first write. Validation and restore refuse the new forms in any document below version 14, and a version-13 package refuses a version-14 workspace or backup.

These changes are tested on generated data only, on a local branch, and nothing is installed. The maintainer's workspace needs a dated backup before a package with version 14 opens it.

**Implementation follow-up, 2026-10-26.** Since IG-DEL A (2026-10-25), [ADR-028 section 10](ADR-028-instagram-signed-in-session.md#10-what-later-deletion-gets-from-this-pass), the current workspace, SQLite, IndexedDB and portable-writer version is 10; portable readers accept versions 1 to 10. Version 8 remains the owner-check migration and version 9 the historical X warning boundary. The 9 to 10 step leaves context and owner-check evidence unchanged, retains its write-once protections and invents no warning classifications. It adds Instagram deletion/verification journal and outcome provenance and the separate Instagram warning gate; SQLite keeps copy-before-migration and IndexedDB its atomic upgrade. These paths have generated-data proof only.

**Amended 2026-10-26 by the maintainer's decision IG-LIKES A** (00:22:47Z, "Ja bitte, also IG likes"). A post-confirmed comment may keep the like count observed for that exact comment: a nonnegative integer, or null when no count could be read, with source `answer` or `dom` for a known value. A list-confirmed record never carries likes. The reader takes the value from the page answers already captured for the post only when the answer's comment object matches the confirmed comment ID, exact permalink time, author and normalized text; a conflicting or invalid answer leaves the count unknown. Without a matching answer it may read one visible integer label inside the exact matched comment block. Post likes, other comments and abbreviated values never qualify. An absent field means the record predates the observation, and `{ count: null, source: null }` means an observation that found no readable count. The store may add that object once to a post-confirmed record and may change nothing else in it; SQLite enforces this with a trigger, and memory and IndexedDB compare the whole record. Workspace documents, SQLite layouts, IndexedDB databases and portable writers move to version 11, portable readers accept 1 to 11, older data restores without invented counts, SQLite copies before migrating, and a version-10 package refuses the newer workspace or backup because likes now affect keep rules. `context instagram --refresh-likes` plans only post-confirmed records without an observation, binds that mode and the original records into its hash, checks the comments-page account before each stored post opens, requires the stored comment ID, time, owner and post code again, adds only the likes field and records separate `refresh-comment-likes` receipts. It runs under the existing `context-instagram` written-order scope and every reading guard, pace, shared Instagram day cap and pause; an order's optional `refreshLikes` field must equal the planned mode when present, or the command refuses before a browser opens. A refresh settles an unavailable post as `post-unavailable` and a post that no longer shows the comment as `comment-not-shown`, goes on within its pace, and leaves those records out of later refresh plans unless the person names them with `--include`; changed IDs, times, owners or post codes, platform notices, account checks and HTTP 429 still stop it. Nothing starts a refresh after an ordinary reading run. Core effective engagement uses exported likes first, else the matching confirmed comment's stored count, else unknown, for the numeric likes keep rule, the top-liked tenth, review payloads, filters, the archive recap and the likes order of [ADR-032](ADR-032-review-feed.md) SORT-1 A. The rule's "also when unknown" option applies to X only, so an Instagram comment without a known count is never held by a number rule. These paths have generated-data proof only; no real count, refresh or version-11 migration is claimed.

## Context

**Unattended phase clarification 2026-11-07, c-stall2:** a written order with `acceptCanary` never opens a Start, Continue or Matches wait; an automatic observation whose reply-answer check is undecided stops as `canary-auto-undecided` before writing it. An answer-checked zero-reply observation, whether sibling-isolated or sole-comment, counts toward the same five confirmations as a nonzero observation. Closed `Phase:` lines and numeric wait bounds expose the current run phase. A run-owned unattended watchdog also covers work outside the counted-step clock, including carried pace and batch waits, and stops a nonsettling wait as `run-wait-deadline` with partial evidence. It allows the scheduled wait plus one response window, at least 30 seconds, without shortening the existing 15-minute batch pause, pace, caps or explicit reopens. Generated journal state with 20 prior steps reproduces one sending attempt before a batch pause and no reading or person wait; this is a possible explanation of the account symptom, not proof of its cause. Manual runs retain their person-confirmation boundaries, and all answer/scope acceptance rules remain.

**Reading deadline clarification 2026-11-07, c-stall:** counted Instagram reading work now has a run-owned watchdog, separate from pace, batch, manual-confirmation and explicit reopen waits. A general list/candidate step budgets twelve existing response windows plus the bounded dropdown, scroll and expansion waits; list diagnostics also include their existing extra navigation, date-window and settle bounds. Reply refreshes use the existing post-opening response deadline. Expiry stops the run with `step-deadline`, closes only the owned reading page, prevents late guarded work from writing, settles the pending attempt as failed and writes its partial structure report before browser/network finalization. The report retains closed deadline budget, elapsed time and stage, and marks an interrupted sole observation explicitly. Sole-answer traversal checks that guard, and captured reply-answer traversal stops at its existing object cap. A generated sole page with a deliberately nonsettling locator reproduces the previous missing-report gap; normal sole, sibling-zero and reply refresh cases retain their acceptance rules. This proves the bounded failure path, not which await stalled the maintainer's real run. Forced process termination or an unresponsive host/filesystem can still prevent in-process finalization.

**Sole-gate diagnostics 2026-11-07, c-solediag:** a sole-comment attempt records exact-focal answer admission, child-proof source and class, the bounded observed comment-set size, declared post-count presence and whether every observed count equals one, page permalink/Reply/expansion/row counts, and focal-element permalink/time/row/control counts. The first failing gate is a closed token; unavailable DOM observations stay explicit and never replace an existing guard failure. No acceptance rule changes: a script focal object or explicit empty child list without a declared post comment count already qualifies when the sole-answer and DOM checks pass, while extra comments, declared-count disagreement and page/focal contamination still refuse. Generated raw-script absent-count cases prove that existing behavior. The actual cause of the reported account refusal remains unmeasured until these diagnostics are read.

**Sole-comment clarification 2026-11-07, c-solescope:** an explicit valid exact-focal zero-reply answer may also select the deepest clean focal element when the rendered post has no other comment permalink or reply/expand control and the captured current-post answer contains only that comment. Every declared post comment count must equal one; when no count is supplied, no other comment may be carried in the answer set. Parameter containers and explicitly foreign posts are excluded from this evidence, while truncated, malformed, conflicting, positive or extra-comment evidence refuses. The focal element still needs exactly its own permalink and dated time, with no other permalink, reply row or control. A successful fallback records `scopeKind: 'sole-comment'`; the sibling-boundary branch, caps, final answer check and write-once storage stay unchanged. Generated sole-post and refusal cases test this path, not real-account behavior.

**Zero-scope clarification 2026-11-07, c-zeroscope:** a valid admitted answer that exactly names the focal comment and explicitly proves zero child replies may use the deepest isolated focal element below the first surrounding top-level-comment boundary even when sibling comments have reply controls. That element must contain exactly the focal permalink and its sole dated time, no other comment permalink, no reply rows and no reply control; the surrounding boundary must show the focal child separately from other comment children and must not be truncated. A direct extra permalink, contaminated focal child, positive child count, absent or mismatched answer retains refusal. The observation is zero entries with answerChecked true through the existing final answer check; caps, write-once storage and every other scope path remain unchanged. Generated plain-item tests cover acceptance and retained refusals, not real-account success.

**Amended 2026-11-07, c-rowanswer, on the maintainer's explicit order:** when the legacy and adjacent DOM extractors cannot read a matched reply row, the valid admitted page answer supplies that reply's ID, author, text, exact time and likes only after the row's single same-post permalink identifies exactly one answer entry, its permalink time equals the answer time, one row profile-link username equals the normalized answer author and normalized answer text occurs in the row's normalized visible text; failures retain closed answer-id, answer-time, answer-author or answer-text steps. REPLIES-1 A is unchanged: the page's own answer is the source and the DOM proves presence, with count agreement, caps and write-once protection retained; the existing portable reply schema still omits the internally bound reply ID. Row diagnostics extend span-depth counts through 12 levels and retain the distinct normalized profile-href count without addresses. Deep-wrapper generated cases and their mismatches test this fallback, not real-account behavior.

**Reply-row clarification 2026-11-07, c-rowtext:** each matched reply row retains bounded closed child tags/roles, block/span/link/time counts and permalink depths, plus an author/text/permalink/time extraction result without contents. The reply-only reader keeps the legacy block first and may then use exactly one text-only profile link whose visible name equals its path and one immediately following text span under that same parent; ambiguous profile links, text spans, nested author/text containers and invalid permalink/time evidence refuse. Focal comment extraction stays unchanged, as do one-for-one page-answer agreement, caps and write-once storage. After expansion, controls distinguish hide-all-replies, hide-replies, view-more-replies and other without labels. A non-expansion or unknown control is inert rather than a stop only when the matched row count equals the valid page-answer total, and final row agreement still must pass; incomplete unknown controls refuse. A list-page diagnostic adds only observed page-kind classes, including handles-images-no-times, not a claim that another tab or a suggested-accounts page caused it. No list navigation or main-run behavior changes. These paths are tested on generated pages only.

**Reply-list clarification 2026-11-07, c-replyul:** after an expansion that started with no `ul` inside the verified focal scope, the reader may match div reply rows under the one newly appeared `ul`, passing through single structural wrappers to its nearest repeated children. Each added row needs exactly one non-focal same-post comment permalink and exactly one valid time inside that link; the existing author/text blocks, one-focal-permalink-outside-rows check, page-answer agreement, caps and write-once storage remain unchanged. The existing closed `hide-replies` control shape is allowed only after expansion and is never an expansion target or clicked; every other unknown control still refuses. Generated pages reproduce a 600 ms delayed div-row list and retain foreign-post, missing-time, text-mismatch, duplicate-ID, pre-existing-list and unknown-control refusals. Real account behavior is not established by those tests. The main list path and its no-row settlements do not change.

**Diagnostic clarification 2026-11-06, c-control:** after a reply expansion click the reader observes visible counts in the focal scope, its parent, the following siblings and elsewhere in main for at most five seconds in 100 ms steps, recording first growth or timeout and loading classes without labels. It may read only the immediately following `ul` or consecutive following `li` rows that were absent before expansion, each with one same-post comment permalink and one valid time inside it; the existing row structure and one-for-one page-answer agreement still decide storage. Other main-page observations never become reading targets. The one-step list diagnostic accepts `--diagnostic-control` with one ID in an explicitly named file, only with a listDiagnostic order and explicit limit 1. The item must belong to the selected account and already have a list-confirmed context; the plan binds that record, diagnostics use the same filtered and wider-window probes, and the run neither creates a confirmation attempt nor changes its context. A zero-row diagnostic list records empty/loading/container markers and a second read after at most one second of settling. A positive seven-day window followed by a zero-row 31-day window is marked as an observation gap. Normal list runs gain no retry or altered stop. These paths are tested on generated pages only.

**Diagnostic clarification 2026-11-06, c-postclick:** each attempted scoped reply expansion records whether the click returned, matched reply-row counts before and after, closed control shapes after it, scoped counts of list elements, role buttons, comment permalinks, dated times and own-handle links, whether a nested list appeared, and a closed stop-site token. Failed observations are explicit and do not authorize a reply. After expansion, an additional `div > div > ul > li` wrapper inside the verified focal scope qualifies only with one comment permalink on that same post and one valid time under that link; every written row still requires one-for-one page-answer agreement. Foreign-post links, absent times and answer mismatches refuse. No real expanded row shape has yet been established. The one-step list diagnostic additionally applies export-day windows of minus/plus 7 and 31 days through the existing six-dropdown chooser and readback, retaining bounded row, target-match and scroll observations per window. A wider match supports a date/filter offset; two valid misses are compatible with absence, not proof of deletion; a failed observation is inconclusive. Newest remains diagnostic-only with no new click target, and the main list reader and its stops are unchanged. These paths are tested on generated pages only.

**Implementation clarification 2026-11-05, c-repctl:** the scoped expansion controls may be exactly `View replies`, `View all N replies` or `View replies (N)`; numbered variants require their full integer to equal the agreeing focal page answer's total. Unknown, hide and mismatching controls retain `reply-controls-changed`. Reports project only closed label shape, digit/count agreement and tag/role fields, never the label itself; reply scope, row agreement, write-once protection and caps are unchanged.

**Amended 2026-11-05 by REPLY-SRC-1 A**, accepted at 18:03:25Z: parsed objects from inline `application/json` scripts in the same loaded main-frame post document may supply the page answer for replies only when one object matches the confirmed comment's exact ID, author, exact time and comparison-normalized text and carries an explicit child count or child list. Network answers keep priority; conflicting network and script evidence refuses with `reply-answer-conflict`. Parameter containers remain excluded, scripts are never evaluated, and scope verification, every written reply's agreement, write-once protection and caps are unchanged. This supersedes the earlier allowance to write without an agreeing page answer. The next real run starts with five watched observations.

**Amended 2026-10-29 by REPLIES-1 A**, accepted at 22:35:48Z, with the maintainer's bundled revision of 2026-10-30. A post-confirmed comment may carry an optional `replies` observation in its context record. It contains at most 50 shown replies in page order, each with account, NFC text trimmed at its ends with internal line breaks retained, exact permalink time or null, and a nonnegative like count with source `answer` or `dom`, or null for both. `moreCount` is a lower-bound count of replies not read, including one when a remaining expansion control proves more without giving an exact total; `capped` records only the declared 50-reply or ten-expansion bound, never a timeout. No field means unobserved; an empty observation means a verified read found no replies. List confirmations never carry replies. The reader verifies the focal comment's scope root and uses captured answers bound to its ID, author, time and comparison-normalized text. When an answer exists, each DOM row must agree with its child replies and stored values come from that answer; without an answer, the checked nested DOM scope may supply the observation. An incomplete answer without a declared bound, an expired window before a row was read, an unrecognised control change or an unverified scope leaves replies unobserved with a closed count-only reason. Main-mode parsing failures never discard the comment confirmation; refresh mode retains its stop. All platform, account, language, network and notice guards remain unchanged.

The response window bounds capture, with at most 50 replies and ten expansions. Main-mode recording requires the written order's optional `captureReplies` boolean to be `true`; absent or false does not expand for recording and leaves replies for a later refresh. The maintainer's clarification of 2026-10-30 supersedes the earlier blanket restriction on reply controls: the existing View replies expansion that finds the person's own comment beneath someone else's comment still runs in every mode, regardless of recording consent. A main run without an order, including desktop runs, records no replies. `captureReplies` is refused in refresh-likes mode. Only explicit `--refresh-replies` reopens already post-confirmed comments without an observation, directly by their retained post addresses without visiting the comments list. Its first run is a canary. Automatic acceptance requires five observations and every observation's answer cross-check; otherwise the person compares. The refresh rechecks stored post, owner, comment ID and time, settles missing posts/comments and continues, and writes `refresh-comment-replies` receipts. A refresh settled as `post-unavailable` or `comment-not-shown` is final for the ordered path: `--order` and `--include` are exclusive, so an ordered run cannot reconsider it. A written `context-instagram` order must explicitly contain `refreshReplies: true` for refresh; any optional refresh-mode boolean must match the chosen mode. The flags `--refresh-replies` and `--refresh-likes` are mutually exclusive. No run starts on its own.

Replies are a separate fill-once field: the store may add it only when absent on a post-confirmed context, including an empty or partial observation, and may change no other field. Filling likes cannot alter replies and filling replies cannot alter likes. Memory and IndexedDB compare the complete preserved record; SQLite's update trigger admits exactly one of the two supplements and forbids replacement or joint mutation. Workspace documents, SQLite layouts, IndexedDB and portable writers use version 12; portable readers accept 1 through 12. The 11 to 12 migration invents no replies and SQLite retains its copy-before-first-write migration. A version-11 package refuses the newer workspace or backup. Backups carry reply content locally like captions, never media files; CLI output and structure reports contain only reply counts. The Instagram review shows replies under the person's comment in both languages; observed-empty says that no replies were shown, unobserved shows nothing. This amendment supersedes only the current version ceiling and the earlier sole-supplement wording, not the historical decisions or confirmation evidence.

[ADR-028](ADR-028-instagram-signed-in-session.md), as revised on 2026-10-15, keeps for each exported Instagram comment that SocialPrune confirmed on its post the post's owner, caption, date and link, its first image, a small screenshot, and the evidence of the confirmation. The maintainer decided this on 2026-10-15 (card IG-3, point 2). This record decides where those records live and what the shared core has to change for them.

The originals model of ADR-026 and ADR-029 is shaped by X. `OriginalIdSchema` in `packages/core/src/model/original.ts` accepts only digits, while an Instagram post code in `/p/<code>/` holds letters, digits, `_` and `-`. That ID is the primary key of the SQLite table `originals`, the key path of the IndexedDB store `originals`, the parameter of `getOriginals` and `getConversation`, the folder in the review route `/originals/<digits>/`, and `BrowserAttempt.originalId` in the journal. An original is keyed by a post someone else wrote and is shared by every entry that references it. It carries X's answer fields: media variants, alt text, `chainAbove`, `raw` and `signedInRecord`.

An Instagram context is keyed differently. It belongs to one exported comment and carries evidence about that comment, the comment's own ID and time from its permalink, next to facts about the post. The export gives no post ID to key on.

The journal is shaped by X as well. `BrowserRunSchema.platform` in `packages/core/src/model/browser.ts` is the literal `x`, and `validateBrowserJournal` requires every attempt other than `read-post` to name an item whose ID starts with `x:`.

The architecture map says a new platform should need no change in `packages/core`, and that a needed change is a gap that needs its own decision record. Instagram is not new: its adapter imports comments without any change here. The gap is in the records of the acting features of [ADR-023](ADR-023-acting-in-own-account.md), which have lived in core per platform since ADR-026 and ADR-027. This is that record.

## Decision Drivers

- Leave X's originals, their IDs, routes and journal entries unchanged while the ADR-029 build works on them.
- Let a backup carry the Instagram records from the CLI to the browser and back, as it carries originals today.
- Let a reader reject, from the data alone, a record that breaks IG-3's rule.
- Keep one journal, and one daily count per platform and account.
- Make the smallest change to core that does all of this.

## Options

### Option A: Generalize originals to platform-aware IDs

`Original.id` becomes `x:<digits>` or `instagram:<code>`, the record gains a platform field and optional Instagram fields, and the Instagram evidence goes into the same record.

**Pros:**
- One record kind, one store, one route and one protocol request for both platforms.
- The review already loads originals, so the card needs no new request.

**Cons:**
- Every stored X original, every `originalId` in the journal and every media folder changes its key in a migration, while another lane builds on the current keys.
- The evidence is per comment, and one post can carry several of the person's comments, so a second record or a list inside the post is needed anyway.
- X's conversation chain, quoted posts and the fill writer would all have to ignore Instagram records.

**Effort:** not measured
**Risk:** High, because it migrates stored X data and the X journal.

### Option B: One Instagram context record per confirmed comment

A new record keyed by the exported comment's item ID, in its own array, store and table, holds the post's facts and the confirmation evidence together. The journal gains a platform value.

**Pros:**
- X's originals and their build are untouched.
- The reader can check IG-3's rule for each record against its own item.
- The card looks a record up by the item it already shows.

**Cons:**
- The post's facts repeat when the person commented on the same post more than once.
- One more record kind in backups, in both stores and in the protocol, and a version bump for every reader.

**Effort:** not measured
**Risk:** Medium, because the version bump touches every writer and must be coordinated with other lanes.

### Option C: A post record and a link record

`InstagramPost` keyed by post code, and `InstagramCommentLink` keyed by item ID, pointing at the post.

**Pros:**
- No repeated post facts.
- A later read of the same post updates one record.

**Cons:**
- Two arrays, two stores, two tables and two sets of reader checks, and a join in every display.
- The repetition it removes occurs only when the person commented on one post several times.

**Effort:** not measured
**Risk:** Medium.

### Option D: Keep the records in the CLI only

A SQLite table outside the workspace document, as ADR-029 keeps its written-order audit.

**Pros:**
- No change to the core records and no version bump.
- Nothing new for the browser to store.

**Cons:**
- A backup loses every confirmed context, which X's originals do not.
- The journal's platform literal and the review protocol live in core, so core changes anyway.

**Effort:** not measured
**Risk:** Medium, because a restore drops data without saying so.

## Decision

We chose **Option B: one Instagram context record per confirmed comment**, because it leaves X's data and its build untouched, keeps backups whole in both directions, and lets the reader check IG-3 on every record. The repetition costs a few fields for each extra comment on the same post, and the files are stored once per post.

### 1. The record

```ts
InstagramContext = {
  itemId: string,                    // the exported comment, 'instagram:<id>'
  accountKey: string,                // that item's account
  post: {
    kind: 'p' | 'reel',              // the path the post opened at
    code: string,                    // [A-Za-z0-9_-]{1,64}
    owner: string,                   // first account named in the post header, without '@'
    ownerCount: number,              // accounts named in the header, 1 or more
    createdAt: UtcTimestamp | null,  // the post's own time element
    caption: string | null,          // as the page showed it, at most 10,000 characters
    captionComplete: boolean         // false when the page offered a control to show more
  },
  confirmedBy: 'post' | 'list',      // ADR-028 section 4; 'list' since IG-8, 2026-10-18
  comment: {
    id: string | null,               // the digits of the permalink /c/<id>/; null for 'list'
    createdAt: UtcTimestamp | null,  // the permalink's time element; null for 'list'
    expandClicks: number             // expansion clicks it needed, 0 to 10
  },
  image: {
    file: 'image.jpg' | 'image.png' | 'image.webp' | null,
    host: string | null,             // the host it came from, never the address
    status: 'stored' | 'not-captured' | 'not-image' | 'too-large'
  },
  screenshot: {
    file: 'shot.jpg' | null,
    bytes: number | null,
    status: 'stored' | 'too-large' | 'failed'
  },
  confirmedAt: UtcTimestamp,
  runId: string,
  attemptId: string                  // the sending record of its confirm-comment attempt
}
```

- Only a confirmed comment gets a record. Every other result is a journal attempt, so a comment without a record is simply not confirmed.
- Links are built, not stored: the post is `https://www.instagram.com/<kind>/<code>/`, the comment `https://www.instagram.com/<kind>/<code>/c/<id>/`. A record confirmed through the list has no comment link. No address string from a page enters the workspace.
- Files sit under `<workspace>/context/instagram/<hex>/`, where `<hex>` is the post code's bytes in lowercase hexadecimal. Instagram's codes differ by letter case and Windows folder names do not, so the code itself cannot name the folder. Files are written once per post, and a second record for the same post names the same files.
- A record is written once. A later run leaves out every item that has one. Item IDs survive a re-import ([ADR-006](ADR-006-workspace-event-log.md)), so the records stay linked.
- What each field is read from, and the limits on the files, are in ADR-028, section 5.

### 2. The journal

- `BrowserRun.platform` becomes `'x' | 'instagram'`. `mode` gains `'context'`, allowed only with `instagram`; `delete`, `verify` and `fill` stay allowed only with `x`. `canaryAcceptedAt` is allowed on a run in mode `fill` or `context` that ended with `canary`.
- `BrowserAttempt.action` gains `'confirm-comment'`. Its `itemId` names an existing Instagram comment of the run's account, `originalId` is absent, and its run has platform `instagram` and mode `context`. Every other action that names an item still names an `x:` item.
- `BrowserAttempt.state` gains `confirmed`, `unconfirmed` and `not-listed`. A `confirm-comment` attempt is one `sending` record, appended and committed before the first navigation of that comment's first step, and exactly one settling record: `confirmed`, `unconfirmed`, `not-listed`, `unavailable` or `failed`. Reading changes nothing on Instagram, so it is never `ambiguous`; a run that starts and finds a `sending` record without a settling record first appends `failed` with the code `INTERRUPTED`, as ADR-029 does for reads.
- The `code` of an `unconfirmed` attempt names the check that failed: `text`, `time`, `owner`, `several` or `not-shown`. A `not-listed` attempt carries `no-row` or `window-full`. A `failed` attempt carries `INTERRUPTED` or the run's stop code.
- On an Instagram run, `pageOpens` counts the steps of ADR-028, section 3, each one load of the comments list with at most one post opened from it. The daily count of an Instagram run is the sum of `pageOpens` over runs with platform `instagram` and the same account whose start falls on the same calendar day in the workspace time zone. X's count stays as ADR-029 defines it. Account keys already begin with their platform (`x:` or `instagram:`), so the two counts never add up (IG-3, point 3), and the Instagram count also checks the platform.
- `BrowserRequest` gains an optional `operation`, the value of the `x-fb-friendly-name` request header, at most 256 characters of `[A-Za-z0-9_]`, or `null`. Instagram's page reads through `POST` requests to one path, so the operation name is what tells the person in the read-back what a request was. No other header and no body is stored.

**Amended 2026-10-25 by the maintainer's decision IG-18 A** (card IG-18 v1 A; 13:37:56Z). Only the `not-listed` reason-code list above changes: a `confirm-comment` attempt may carry `no-row`, `window-full` or `list-image-only`. The new code applies only to the narrow manual result defined by [ADR-028](ADR-028-instagram-signed-in-session.md)'s IG-18 A amendment; it cannot label a confirmed comment and creates no `InstagramContext` record or media. Existing settled-result planning exclusion and explicit `--include` behavior remain unchanged. The original code-list sentence stays visible; this amendment adds no journal state and changes no context-record shape, storage layout or schema version.

### 3. The narrow writer

`InstagramContextWriter` in `packages/core/src/workspace/` starts a run, closing an unfinished `context` run of the same account as ADR-029's fill writer does; appends `sending`; counts a step; settles an attempt; confirms, which writes the `confirmed` settling record and the context record in one transaction; ends a run; and records a canary acceptance. It has no method for decision or outcome events, and only the Instagram runner constructs it ([ADR-023](ADR-023-acting-in-own-account.md) PA-16).

### 4. Versions and migration

- The workspace document goes to `schemaVersion: 5`. Readers accept versions 1 to 5 and writers write 5. A reader built for version 4 refuses a version 5 file as unsupported, as the backup reader does today for any version above its own.
- One exported constant in core names the current version. Every writer that now writes the literal 4 reads it instead: `packages/core/src/workspace/backup.ts`, `packages/core/src/workspace/originals-fill-writer.ts`, `apps/cli/src/workspace/sqlite-store.ts`, `apps/cli/src/workspace/browser-journal.ts`, `apps/cli/src/originals/fetch.ts` and `apps/web/src/workspace/idb-store.ts`. The checks that name 4 accept 5: the metadata schema in `packages/core/src/model/index.ts`, the gates in `backup.ts`, `restore.ts` and `validation.ts`, and the version check in `sqlite-store.ts`. A gate that admits a later array, such as `originals` or the journal, only from a given version admits it in 5 as well; `instagramContext` is admitted only in 5.
- From 4 to 5 no record changes. The version in the metadata rises, the new store or table starts empty, and every journal run keeps `platform: 'x'`. Versions 1 to 3 migrate by way of 4, as today.
- IndexedDB database version 5 adds the store `instagramContext` with key path `itemId`. SQLite layout 5 adds the `STRICT` table `instagram_context` with `item_id` as primary key and the record as JSON checked with `json_valid`, in a migration that copies the database file first, as the earlier layout migrations do.
- A version 4 backup restores into a version 5 workspace in both the CLI and the browser, with no context records.
- **Version 6 (IG-8, 2026-10-18).** The document goes to `schemaVersion: 6`; readers accept 1 to 6, writers write 6, and a reader built for version 5 refuses a version 6 file as unsupported. From 5 to 6 every context record gains `confirmedBy: 'post'` and nothing else changes. IndexedDB database version 6 and SQLite layout 6 rewrite the stored records that way, SQLite after copying the database file first, as the earlier layout migrations do. A version 5 backup restores into a version 6 workspace in both the CLI and the browser, each of its records as `post`; versions 1 to 4 migrate by way of 5.

### 5. Backup and reader checks

- The document gains an optional `instagramContext` array after `browserAttempts`, and `counts.instagramContext`, both left out when empty. A backup carries the records, not the files, as with ADR-026's photos. `backup export` prints how many context files with how many bytes stay in `<workspace>/context/instagram/` and have to be copied with that folder; after a restore without it, the review says "Not in this copy" for each file.
- The reader checks:
  - unique `itemId`, each naming an existing item with platform `instagram`, kind `comment` and the record's `accountKey`;
  - that item has nonempty text and a post owner, and `post.owner` equals the item's owner, compared in lower case without a leading `@`;
    The unconditional owner requirement in this historical line is superseded for owner-less comments by the IG-OWNER A amendment above.
  - for `confirmedBy: 'post'`, `comment.id` and `comment.createdAt` are set and `comment.createdAt` lies within 60 seconds of the item's `createdAt`; for `'list'`, both are `null` (IG-8, 2026-10-18);
  - `post.code` matches `[A-Za-z0-9_-]{1,64}`, a set `comment.id` matches `[0-9]{1,40}`, `ownerCount` is at least 1, and no two records name the same `comment.id`;
  - each `file` is one of the names above and is set exactly when its status is `stored`, and `bytes` is set exactly when the screenshot is stored;
  - `runId` names a run with platform `instagram` and mode `context`, and `attemptId` names a `confirm-comment` attempt of that run for this item whose settling record is `confirmed`;
  - every `confirmed` settling record belongs to an item that has a record.

The text rule of IG-3 cannot be checked again from the record, because the record does not keep the page's text, and neither can IG-8's row check. The `confirmed` attempt stands for both, and ADR-028 says how the run decides them.

### 6. Protocol and stores

- The workspace protocol of [ADR-007](ADR-007-review-data-worker.md) gains `getInstagramContext { itemIds }`, with 1 to 200 unique Instagram item IDs, answered by `instagramContext { records }` with at most 200 records.
- The CLI review runtime answers from SQLite. The browser worker answers `{ records: [] }`, as it answers `getOriginals` today, until a later record decides how the Pages app shows them. Its IndexedDB store still keeps the records, so a backup that passes through the browser loses none.
- The review server takes its API list from the protocol schema, so the request is served without a change to that list. The media route for the files is in ADR-028, section 9.

### 7. How this fits the rule for new platforms

Importing Instagram still needs no core change. The acting features are not platform-neutral and this record does not pretend they are: X has `Original` and Instagram has `InstagramContext`, and each runner writes through its own narrow writer. The one shared part that becomes platform-aware is the journal, because pace, daily counts and interrupted runs are counted there. A third platform with a reading pass would get its own record, or a generalization decided then with two real cases to compare.

### 8. Changes to other records

| Record | New wording |
|---|---|
| ADR-005 | The IndexedDB database of a workspace is at version 5 and gains the store `instagramContext`, keyed by `itemId`. |
| ADR-006 | The document is at version 5 and gains the optional `instagramContext` array and count. Readers accept 1 to 5. |
| ADR-007 | The protocol table gains `getInstagramContext { itemIds ≤ 200 }`, answered by `instagramContext { records }`. The browser worker answers with an empty list. |
| ADR-015 | The workspace gains the `STRICT` table `instagram_context` in layout 5, and the folder `context/instagram/`. |
| ADR-027, accepted 2026-10-25 | A run carries `platform: 'x' \| 'instagram'`; mode `context`, action `confirm-comment` and the states `confirmed`, `unconfirmed` and `not-listed` belong to Instagram. A recorded request may name its `operation`. |
| ADR-005, ADR-006, ADR-015 | Since IG-8 (2026-10-18) at version 6: the database, the document and the layout of the rows above, with `confirmedBy` in each context record. |

**Decision made by:** maintainer
**Approved on:** 2026-10-16

## Consequences

### Positive
- X's originals, routes and journal entries stay exactly as ADR-029 builds them.
- A backup carries every confirmed context between the CLI and the browser in both directions.
- A restore rejects a context whose comment time or post owner breaks IG-3.

### Negative
- Every reader and writer moves to version 5, and a workspace written by this version cannot be opened by an older SocialPrune. IG-8 moves them to version 6 again, for one field.
- The post's facts repeat for each of the person's comments on the same post.
- The browser stores records it does not show yet.

### Risks
- **Another lane claims version 5 first.** Mitigation: this record takes the next free number, and the single version constant makes the change one line in each writer.
- **A post owner shown differently from the export's owner, for example in a collaboration post.** Mitigation: the record keeps the first header account and the count; such a comment stays unconfirmed, and the canary of ADR-028 counts collaboration headers so the maintainer can decide with numbers.
- **Files and records drift apart after a copy without the folder.** Mitigation: the review route checks that a record lists the file, and the review says "Not in this copy" when the file is missing.

## Evidence

- `packages/core/src/model/original.ts` at commit `77c60bc`: `OriginalIdSchema` is `^[0-9]{1,40}$`.
- `packages/core/src/model/browser.ts` at `77c60bc`: `platform: z.literal('x')`, and attempts other than `read-post` must name an `x:` item.
- The literal schema version 4 is written in the six files listed in section 4 and checked in the five places listed there, found by searching the tree at `77c60bc`. IndexedDB opens at version 4 in `apps/web/src/workspace/idb-store.ts`. The backup reader refuses a version above 4 with `BACKUP_SCHEMA_UNSUPPORTED`.
- `apps/cli/src/review/server.ts` at `77c60bc` builds its API list from `HttpReviewRequestSchema`.
- [Spike S5](../../spikes/S5.md): the post's code appears on the post page, and the comment's permalink holds its ID and exact time.
- The limits of section 1 (10,000 characters, up to 10 expansion clicks) are this record's and ADR-028's choices, not measurements.

## Superseded on 2026-10-18

IG-8 replaced these lines. They are kept here unchanged:

- Section 1: `id: string,                      // the digits of the permalink /c/<id>/`
- Section 1: `createdAt: UtcTimestamp,         // the permalink's time element`
- Section 5: `comment.createdAt` lies within 60 seconds of the item's `createdAt`;
- Section 5: `post.code` matches `[A-Za-z0-9_-]{1,64}`, `comment.id` matches `[0-9]{1,40}`, `ownerCount` is at least 1, and no two records name the same `comment.id`;
- Section 5: The text rule of IG-3 cannot be checked again from the record, because the record does not keep the page's text. The `confirmed` attempt stands for it, and ADR-028 says how the run decides it.
