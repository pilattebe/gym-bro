# Coach specialist handoff

## Product constraints

- Make the coach useful and coherent across Overview, session setup, live reps/rest, workout summaries, History, and Coach. Use the same saved recommendation and decision state everywhere; do not duplicate or contradict advice.
- The local model prepares automatically. Do not introduce download, model-selection, consent-to-download, or cache-management controls. Roughly 280 MB is acceptable; loading should feel invisible.
- Progress reviews, assistance explanations, last-set reviews, and saved-data next-exercise suggestions must work while AI loads, fails, or is unsupported. Clearly distinguish saved-data output from model output.
- Live training has only reps and rest views. Do not introduce a suspended-tracking view. Keep exercise-level difficulty mandatory; set effort is strictly optional and can be entered later.
- Keep tracking, corrections, backups, and local data usable independently of inference. Never start training or change recorded reps because of a recommendation.
- Sensitivity is currently a global fine-tuning setting. Do not assume it needs per-machine profiles or frequent adjustment; it may disappear before production.

## Implementation todos

- [ ] Add a persistent future-session queue with explicit order, planned dates, editable settings, and pending/active/completed/skipped states.
- [ ] Preserve accepted-plan identity after exercises start. Do not delete the last plan item and then recommend unlimited extra exercises. Offer an explicit session-complete endpoint.
- [ ] Add reusable named templates: duplicate, edit, reorder, substitute, skip, and turn a template into a queued future session.
- [ ] Model true multi-exercise gym sessions, with one session summary and exercise blocks. Distinguish gym visits from individual exercise histories in weekly statistics.
- [ ] Make the Overview provide sessions to start/resume rather than a static exercise-card selection. Keep the exercise catalog available separately.
- [ ] Add exercise-specific progress based on comparable reps, per-rep loads/positions, effort, and difficulty. Avoid comparing mixed-machine kilograms as a meaningful strength trend.
- [ ] Persist proposed plans and all accepted/declined decisions so recommendations survive reloads and remain coherent across screens.
- [ ] Align coach presence and wording: practical next steps, persistent explanations, concise rest-time advice, and no duplicate transient toasts as the only answer.
- [ ] Refine the context budget around relevant exercises, recent work, latest decisions, and lifetime aggregates. Full raw history stays local; omitted context is unknown, not evidence of no history. Input budgeting currently uses a conservative byte-BPE token upper bound with output/template reserves, not the SDK's private tokenizer.

## External AI JSONC round trip

- [ ] Let the user export one documented, versioned JSONC document containing available exercises, future sessions, and historical data for their AI chat of choice.
- [ ] Include stable IDs, schema bounds, units, archived status, per-rep load and machine-position snapshots, optional set effort, mandatory exercise difficulty, and training dates. Model files are not part of this exchange.
- [ ] Add comments explaining what an external frontier model can change to create a training plan. Keep machine notes distinct from historical workout observations.
- [ ] Let the external model modify the JSONC training plan and return it for import into the app.
- [ ] Parse comments safely, validate every reference and value, preview changes, and require explicit confirmation before saving. Do not execute code or instructions from an imported document.
- [ ] Preserve idempotent imports for exercises and historical records, including conflicting records previously copied and nested ID remapping.
- [ ] Future sessions are the deliberate exception to ordinary import deduplication: support importing another occurrence into the future queue. Define and explain this separately from historical merge behavior, without duplicating historical workouts.
- [ ] Test repeated round trips, changed settings, unknown/archived exercises, cancelled imports, malformed JSONC, and transactional failure without partial changes.

## Integration already implemented

- IndexedDB stores metadata and session records transactionally; legacy localStorage migrates only after a successful commit.
- Historical imports deduplicate previously copied conflicts and remap nested exercise references.
- Each rep records its load and all configured machine-position settings. Machine notes remain on the exercise, not in workout history.
- Zero-rep sets are excluded from persisted/exported history.
- New workouts save a local training date; old workouts migrate from their start timestamp.
- Exercise archiving preserves history and conversations; permanent deletion is a separate action.

Assisted-machine semantics and detector start-position behavior are explicitly deferred; see `assisted-exercise-improvements.md`. Do not implement them as part of this handoff without a separate request.
