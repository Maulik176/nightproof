**44 tests published across 4 test files · 2 h 46 min unattended · SonarQube passed after 1 rejection.**

Review [changes in #5](https://github.com/Maulik176/nightproof-vue/pull/5/files) · [Commits](https://github.com/Maulik176/nightproof-vue/pull/5/commits)

## The night
- Shift: 12:05 to 14:51.
- 2 restarts.
- Finished work: 2 h 26 min.
- Lost 15 min to failed attempts.
- 147 planted, 121 caught, 26 missed by the tests that ran.
- 188 gaps carried: 163 proven on an earlier night.
- **44 proven tonight**: 44 published (22 new gaps + 22 carried).
- **7 without proof**: 2 gaps given up, 5 inconclusive.

## What went wrong
- Tirion failed 1 time; fault unknown.
- Test suite failed 1 time; fault unknown.
- 16 test drafts rejected: did not catch the planted bug (15); failed type checking (1).
- Not run: e2e, e2e-browser (chromium), packages/reactivity/&#95;&#95;tests&#95;&#95;/computed.spec.ts.

## SonarQube · the replay

### 14:12 · packages/compiler-core/src/babelUtils.ts
- **SonarQube rejected** [4fae305b](https://github.com/Maulik176/nightproof-vue/commit/4fae305baff2eaf0ad6e09463c0207de4b830719). SonarQube requested parameterized tests.
- **Writer’s repair was accepted. SonarQube passed.** [d33556d6](https://github.com/Maulik176/nightproof-vue/commit/d33556d673a8219284313bb546b4ac639a38864a)

## What SonarQube taught the crew
- **Similar tests should be grouped in a single Parameterized test** (typescript:S5976) · packages/compiler-core/src/babelUtils.ts. Tirion fixed it in [d33556d6](https://github.com/Maulik176/nightproof-vue/commit/d33556d673a8219284313bb546b4ac639a38864a). No later test file rejected for the same rule.

## The test that lied

packages/compiler-core/src/babelUtils.ts:51

| Writer’s draft | Original code | Planted bug | Referee |
|---|---|---|---|
| 1 | Passed 3/3 | Missed | Rejected |
| 2 | Passed 3/3 | Missed | Rejected |
| 3 | Passed 3/3 | Caught | Accepted |

**The first two tests passed. That was the problem.**

## Best catches

**packages/compiler-core/src/babelUtils.ts:51** · Breaker’s description: Children of TypeScript wrapper nodes are still walked even when they should be skipped.

```diff
-         return this.skip()
+         return
```

**packages/runtime-core/src/rendererTemplateRef.ts:42** · Breaker’s description: When a vnode has multiple dynamic refs, changing them can leave old refs populated or clear the wrong ref.

```diff
- oldRawRef && (isArray(oldRawRef) ? oldRawRef[i] : oldRawRef)
+ oldRawRef && (isArray(oldRawRef) ? oldRawRef[0] : oldRawRef)
```

**packages/runtime-core/src/scheduler.ts:185** · Breaker’s description: Pre watchers that do not allow recursion keep their QUEUED flag after running, so they never fire again and watched state stops reacting.

```diff
-       if (cb.flags! & SchedulerJobFlags.ALLOW_RECURSE) {
-         cb.flags! &= ~SchedulerJobFlags.QUEUED
-       }
-       cb()
-       if (!(cb.flags! & SchedulerJobFlags.ALLOW_RECURSE)) {
-         cb.flags! &= ~SchedulerJobFlags.QUEUED
-       }
+       if (cb.flags! & SchedulerJobFlags.ALLOW_RECURSE) {
+         cb.flags! &= ~SchedulerJobFlags.QUEUED
+       }
+       cb()
```

<details>
<summary>Published tests by source file</summary>

| Source → regression tests | Proofs | Source lines |
|---|---:|---|
| [packages/compiler-core/src/babelUtils.ts](https://github.com/Maulik176/nightproof-vue/blob/d33556d673a8219284313bb546b4ac639a38864a/packages/compiler-core/src/babelUtils.nightproof.test.ts) | 4 | 51, 222, 333, 522 |
| [packages/compiler-core/src/babelUtils.ts](https://github.com/Maulik176/nightproof-vue/blob/96cfa430d3aee4586f15f5855482bb99ff8478f3/packages/compiler-core/src/babelUtils.nightproof.test.ts) | 3 | 65, 117, 486 |
| [packages/compiler-core/src/babelUtils.ts](https://github.com/Maulik176/nightproof-vue/blob/6ce682be46c2fe6323844bb6b16a5146ebc2c129/packages/compiler-core/src/babelUtils.nightproof.test.ts) | 13 | 140, 225, 230, 272, 298, 385, 401, 433, 453, 464, 489, 527, 532 |
| [packages/runtime-core/src/rendererTemplateRef.ts](https://github.com/Maulik176/nightproof-vue/blob/30e1cd1a6902cf6ce9e82c52db4546afdcdba3f0/packages/runtime-core/src/rendererTemplateRef.nightproof.test.ts) | 6 | 42, 51, 55, 155, 159, 161 |
| [packages/runtime-core/src/rendererTemplateRef.ts](https://github.com/Maulik176/nightproof-vue/blob/b39c31da8c50a85874a436e9c2f723641fdedbee/packages/runtime-core/src/rendererTemplateRef.nightproof.test.ts) | 3 | 151, 155, 196 |
| [packages/runtime-core/src/scheduler.ts](https://github.com/Maulik176/nightproof-vue/blob/7e3a8602d4ccc13358a18549fdd900601437940a/packages/runtime-core/src/scheduler.nightproof.test.ts) | 3 | 185, 333, 342 |
| [packages/runtime-core/src/scheduler.ts](https://github.com/Maulik176/nightproof-vue/blob/b9f8c6b4346dd0e3c4aa2fc1263c07b977ed437c/packages/runtime-core/src/scheduler.nightproof.test.ts) | 1 | 340 |
| [packages/runtime-core/src/scheduler.ts](https://github.com/Maulik176/nightproof-vue/blob/9aa2491a18ede5e463b8973fc557222d3f9bd6b5/packages/runtime-core/src/scheduler.nightproof.test.ts) | 2 | 341, 357 |
| [packages/runtime-core/src/componentPublicInstance.ts](https://github.com/Maulik176/nightproof-vue/blob/303a719bf6a1e5877115421d4099319cbb9e6304/packages/runtime-core/src/componentPublicInstance.nightproof.test.ts) | 5 | 361, 415, 522, 538, 666 |
| [packages/runtime-core/src/componentPublicInstance.ts](https://github.com/Maulik176/nightproof-vue/blob/3fa7770e0efc0f836a4b5bb1a3643493f4226912/packages/runtime-core/src/componentPublicInstance.nightproof.test.ts) | 4 | 581, 703, 723, 752 |

</details>
