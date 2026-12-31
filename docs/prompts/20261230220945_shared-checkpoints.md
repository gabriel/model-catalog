## Follow-up request

move the MLX and Safetensors models into the shared model catalog too so they can be updated without releasing a new version of Hancho

## Delegated prompt for GPT-6 Luna

Monitor the PR for branch hancho-checkpoints in gabriel/model-catalog from /tmp/hancho-shared-84 through completion. Fix failures there, commit and push necessary changes and monitor again. No local app launches or GUI tests. Report any changed commit immediately so I can update downstream pins. Do not merge.

## Follow-up for GPT-6 Luna

I am fixing a SQLite compatibility issue with nested JSON on macOS and pushing a new commit. Monitor again after push. Please avoid edits until then.

## Follow-up request

merge all 4 PRs in order and update the dependency pins as you go, making sure CI passes

## Delegated prompt for GPT-6 Luna

Monitor gabriel/model-catalog PR #24 after the merge request log update in /tmp/hancho-shared-84. Fix failures, push if necessary and monitor again. Report the green head or blockers. Do not merge.
