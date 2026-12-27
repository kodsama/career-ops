# Mode: auto — Discover, scan, evaluate, and fill the Apply Queue in one run

One command for the whole search loop. It chains modes that already exist; each step follows its own mode file, so this file only sets the order, the hand-offs and what the run reports. Read each step's mode file when the step starts, not all up front.

```text
0. SYNC      Apply Queue clicks → tracker            (modes/apply-queue.md)
1. DISCOVER  new companies → boards in portals.yml   (modes/discover.md)
2. SCAN      boards + searches → new postings        (modes/scan.md)
3. EVALUATE  pre-score + triage gates, then reports  (modes/pipeline.md)
4. QUEUE     graded roles → Apply Queue rows         (modes/apply-queue.md)
5. REPORT    one summary
```

Auto never applies, submits or sends anything. Auto Apply stays a separate click on the Apply Queue page.

## Settings (`config/profile.yml`)

```yaml
auto:
  add_boards: ask        # ask | auto | off: may step 1 write new boards to portals.yml?
  discover_since_days: 14
  max_evaluations: 15    # cap on full evaluations per run; the rest wait in data/pipeline.md
```

Absent settings use these defaults. `add_boards: auto` is the candidate's standing approval for `discover-ats.mjs --write`; without it, step 1 shows the preview and asks once.

## Steps

**0. Sync.** If `apply_queue` is configured, read the queue and sync every applied, discarded or `syncPending` row to the tracker first, so the dedup in later steps sees today's decisions. No queue configured: skip steps 0 and 4 and say so in the report.

**1. Discover.** Find employers the scanners have seen but nobody tracks, and resolve them to boards:

```bash
node discover-new-companies.mjs --since <discover_since_days> --out <scratch>/new.yml
node discover-ats.mjs --in <scratch>/new.yml --summary
```

`add_boards: auto` → rerun with `--write`. `ask` → show the summary table and wait for a yes before `--write`. `off` or an unattended run without `auto` → keep the candidate list for the report, write nothing. Then `node audit-portals.mjs` on the new boards (AGENTS.md → Pipeline Integrity 5) and drop any that belong to another entity.

**2. Scan.** Run `modes/scan.md` in full, including the career-ops Map only when consent is recorded (`AGENTS.md` → career-ops Map). The scan already deduplicates, checks liveness and applies the title and location filters. Keep its `found` / `remaining` counts.

**3. Evaluate.** Run `modes/pipeline.md` on the new postings. Its heuristic pre-score and triage gate run first and drop weak matches without a full evaluation; evaluate the survivors best score first, up to `max_evaluations`. Every report archives its JD (`AGENTS.md` → JD archival). Reserve report numbers before any parallel fan-out (`modes/_headless.md`). Then `node merge-tracker.mjs` and `node verify-pipeline.mjs`.

**4. Queue.** For every new report graded at or above `apply_queue.min_score`, add an Apply Queue row as `modes/apply-queue.md` → Rows sets out: tier from `apply_queue.tiers`, rationale, brief, liveness, and `jdText` from the report. Never re-add a role already presented, applied for or discarded. Remove or mark rows whose posting the scan found closed.

**5. Report.** One short summary:

- boards added (or proposed, waiting for a yes);
- postings found, filtered at each gate, evaluated;
- new queue rows, best grade first: grade, role, company, tier, one-line why;
- anything waiting on the candidate (board approval, a LinkedIn JD to paste, an agency question);
- the Apply Queue link.

## Running it on a schedule

Interactive session: `/loop 24h /career-ops auto`, or the CLI's cron tool, while the session stays open. A cloud scheduler cannot run it: the CV, profile and tracker live on the candidate's machine. In an unattended run (`modes/_shared.md` → Unattended runs) nothing asks: step 1 writes boards only with `add_boards: auto`, and every question becomes a line in the report.
