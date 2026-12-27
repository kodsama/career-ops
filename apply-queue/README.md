# Apply Queue

A live page of the roles worth applying for, with Auto Apply: the agent fills
the application form and leaves it in front of you to submit. The agent-side
procedure is `modes/apply-queue.md`; `/career-ops auto` (`modes/auto.md`) fills
the queue end to end.

| File | What it is |
|---|---|
| `page.html` | The page. Publish it as an artifact; it keeps rows in its database (`jobs`). |
| `form-read.mjs` | Lists a form's fields so the agent can draft answers. Fills nothing. |
| `fill.mjs` | Fills one form from a plan, leaves it open, records the outcome. Never clicks Submit. |
| `forms.mjs` | Pure helpers: form URLs and submit detection (`tests/apply-queue/`). |

```bash
node apply-queue/form-read.mjs jobs.json out/        # [["042", "https://..."]] -> out/042.json
node apply-queue/fill.mjs plan.json status.json      # status: filled -> submitted | rejected | closed | error
```

Your answers (`application_answers`), queue settings (`apply_queue`) and the
artifact slugs live in `config/profile.yml`, which git ignores.

## Keeping your own setup on a branch

Your CV, profile, answers and tracker are gitignored, so `main` never carries
them. To version them anyway, keep two branches on top of `main`:

```text
main ── feature/apply-queue ── personal/<you>
        (generic, shareable)   (your files, force-added; private remote only)
```

After `main` moves:

```bash
git fetch origin
git switch feature/apply-queue && git rebase origin/main
git rebase --onto feature/apply-queue 'feature/apply-queue@{1}' personal/<you>
git push --force-with-lease <public-fork> feature/apply-queue
git push --force-with-lease <private-repo> personal/<you>
```

`feature/apply-queue@{1}` is that branch before its rebase, so only your
personal commits move. New personal files need `git add -f`, because they stay ignored. Push
`personal/<you>` only to a private repository: it holds your contact details
and any self-identification answers. A fork of a public repository is public.
