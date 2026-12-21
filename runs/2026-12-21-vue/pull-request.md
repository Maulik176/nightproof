**160 tests published across 30 test files · 8 h 14 min unattended · SonarQube passed after 2 rejections.**

Review [changes in #4](https://github.com/Maulik176/nightproof-vue/pull/4/files) · [Commits](https://github.com/Maulik176/nightproof-vue/pull/4/commits)

## The night
- Shift: 00:16 to 08:31.
- Finished work: 7 h 32 min.
- Lost 41 min to failed attempts.
- 566 planted, 378 caught, 188 missed by the tests that ran.
- 15 gaps carried: 3 proven on an earlier night.
- **177 proven tonight**: 160 published (148 new gaps + 12 carried), 17 withdrawn.
- **23 without proof**: 14 gaps given up, 1 inconclusive, 8 not reached.

## What went wrong
- Tirion failed 58 times; 56 due to sandbox compiler failure from 07:37.
- 23 test drafts rejected: did not catch the planted bug (13); failed type checking (9); invalid test structure (1).
- 147 ranked files not reached before closing time.
- Not run: e2e, e2e-browser (chromium), packages/reactivity/&#95;&#95;tests&#95;&#95;/computed.spec.ts.

**The PR passed at 08:24. The Writer’s sandbox failed again at 08:26.**

## SonarQube · the replay

### 04:18 · packages/compiler-core/src/babelUtils.ts
- **SonarQube rejected** [5d6cbc1c](https://github.com/Maulik176/nightproof-vue/commit/5d6cbc1c8269142bfb32d89d195766c06e8d0580). SonarQube requested parameterized tests.
- Referee rejected Writer’s repair: a single directly named test was required.
- **Nightproof withdrew 12 proven tests in [8c53ea0e](https://github.com/Maulik176/nightproof-vue/commit/8c53ea0e57388f5f72969954701b72e66bac2693). Re-scan passed.**

### 05:49 · packages/runtime-core/src/rendererTemplateRef.ts
- **SonarQube rejected** [f3e0996b](https://github.com/Maulik176/nightproof-vue/commit/f3e0996ba287db5923216adc320e659da23e20c8). SonarQube flagged generic assertions.
- Referee rejected Writer’s repair: it did not catch the planted bug.
- **Nightproof withdrew 5 proven tests in [13f3d9e5](https://github.com/Maulik176/nightproof-vue/commit/13f3d9e5ca39779f919b3212db1331dc4b9c5364). Re-scan passed.**

## The test that lied

packages/compiler-core/src/tokenizer.ts:470

| Writer’s draft | Original code | Planted bug | Referee |
|---|---|---|---|
| 1 | Passed 3/3 | Missed | Rejected |
| 2 | Passed 3/3 | Missed | Rejected |
| 3 | Passed 3/3 | Caught | Accepted |

**The first two tests passed. That was the problem.**

## Best catches

**packages/runtime-core/src/renderer.ts:790** · Breaker’s description: Content rendered through nested scoped slots can miss some scoped styles.

```diff
- hostSetScopeId(el, slotScopeIds[i])
+ hostSetScopeId(el, slotScopeIds[0])
```

**packages/compiler-sfc/src/compileScript.ts:927** · Breaker’s description: A setup variable named v gets a setter whose parameter shadows the variable, so template assignments to v do not update the setup state.

```diff
- const setArg = key === 'v' ? `_v` : `v`
+ const setArg = `v`
```

**packages/runtime-core/src/hydration.ts:239** · Breaker’s description: After hydrating static content wrapped in a fragment, the following sibling can be mismatched or removed because hydration resumes at the fragment's closing marker.

```diff
- return isFragmentStart ? nextSibling(nextNode) : nextNode
+ return nextNode
```

<details>
<summary>Published tests by source file</summary>

| Source → regression tests | Proofs | Source lines |
|---|---:|---|
| [packages/runtime-core/src/renderer.ts](https://github.com/Maulik176/nightproof-vue/blob/ecc752b927da2fd742a13a2f3e0b7cf61cfdbefd/packages/runtime-core/src/renderer.nightproof.test.ts) | 2 | 790, 1111 |
| [packages/compiler-sfc/src/compileScript.ts](https://github.com/Maulik176/nightproof-vue/blob/338630ff3eb20c964b6bee7dc8024fdc607a221b/packages/compiler-sfc/src/compileScript.nightproof.test.ts) | 4 | 182, 436, 927, 951 |
| [packages/runtime-core/src/hydration.ts](https://github.com/Maulik176/nightproof-vue/blob/15402719cdcce386bd94993a3908de33aa5ca0a7/packages/runtime-core/src/hydration.nightproof.test.ts) | 5 | 178, 195, 239, 561, 692 |
| [packages/compiler-core/src/transforms/transformElement.ts](https://github.com/Maulik176/nightproof-vue/blob/79aaba7e991d2eae8b5061ae8461da747eaabf61/packages/compiler-core/src/transforms/transformElement.nightproof.test.ts) | 3 | 162, 319, 932 |
| [packages/compiler-core/src/parser.ts](https://github.com/Maulik176/nightproof-vue/blob/a1723bad2a23c71bd1c37b082a89e323cfdfce25/packages/compiler-core/src/parser.nightproof.test.ts) | 1 | 329 |
| [packages/runtime-dom/src/components/Transition.ts](https://github.com/Maulik176/nightproof-vue/blob/d2814aa5b2c29df7583f7da54bba89463c6b6fb4/packages/runtime-dom/src/components/Transition.nightproof.test.ts) | 10 | 101, 116, 172, 261, 302, 330, 401, 458, 488, 498 |
| [packages/runtime-core/src/componentProps.ts](https://github.com/Maulik176/nightproof-vue/blob/dc8212a160eb936dabf958b0ddcf715df3e75af6/packages/runtime-core/src/componentProps.nightproof.test.ts) | 2 | 314, 643 |
| [packages/runtime-core/src/components/Suspense.ts](https://github.com/Maulik176/nightproof-vue/blob/8b98f0d94c9603dae7447f26eaba20db91aca517/packages/runtime-core/src/components/Suspense.nightproof.test.ts) | 4 | 590, 810, 830, 1173 |
| [packages/compiler-core/src/codegen.ts](https://github.com/Maulik176/nightproof-vue/blob/5504a775645f70a553a9928ceade3ffdcc95ec00/packages/compiler-core/src/codegen.nightproof.test.ts) | 2 | 229, 594 |
| [packages/compiler-ssr/src/transforms/ssrTransformElement.ts](https://github.com/Maulik176/nightproof-vue/blob/030f1fb841d002d7d5c6439ce04cb7ac580ec773/packages/compiler-ssr/src/transforms/ssrTransformElement.nightproof.test.ts) | 2 | 279, 367 |
| [packages/compiler-core/src/tokenizer.ts](https://github.com/Maulik176/nightproof-vue/blob/00abf583465eda48de5650aafe1029c724003499/packages/compiler-core/src/tokenizer.nightproof.test.ts) | 3 | 156, 470, 875 |
| [packages/runtime-dom/src/apiCustomElement.ts](https://github.com/Maulik176/nightproof-vue/blob/eca41df3b5213c2738110d70e2541ac28a6929cf/packages/runtime-dom/src/apiCustomElement.nightproof.test.ts) | 4 | 261, 538, 725, 729 |
| [packages/compiler-core/src/transforms/cacheStatic.ts](https://github.com/Maulik176/nightproof-vue/blob/ea0fc46ebf2dfe8d351f254008b239ba356f4703/packages/compiler-core/src/transforms/cacheStatic.nightproof.test.ts) | 5 | 143, 151, 318, 433, 447 |
| [packages/runtime-core/src/componentOptions.ts](https://github.com/Maulik176/nightproof-vue/blob/b03866f42341cfaf832902c981ce3de4fea397f1/packages/runtime-core/src/componentOptions.nightproof.test.ts) | 7 | 606, 665, 672, 760, 824, 902, 973 |
| [packages/runtime-core/src/compat/global.ts](https://github.com/Maulik176/nightproof-vue/blob/008695f91489cefd1989607cdd66da3dba56d072/packages/runtime-core/src/compat/global.nightproof.test.ts) | 13 | 186, 188, 194, 203, 212, 228, 251, 260, 374, 392, 499, 519, 583 |
| [packages/runtime-dom/src/components/TransitionGroup.ts](https://github.com/Maulik176/nightproof-vue/blob/00c70f503dcbdd6476318c680253d2c176c5d160/packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts) | 15 | 124, 134, 136, 139, 153, 175, 192, 196, 233, 243, 244, 245, 261, 328, 335 |
| [packages/runtime-core/src/vnode.ts](https://github.com/Maulik176/nightproof-vue/blob/013ee748bb3abb284ac156aa0c0dc77c9f8ba1c7/packages/runtime-core/src/vnode.nightproof.test.ts) | 2 | 598, 649 |
| [packages/runtime-core/src/components/BaseTransition.ts](https://github.com/Maulik176/nightproof-vue/blob/3c7443041abe6bb9a8f253e00b353c16d5666ad3/packages/runtime-core/src/components/BaseTransition.nightproof.test.ts) | 7 | 157, 259, 293, 308, 384, 530, 631 |
| [packages/compiler-core/src/utils.ts](https://github.com/Maulik176/nightproof-vue/blob/43bcabc301f1983a510abd47f1e7e7f1cc502eca/packages/compiler-core/src/utils.nightproof.test.ts) | 2 | 327, 565 |
| [packages/runtime-core/src/componentRenderUtils.ts](https://github.com/Maulik176/nightproof-vue/blob/6421a36d3cdb8593638f6f955ac649b0ab4dab48/packages/runtime-core/src/componentRenderUtils.nightproof.test.ts) | 4 | 267, 276, 306, 360 |
| [packages/runtime-core/src/components/Teleport.ts](https://github.com/Maulik176/nightproof-vue/blob/996c4c4ea7f2bb770247080996918ff21d14ff29/packages/runtime-core/src/components/Teleport.nightproof.test.ts) | 3 | 34, 37, 139 |
| [packages/compiler-dom/src/transforms/stringifyStatic.ts](https://github.com/Maulik176/nightproof-vue/blob/1334ef88345414b7e93a684b78dc8ffcc059ed77/packages/compiler-dom/src/transforms/stringifyStatic.nightproof.test.ts) | 6 | 136, 189, 324, 326, 330, 392 |
| [packages/compiler-core/src/transforms/transformExpression.ts](https://github.com/Maulik176/nightproof-vue/blob/b21adb248e058d0d627e1b646785f283a46efe26/packages/compiler-core/src/transforms/transformExpression.nightproof.test.ts) | 5 | 57, 118, 226, 311, 399 |
| [packages/server-renderer/src/render.ts](https://github.com/Maulik176/nightproof-vue/blob/9e17b0db4ac978584a993c7a912e9872ca68f8c5/packages/server-renderer/src/render.nightproof.test.ts) | 6 | 154, 155, 170, 234, 269, 437 |
| [packages/runtime-core/src/customFormatter.ts](https://github.com/Maulik176/nightproof-vue/blob/78f41139320787dc0c5365d791ab18cff64cde97/packages/runtime-core/src/customFormatter.nightproof.test.ts) | 27 | 55, 64, 73, 88, 89, 91, 92, 94, 95, 97, 99, 101, 103, 116, 141, 146, 155, 157, 159, 161, 163, 184, 189, 192, 201, 208, 208 |
| [packages/reactivity/src/watch.ts](https://github.com/Maulik176/nightproof-vue/blob/e851e215df7667e2b8f11b14b264c5d087b1b5f9/packages/reactivity/src/watch.nightproof.test.ts) | 3 | 172, 180, 267 |
| [packages/runtime-core/src/components/KeepAlive.ts](https://github.com/Maulik176/nightproof-vue/blob/8d4db013056693687d2f72d638ecbd677a728256/packages/runtime-core/src/components/KeepAlive.nightproof.test.ts) | 4 | 108, 255, 312, 425 |
| [packages/compiler-sfc/src/style/pluginScoped.ts](https://github.com/Maulik176/nightproof-vue/blob/a5c12e03b8863a15eb792a0c85208c8818cafbf8/packages/compiler-sfc/src/style/pluginScoped.nightproof.test.ts) | 3 | 17, 170, 357 |
| [packages/runtime-dom/src/directives/vModel.ts](https://github.com/Maulik176/nightproof-vue/blob/b85fa5c00046bf88218961d2d79bfa3cea8176c3/packages/runtime-dom/src/directives/vModel.nightproof.test.ts) | 4 | 71, 73, 138, 446 |
| [packages/runtime-core/src/hydrationStrategies.ts](https://github.com/Maulik176/nightproof-vue/blob/7eca33e0c956fcbbd129bf9660d4ccbbe96ea9f9/packages/runtime-core/src/hydrationStrategies.nightproof.test.ts) | 2 | 7, 30 |

</details>
