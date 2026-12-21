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
- Ran on battery for part or all of the shift.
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
<summary>Proven tests by file</summary>

### packages/runtime-core/src/renderer.ts

#### packages/runtime-core/src/renderer.ts:790 · gap-cf27af0965cb · SonarQube: AaKUzOX6d-j9UU8pD3b7
- **Bug:** Content rendered through nested scoped slots can miss some scoped styles.
- **Test:** applies every nested slotted scope to rendered content · packages/runtime-core/src/renderer.nightproof.test.ts
- **Why this test:** Added a nested slot-scope test; the requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-cf27af0965cb.json

#### packages/runtime-core/src/renderer.ts:1111 · gap-ae0e1c704741 · SonarQube: AaKUzOX6d-j9UU8pD3b8
- **Bug:** Scoped styles associated with a nested slot fragment may not apply to its content.
- **Test:** applies nested slotted scopes to content added during an update · packages/runtime-core/src/renderer.nightproof.test.ts
- **Why this test:** Added an update-path test for nested slot scope IDs. The requested Vitest command passed both tests; the Referee determines the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-ae0e1c704741.json

### packages/compiler-sfc/src/compileScript.ts

#### packages/compiler-sfc/src/compileScript.ts:182 · gap-a04e8da818cc · SonarQube: AaKU1cRiPz3OZibHvrdO
- **Bug:** When an ID already starts with data-v-, generated CSS variable names use the wrong scope ID, so bound styles may not apply.
- **Test:** uses the unprefixed scope id for CSS variables when given a prefixed id · packages/compiler-sfc/src/compileScript.nightproof.test.ts
- **Why this test:** Added a test comparing generated script and style CSS variable names for a prefixed scope ID. The specified Vitest command passed. The earlier refutation is addressed: the compileStyle options include the required filename, though the permitted check does not separately type-check the test.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-a04e8da818cc.json

#### packages/compiler-sfc/src/compileScript.ts:436 · gap-ae33fd1f3584 · SonarQube: AaKU1cRiPz3OZibHvrdP
- **Bug:** With inline templates enabled and no template, a render function supplied in the normal script may be replaced by an empty generated render function.
- **Test:** preserves a normal script render when inlining without a template · packages/compiler-sfc/src/compileScript.nightproof.test.ts
- **Why this test:** Added a test for preserving a normal-script render with inline templates and no template. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-ae33fd1f3584.json

#### packages/compiler-sfc/src/compileScript.ts:927 · gap-45d8383c1b6b · SonarQube: AaKU1cRiPz3OZibHvrdR
- **Bug:** A setup variable named v gets a setter whose parameter shadows the variable, so template assignments to v do not update the setup state.
- **Test:** updates a setup let named v through its returned setter · packages/compiler-sfc/src/compileScript.nightproof.test.ts
- **Why this test:** Added a runtime test for assigning to a setup variable named v. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-45d8383c1b6b.json

#### packages/compiler-sfc/src/compileScript.ts:951 · gap-b621de5e49fc · SonarQube: AaKU1cRiPz3OZibHvrdQ
- **Bug:** An inlined template for a component with scoped styles is compiled without scoped-style handling, so its scoped CSS may not match.
- **Test:** passes scoped styles to the inlined SSR template compiler · packages/compiler-sfc/src/compileScript.nightproof.test.ts
- **Why this test:** Added a scoped-style inline SSR template test. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-b621de5e49fc.json

### packages/runtime-core/src/hydration.ts

#### packages/runtime-core/src/hydration.ts:178 · gap-9429deb27cb2 · SonarQube: AaKU4e6aHiPbx0a1CxWI
- **Bug:** An empty text node in a hydrated slot is placed after the following DOM node, so later text updates appear in the wrong order.
- **Test:** keeps an initially empty hydrated slot text before its following element · packages/runtime-core/src/hydration.nightproof.test.ts
- **Why this test:** Added a hydration test for updating empty slot text before a following element. The requested Vitest command passes. The prior VNode type error does not apply: this test mounts through createSSRApp rather than passing a VNode to hydrate; a separate type check was not permitted by the command restriction.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-9429deb27cb2.json

#### packages/runtime-core/src/hydration.ts:195 · gap-a44fb1e4962d · SonarQube: AaKU4e6aHiPbx0a1CxWJ
- **Bug:** When server and client text differ, intended leading or trailing spaces disappear from the corrected text.
- **Test:** preserves surrounding spaces when correcting mismatched hydrated text · packages/runtime-core/src/hydration.nightproof.test.ts
- **Why this test:** Added a hydration mismatch test that checks leading and trailing spaces are preserved. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-a44fb1e4962d.json

#### packages/runtime-core/src/hydration.ts:239 · gap-9c5775e87dbd · SonarQube: AaKU4e6aHiPbx0a1CxWK
- **Bug:** After hydrating static content wrapped in a fragment, the following sibling can be mismatched or removed because hydration resumes at the fragment's closing marker.
- **Test:** hydrates the sibling after fragment-wrapped static content in place · packages/runtime-core/src/hydration.nightproof.test.ts
- **Why this test:** Added a hydration test that checks the following sibling is preserved in place. The requested Vitest command passed all three tests; the Referee determines the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-9c5775e87dbd.json

#### packages/runtime-core/src/hydration.ts:561 · gap-3ba498e0d1ff · SonarQube: AaKU4e6aHiPbx0a1CxWL
- **Bug:** Click handlers on elements using the optimized hydration fast path do not run.
- **Test:** attaches click handlers during optimized production hydration · packages/runtime-core/src/hydration.nightproof.test.ts
- **Why this test:** Added an optimized hydration click-handler test; the requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-3ba498e0d1ff.json

#### packages/runtime-core/src/hydration.ts:692 · gap-8ace5d9c081c · SonarQube: AaKU4e6aHiPbx0a1CxWM
- **Bug:** Nested fragment content can lose outer slot scope IDs, so scoped styles that should apply to it no longer do.
- **Test:** applies outer and inner fragment slot scopes to missing hydrated children · packages/runtime-core/src/hydration.nightproof.test.ts
- **Why this test:** Added a nested-fragment hydration test for both slot scope IDs. The requested Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-8ace5d9c081c.json

### packages/compiler-core/src/transforms/transformElement.ts

#### packages/compiler-core/src/transforms/transformElement.ts:162 · gap-46f09cacd5b2 · SonarQube: AaKU8Hq&#95;cw2ZqsRfbfRZ
- **Bug:** A KeepAlive with two children no longer produces the compiler error explaining that only one child is allowed.
- **Test:** reports an error when KeepAlive has exactly two children · packages/compiler-core/src/transforms/transformElement.nightproof.test.ts
- **Why this test:** Added a test for the compiler error on exactly two KeepAlive children. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-46f09cacd5b2.json

#### packages/compiler-core/src/transforms/transformElement.ts:319 · gap-6b3534276735 · SonarQube: AaKU8Hq&#95;cw2ZqsRfbfRa
- **Bug:** A recursively referenced component using a kebab-case tag may fail to resolve itself.
- **Test:** marks a kebab-case recursive component as a self reference · packages/compiler-core/src/transforms/transformElement.nightproof.test.ts
- **Why this test:** Added a kebab-case self-reference test. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-6b3534276735.json

#### packages/compiler-core/src/transforms/transformElement.ts:932 · gap-869bf3d928c9 · SonarQube: AaKU8Hq&#95;cw2ZqsRfbfRb
- **Bug:** A custom directive with an argument but no value receives null for binding.value instead of undefined.
- **Test:** uses undefined for a custom directive argument without a value · packages/compiler-core/src/transforms/transformElement.nightproof.test.ts
- **Why this test:** Added a test of the exported directive-argument builder. It checks the placeholder directly, avoiding the code-generation error cited in the earlier refutation. The requested Vitest command passed all 3 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-869bf3d928c9.json

### packages/compiler-core/src/parser.ts

#### packages/compiler-core/src/parser.ts:329 · gap-cd351fa9fb68 · SonarQube: AaKU-6aStbCtXUxgJN7r
- **Bug:** Static class names are joined together, so class="first second" no longer applies the intended CSS classes.
- **Test:** preserves the separator between static class names · packages/compiler-core/src/parser.nightproof.test.ts
- **Why this test:** Added a test for the separator between static class names. The specified Vitest command passed; the Referee decides the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-cd351fa9fb68.json

### packages/runtime-dom/src/components/Transition.ts

#### packages/runtime-dom/src/components/Transition.ts:101 · gap-fba0b1ee821f · SonarQube: AaKVBx72Pz3OZibHyw92
- **Bug:** When transition hooks are merged into an array, only the first hook runs; effects from the other hooks are missing.
- **Test:** runs every merged before-enter hook in order · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a test for both merged before-enter hooks and their order. The reported type error is addressed by narrowing the hook to a function before calling it. The prescribed Vitest command passed; it does not independently type-check the test.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-fba0b1ee821f.json

#### packages/runtime-dom/src/components/Transition.ts:116 · gap-12f11cb7311e · SonarQube: AaKVBx72Pz3OZibHyw93
- **Bug:** If only one merged hook uses a completion callback, the transition may finish before that callback is called.
- **Test:** waits for the callback of one merged enter hook · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a test for merged enter hooks where only one accepts a completion callback. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-12f11cb7311e.json

#### packages/runtime-dom/src/components/Transition.ts:172 · gap-0d30672d370f · SonarQube: AaKVBx72Pz3OZibHyw94
- **Bug:** When separate enter and leave durations are supplied, the leave transition ends after the enter duration instead of its own duration.
- **Test:** uses the separate leave duration to finish a leave transition · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a leave-duration behaviour test. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-0d30672d370f.json

#### packages/runtime-dom/src/components/Transition.ts:261 · gap-e1c23b87f0c5 · SonarQube: AaKVBx72Pz3OZibHyw95
- **Bug:** Initial appearances use enter hooks and enter-to classes instead of the configured appear hook and appear-to classes.
- **Test:** uses appear hooks and classes for an initial appearance · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added an appearance-hook and class behavior test; the requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-e1c23b87f0c5.json

#### packages/runtime-dom/src/components/Transition.ts:302 · gap-777662777910 · SonarQube: AaKVBx72Pz3OZibHyw96
- **Bug:** Leaving elements never receive the leave-to class, so their intended exit animation may not play.
- **Test:** switches from the leave-from class to the leave-to class · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a test for the leave class change across animation frames. The requested Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-777662777910.json

#### packages/runtime-dom/src/components/Transition.ts:330 · gap-a8536c8ba36d · SonarQube: AaKVBx72Pz3OZibHyw97
- **Bug:** Separate enter and leave durations are swapped, causing transitions to finish at the wrong times.
- **Test:** finishes an enter transition at its own separate duration · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added an enter-duration behavior test; the requested Vitest command passed all six tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-a8536c8ba36d.json

#### packages/runtime-dom/src/components/Transition.ts:401 · gap-30c74300fe22 · SonarQube: AaKVBx72Pz3OZibHyw98
- **Bug:** A child element's transition-end event can prematurely finish its parent's transition, removing the parent or its transition classes too early.
- **Test:** ignores a bubbling child transition end until the parent ends · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a test that checks a bubbling child transition-end event does not finish the parent transition. The prescribed command passed all 7 tests; the Referee decides the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-30c74300fe22.json

#### packages/runtime-dom/src/components/Transition.ts:458 · gap-279fb1c6ba09 · SonarQube: AaKVBx72Pz3OZibHyw99
- **Bug:** When an element has a CSS transition but no CSS animation, Vue treats it as having no transition and finishes it immediately.
- **Test:** keeps a CSS-only enter transition active until its timeout · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a CSS-only transition timeout test. The requested Vitest command passed all 8 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-279fb1c6ba09.json

#### packages/runtime-dom/src/components/Transition.ts:488 · gap-ce659ee18e05 · SonarQube: AaKVBx72Pz3OZibHyw9-
- **Bug:** Fallback completion ignores CSS delays, so an element can be removed before a delayed exit animation finishes.
- **Test:** keeps a delayed CSS leave active until its fallback timeout · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a delayed leave-animation fallback test. The requested Vitest command passed all 9 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-ce659ee18e05.json

#### packages/runtime-dom/src/components/Transition.ts:498 · gap-736547c8747f · SonarQube: AaKVBx72Pz3OZibHyw9&#95;
- **Bug:** Computed CSS durations are treated as one-tenth their actual length, so fallback completion can remove an element before its animation finishes.
- **Test:** keeps an animation leave active until its computed duration elapses · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a fallback-timing test for a one-second CSS animation. The requested Vitest command passed all 10 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-736547c8747f.json

### packages/runtime-core/src/componentProps.ts

#### packages/runtime-core/src/componentProps.ts:314 · gap-491f15daca2c · SonarQube: AaKVFupbPz3OZibHz0lO
- **Bug:** An optimized update to a kebab-case prop writes a separate key instead of updating the declared camelCase prop.
- **Test:** updates a declared camelCase prop from an optimized kebab-case prop · packages/runtime-core/src/componentProps.nightproof.test.ts
- **Why this test:** Added one test for an optimized kebab-case prop update; the requested Vitest command passed. No verdict was made.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-491f15daca2c.json

#### packages/runtime-core/src/componentProps.ts:643 · gap-c26d49082c71 · SonarQube: AaKVFupbPz3OZibHz0lP
- **Bug:** For a prop declared as &#91;String, Boolean&#93;, an empty attribute becomes true instead of remaining an empty string.
- **Test:** preserves an empty string when String precedes Boolean in prop types · packages/runtime-core/src/componentProps.nightproof.test.ts
- **Why this test:** Added a test for an empty prop with &#91;String, Boolean&#93;. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-c26d49082c71.json

### packages/runtime-core/src/components/Suspense.ts

#### packages/runtime-core/src/components/Suspense.ts:590 · gap-8dee8d99f137 · SonarQube: AaKVIE&#95;wd-j9UU8pIBfn
- **Bug:** A numeric timeout supplied as a string is ignored, so previously displayed content stays visible instead of switching to the fallback after the specified delay.
- **Test:** switches to fallback after a string timeout when replacing resolved content · packages/runtime-core/src/components/Suspense.nightproof.test.ts
- **Why this test:** Added a test for switching from resolved content to fallback after a string timeout. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-8dee8d99f137.json

#### packages/runtime-core/src/components/Suspense.ts:810 · gap-32f743b85fbe · SonarQube: AaKVIE&#95;wd-j9UU8pIBfo
- **Bug:** If fallback content changes during an out-in leave transition, the older fallback appears after the transition instead of the updated one.
- **Test:** mounts the latest fallback after an out-in leave finishes · packages/runtime-core/src/components/Suspense.nightproof.test.ts
- **Why this test:** Added a test for updated fallback content during an out-in leave transition. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-32f743b85fbe.json

#### packages/runtime-core/src/components/Suspense.ts:830 · gap-765e20354eb9 · SonarQube: AaKVIE&#95;wd-j9UU8pIBfp
- **Bug:** With an out-in transition, the fallback never appears after the old content leaves, leaving a blank area until the new content resolves.
- **Test:** shows the fallback immediately after an out-in leave while async content remains pending · packages/runtime-core/src/components/Suspense.nightproof.test.ts
- **Why this test:** Added an out-in transition test asserting that the fallback appears after leave completes while async content remains pending. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-765e20354eb9.json

#### packages/runtime-core/src/components/Suspense.ts:1173 · gap-711688ed2c10 · SonarQube: AaKVIE&#95;wd-j9UU8pIBfq
- **Bug:** A nested suspense explicitly configured with suspensible=false still makes its parent wait, so the parent fallback can remain visible longer than intended.
- **Test:** renders a nested fallback without holding the parent when suspensible is false · packages/runtime-core/src/components/Suspense.nightproof.test.ts
- **Why this test:** Added a nested Suspense test for suspensible=false. The requested test command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-711688ed2c10.json

### packages/compiler-core/src/codegen.ts

#### packages/compiler-core/src/codegen.ts:229 · gap-f6d25733dd6d · SonarQube: AaKVKmwHzAHrD9iMMxNM
- **Bug:** Source maps point one column too far left after generated newlines, making debugger locations inaccurate.
- **Test:** source map locates an interpolation after generated newlines · packages/compiler-core/src/codegen.nightproof.test.ts
- **Why this test:** Added a source-map test for an interpolation after generated newlines. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-f6d25733dd6d.json

#### packages/compiler-core/src/codegen.ts:594 · gap-2b7dddbc3539 · SonarQube: AaKVKmwHzAHrD9iMMxNN
- **Bug:** Generated imports fail on case-sensitive filesystems when an imported asset path contains uppercase letters.
- **Test:** module asset imports preserve uppercase path characters · packages/compiler-core/src/codegen.nightproof.test.ts
- **Why this test:** Added a test asserting that generated module imports preserve uppercase asset paths. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-2b7dddbc3539.json

### packages/compiler-ssr/src/transforms/ssrTransformElement.ts

#### packages/compiler-ssr/src/transforms/ssrTransformElement.ts:279 · gap-d2f6cfd4973e · SonarQube: AaKVMOpPtbCtXUxgMEKy
- **Bug:** A misplaced v-slot reports an unrelated missing v-if expression error.
- **Test:** reports a misplaced v-slot on a plain element · packages/compiler-ssr/src/transforms/ssrTransformElement.nightproof.test.ts
- **Why this test:** Added a test for the error code reported by a misplaced v-slot. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-d2f6cfd4973e.json

#### packages/compiler-ssr/src/transforms/ssrTransformElement.ts:367 · gap-9efee8efcf73 · SonarQube: AaKVMOpPtbCtXUxgMEKz
- **Bug:** An unsafe attribute name reports an unrelated missing teleport target error.
- **Test:** reports an unsafe bound attribute name as an SSR attribute error · packages/compiler-ssr/src/transforms/ssrTransformElement.nightproof.test.ts
- **Why this test:** Added a test using the exported SSR element transform with a directive that returns an unsafe attribute name. The requested Vitest command passes both tests; the earlier failing input was replaced.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-9efee8efcf73.json

### packages/compiler-core/src/tokenizer.ts

#### packages/compiler-core/src/tokenizer.ts:156 · gap-d86f3c810e17 · SonarQube: AaKVOtrjKEsU7&#95;AKG4rs
- **Bug:** A carriage return between attributes is treated as part of an attribute name rather than whitespace.
- **Test:** separates attribute names at a carriage return · packages/compiler-core/src/tokenizer.nightproof.test.ts
- **Why this test:** Added a test asserting that a carriage return separates attribute names. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-d86f3c810e17.json

#### packages/compiler-core/src/tokenizer.ts:470 · gap-ee695e1cbd8f · SonarQube: AaKVOtrjKEsU7&#95;AKG4rt
- **Bug:** A raw-text element containing consecutive less-than signs immediately before its closing tag may fail to close.
- **Test:** closes a script after a literal less-than sign in HTML mode · packages/compiler-core/src/tokenizer.nightproof.test.ts
- **Why this test:** The new test uses HTML mode so the second consecutive less-than sign must start the script closing tag. It checks that the first sign remains script text and the following paragraph is a sibling. Both tests passed on the original; the mutation was not run.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 2 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 3 (gpt-6.2-astra): CLOSED. Local trace: traces/gap-ee695e1cbd8f.json

#### packages/compiler-core/src/tokenizer.ts:875 · gap-4473c8216c8a · SonarQube: AaKVOtrjKEsU7&#95;AKG4ru
- **Bug:** Short comments such as &#60;&#33;--&#62; are not recognized as closed and may consume the rest of the template.
- **Test:** preserves elements following a short empty comment · packages/compiler-core/src/tokenizer.nightproof.test.ts
- **Why this test:** Added a test that checks a short empty comment closes before a following element. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-4473c8216c8a.json

### packages/runtime-dom/src/apiCustomElement.ts

#### packages/runtime-dom/src/apiCustomElement.ts:261 · gap-48d508abd0e0 · SonarQube: AaKVRJJhKEsU7&#95;AKHdA0
- **Bug:** An SSR custom element with a declarative shadow root fails to hydrate its existing content.
- **Test:** hydrates and updates existing declarative shadow content in an SSR custom element · packages/runtime-dom/src/apiCustomElement.nightproof.test.ts
- **Why this test:** Added an SSR shadow-root hydration test that checks node reuse and interactive updates. It captures warnings to address the earlier refutation. The requested Vitest command passed; the Referee must determine the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-48d508abd0e0.json

#### packages/runtime-dom/src/apiCustomElement.ts:538 · gap-293dc06b82bf · SonarQube: AaKVRJJhKEsU7&#95;AKHdA1
- **Bug:** Changing a custom element's key does not preserve the assigned key on its component vnode, potentially causing incorrect keyed update behavior.
- **Test:** preserves the mounted component when its custom element key changes · packages/runtime-dom/src/apiCustomElement.nightproof.test.ts
- **Why this test:** Added a custom-element key-change test that checks component and DOM preservation. The requested test command passed; the Referee determines the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-293dc06b82bf.json

#### packages/runtime-dom/src/apiCustomElement.ts:725 · gap-13247e26d813 · SonarQube: AaKVRJJhKEsU7&#95;AKHdA2
- **Bug:** Scoped :slotted CSS no longer matches slotted elements in custom elements rendered without a shadow root.
- **Test:** marks light DOM slot content and descendants for scoped slotted selectors · packages/runtime-dom/src/apiCustomElement.nightproof.test.ts
- **Why this test:** Added a test for scoped slotted selectors on light DOM content and descendants. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-13247e26d813.json

#### packages/runtime-dom/src/apiCustomElement.ts:729 · gap-d84507ced790 · SonarQube: AaKVRJJhKEsU7&#95;AKHdA3
- **Bug:** Scoped :slotted styles apply to the root slotted element but not to its nested elements.
- **Test:** marks deeply nested elements in a named light DOM slot · packages/runtime-dom/src/apiCustomElement.nightproof.test.ts
- **Why this test:** Added a named-slot test for a deeply nested element. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-d84507ced790.json

### packages/compiler-core/src/transforms/cacheStatic.ts

#### packages/compiler-core/src/transforms/cacheStatic.ts:143 · gap-5a32b3277b1b · SonarQube: AaKVT7m0cw2ZqsRfgvMp
- **Bug:** A v-for with one static child can reuse a cached vnode where a block is required, causing incorrect list rendering or updates.
- **Test:** keeps a static svg loop child as an uncached block · packages/compiler-core/src/transforms/cacheStatic.nightproof.test.ts
- **Why this test:** Added a test for a static SVG v-for child remaining an uncached block. The specified Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-5a32b3277b1b.json

#### packages/compiler-core/src/transforms/cacheStatic.ts:151 · gap-c1168e756dc3 · SonarQube: AaKVT7m0cw2ZqsRfgvMq
- **Bug:** A v-if branch with one static child can be cached instead of kept as a block, causing incorrect updates when the condition changes.
- **Test:** keeps a static svg conditional child as an uncached block · packages/compiler-core/src/transforms/cacheStatic.nightproof.test.ts
- **Why this test:** Added a test for a static SVG v-if child remaining an uncached block. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-c1168e756dc3.json

#### packages/compiler-core/src/transforms/cacheStatic.ts:318 · gap-4603d53f2083 · SonarQube: AaKVT7m0cw2ZqsRfgvMr
- **Bug:** A binding that depends on a local scope can be treated as static, causing repeated elements to retain the wrong bound value.
- **Test:** does not cache a loop child whose binding references the loop scope · packages/compiler-core/src/transforms/cacheStatic.nightproof.test.ts
- **Why this test:** Added a loop-scope binding cache test. The requested Vitest command passed all three tests. The test assumes a custom binding transform that emits no props.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-4603d53f2083.json

#### packages/compiler-core/src/transforms/cacheStatic.ts:433 · gap-9786b5ccbccb · SonarQube: AaKVT7m0cw2ZqsRfgvMs
- **Bug:** A generated property with a dynamic key can be treated as static, leaving an outdated attribute name or value on screen.
- **Test:** classifies a generated dynamic property key as non-constant · packages/compiler-core/src/transforms/cacheStatic.nightproof.test.ts
- **Why this test:** Added a test for a generated dynamic property key. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-9786b5ccbccb.json

#### packages/compiler-core/src/transforms/cacheStatic.ts:447 · gap-3db097f3de51 · SonarQube: AaKVT7m0cw2ZqsRfgvMt
- **Bug:** Props produced by normalization helpers can be cached despite depending on changing input, leaving classes or styles stale.
- **Test:** does not classify normalized dynamic class props as constant · packages/compiler-core/src/transforms/cacheStatic.nightproof.test.ts
- **Why this test:** Added a test for a normalization helper with a dynamic class argument. The specified Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-3db097f3de51.json

### packages/runtime-core/src/componentOptions.ts

#### packages/runtime-core/src/componentOptions.ts:606 · gap-a6c3ceb7ade3 · SonarQube: AaKVWyZEtbCtXUxgOjD5
- **Bug:** In production, a method called from an event handler can lose its component context, so it may fail to update the component's state.
- **Test:** updates the rendered count through a detached click method in production · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** The test disables development mode before mounting and passes the method itself as the click handler, so the rendered count depends on production method binding. The prescribed check passed (1/1); the bug was not simulated.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 3 (gpt-6.2-astra): CLOSED. Local trace: traces/gap-a6c3ceb7ade3.json

#### packages/runtime-core/src/componentOptions.ts:665 · gap-f7cad9d0da7a · SonarQube: AaKVWyZEtbCtXUxgOjD6
- **Bug:** Object-style computed getters that use this cannot read the component state correctly.
- **Test:** renders component state accessed through this in an object-style computed getter · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** Added a test for an object-style computed getter that reads component state through this. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-f7cad9d0da7a.json

#### packages/runtime-core/src/componentOptions.ts:672 · gap-56b3c9cd7fe4 · SonarQube: AaKVWyZEtbCtXUxgOjD7
- **Bug:** Writing to a writable computed property can fail when its setter uses this to update component state.
- **Test:** updates component state through a writable computed setter using this · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** Added a writable computed setter test that updates component state through this. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-56b3c9cd7fe4.json

#### packages/runtime-core/src/componentOptions.ts:760 · gap-a153791f1b11 · SonarQube: AaKVWyZEtbCtXUxgOjD8
- **Bug:** A parent assigning to an exposed child property sees the assignment silently ignored.
- **Test:** updates child state when a parent assigns an exposed property · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** Added a test for a parent assigning to an exposed child property. The requested Vitest command passed all four tests; the Referee will determine the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-a153791f1b11.json

#### packages/runtime-core/src/componentOptions.ts:824 · gap-28d030a7acc6 · SonarQube: AaKVWyZEtbCtXUxgOjD9
- **Bug:** Assigning to an injected ref through the component instance no longer updates the provider's ref.
- **Test:** writes through an injected ref when assigning on the component instance · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** Added a test that assigns to an injected ref through a component instance and checks the provider’s ref and rendered output. The requested Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-28d030a7acc6.json

#### packages/runtime-core/src/componentOptions.ts:902 · gap-5693549aab27 · SonarQube: AaKVWyZEtbCtXUxgOjD-
- **Bug:** A function-style Options API watcher runs immediately on initialization instead of waiting for the watched value to change.
- **Test:** defers a function-style options watcher until its value changes · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** Added a function-style watcher test that explicitly reaches the non-compat branch, checks that the watcher does not run on initialization, and verifies it runs after a change. This addresses the prior refutation’s likely branch-coverage gap; the prescribed test command passed all 6 tests. The Referee must determine whether it fails with the bug.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-5693549aab27.json

#### packages/runtime-core/src/componentOptions.ts:973 · gap-1107169a184c · SonarQube: AaKVWyZEtbCtXUxgOjD&#95;
- **Bug:** An expose option declared by an extended component can unexpectedly expose properties on the child component's public instance.
- **Test:** does not restrict the public instance using expose from an extended component · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** Added a test for the public instance of a component extending an expose-declaring base. The requested test command passed all 7 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-1107169a184c.json

### packages/runtime-core/src/compat/global.ts

#### packages/runtime-core/src/compat/global.ts:186 · gap-fc762c8b3936 · SonarQube: AaKVcLJ0fV6pZh3aW3&#95;8
- **Bug:** Options passed to Vue.use are missing from object-style plugins.
- **Test:** forwards all Vue.use options to an object plugin install method · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test that checks object-style plugins receive all options passed to Vue.use. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-fc762c8b3936.json

#### packages/runtime-core/src/compat/global.ts:188 · gap-398f63d0c307 · SonarQube: AaKVcLJ0fV6pZh3aW3&#95;9
- **Bug:** Options passed to Vue.use are missing from function-style plugins.
- **Test:** forwards all Vue.use options to a function plugin · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a function-plugin options forwarding test; the requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-398f63d0c307.json

#### packages/runtime-core/src/compat/global.ts:194 · gap-7026a0fe0986 · SonarQube: AaKVcLJ0fV6pZh3aW3&#95;-
- **Bug:** Globally registered mixins no longer add their hooks or options to components.
- **Test:** registers the supplied global mixin and returns Vue · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test for forwarding a global mixin and returning Vue. The specified Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-7026a0fe0986.json

#### packages/runtime-core/src/compat/global.ts:203 · gap-698b227a9907 · SonarQube: AaKVcLJ0fV6pZh3aW3&#95;&#95;
- **Bug:** Looking up a globally registered component returns undefined.
- **Test:** returns a globally registered component when looked up by name · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test for retrieving a registered component. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-698b227a9907.json

#### packages/runtime-core/src/compat/global.ts:212 · gap-0aec6274034a · SonarQube: AaKVcLJ0fV6pZh3aW4AA
- **Bug:** Looking up a globally registered directive returns undefined.
- **Test:** returns a globally registered directive when looked up by name · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a directive registration and lookup test. The requested Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-0aec6274034a.json

#### packages/runtime-core/src/compat/global.ts:228 · gap-3af584a71378 · SonarQube: AaKVcLJ0fV6pZh3aW4AB
- **Bug:** Extending an existing constructor loses its component options.
- **Test:** preserves component options when extending a constructor · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test for preserving component options when extending an existing constructor. The requested test command passed all six tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-3af584a71378.json

#### packages/runtime-core/src/compat/global.ts:251 · gap-bf89111280a3 · SonarQube: AaKVcLJ0fV6pZh3aW4AC
- **Bug:** Properties added to Vue.prototype are unavailable on instances of extended constructors.
- **Test:** inherits Vue prototype properties on extended constructor prototypes · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test for prototype-property inheritance by extended constructors. The requested Vitest command passed all 7 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-bf89111280a3.json

#### packages/runtime-core/src/compat/global.ts:260 · gap-81819dbd6c92 · SonarQube: AaKVcLJ0fV6pZh3aW4AD
- **Bug:** Inherited array-valued component options disappear from extended constructors.
- **Test:** copies inherited array options when extending a constructor · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test for copying an inherited array option into an extended constructor. It avoids the previously rejected lifecycle-hook array type; the specified Vitest command passed all 8 tests. No separate type-check was run because only that command was permitted.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-81819dbd6c92.json

#### packages/runtime-core/src/compat/global.ts:374 · gap-990982ff2ec4 · SonarQube: AaKVcLJ0fV6pZh3aW4AE
- **Bug:** Legacy plugins that add properties through app.prototype no longer expose them to components.
- **Test:** exposes properties installed by legacy app prototype plugins · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a legacy plugin prototype-property test. The requested Vitest command passed all 9 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-990982ff2ec4.json

#### packages/runtime-core/src/compat/global.ts:392 · gap-61b9b928b1b1 · SonarQube: AaKVcLJ0fV6pZh3aW4AF
- **Bug:** Global mixins registered on Vue are not applied to newly created apps.
- **Test:** copies Vue global mixins into newly initialized apps · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test for copying a Vue global mixin into a newly initialized app. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-61b9b928b1b1.json

#### packages/runtime-core/src/compat/global.ts:499 · gap-e9e484bbb67d · SonarQube: AaKVcLJ0fV6pZh3aW4AG
- **Bug:** Mounting with a selector targets the document body instead of the requested element.
- **Test:** mounts the legacy root inside the element matching the selector · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added one directly named test that verifies $mount renders inside the selected section rather than the document body. All 11 tests passed with the requested command.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): rejected — Use a single directly named test; Pass 3 (gpt-6.2-astra): CLOSED. Local trace: traces/gap-e9e484bbb67d.json

#### packages/runtime-core/src/compat/global.ts:519 · gap-174bf8440f14 · SonarQube: AaKVcLJ0fV6pZh3aW4AH
- **Bug:** Mounting into a MathML container creates descendants in the SVG namespace instead of MathML.
- **Test:** mounts descendants in the MathML namespace inside a MathML container · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a MathML mounting test; the requested Vitest command passes all 12 tests. The test supplies a MathMLElement compatibility shim for the test environment.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-174bf8440f14.json

#### packages/runtime-core/src/compat/global.ts:583 · gap-e4be5bed7cef · SonarQube: AaKVcLJ0fV6pZh3aW4AI
- **Bug:** Destroying an unmounted instance no longer runs its beforeDestroy hooks.
- **Test:** calls beforeDestroy when a legacy instance is destroyed before mounting · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added one test for beforeDestroy on an unmounted legacy instance. The requested Vitest command passed all 13 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-e4be5bed7cef.json

### packages/runtime-dom/src/components/TransitionGroup.ts

#### packages/runtime-dom/src/components/TransitionGroup.ts:124 · gap-fbc20406391a · SonarQube: AaKVht54yNBwEFzw3XO6
- **Bug:** When nested groups move together, inner items can animate the enclosing group's movement a second time.
- **Test:** does not animate nested items for their enclosing group movement · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a nested-group movement test; the requested Vitest command passed all 12 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-fbc20406391a.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:134 · gap-50050042a19f · SonarQube: AaKVht54yNBwEFzw3XO3
- **Bug:** The inline zero-duration setting remains after a move, so reorder animations finish immediately.
- **Test:** applies the move class duration after reordering children · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a test checking the computed move-transition duration after reordering. The requested Vitest command passed all 9 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-50050042a19f.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:136 · gap-640469f591c1 · SonarQube: AaKVht54yNBwEFzw3XO4
- **Bug:** A moved item's own transition-end event is ignored, leaving its move class applied after the animation.
- **Test:** removes a moved item class when its transform transition ends · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a test for removal of a moved item's class on its own transform transition-end event. The requested test command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-640469f591c1.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:139 · gap-084fa7c511e5 · SonarQube: AaKVht54yNBwEFzw3XO5
- **Bug:** A transform move may leave its move class applied indefinitely because its completion event is ignored.
- **Test:** keeps the move class through opacity and removes it after a prefixed transform ends · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a test for opacity and prefixed-transform completion events. The requested Vitest command passed all 11 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-084fa7c511e5.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:153 · gap-0611c93d2bd4 · SonarQube: AaKVht54yNBwEFzw3XOv
- **Bug:** A group without a tag gains an unexpected div wrapper, changing its DOM structure and potentially its layout.
- **Test:** renders untagged transition group children directly in their parent · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a test for direct children of an untagged TransitionGroup. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-0611c93d2bd4.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:175 · gap-8045d8a8a1db · SonarQube: AaKVht54yNBwEFzw3XO7
- **Bug:** Items hidden with v-show can animate from an incorrect position when they become visible during an update.
- **Test:** does not animate a previously v-show hidden item from its nonexistent position · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a v-show visibility and movement test. The requested Vitest command passed all 13 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-8045d8a8a1db.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:192 · gap-b862ee78d186 · SonarQube: AaKVht54yNBwEFzw3XOx
- **Bug:** Items appear in the reverse of the order supplied to the group.
- **Test:** preserves supplied order when keyed children are inserted and reordered · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a test for supplied child order on initial render and after insertion and reordering. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-b862ee78d186.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:196 · gap-2c9b81cfe1d2 · SonarQube: AaKVht54yNBwEFzw3XOy
- **Bug:** Items keyed with 0 or an empty string lose their enter and leave transitions.
- **Test:** runs enter and leave hooks for children with falsy keys · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a test for enter and leave hooks on children keyed by 0 and an empty string. The requested test command passed (4 tests).
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-2c9b81cfe1d2.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:233 · gap-0830d886c3a2 · SonarQube: AaKVht54yNBwEFzw3XOw
- **Bug:** A custom move-class is ignored, so list items may no longer animate when reordered.
- **Test:** uses a custom move class when keyed children reorder · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a custom move-class reorder test. The requested Vitest command passed (2 tests).
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-0830d886c3a2.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:243 · gap-ab0bbb60c9c9 · SonarQube: AaKVht54yNBwEFzw3XOz
- **Bug:** Horizontally reordered items jump in the wrong direction before moving into place.
- **Test:** inverts horizontal movement before playing reordered transitions · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a horizontal reorder test that checks the initial translations. The specified Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-ab0bbb60c9c9.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:244 · gap-309f25ec441e · SonarQube: AaKVht54yNBwEFzw3XO0
- **Bug:** Vertically reordered items jump in the wrong direction before moving into place.
- **Test:** inverts vertical movement before playing reordered transitions · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a vertical reorder test that checks the inverse translations before the move. The requested Vitest command passed all six tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-309f25ec441e.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:245 · gap-ecabcd6a3fd0 · SonarQube: AaKVht54yNBwEFzw3XO1
- **Bug:** Items moving only horizontally or only vertically no longer receive move animations.
- **Test:** adds the move class only to vertically displaced children · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a vertical-only movement test; the requested Vitest command passed all 7 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-ecabcd6a3fd0.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:261 · gap-4abb0add0297 · SonarQube: AaKVht54yNBwEFzw3XO2
- **Bug:** Reordered items can visibly animate toward the inverted starting position instead of being positioned there immediately.
- **Test:** disables transition duration while positioning reordered children · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a test checking that reordered children have zero transition duration at the inverted position. The requested Vitest command passed all 8 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-4abb0add0297.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:328 · gap-b1efabb1456c · SonarQube: AaKVht54yNBwEFzw3XO8
- **Bug:** When only the move class supplies a transform transition, reordering items no longer animates.
- **Test:** animates reordered items when only the move class defines the transform transition · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added one test for reordering when the move class alone supplies the transform transition. The requested Vitest command passed: 14 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-b1efabb1456c.json

#### packages/runtime-dom/src/components/TransitionGroup.ts:335 · gap-1acb8d114b37 · SonarQube: AaKVht54yNBwEFzw3XO9
- **Bug:** Each move check leaves a visible duplicate item in the group.
- **Test:** does not leave probe elements after repeated updates without move transitions · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a repeated-update test checking that move probes leave no duplicate elements. The requested Vitest command passed all 15 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-1acb8d114b37.json

### packages/compiler-core/src/babelUtils.ts

#### packages/compiler-core/src/babelUtils.ts:140 · gap-24099363c648 · SonarQube: AaKVnIz69kD6lmq--Zra
- **Bug:** Expressions using a function’s arguments can be compiled as accesses to the component context instead of the function’s arguments.
- **Test:** does not treat function arguments as a context reference · packages/compiler-core/src/babelUtils.nightproof.test.ts
- **Why this test:** Added one test for function arguments and ran the requested Vitest command; it passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-24099363c648.json

#### packages/compiler-core/src/babelUtils.ts:225 · gap-889ae0098717 · SonarQube: AaKVnIz69kD6lmq--Zrc
- **Bug:** References to locally declared functions and classes can be rewritten as component property accesses.
- **Test:** keeps declared functions and classes local to their block · packages/compiler-core/src/babelUtils.nightproof.test.ts
- **Why this test:** Added a test for references to locally declared functions and classes. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-889ae0098717.json

#### packages/compiler-core/src/babelUtils.ts:230 · gap-e5e712e917d6 · SonarQube: AaKVnIz69kD6lmq--Zrd
- **Bug:** A var declared in a switch case may be mistaken for a component property when referenced outside the switch.
- **Test:** visits switch var declarations when collecting enclosing block declarations · packages/compiler-core/src/babelUtils.nightproof.test.ts
- **Why this test:** Added a test for exported declaration collection with a switch-case var referenced outside the switch. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-e5e712e917d6.json

#### packages/compiler-core/src/babelUtils.ts:298 · gap-26db00b3ed51 · SonarQube: AaKVnIz69kD6lmq--Zre
- **Bug:** For a destructuring assignment targeting a member such as obj.value, the compiler can track value instead of obj, producing incorrect identifier rewriting.
- **Test:** extracts the root object of a destructuring member assignment · packages/compiler-core/src/babelUtils.nightproof.test.ts
- **Why this test:** Added a destructuring member-assignment test that distinguishes the root object from its property. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-26db00b3ed51.json

#### packages/compiler-core/src/babelUtils.ts:385 · gap-30784f513b2d · SonarQube: AaKVnIz69kD6lmq--Zrf
- **Bug:** A JSX member tag such as Components.Button can have the wrong part treated as a variable, producing incorrect compiled code.
- **Test:** treats only the object of a JSX member tag as a reference · packages/compiler-core/src/babelUtils.nightproof.test.ts
- **Why this test:** Added a JSX member-reference test; the requested Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-30784f513b2d.json

#### packages/compiler-core/src/babelUtils.ts:401 · gap-53e889132303 · SonarQube: AaKVnIz69kD6lmq--Zrg
- **Bug:** Private class names can be treated as variable references, potentially producing invalid compiled expressions for private fields.
- **Test:** does not visit private field names as variable references · packages/compiler-core/src/babelUtils.nightproof.test.ts
- **Why this test:** Added a private-field reference test; the requested Vitest command passed all six tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-53e889132303.json

#### packages/compiler-core/src/babelUtils.ts:433 · gap-94969b8b7c9d · SonarQube: AaKVnIz69kD6lmq--Zrh
- **Bug:** An external identifier used to initialize a private class field may not be resolved from the component context.
- **Test:** recognizes a private field initializer as a referenced identifier · packages/compiler-core/src/babelUtils.nightproof.test.ts
- **Why this test:** Added a test for an external identifier initializing a private class field. The requested Vitest command passed all 7 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-94969b8b7c9d.json

#### packages/compiler-core/src/babelUtils.ts:453 · gap-a7428145f312 · SonarQube: AaKVnIz79kD6lmq--Zri
- **Bug:** A loop label in a template expression can be rewritten as a component property, producing invalid JavaScript.
- **Test:** does not treat loop labels as component references · packages/compiler-core/src/babelUtils.nightproof.test.ts
- **Why this test:** Added a test that distinguishes a loop label from component references. The requested Vitest command passed all 8 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-a7428145f312.json

#### packages/compiler-core/src/babelUtils.ts:464 · gap-af737c5fb4ff · SonarQube: AaKVnIz79kD6lmq--Zrj
- **Bug:** Labels on break or continue statements can be rewritten as component properties, making the generated JavaScript invalid.
- **Test:** does not treat continue labels as component references · packages/compiler-core/src/babelUtils.nightproof.test.ts
- **Why this test:** Added a test that checks continue labels are not reported as component references. The prescribed Vitest command passed all 9 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-af737c5fb4ff.json

#### packages/compiler-core/src/babelUtils.ts:489 · gap-5fa958d128f2 · SonarQube: AaKVnIz79kD6lmq--Zrk
- **Bug:** When processing a local export with an alias, the exported name is treated as a reference instead of the local binding.
- **Test:** references the local binding rather than the alias in a local export · packages/compiler-core/src/babelUtils.nightproof.test.ts
- **Why this test:** Added a test distinguishing the local export binding from its alias. The requested Vitest command passed all 10 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-5fa958d128f2.json

#### packages/compiler-core/src/babelUtils.ts:527 · gap-7af76b528a83 · SonarQube: AaKVnIz79kD6lmq--Zrl
- **Bug:** An identifier used as an enum member initializer is not recognized as a reference, while the member name is incorrectly treated as one.
- **Test:** distinguishes enum member names from initializer references · packages/compiler-core/src/babelUtils.nightproof.test.ts
- **Why this test:** Added an enum member test covering both the member name and its initializer. The requested Vitest command passed all 11 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-7af76b528a83.json

#### packages/compiler-core/src/babelUtils.ts:532 · gap-ee543384973a · SonarQube: AaKVnIz79kD6lmq--Zrm
- **Bug:** Computed TypeScript property keys are missed as references, while ordinary property names are incorrectly treated as references.
- **Test:** distinguishes computed and ordinary TypeScript property keys · packages/compiler-core/src/babelUtils.nightproof.test.ts
- **Why this test:** Added a test for computed and ordinary TypeScript property keys. The requested Vitest command passed all 12 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-ee543384973a.json

### packages/runtime-core/src/vnode.ts

#### packages/runtime-core/src/vnode.ts:598 · gap-02a28776dbe4 · SonarQube: AaKVq6o-cw2ZqsRfmO-4
- **Bug:** A reused component vnode can miss updates or be unmounted incorrectly because the block tracks the original instead of its clone.
- **Test:** tracks the clone when a component vnode created in a block is reused · packages/runtime-core/src/vnode.nightproof.test.ts
- **Why this test:** Added a test verifying that a block tracks the reused component vnode’s clone. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-02a28776dbe4.json

#### packages/runtime-core/src/vnode.ts:649 · gap-2c75bfde1b9b · SonarQube: AaKVq6o-cw2ZqsRfmO-5
- **Bug:** In development, a component passed through a reactive object loses its implementation and fails to render correctly.
- **Test:** preserves the component implementation from a reactive object · packages/runtime-core/src/vnode.nightproof.test.ts
- **Why this test:** Added a test that checks a reactive component retains its original implementation. The requested test command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-2c75bfde1b9b.json

### packages/runtime-core/src/components/BaseTransition.ts

#### packages/runtime-core/src/components/BaseTransition.ts:157 · gap-cf351da23556 · SonarQube: AaKVtWaRKEsU7&#95;AKPQXI
- **Bug:** When a comment precedes the actual transition child, the visible child may not be rendered.
- **Test:** renders the transition child after a leading comment · packages/runtime-core/src/components/BaseTransition.nightproof.test.ts
- **Why this test:** Added a test for a visible transition child preceded by a comment. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-cf351da23556.json

#### packages/runtime-core/src/components/BaseTransition.ts:259 · gap-50a933efbe8e · SonarQube: AaKVtWaRKEsU7&#95;AKPQXJ
- **Bug:** Rapidly switching keyed children in in-out mode can leave an old element visible alongside its replacement.
- **Test:** removes the old keyed child when switching back before enter finishes · packages/runtime-core/src/components/BaseTransition.nightproof.test.ts
- **Why this test:** Added a keyed in-out transition test for switching back before entry completes. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-50a933efbe8e.json

#### packages/runtime-core/src/components/BaseTransition.ts:293 · gap-56cdf70fdea7 · SonarQube: AaKVtWaRKEsU7&#95;AKPQXK
- **Bug:** With a comment followed by one visible child, the transition can select the comment and display nothing.
- **Test:** shows a child added after a leading comment on update · packages/runtime-core/src/components/BaseTransition.nightproof.test.ts
- **Why this test:** Added an update-case test for a visible child following a comment. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-56cdf70fdea7.json

#### packages/runtime-core/src/components/BaseTransition.ts:308 · gap-83fc97dd9de5 · SonarQube: AaKVtWaRKEsU7&#95;AKPQXL
- **Bug:** In production, a transition with multiple children can display the last non-comment child instead of the first.
- **Test:** renders the first non-comment child in production with multiple children · packages/runtime-core/src/components/BaseTransition.nightproof.test.ts
- **Why this test:** Added a production-mode test for multiple transition children. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-83fc97dd9de5.json

#### packages/runtime-core/src/components/BaseTransition.ts:384 · gap-6fdf88511c10 · SonarQube: AaKVtWaRKEsU7&#95;AKPQXM
- **Bug:** When synchronous and asynchronous transition hooks are combined, the transition can finish before the asynchronous hook calls done.
- **Test:** waits for the asynchronous leave hook when mixed with a synchronous hook · packages/runtime-core/src/components/BaseTransition.nightproof.test.ts
- **Why this test:** Added a mixed synchronous/asynchronous leave-hook test. The requested Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-6fdf88511c10.json

#### packages/runtime-core/src/components/BaseTransition.ts:530 · gap-0df9b41cf8c2 · SonarQube: AaKVtWaRKEsU7&#95;AKPQXN
- **Bug:** During an out-in transition around KeepAlive, clearing the placeholder with an empty array can change how its cached child is handled.
- **Test:** clears the KeepAlive placeholder while preserving its cached child · packages/runtime-core/src/components/BaseTransition.nightproof.test.ts
- **Why this test:** Added a test for the out-in KeepAlive placeholder and cached-child reuse. The requested Vitest command passed all six tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-0df9b41cf8c2.json

#### packages/runtime-core/src/components/BaseTransition.ts:631 · gap-162ddc3d5e08 · SonarQube: AaKVtWaRKEsU7&#95;AKPQXO
- **Bug:** When multiple keyed fragments are flattened, changed bindings can remain stale because the children are not forced through a full diff.
- **Test:** updates bindings in flattened keyed fragments during optimized rendering · packages/runtime-core/src/components/BaseTransition.nightproof.test.ts
- **Why this test:** Added a test for changed bindings in flattened keyed fragments during optimized rendering. The requested Vitest command passed all seven tests. Unlike the earlier rejected candidate, this test exercises an optimized update where the full-diff bailout matters; the bug was not simulated, so its failure under the mutation remains for the Referee to determine.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-162ddc3d5e08.json

### packages/compiler-core/src/utils.ts

#### packages/compiler-core/src/utils.ts:327 · gap-133c416521d9 · SonarQube: AaKVwZagi3wRhyAgVwHX
- **Bug:** Case-distinct bound prop names can be mistaken for each other, causing compiler transforms to use the wrong binding.
- **Test:** matches static binding arguments with case-sensitive names · packages/compiler-core/src/utils.nightproof.test.ts
- **Why this test:** Added a case-sensitive static binding argument test. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-133c416521d9.json

#### packages/compiler-core/src/utils.ts:565 · gap-90c669ed5f9b · SonarQube: AaKVwZagi3wRhyAgVwHY
- **Bug:** A slot with a conditional branch that references a loop variable can be incorrectly treated as stable, leaving its displayed content stale.
- **Test:** detects a loop variable referenced in only one conditional branch · packages/compiler-core/src/utils.nightproof.test.ts
- **Why this test:** Added a test for a loop variable referenced in only one conditional branch. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-90c669ed5f9b.json

### packages/runtime-core/src/componentRenderUtils.ts

#### packages/runtime-core/src/componentRenderUtils.ts:267 · gap-df6136b253bd · SonarQube: AaKV0gdIHiPbx0a1QBUx
- **Bug:** Transitions on components with Teleport roots can fail to animate the teleported child.
- **Test:** inherits component transition hooks on the teleported child · packages/runtime-core/src/componentRenderUtils.nightproof.test.ts
- **Why this test:** Added a test for transition-hook inheritance on a teleported child. The specified Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-df6136b253bd.json

#### packages/runtime-core/src/componentRenderUtils.ts:276 · gap-7e90f28a73c4 · SonarQube: AaKV0gdIHiPbx0a1QBUy
- **Bug:** After a nested render, subsequent rendering work can lose the parent rendering context, affecting context-dependent features such as scope IDs.
- **Test:** restores the parent scope id after a nested component render · packages/runtime-core/src/componentRenderUtils.nightproof.test.ts
- **Why this test:** Added a test for restoring the parent scope ID after a nested render. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-7e90f28a73c4.json

#### packages/runtime-core/src/componentRenderUtils.ts:306 · gap-8e3eda7e8754 · SonarQube: AaKV0gdIHiPbx0a1QBUz
- **Bug:** In development, updates to a dynamic root alongside comments can use an outdated vnode and leave the rendered output stale.
- **Test:** keeps the dynamic root in sync with inherited attributes beside a comment · packages/runtime-core/src/componentRenderUtils.nightproof.test.ts
- **Why this test:** Added a test that checks the dynamic child is the updated root after attribute fallthrough beside a comment. The requested Vitest command passed all three tests; the Referee decides the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-8e3eda7e8754.json

#### packages/runtime-core/src/componentRenderUtils.ts:360 · gap-bfdc0ee47ffc · SonarQube: AaKV0gdIHiPbx0a1QBU0
- **Bug:** Model update listeners without a corresponding declared prop are incorrectly dropped instead of reaching the root.
- **Test:** falls through model listeners without a corresponding declared prop · packages/runtime-core/src/componentRenderUtils.nightproof.test.ts
- **Why this test:** Added a test for an undeclared model update listener falling through to the root. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-bfdc0ee47ffc.json

### packages/runtime-core/src/components/Teleport.ts

#### packages/runtime-core/src/components/Teleport.ts:34 · gap-9fc2faf65925 · SonarQube: AaKV2zInv2QS2ug&#95;pUa3
- **Bug:** A bare disabled attribute no longer disables Teleport, so its content appears in the target instead of inline.
- **Test:** renders a teleport with an empty disabled attribute inline · packages/runtime-core/src/components/Teleport.nightproof.test.ts
- **Why this test:** Added a test for an empty disabled attribute; the requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-9fc2faf65925.json

#### packages/runtime-core/src/components/Teleport.ts:37 · gap-65261de39c54 · SonarQube: AaKV2zInv2QS2ug&#95;pUa4
- **Bug:** A bare defer attribute no longer delays target resolution, so content can disappear when its target is rendered later in the same update.
- **Test:** resolves a later target when defer is an empty attribute · packages/runtime-core/src/components/Teleport.nightproof.test.ts
- **Why this test:** Added a test for an empty defer attribute with a target rendered later in the same update. The requested Vitest command passed (2 tests).
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-65261de39c54.json

#### packages/runtime-core/src/components/Teleport.ts:139 · gap-7c79abd789e9 · SonarQube: AaKV2zInv2QS2ug&#95;pUa5
- **Bug:** Content teleported into a MathML target is created in the wrong namespace and may not render as mathematical notation.
- **Test:** creates teleported content in the MathML target namespace · packages/runtime-core/src/components/Teleport.nightproof.test.ts
- **Why this test:** Added a MathML teleport namespace test. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-7c79abd789e9.json

### packages/compiler-dom/src/transforms/stringifyStatic.ts

#### packages/compiler-dom/src/transforms/stringifyStatic.ts:136 · gap-abeda3656407 · SonarQube: AaKV5MSzgDY9FuzkRhjb
- **Bug:** Cached nodes after a merged static chunk can use the wrong cache slots, causing incorrect content or updates.
- **Test:** keeps the cache slot of a node following a merged static chunk · packages/compiler-dom/src/transforms/stringifyStatic.nightproof.test.ts
- **Why this test:** Added a cache-slot regression test; the requested Vitest command passed. Unlike the rejected candidate, it checks a cached node after a five-node merged chunk: subtraction yields slot 1, while the specified addition would yield slot 9. The bug was not simulated.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-abeda3656407.json

#### packages/compiler-dom/src/transforms/stringifyStatic.ts:189 · gap-7603b40c683d · SonarQube: AaKV5MSzgDY9FuzkRhjc
- **Bug:** Static content with ARIA attributes may no longer be stringified; in affected builds this changes generated output and optimization behavior.
- **Test:** stringifies a chunk of elements with aria attributes · packages/compiler-dom/src/transforms/stringifyStatic.nightproof.test.ts
- **Why this test:** Added a test for stringifying a static chunk with ARIA attributes. The prescribed Vitest command passed; the Referee decides the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-7603b40c683d.json

#### packages/compiler-dom/src/transforms/stringifyStatic.ts:324 · gap-a4ee78ebbf08 · SonarQube: AaKV5MSzgDY9FuzkRhjd
- **Bug:** Comments inside stringified static content disappear from the rendered DOM.
- **Test:** preserves comments within stringified static elements · packages/compiler-dom/src/transforms/stringifyStatic.nightproof.test.ts
- **Why this test:** Added a test for comments inside stringified static elements. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-a4ee78ebbf08.json

#### packages/compiler-dom/src/transforms/stringifyStatic.ts:326 · gap-e5ada6892fbf · SonarQube: AaKV5MSzgDY9FuzkRhje
- **Bug:** Constant interpolated text in stringified static content appears in uppercase.
- **Test:** preserves the case and escapes constant interpolations in static content · packages/compiler-dom/src/transforms/stringifyStatic.nightproof.test.ts
- **Why this test:** Added one test for case preservation and HTML escaping in stringified constant interpolation. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-e5ada6892fbf.json

#### packages/compiler-dom/src/transforms/stringifyStatic.ts:330 · gap-502c15db28e2 · SonarQube: AaKV5MSzgDY9FuzkRhjf
- **Bug:** Text-call nodes inside stringified static content render no text.
- **Test:** preserves escaped text call content inside stringified elements · packages/compiler-dom/src/transforms/stringifyStatic.nightproof.test.ts
- **Why this test:** Added a test for escaped text-call content inside stringified static elements. The requested Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-502c15db28e2.json

#### packages/compiler-dom/src/transforms/stringifyStatic.ts:392 · gap-072fb02fdb9e · SonarQube: AaKV5MSzgDY9FuzkRhjg
- **Bug:** Scoped CSS no longer matches stringified static elements, so component-specific styles can disappear.
- **Test:** includes the scope ID on stringified static elements and descendants · packages/compiler-dom/src/transforms/stringifyStatic.nightproof.test.ts
- **Why this test:** Added a test for scope IDs on stringified elements and descendants. The requested Vitest command passed all six tests; the Referee decides the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-072fb02fdb9e.json

### packages/runtime-core/src/rendererTemplateRef.ts

#### packages/runtime-core/src/rendererTemplateRef.ts:42 · gap-5e1ea60f8bc9 · SonarQube: AaKV8FjhdFLeNZfj0-EH
- **Bug:** When a vnode has multiple dynamic refs, changing them can leave old refs populated or clear the wrong ref.
- **Test:** clears the previous second merged ref when only that ref changes · packages/runtime-core/src/rendererTemplateRef.nightproof.test.ts
- **Why this test:** Added one test that replaces only the second merged ref and checks that its old value is cleared while both current refs point to the element. It asserts only booleans, avoiding the earlier proxy-cloning error. The requested Vitest run passed (1/1).
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 2 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 3 (gpt-6.2-astra): CLOSED. Local trace: traces/gap-5e1ea60f8bc9.json

#### packages/runtime-core/src/rendererTemplateRef.ts:51 · gap-09765ce84922 · SonarQube: AaKV8FjhdFLeNZfj0-EI
- **Bug:** Unmounting an async component can leave its template ref pointing at the removed component.
- **Test:** clears an async loading component ref when its cached wrapper is removed · packages/runtime-core/src/rendererTemplateRef.nightproof.test.ts
- **Why this test:** Added a test for clearing a cached async loading component’s ref when its wrapper is removed. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-09765ce84922.json

#### packages/runtime-core/src/rendererTemplateRef.ts:55 · gap-db970c88f505 · SonarQube: AaKV8FjhdFLeNZfj0-EJ
- **Bug:** A cached async component restored by KeepAlive may not restore its component ref.
- **Test:** restores the inner ref for a kept-alive async vnode without the should-cache flag · packages/runtime-core/src/rendererTemplateRef.nightproof.test.ts
- **Why this test:** Added a test for restoring a cached async component ref when the kept-alive flag is set without the should-cache flag. The requested Vitest command passed all three tests. Unlike the rejected candidate, this test directly exercises the differing flag condition; the Referee must determine whether it fails with the bug.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-db970c88f505.json

#### packages/runtime-core/src/rendererTemplateRef.ts:155 · gap-c9bbac09fc23 · SonarQube: AaKV8FjhdFLeNZfj0-EK
- **Bug:** Removing one item from a v-for clears the entire associated ref array, including refs for items still on screen.
- **Test:** retains the unchanged list element in the ref array when its sibling is removed · packages/runtime-core/src/rendererTemplateRef.nightproof.test.ts
- **Why this test:** All four tests passed. The new test removes one keyed row and checks that the ref array still contains only the surviving element. The surviving row does not re-render, so re-registration cannot mask an array clear.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 2 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 3 (gpt-6.2-astra): CLOSED. Local trace: traces/gap-c9bbac09fc23.json

#### packages/runtime-core/src/rendererTemplateRef.ts:159 · gap-010f4c9e608c · SonarQube: AaKV8FjhdFLeNZfj0-EL
- **Bug:** The first element in a v-for string-ref collection is missing from the ref array.
- **Test:** includes the first element in a string ref collection · packages/runtime-core/src/rendererTemplateRef.nightproof.test.ts
- **Why this test:** Added a string-ref collection test that checks the first element. The requested Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Withdrawn.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-010f4c9e608c.json

### packages/compiler-core/src/transforms/transformExpression.ts

#### packages/compiler-core/src/transforms/transformExpression.ts:57 · gap-27d8be93fbe2 · SonarQube: AaKV&#95;1wFf2dBKbidfF7o
- **Bug:** A keyed v-for with v-memo can have its key expression processed twice, producing incorrect generated code.
- **Test:** prefixes a keyed v-for memo key only once · packages/compiler-core/src/transforms/transformExpression.nightproof.test.ts
- **Why this test:** Added a keyed v-for with v-memo test that checks the generated key expression. The specified Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-27d8be93fbe2.json

#### packages/compiler-core/src/transforms/transformExpression.ts:118 · gap-3937d4c129be · SonarQube: AaKV&#95;1wFf2dBKbidfF7p
- **Bug:** In browser development builds, expressions that are valid values but invalid function parameters can be reported as template errors.
- **Test:** accepts value expressions that are not parameters in browser development · packages/compiler-core/src/transforms/transformExpression.nightproof.test.ts
- **Why this test:** Added a browser-development test for a valid value expression that is not a valid parameter. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-3937d4c129be.json

#### packages/compiler-core/src/transforms/transformExpression.ts:226 · gap-00bdd98461ee · SonarQube: AaKV&#95;1wFf2dBKbidfF7q
- **Bug:** In non-inline compilation, an aliased prop reads the wrong property and can display undefined.
- **Test:** uses the original prop name for aliased props in non-inline compilation · packages/compiler-core/src/transforms/transformExpression.nightproof.test.ts
- **Why this test:** Added a non-inline compilation test for an aliased prop. The specified Vitest command passed all three tests. The prior type error is avoided by assigning the alias map separately; a typecheck was not run because only the specified command was permitted.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-00bdd98461ee.json

#### packages/compiler-core/src/transforms/transformExpression.ts:311 · gap-8d04b70612ee · SonarQube: AaKV&#95;1wFf2dBKbidfF7r
- **Bug:** In compatibility mode, filter helper references can be incorrectly prefixed and filters can fail at runtime.
- **Test:** keeps compatibility filter helpers local while prefixing their arguments · packages/compiler-core/src/transforms/transformExpression.nightproof.test.ts
- **Why this test:** Added a compatibility filter compilation test. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-8d04b70612ee.json

#### packages/compiler-core/src/transforms/transformExpression.ts:399 · gap-5a5927ee0a86 · SonarQube: AaKV&#95;1wFf2dBKbidfF7s
- **Bug:** A compound template expression using require can compile to &#95;ctx.require, causing module loading to fail.
- **Test:** keeps require unprefixed in compound template expressions · packages/compiler-core/src/transforms/transformExpression.nightproof.test.ts
- **Why this test:** Added a compound-expression test checking that require remains unprefixed while its argument is prefixed. The requested test command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-5a5927ee0a86.json

### packages/server-renderer/src/render.ts

#### packages/server-renderer/src/render.ts:154 · gap-bbe39447c674 · SonarQube: AaKWCJoXuEQoGrBC3phu
- **Bug:** Scoped styles may not apply to the root of a functional component without declared props in server-rendered HTML.
- **Test:** functional root without props retains a passed scoped style attribute · packages/server-renderer/src/render.nightproof.test.ts
- **Why this test:** Added a test for scoped-attribute fallthrough on a functional component without declared props. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-bbe39447c674.json

#### packages/server-renderer/src/render.ts:155 · gap-0bb3f75c0f52 · SonarQube: AaKWCJoXuEQoGrBC3phv
- **Bug:** Scope attributes passed through a functional component can have the wrong casing, so scoped styles may fail in case-sensitive environments.
- **Test:** functional root preserves the exact casing of a mixed-case scope attribute · packages/server-renderer/src/render.nightproof.test.ts
- **Why this test:** Added a test for scope-attribute casing on a functional component rendering a custom element. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-0bb3f75c0f52.json

#### packages/server-renderer/src/render.ts:170 · gap-ef361682b7ec · SonarQube: AaKWCJoXuEQoGrBC3phx
- **Bug:** When both render functions exist, the component-level renderer overrides the instance-specific renderer, potentially showing the wrong content.
- **Test:** instance SSR renderer takes precedence over component SSR renderer · packages/server-renderer/src/render.nightproof.test.ts
- **Why this test:** Added a renderer-precedence test with explicit parameter types, addressing the prior implicit-any refutation. All four tests pass with the prescribed Vitest command; that command does not type-check.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-ef361682b7ec.json

#### packages/server-renderer/src/render.ts:234 · gap-dcbefd92c4cc · SonarQube: AaKWCJoXuEQoGrBC3phw
- **Bug:** A component without a template or render function produces an extra empty element instead of a placeholder comment.
- **Test:** component without a template or render function renders a placeholder comment · packages/server-renderer/src/render.nightproof.test.ts
- **Why this test:** Added a test for the placeholder comment; the requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-dcbefd92c4cc.json

#### packages/server-renderer/src/render.ts:269 · gap-f6b4a7583160 · SonarQube: AaKWCJoXuEQoGrBC3phy
- **Bug:** Fragments with multiple slot scope IDs emit a combined invalid scope attribute, breaking scoped slot styling.
- **Test:** fragment renders multiple slot scope IDs as separate attributes · packages/server-renderer/src/render.nightproof.test.ts
- **Why this test:** Added a fragment test asserting that multiple slot scope IDs render as separate attributes. The requested Vitest command passed all 5 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-f6b4a7583160.json

#### packages/server-renderer/src/render.ts:437 · gap-f051e067574d · SonarQube: AaKWCJoXuEQoGrBC3phz
- **Bug:** A Teleport disabled with a bare disabled attribute renders at its target instead of remaining in place.
- **Test:** bare disabled teleport renders its children in place · packages/server-renderer/src/render.nightproof.test.ts
- **Why this test:** Added a bare-disabled Teleport test covering both in-place output and the target buffer. The prior refutation concerned an h(Teleport, …) overload; this test uses createVNode instead. The requested Vitest command passed all 6 tests; a separate typecheck was not permitted by the command restriction.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-f051e067574d.json

### packages/runtime-core/src/customFormatter.ts

#### packages/runtime-core/src/customFormatter.ts:17 · gap-8c9f4f805632 · SonarQube: AaKUR87li3wRhyAgAIFF
- **Bug:** Vue's custom console formatting is disabled in development builds.
- **Test:** registers the Vue console formatter in development · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a development-mode formatter registration test. The targeted test passes with Vitest.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published on an earlier night.
- **Trail:** Pass 1 (unknown): CLOSED. Local trace: traces/gap-8c9f4f805632.json

#### packages/runtime-core/src/customFormatter.ts:38 · gap-be5c99b57d11 · SonarQube: AaKUR87li3wRhyAgAIFG
- **Bug:** Ordinary refs no longer display their Ref label and value in the console.
- **Test:** formats an ordinary ref with its label and value · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for an ordinary ref’s formatter label and value. Both tests pass using the local Vitest binary; the pnpm command fails because its configured pnpm installation is missing.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published on an earlier night.
- **Trail:** Pass 1 (unknown): CLOSED. Local trace: traces/gap-be5c99b57d11.json

#### packages/runtime-core/src/customFormatter.ts:41 · gap-809fdd1ea990 · SonarQube: AaKUR87li3wRhyAgAIFH
- **Bug:** A ref's console preview shows the ref object rather than its contained value.
- **Test:** previews the contained object of a ref · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for an object-valued ref’s console preview. The targeted test file passes (3 tests).
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published on an earlier night.
- **Trail:** Pass 1 (unknown): CLOSED. Local trace: traces/gap-809fdd1ea990.json

#### packages/runtime-core/src/customFormatter.ts:55 · gap-1dd28137ba21 · SonarQube: AaKUR87li3wRhyAgAIFI
- **Bug:** Shallow and deep reactive objects are labeled the wrong way around in the console.
- **Test:** labels shallow and deep reactive objects correctly in the console · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for shallow and deep reactive console labels. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-1dd28137ba21.json

#### packages/runtime-core/src/customFormatter.ts:64 · gap-0252f1ff3ef9 · SonarQube: AaKUR87li3wRhyAgAIFJ
- **Bug:** Shallow and deep readonly objects are labeled the wrong way around in the console.
- **Test:** labels shallow and deep readonly objects correctly in the console · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for shallow and deep readonly console labels. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-0252f1ff3ef9.json

#### packages/runtime-core/src/customFormatter.ts:73 · gap-2b0d3419eb28 · SonarQube: AaKUR87li3wRhyAgAIFK
- **Bug:** Vue component entries cannot be expanded to inspect their props and state using the custom formatter.
- **Test:** allows Vue component entries to be expanded · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added an expansion test for Vue component entries. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-2b0d3419eb28.json

#### packages/runtime-core/src/customFormatter.ts:88 · gap-4adfebd80421 · SonarQube: AaKWGBYv5&#95;2nYtjw6iT1
- **Bug:** Components with declared props no longer show their props section in the console.
- **Test:** includes object-declared boolean props in the component console preview · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for an object-declared boolean prop in the console preview. The requested Vitest command passed all 13 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-4adfebd80421.json

#### packages/runtime-core/src/customFormatter.ts:89 · gap-9b1e8569acd1 · SonarQube: AaKUqO88J7EgO8WEww4F
- **Bug:** The props section displays component data instead of the component's actual props.
- **Test:** shows component props rather than data in the props block · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test distinguishing component props from data. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-9b1e8569acd1.json

#### packages/runtime-core/src/customFormatter.ts:91 · gap-72e4bdb6e573 · SonarQube: AaKWGBYv5&#95;2nYtjw6iT2
- **Bug:** Values returned from setup disappear from the component's console display.
- **Test:** renders multiple setup return values in the component console body · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for multiple setup values in the component console display. The requested Vitest command passed all 14 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-72e4bdb6e573.json

#### packages/runtime-core/src/customFormatter.ts:92 · gap-b06319778920 · SonarQube: AaKUR87li3wRhyAgAIFM
- **Bug:** The setup section displays data properties instead of values returned from setup.
- **Test:** shows setup state rather than data in the setup block · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a setup-block behavior test; the requested Vitest command passed all five tests. The Referee will decide the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-b06319778920.json

#### packages/runtime-core/src/customFormatter.ts:94 · gap-216928cd370d · SonarQube: AaKUR87li3wRhyAgAIFN
- **Bug:** Components with data properties lose their data section in the console formatter.
- **Test:** shows component data properties in the data block · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test asserting that component data properties appear in the formatter’s data block. The requested Vitest command passed all six tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-216928cd370d.json

#### packages/runtime-core/src/customFormatter.ts:95 · gap-784f20bc723a · SonarQube: AaKWGBYv5&#95;2nYtjw6iT3
- **Bug:** The data section displays props instead of the component's data properties.
- **Test:** keeps distinct prop values out of the component data section · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test distinguishing component data from props in the formatter’s data section. The requested Vitest command passed all 15 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-784f20bc723a.json

#### packages/runtime-core/src/customFormatter.ts:97 · gap-5fe272eef881 · SonarQube: AaKUR87li3wRhyAgAIFO
- **Bug:** The computed section shows methods instead of computed properties.
- **Test:** shows computed properties instead of methods in the computed block · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test distinguishing computed properties from methods in the formatter. The requested Vitest command passed all 7 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-5fe272eef881.json

#### packages/runtime-core/src/customFormatter.ts:99 · gap-2e69fd5ae078 · SonarQube: AaKWGBYv5&#95;2nYtjw6iT4
- **Bug:** The computed section displays data properties instead of computed values.
- **Test:** keeps data properties out of a populated computed section · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test distinguishing computed values from data properties. The requested Vitest command passed all 16 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-2e69fd5ae078.json

#### packages/runtime-core/src/customFormatter.ts:101 · gap-6f9973f5683a · SonarQube: AaKUR87li3wRhyAgAIFP
- **Bug:** Injected values are missing from the injected section unless their names also occur in the provide option.
- **Test:** shows injected values even when they are not provided by the component · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added one test for injected values whose names differ from provided values. The requested Vitest command passed all 8 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-6f9973f5683a.json

#### packages/runtime-core/src/customFormatter.ts:103 · gap-15ea5b0b6a82 · SonarQube: AaKWGBYv5&#95;2nYtjw6iT5
- **Bug:** The injected section displays props instead of injected values.
- **Test:** renders injected values separately from populated props · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test distinguishing injected values from populated props. The specified Vitest command passed: 17 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-15ea5b0b6a82.json

#### packages/runtime-core/src/customFormatter.ts:116 · gap-f09c81b597bc · SonarQube: AaKWGBYv5&#95;2nYtjw6iT6
- **Bug:** The internal instance entry expands to the parent component rather than the component being inspected.
- **Test:** expands the internal entry to the inspected component instance · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test asserting that the internal entry references the inspected instance, not its distinct parent. The requested Vitest command passed all 18 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-f09c81b597bc.json

#### packages/runtime-core/src/customFormatter.ts:141 · gap-1ae8e29738c6 · SonarQube: AaKUR87li3wRhyAgAIFQ
- **Bug:** Each component state section shows at most one property, hiding the rest.
- **Test:** shows every property in a component data section · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test checking that both properties in a component data section are displayed. The requested Vitest command passed all 9 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-1ae8e29738c6.json

#### packages/runtime-core/src/customFormatter.ts:146 · gap-595a110bf383 · SonarQube: AaKWGBYv5&#95;2nYtjw6iT7
- **Bug:** Component properties display their names again instead of their values.
- **Test:** expands object-valued component props rather than repeating their names · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for an object-valued component prop. The requested Vitest command passed all 19 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-595a110bf383.json

#### packages/runtime-core/src/customFormatter.ts:155 · gap-ba3a72436851 · SonarQube: AaKWGBYv5&#95;2nYtjw6iT8
- **Bug:** Numbers in component and ref previews appear with their sign reversed.
- **Test:** preserves positive and negative numeric ref previews · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for positive and negative numeric ref previews. The requested Vitest command passed: 20 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-ba3a72436851.json

#### packages/runtime-core/src/customFormatter.ts:157 · gap-35c6d8be7581 · SonarQube: AaKUR87li3wRhyAgAIFR
- **Bug:** Long string values are truncated in component and ref previews.
- **Test:** preserves long escaped strings in ref and component previews · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for long escaped strings in ref and component previews. The requested Vitest command passed all 10 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-35c6d8be7581.json

#### packages/runtime-core/src/customFormatter.ts:159 · gap-44b6fc50a6c6 · SonarQube: AaKWGBYv5&#95;2nYtjw6iT9
- **Bug:** Boolean values in component and ref previews appear inverted.
- **Test:** preserves both boolean values in ref previews · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for both boolean ref previews. The requested test command passed (21 tests).
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-44b6fc50a6c6.json

#### packages/runtime-core/src/customFormatter.ts:161 · gap-df66be626086 · SonarQube: AaKWGBYv5&#95;2nYtjw6iT-
- **Bug:** Object-valued component properties and ref values expand as empty objects.
- **Test:** expands a ref containing an object to its original value · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for expanding an object-valued ref. The requested Vitest command passed: 22 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-df66be626086.json

#### packages/runtime-core/src/customFormatter.ts:163 · gap-302d111a2864 · SonarQube: AaKWGBYv5&#95;2nYtjw6iT&#95;
- **Bug:** Null, undefined, and other fallback values all appear as undefined in previews.
- **Test:** renders null and other fallback values in ref previews · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a fallback-value preview test; the requested Vitest command passed all 23 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-302d111a2864.json

#### packages/runtime-core/src/customFormatter.ts:184 · gap-aa4ab70fffa7 · SonarQube: AaKWGBYv5&#95;2nYtjw6iUB
- **Bug:** Array-style inject declarations generally no longer appear in the injected section.
- **Test:** only shows declared keys when an inject array contains inject · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for an inject array containing the key 'inject'; the specified Vitest command passed all 25 tests. The Referee decides the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-aa4ab70fffa7.json

#### packages/runtime-core/src/customFormatter.ts:189 · gap-e0b21f33724e · SonarQube: AaKUqO88J7EgO8WEww4G
- **Bug:** Computed and injected properties inherited through extends are omitted from their component sections.
- **Test:** shows computed and injected properties inherited through extends · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for computed and injected properties inherited through extends. The specified Vitest command passed all 11 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-e0b21f33724e.json

#### packages/runtime-core/src/customFormatter.ts:192 · gap-8a81bb0286d8 · SonarQube: AaKWGBYv5&#95;2nYtjw6iUA
- **Bug:** Computed and injected properties supplied by mixins disappear from their console sections.
- **Test:** shows computed and injected properties supplied by mixins · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for computed and injected mixin properties in the formatter. The requested Vitest command passed all 24 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-8a81bb0286d8.json

#### packages/runtime-core/src/customFormatter.ts:201 · gap-c0cc69230c04 · SonarQube: AaKWGBYv5&#95;2nYtjw6iUC
- **Bug:** Ordinary refs are labeled ComputedRef, while computed refs are labeled Ref.
- **Test:** distinguishes ordinary refs from computed refs in console headers · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test distinguishing ordinary and computed ref labels. The specified Vitest command passed all 26 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-c0cc69230c04.json

#### packages/runtime-core/src/customFormatter.ts:208 · gap-84bb33498523 · SonarQube: AaKUqO88J7EgO8WEww4H
- **Bug:** Existing custom console formatters stop working when Vue installs its formatter.
- **Test:** keeps existing console formatters when installing the Vue formatter · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test that verifies Vue preserves an existing console formatter when installing its own. The requested Vitest command passed all 12 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-84bb33498523.json

#### packages/runtime-core/src/customFormatter.ts:208 · gap-0fd2ad73ed03 · SonarQube: AaKWGBYv5&#95;2nYtjw6iUD
- **Bug:** When another console formatter is already registered, Vue's formatter is not installed, so Vue objects lose their custom previews.
- **Test:** previews a ref after another console formatter is registered · packages/runtime-core/src/customFormatter.nightproof.test.ts
- **Why this test:** Added a test for ref previews when another console formatter is registered. The specified Vitest command passed all 27 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-0fd2ad73ed03.json

### packages/reactivity/src/watch.ts

#### packages/reactivity/src/watch.ts:172 · gap-a7d27575d14f · SonarQube: AaKWNdTnuEQoGrBC6O9C
- **Bug:** In a mixed array of watch sources, mutations to a reactive object can fail to invoke the callback.
- **Test:** calls a mixed-source watcher when its reactive source mutates · packages/reactivity/src/watch.nightproof.test.ts
- **Why this test:** Added a mixed-source watcher test; the requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-a7d27575d14f.json

#### packages/reactivity/src/watch.ts:180 · gap-bfd8e5cbc598 · SonarQube: AaKWNdTnuEQoGrBC6O9D
- **Bug:** A getter in an array of watch sources is passed to the callback as a function instead of being evaluated, and its dependencies are not tracked.
- **Test:** evaluates and tracks a getter in an array of watch sources · packages/reactivity/src/watch.nightproof.test.ts
- **Why this test:** Added a test for evaluating and tracking a getter in an array of watch sources. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-bfd8e5cbc598.json

#### packages/reactivity/src/watch.ts:267 · gap-bb11b65e547d · SonarQube: AaKWNdTnuEQoGrBC6O9E
- **Bug:** A watcher with multiple sources only invokes its callback when every source changes, rather than when any one changes.
- **Test:** calls a multiple-ref watcher when either ref changes independently · packages/reactivity/src/watch.nightproof.test.ts
- **Why this test:** Added a test for independently changing each of two watched refs. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-bb11b65e547d.json

### packages/runtime-core/src/components/KeepAlive.ts

#### packages/runtime-core/src/components/KeepAlive.ts:108 · gap-5aa7965a6ce3 · SonarQube: AaKWPaJxzAHrD9iMayvf
- **Bug:** During server-side rendering, only the first child appears when KeepAlive contains multiple children.
- **Test:** renders all children in the default slot on the server · packages/runtime-core/src/components/KeepAlive.nightproof.test.ts
- **Why this test:** Added an SSR test for multiple KeepAlive children. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-5aa7965a6ce3.json

#### packages/runtime-core/src/components/KeepAlive.ts:255 · gap-15f94d5d86cb · SonarQube: AaKWPaJxzAHrD9iMayvg
- **Bug:** Mutating an include or exclude array in place no longer prunes components that should be removed from the cache.
- **Test:** prunes an inactive cached component when its include array is mutated · packages/runtime-core/src/components/KeepAlive.nightproof.test.ts
- **Why this test:** Added a test for pruning an inactive cached component after an in-place include-array mutation. The specified Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-15f94d5d86cb.json

#### packages/runtime-core/src/components/KeepAlive.ts:312 · gap-7a147f6c98ed · SonarQube: AaKWPaJxzAHrD9iMayvh
- **Bug:** When exactly two children are passed to KeepAlive, the second child disappears instead of both being rendered.
- **Test:** mounts both components when the default slot has exactly two children · packages/runtime-core/src/components/KeepAlive.nightproof.test.ts
- **Why this test:** Added a test for mounting exactly two KeepAlive children. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-7a147f6c98ed.json

#### packages/runtime-core/src/components/KeepAlive.ts:425 · gap-067af5190387 · SonarQube: AaKWPaJxzAHrD9iMayvi
- **Bug:** A filter such as include="User" also caches a component named UserSettings, even though its name is not an exact match.
- **Test:** does not cache a component whose name only contains the include string · packages/runtime-core/src/components/KeepAlive.nightproof.test.ts
- **Why this test:** Added an exact-match include test; the requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-067af5190387.json

### packages/compiler-sfc/src/style/pluginScoped.ts

#### packages/compiler-sfc/src/style/pluginScoped.ts:17 · gap-259a2e7fd55d · SonarQube: AaKWRKTkf2dBKbidi&#95;Yn
- **Bug:** Components whose scope IDs share the first four characters can have colliding keyframe names, causing animations to use another component's keyframes.
- **Test:** keeps keyframes distinct for scope IDs with the same prefix · packages/compiler-sfc/src/style/pluginScoped.nightproof.test.ts
- **Why this test:** Added a test for distinct keyframe names and animation references when scope IDs share their first four characters. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-259a2e7fd55d.json

#### packages/compiler-sfc/src/style/pluginScoped.ts:170 · gap-705665d8524d · SonarQube: AaKWRKTkf2dBKbidi&#95;Yo
- **Bug:** Deep selectors inside an anchored functional pseudo can receive an extra scope attribute and fail to match child-component elements.
- **Test:** does not scope deep selectors inside an anchored functional pseudo · packages/compiler-sfc/src/style/pluginScoped.nightproof.test.ts
- **Why this test:** Added a test for an anchored functional pseudo containing a deep selector. The requested Vitest command passed; the Referee determines the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-705665d8524d.json

#### packages/compiler-sfc/src/style/pluginScoped.ts:357 · gap-3e056dd56b7c · SonarQube: AaKWRKTkf2dBKbidi&#95;Yp
- **Bug:** Deep selectors nested more than one level inside a functional pseudo are missed, causing the resulting scoped selector to match incorrectly.
- **Test:** preserves deep descendants nested inside multiple functional pseudos · packages/compiler-sfc/src/style/pluginScoped.nightproof.test.ts
- **Why this test:** Added a nested functional-pseudo test for deep selector scoping. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-3e056dd56b7c.json

### packages/runtime-dom/src/directives/vModel.ts

#### packages/runtime-dom/src/directives/vModel.ts:71 · gap-b17f18ef32c0 · SonarQube: AaKWTC5a5&#95;2nYtjw9DtL
- **Bug:** Text entered into a server-rendered textarea before hydration can be replaced by the initial model value.
- **Test:** preserves textarea text entered before hydration · packages/runtime-dom/src/directives/vModel.nightproof.test.ts
- **Why this test:** Added a textarea hydration test for text entered before hydration. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-b17f18ef32c0.json

#### packages/runtime-dom/src/directives/vModel.ts:73 · gap-6cb094057cc7 · SonarQube: AaKWTC5a5&#95;2nYtjw9DtK
- **Bug:** During hydration, a textarea with CRLF line endings can incorrectly overwrite its model with the browser-normalized text, even when the user has not edited it.
- **Test:** does not treat normalized textarea line endings as a hydration edit · packages/runtime-dom/src/directives/vModel.nightproof.test.ts
- **Why this test:** Added a hydration test for an unedited textarea with CRLF default text. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-6cb094057cc7.json

#### packages/runtime-dom/src/directives/vModel.ts:138 · gap-c2b0d2d0c95c · SonarQube: AaKWTC5a5&#95;2nYtjw9DtM
- **Bug:** A focused lazy-bound input can lose uncommitted typing when an unrelated update rerenders the component, and can ignore a genuine model change.
- **Test:** preserves focused lazy input until its model changes · packages/runtime-dom/src/directives/vModel.nightproof.test.ts
- **Why this test:** Added a focused lazy-input test covering unchanged and changed model values. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-c2b0d2d0c95c.json

#### packages/runtime-dom/src/directives/vModel.ts:446 · gap-36b9ce411442 · SonarQube: AaKWTC5a5&#95;2nYtjw9DtN
- **Bug:** Server-rendered dynamic selects are treated as text inputs, so their initial selection may be missing until hydration.
- **Test:** does not add a text value prop to a dynamic select during SSR · packages/runtime-dom/src/directives/vModel.nightproof.test.ts
- **Why this test:** Added a test for SSR props on a lowercase dynamic select. The requested Vitest command passed all four tests; the Referee will determine the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-36b9ce411442.json

### packages/runtime-core/src/hydrationStrategies.ts

#### packages/runtime-core/src/hydrationStrategies.ts:7 · gap-300e1fa93895 · SonarQube: AaKWVweAgDY9FuzkXCsj
- **Bug:** In browsers without requestIdleCallback, idle-hydrated components remain non-interactive for about ten seconds.
- **Test:** hydrates promptly using the idle callback fallback · packages/runtime-core/src/hydrationStrategies.nightproof.test.ts
- **Why this test:** Added a test for prompt hydration using the idle-callback fallback. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-300e1fa93895.json

#### packages/runtime-core/src/hydrationStrategies.ts:30 · gap-0190fc45fe8c · SonarQube: AaKWVweAgDY9FuzkXCsk
- **Bug:** By default, idle-hydrated components can hydrate much sooner during sustained activity, potentially causing visible jank.
- **Test:** uses a ten second default idle timeout · packages/runtime-core/src/hydrationStrategies.nightproof.test.ts
- **Why this test:** Added a test for the default idle callback timeout. The specified Vitest command passed: 2 tests passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published tonight.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-0190fc45fe8c.json



</details>

<details>
<summary>The night hour by hour · local time</summary>

- **Mon Dec 21 2026 00:00** · 20 jobs finished: close (11); hunt (3); list (3); publish (3)
- **Mon Dec 21 2026 01:00** · 35 jobs finished: close (20); hunt (5); list (5); publish (5)
- **Mon Dec 21 2026 02:00** · 33 jobs finished: close (16); hunt (6); list (6); publish (5)
- **Mon Dec 21 2026 03:00** · 43 jobs finished: close (35); hunt (3); list (3); publish (2)
- **Mon Dec 21 2026 04:00** · 35 jobs finished: close (23); publish (4); hunt (4); list (4)
- **Mon Dec 21 2026 05:00** · 36 jobs finished: close (21); hunt (5); publish (5); list (5)
  - 05:01 close:gap-90c669ed5f9b: Tirion run cancelled. Trying again in 1 seconds.
- **Mon Dec 21 2026 06:00** · 48 jobs finished: close (39); publish (3); hunt (3); list (3)
- **Mon Dec 21 2026 07:00** · 29 jobs finished: close (13); hunt (6); list (6); publish (4)
  - 07:35 close:gap-134a5b798204: Tirion did not complete (exit 1). Trying again in 1 seconds.
  - 07:37 close:gap-134a5b798204: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 07:39 close:gap-134a5b798204: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 07:39 close:gap-65510f409527: Tirion did not complete (exit 1). Trying again in 1 seconds.
  - 07:40 close:gap-134a5b798204: Tirion did not complete (exit 1). Gave up.
  - 07:40 close:gap-eb6d59ccb285: Tirion did not complete (exit 1). Trying again in 1 seconds.
  - 07:41 close:gap-65510f409527: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 07:42 close:gap-eb6d59ccb285: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 07:42 close:gap-65510f409527: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 07:43 close:gap-eb6d59ccb285: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 07:43 close:gap-65510f409527: Tirion did not complete (exit 1). Gave up.
  - 07:44 close:gap-eb6d59ccb285: Tirion did not complete (exit 1). Gave up.
  - 07:44 close:gap-4f6247f5d0c7: Tirion did not complete (exit 1). Trying again in 1 seconds.
  - 07:49 close:gap-4f6247f5d0c7: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 07:50 close:gap-4f6247f5d0c7: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 07:51 close:gap-2bd1f824494a: Tirion did not complete (exit 1). Trying again in 1 seconds.
  - 07:52 close:gap-4f6247f5d0c7: Tirion did not complete (exit 1). Gave up.
  - 07:52 close:gap-3766ecc61da2: Tirion did not complete (exit 1). Trying again in 1 seconds.
  - 07:53 close:gap-2bd1f824494a: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 07:53 close:gap-3766ecc61da2: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 07:54 close:gap-2bd1f824494a: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 07:54 close:gap-3766ecc61da2: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 07:55 close:gap-2bd1f824494a: Tirion did not complete (exit 1). Gave up.
  - 07:55 close:gap-3766ecc61da2: Tirion did not complete (exit 1). Gave up.
  - 07:56 close:gap-2cdee12c4518: Tirion did not complete (exit 1). Trying again in 1 seconds.
- **Mon Dec 21 2026 08:00** · 6 jobs finished: hunt (3); list (2); publish (1)
  - 08:01 close:gap-2cdee12c4518: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 08:02 close:gap-2cdee12c4518: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 08:03 close:gap-807c43cf48a7: Tirion did not complete (exit 1). Trying again in 1 seconds.
  - 08:03 close:gap-2cdee12c4518: Tirion did not complete (exit 1). Gave up.
  - 08:04 close:gap-08be230bb1ad: Tirion did not complete (exit 1). Trying again in 1 seconds.
  - 08:04 close:gap-807c43cf48a7: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 08:05 close:gap-08be230bb1ad: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 08:06 close:gap-807c43cf48a7: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 08:06 close:gap-08be230bb1ad: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 08:07 close:gap-807c43cf48a7: Tirion did not complete (exit 1). Gave up.
  - 08:07 close:gap-08be230bb1ad: Tirion did not complete (exit 1). Gave up.
  - 08:08 close:gap-0ee54f8ac2d3: Tirion did not complete (exit 1). Trying again in 1 seconds.
  - 08:08 close:gap-d7d2d57b5bc2: Tirion did not complete (exit 1). Trying again in 1 seconds.
  - 08:09 close:gap-0ee54f8ac2d3: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 08:10 close:gap-d7d2d57b5bc2: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 08:10 close:gap-0ee54f8ac2d3: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 08:11 close:gap-d7d2d57b5bc2: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 08:11 close:gap-0ee54f8ac2d3: Tirion did not complete (exit 1). Gave up.
  - 08:12 close:gap-b77d3d752b9c: Tirion did not complete (exit 1). Trying again in 1 seconds.
  - 08:12 close:gap-d7d2d57b5bc2: Tirion did not complete (exit 1). Gave up.
  - 08:13 close:gap-b77d3d752b9c: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 08:14 close:gap-c966fcaf5af6: Tirion did not complete (exit 1). Trying again in 1 seconds.
  - 08:14 close:gap-b77d3d752b9c: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 08:15 close:gap-c966fcaf5af6: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 08:15 close:gap-b77d3d752b9c: Tirion did not complete (exit 1). Gave up.
  - 08:16 close:gap-a29e95748561: Tirion did not complete (exit 1). Trying again in 1 seconds.
  - 08:17 close:gap-c966fcaf5af6: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 08:17 close:gap-a29e95748561: Tirion did not complete (exit 1). Trying again in 2 seconds.
  - 08:18 close:gap-c966fcaf5af6: Tirion did not complete (exit 1). Gave up.
  - 08:18 close:gap-a29e95748561: Tirion did not complete (exit 1). Trying again in 4 seconds.
  - 08:23 close:gap-a29e95748561: Tirion did not complete (exit 1). Gave up.
  - 08:26 close:gap-dc5bb99ce957: Tirion did not complete (exit 1). Trying again in 1 seconds.
close:gap-134a5b798204: Tirion did not complete (exit 1)
close:gap-65510f409527: Tirion did not complete (exit 1)
close:gap-eb6d59ccb285: Tirion did not complete (exit 1)
close:gap-4f6247f5d0c7: Tirion did not complete (exit 1)
close:gap-2bd1f824494a: Tirion did not complete (exit 1)
close:gap-3766ecc61da2: Tirion did not complete (exit 1)
close:gap-2cdee12c4518: Tirion did not complete (exit 1)
close:gap-807c43cf48a7: Tirion did not complete (exit 1)
close:gap-08be230bb1ad: Tirion did not complete (exit 1)
close:gap-0ee54f8ac2d3: Tirion did not complete (exit 1)
close:gap-d7d2d57b5bc2: Tirion did not complete (exit 1)
close:gap-b77d3d752b9c: Tirion did not complete (exit 1)
close:gap-c966fcaf5af6: Tirion did not complete (exit 1)
close:gap-a29e95748561: Tirion did not complete (exit 1)

</details>
