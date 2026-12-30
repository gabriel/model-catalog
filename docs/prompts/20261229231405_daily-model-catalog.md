# Daily model catalog updates

## User request

> Create a skill to update the model catalog and run it everyday to update the model catalog.

## Daily automation

> Use $update-model-catalog in /Users/local/projects/model-catalog to refresh the shared Fritz and Hancho catalog. Prefer the repository skill from the latest main when available. Start from origin/main in an isolated worktree, or continue the open codex/daily-model-catalog PR from its latest head. Validate and review the changes, commit and push them, and open or update one PR only if catalog data changed. Log requests and delegated prompts under docs/prompts. Have a sub-agent monitor checks and fix related failures after each push. Do not merge or publish. Report the changes, skipped items, checks and PR link, or say that the catalog is unchanged.

## Delegated PR monitoring

> Monitor all automatic checks on the open gabriel/model-catalog PR for codex/daily-model-catalog with GitHub CLI. Work in /Users/local/projects/model-catalog. Diagnose failures, fix change-related failures, commit and push necessary corrections, and monitor each updated head until green. Preserve unrelated work and existing coverage. Do not merge, deploy, publish, change runners or launch apps. Clean up any processes you start. Report the tested SHA, results and run URL. This delegation is already logged in docs/prompts.
