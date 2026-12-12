# Instructions for agents working on this repo

Read [docs/SMART_TAKEOFF_PLAN_AR.md](docs/SMART_TAKEOFF_PLAN_AR.md) first and follow its 13 binding invariants
(«ثوابت العمل»), then continue the phase named at the end of its «سجل التنفيذ», updating that log when a gate passes.

- Accuracy is measured with `scripts/bench.ts` against the real truth set in `C:\Users\mhraa\takeoff-bench` (outside
  this public repo). A change that lowers accuracy or adds a confident-wrong item is rejected.
- Drawing viewing/editing development is frozen; only reader fixes that change quantities.
- Never put client drawings in this repo. Never edit the separate CAD app `dwg-fastview-ar`.
- Before shipping: lint, build, test:all, version bump, Arabic CHANGELOG line, push to main, wait for CI.
- Every finished step ships (invariant 13): report the test and bench results in Arabic, then push the version to GitHub
  and let Cloudflare Workers Builds deploy it; wait for all three CI checks and name the version and commit.
