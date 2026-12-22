## Needs you
- Review [pull request #4](https://github.com/Maulik176/nightproof-vue/pull/4).

## The night
- Ran unattended for 8 h 14 min, 00:16 to 08:31, no restarts.
- Finished work: 7 h 32 min. Lost 41 min to failed attempts: Tirion (58).
- 566 planted, 378 caught, 188 missed by the tests that ran.
- Tests: 180 proven, 163 published (17 still local). SonarQube gate passed.

## Best catches
- Content rendered through nested scoped slots can miss some scoped styles. — packages/runtime-core/src/renderer.ts:790
- Scoped styles associated with a nested slot fragment may not apply to its content. — packages/runtime-core/src/renderer.ts:1111
- When an ID already starts with data-v-, generated CSS variable names use the wrong scope ID, so bound styles may not apply. — packages/compiler-sfc/src/compileScript.ts:182

## What went wrong
- 44 waits: Tirion (44). 0 log holes.
- 14 gaps given up, 1 inconclusive, 8 not reached. Files not reached: 147.
- 23 weak tests rejected: passed even with the bug (13); failed type checking (9); Use a single directly named test (1).
- Ran on battery for part or all of the shift.
- Not run: e2e, e2e-browser (chromium), packages/reactivity/&#95;&#95;tests&#95;&#95;/computed.spec.ts.

112 cards only in report.md.

<details>
<summary>Proven tests by file</summary>

### packages/runtime-core/src/renderer.ts

#### packages/runtime-core/src/renderer.ts:790 · gap-cf27af0965cb · SonarQube: AaKUzOX6d-j9UU8pD3b7
- **Bug:** Content rendered through nested scoped slots can miss some scoped styles.
- **Test:** applies every nested slotted scope to rendered content · packages/runtime-core/src/renderer.nightproof.test.ts
- **Why this test:** Added a nested slot-scope test; the requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-cf27af0965cb.json

#### packages/runtime-core/src/renderer.ts:1111 · gap-ae0e1c704741 · SonarQube: AaKUzOX6d-j9UU8pD3b8
- **Bug:** Scoped styles associated with a nested slot fragment may not apply to its content.
- **Test:** applies nested slotted scopes to content added during an update · packages/runtime-core/src/renderer.nightproof.test.ts
- **Why this test:** Added an update-path test for nested slot scope IDs. The requested Vitest command passed both tests; the Referee determines the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-ae0e1c704741.json

### packages/compiler-sfc/src/compileScript.ts

#### packages/compiler-sfc/src/compileScript.ts:182 · gap-a04e8da818cc · SonarQube: AaKU1cRiPz3OZibHvrdO
- **Bug:** When an ID already starts with data-v-, generated CSS variable names use the wrong scope ID, so bound styles may not apply.
- **Test:** uses the unprefixed scope id for CSS variables when given a prefixed id · packages/compiler-sfc/src/compileScript.nightproof.test.ts
- **Why this test:** Added a test comparing generated script and style CSS variable names for a prefixed scope ID. The specified Vitest command passed. The earlier refutation is addressed: the compileStyle options include the required filename, though the permitted check does not separately type-check the test.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-a04e8da818cc.json

#### packages/compiler-sfc/src/compileScript.ts:436 · gap-ae33fd1f3584 · SonarQube: AaKU1cRiPz3OZibHvrdP
- **Bug:** With inline templates enabled and no template, a render function supplied in the normal script may be replaced by an empty generated render function.
- **Test:** preserves a normal script render when inlining without a template · packages/compiler-sfc/src/compileScript.nightproof.test.ts
- **Why this test:** Added a test for preserving a normal-script render with inline templates and no template. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-ae33fd1f3584.json

#### packages/compiler-sfc/src/compileScript.ts:927 · gap-45d8383c1b6b · SonarQube: AaKU1cRiPz3OZibHvrdR
- **Bug:** A setup variable named v gets a setter whose parameter shadows the variable, so template assignments to v do not update the setup state.
- **Test:** updates a setup let named v through its returned setter · packages/compiler-sfc/src/compileScript.nightproof.test.ts
- **Why this test:** Added a runtime test for assigning to a setup variable named v. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-45d8383c1b6b.json

#### packages/compiler-sfc/src/compileScript.ts:951 · gap-b621de5e49fc · SonarQube: AaKU1cRiPz3OZibHvrdQ
- **Bug:** An inlined template for a component with scoped styles is compiled without scoped-style handling, so its scoped CSS may not match.
- **Test:** passes scoped styles to the inlined SSR template compiler · packages/compiler-sfc/src/compileScript.nightproof.test.ts
- **Why this test:** Added a scoped-style inline SSR template test. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-b621de5e49fc.json

### packages/runtime-core/src/hydration.ts

#### packages/runtime-core/src/hydration.ts:178 · gap-9429deb27cb2 · SonarQube: AaKU4e6aHiPbx0a1CxWI
- **Bug:** An empty text node in a hydrated slot is placed after the following DOM node, so later text updates appear in the wrong order.
- **Test:** keeps an initially empty hydrated slot text before its following element · packages/runtime-core/src/hydration.nightproof.test.ts
- **Why this test:** Added a hydration test for updating empty slot text before a following element. The requested Vitest command passes. The prior VNode type error does not apply: this test mounts through createSSRApp rather than passing a VNode to hydrate; a separate type check was not permitted by the command restriction.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-9429deb27cb2.json

#### packages/runtime-core/src/hydration.ts:195 · gap-a44fb1e4962d · SonarQube: AaKU4e6aHiPbx0a1CxWJ
- **Bug:** When server and client text differ, intended leading or trailing spaces disappear from the corrected text.
- **Test:** preserves surrounding spaces when correcting mismatched hydrated text · packages/runtime-core/src/hydration.nightproof.test.ts
- **Why this test:** Added a hydration mismatch test that checks leading and trailing spaces are preserved. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-a44fb1e4962d.json

#### packages/runtime-core/src/hydration.ts:239 · gap-9c5775e87dbd · SonarQube: AaKU4e6aHiPbx0a1CxWK
- **Bug:** After hydrating static content wrapped in a fragment, the following sibling can be mismatched or removed because hydration resumes at the fragment's closing marker.
- **Test:** hydrates the sibling after fragment-wrapped static content in place · packages/runtime-core/src/hydration.nightproof.test.ts
- **Why this test:** Added a hydration test that checks the following sibling is preserved in place. The requested Vitest command passed all three tests; the Referee determines the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-9c5775e87dbd.json

#### packages/runtime-core/src/hydration.ts:561 · gap-3ba498e0d1ff · SonarQube: AaKU4e6aHiPbx0a1CxWL
- **Bug:** Click handlers on elements using the optimized hydration fast path do not run.
- **Test:** attaches click handlers during optimized production hydration · packages/runtime-core/src/hydration.nightproof.test.ts
- **Why this test:** Added an optimized hydration click-handler test; the requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-3ba498e0d1ff.json

#### packages/runtime-core/src/hydration.ts:692 · gap-8ace5d9c081c · SonarQube: AaKU4e6aHiPbx0a1CxWM
- **Bug:** Nested fragment content can lose outer slot scope IDs, so scoped styles that should apply to it no longer do.
- **Test:** applies outer and inner fragment slot scopes to missing hydrated children · packages/runtime-core/src/hydration.nightproof.test.ts
- **Why this test:** Added a nested-fragment hydration test for both slot scope IDs. The requested Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-8ace5d9c081c.json

### packages/compiler-core/src/transforms/transformElement.ts

#### packages/compiler-core/src/transforms/transformElement.ts:162 · gap-46f09cacd5b2 · SonarQube: AaKU8Hq&#95;cw2ZqsRfbfRZ
- **Bug:** A KeepAlive with two children no longer produces the compiler error explaining that only one child is allowed.
- **Test:** reports an error when KeepAlive has exactly two children · packages/compiler-core/src/transforms/transformElement.nightproof.test.ts
- **Why this test:** Added a test for the compiler error on exactly two KeepAlive children. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-46f09cacd5b2.json

#### packages/compiler-core/src/transforms/transformElement.ts:319 · gap-6b3534276735 · SonarQube: AaKU8Hq&#95;cw2ZqsRfbfRa
- **Bug:** A recursively referenced component using a kebab-case tag may fail to resolve itself.
- **Test:** marks a kebab-case recursive component as a self reference · packages/compiler-core/src/transforms/transformElement.nightproof.test.ts
- **Why this test:** Added a kebab-case self-reference test. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-6b3534276735.json

#### packages/compiler-core/src/transforms/transformElement.ts:932 · gap-869bf3d928c9 · SonarQube: AaKU8Hq&#95;cw2ZqsRfbfRb
- **Bug:** A custom directive with an argument but no value receives null for binding.value instead of undefined.
- **Test:** uses undefined for a custom directive argument without a value · packages/compiler-core/src/transforms/transformElement.nightproof.test.ts
- **Why this test:** Added a test of the exported directive-argument builder. It checks the placeholder directly, avoiding the code-generation error cited in the earlier refutation. The requested Vitest command passed all 3 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-869bf3d928c9.json

### packages/compiler-core/src/parser.ts

#### packages/compiler-core/src/parser.ts:329 · gap-cd351fa9fb68 · SonarQube: AaKU-6aStbCtXUxgJN7r
- **Bug:** Static class names are joined together, so class="first second" no longer applies the intended CSS classes.
- **Test:** preserves the separator between static class names · packages/compiler-core/src/parser.nightproof.test.ts
- **Why this test:** Added a test for the separator between static class names. The specified Vitest command passed; the Referee decides the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-cd351fa9fb68.json

### packages/runtime-dom/src/components/Transition.ts

#### packages/runtime-dom/src/components/Transition.ts:101 · gap-fba0b1ee821f · SonarQube: AaKVBx72Pz3OZibHyw92
- **Bug:** When transition hooks are merged into an array, only the first hook runs; effects from the other hooks are missing.
- **Test:** runs every merged before-enter hook in order · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a test for both merged before-enter hooks and their order. The reported type error is addressed by narrowing the hook to a function before calling it. The prescribed Vitest command passed; it does not independently type-check the test.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-fba0b1ee821f.json

#### packages/runtime-dom/src/components/Transition.ts:116 · gap-12f11cb7311e · SonarQube: AaKVBx72Pz3OZibHyw93
- **Bug:** If only one merged hook uses a completion callback, the transition may finish before that callback is called.
- **Test:** waits for the callback of one merged enter hook · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a test for merged enter hooks where only one accepts a completion callback. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-12f11cb7311e.json

#### packages/runtime-dom/src/components/Transition.ts:172 · gap-0d30672d370f · SonarQube: AaKVBx72Pz3OZibHyw94
- **Bug:** When separate enter and leave durations are supplied, the leave transition ends after the enter duration instead of its own duration.
- **Test:** uses the separate leave duration to finish a leave transition · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a leave-duration behaviour test. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-0d30672d370f.json

#### packages/runtime-dom/src/components/Transition.ts:261 · gap-e1c23b87f0c5 · SonarQube: AaKVBx72Pz3OZibHyw95
- **Bug:** Initial appearances use enter hooks and enter-to classes instead of the configured appear hook and appear-to classes.
- **Test:** uses appear hooks and classes for an initial appearance · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added an appearance-hook and class behavior test; the requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-e1c23b87f0c5.json

#### packages/runtime-dom/src/components/Transition.ts:302 · gap-777662777910 · SonarQube: AaKVBx72Pz3OZibHyw96
- **Bug:** Leaving elements never receive the leave-to class, so their intended exit animation may not play.
- **Test:** switches from the leave-from class to the leave-to class · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a test for the leave class change across animation frames. The requested Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-777662777910.json

#### packages/runtime-dom/src/components/Transition.ts:330 · gap-a8536c8ba36d · SonarQube: AaKVBx72Pz3OZibHyw97
- **Bug:** Separate enter and leave durations are swapped, causing transitions to finish at the wrong times.
- **Test:** finishes an enter transition at its own separate duration · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added an enter-duration behavior test; the requested Vitest command passed all six tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-a8536c8ba36d.json

#### packages/runtime-dom/src/components/Transition.ts:401 · gap-30c74300fe22 · SonarQube: AaKVBx72Pz3OZibHyw98
- **Bug:** A child element's transition-end event can prematurely finish its parent's transition, removing the parent or its transition classes too early.
- **Test:** ignores a bubbling child transition end until the parent ends · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a test that checks a bubbling child transition-end event does not finish the parent transition. The prescribed command passed all 7 tests; the Referee decides the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-30c74300fe22.json

#### packages/runtime-dom/src/components/Transition.ts:458 · gap-279fb1c6ba09 · SonarQube: AaKVBx72Pz3OZibHyw99
- **Bug:** When an element has a CSS transition but no CSS animation, Vue treats it as having no transition and finishes it immediately.
- **Test:** keeps a CSS-only enter transition active until its timeout · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a CSS-only transition timeout test. The requested Vitest command passed all 8 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-279fb1c6ba09.json

#### packages/runtime-dom/src/components/Transition.ts:488 · gap-ce659ee18e05 · SonarQube: AaKVBx72Pz3OZibHyw9-
- **Bug:** Fallback completion ignores CSS delays, so an element can be removed before a delayed exit animation finishes.
- **Test:** keeps a delayed CSS leave active until its fallback timeout · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a delayed leave-animation fallback test. The requested Vitest command passed all 9 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-ce659ee18e05.json

#### packages/runtime-dom/src/components/Transition.ts:498 · gap-736547c8747f · SonarQube: AaKVBx72Pz3OZibHyw9&#95;
- **Bug:** Computed CSS durations are treated as one-tenth their actual length, so fallback completion can remove an element before its animation finishes.
- **Test:** keeps an animation leave active until its computed duration elapses · packages/runtime-dom/src/components/Transition.nightproof.test.ts
- **Why this test:** Added a fallback-timing test for a one-second CSS animation. The requested Vitest command passed all 10 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-736547c8747f.json

### packages/runtime-core/src/componentProps.ts

#### packages/runtime-core/src/componentProps.ts:314 · gap-491f15daca2c · SonarQube: AaKVFupbPz3OZibHz0lO
- **Bug:** An optimized update to a kebab-case prop writes a separate key instead of updating the declared camelCase prop.
- **Test:** updates a declared camelCase prop from an optimized kebab-case prop · packages/runtime-core/src/componentProps.nightproof.test.ts
- **Why this test:** Added one test for an optimized kebab-case prop update; the requested Vitest command passed. No verdict was made.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-491f15daca2c.json

#### packages/runtime-core/src/componentProps.ts:643 · gap-c26d49082c71 · SonarQube: AaKVFupbPz3OZibHz0lP
- **Bug:** For a prop declared as &#91;String, Boolean&#93;, an empty attribute becomes true instead of remaining an empty string.
- **Test:** preserves an empty string when String precedes Boolean in prop types · packages/runtime-core/src/componentProps.nightproof.test.ts
- **Why this test:** Added a test for an empty prop with &#91;String, Boolean&#93;. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-c26d49082c71.json

### packages/runtime-core/src/components/Suspense.ts

#### packages/runtime-core/src/components/Suspense.ts:590 · gap-8dee8d99f137 · SonarQube: AaKVIE&#95;wd-j9UU8pIBfn
- **Bug:** A numeric timeout supplied as a string is ignored, so previously displayed content stays visible instead of switching to the fallback after the specified delay.
- **Test:** switches to fallback after a string timeout when replacing resolved content · packages/runtime-core/src/components/Suspense.nightproof.test.ts
- **Why this test:** Added a test for switching from resolved content to fallback after a string timeout. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-8dee8d99f137.json

#### packages/runtime-core/src/components/Suspense.ts:810 · gap-32f743b85fbe · SonarQube: AaKVIE&#95;wd-j9UU8pIBfo
- **Bug:** If fallback content changes during an out-in leave transition, the older fallback appears after the transition instead of the updated one.
- **Test:** mounts the latest fallback after an out-in leave finishes · packages/runtime-core/src/components/Suspense.nightproof.test.ts
- **Why this test:** Added a test for updated fallback content during an out-in leave transition. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-32f743b85fbe.json

#### packages/runtime-core/src/components/Suspense.ts:830 · gap-765e20354eb9 · SonarQube: AaKVIE&#95;wd-j9UU8pIBfp
- **Bug:** With an out-in transition, the fallback never appears after the old content leaves, leaving a blank area until the new content resolves.
- **Test:** shows the fallback immediately after an out-in leave while async content remains pending · packages/runtime-core/src/components/Suspense.nightproof.test.ts
- **Why this test:** Added an out-in transition test asserting that the fallback appears after leave completes while async content remains pending. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-765e20354eb9.json

#### packages/runtime-core/src/components/Suspense.ts:1173 · gap-711688ed2c10 · SonarQube: AaKVIE&#95;wd-j9UU8pIBfq
- **Bug:** A nested suspense explicitly configured with suspensible=false still makes its parent wait, so the parent fallback can remain visible longer than intended.
- **Test:** renders a nested fallback without holding the parent when suspensible is false · packages/runtime-core/src/components/Suspense.nightproof.test.ts
- **Why this test:** Added a nested Suspense test for suspensible=false. The requested test command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-711688ed2c10.json

### packages/compiler-core/src/codegen.ts

#### packages/compiler-core/src/codegen.ts:229 · gap-f6d25733dd6d · SonarQube: AaKVKmwHzAHrD9iMMxNM
- **Bug:** Source maps point one column too far left after generated newlines, making debugger locations inaccurate.
- **Test:** source map locates an interpolation after generated newlines · packages/compiler-core/src/codegen.nightproof.test.ts
- **Why this test:** Added a source-map test for an interpolation after generated newlines. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-f6d25733dd6d.json

#### packages/compiler-core/src/codegen.ts:594 · gap-2b7dddbc3539 · SonarQube: AaKVKmwHzAHrD9iMMxNN
- **Bug:** Generated imports fail on case-sensitive filesystems when an imported asset path contains uppercase letters.
- **Test:** module asset imports preserve uppercase path characters · packages/compiler-core/src/codegen.nightproof.test.ts
- **Why this test:** Added a test asserting that generated module imports preserve uppercase asset paths. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-2b7dddbc3539.json

### packages/compiler-ssr/src/transforms/ssrTransformElement.ts

#### packages/compiler-ssr/src/transforms/ssrTransformElement.ts:279 · gap-d2f6cfd4973e · SonarQube: AaKVMOpPtbCtXUxgMEKy
- **Bug:** A misplaced v-slot reports an unrelated missing v-if expression error.
- **Test:** reports a misplaced v-slot on a plain element · packages/compiler-ssr/src/transforms/ssrTransformElement.nightproof.test.ts
- **Why this test:** Added a test for the error code reported by a misplaced v-slot. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-d2f6cfd4973e.json

#### packages/compiler-ssr/src/transforms/ssrTransformElement.ts:367 · gap-9efee8efcf73 · SonarQube: AaKVMOpPtbCtXUxgMEKz
- **Bug:** An unsafe attribute name reports an unrelated missing teleport target error.
- **Test:** reports an unsafe bound attribute name as an SSR attribute error · packages/compiler-ssr/src/transforms/ssrTransformElement.nightproof.test.ts
- **Why this test:** Added a test using the exported SSR element transform with a directive that returns an unsafe attribute name. The requested Vitest command passes both tests; the earlier failing input was replaced.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-9efee8efcf73.json

### packages/compiler-core/src/tokenizer.ts

#### packages/compiler-core/src/tokenizer.ts:156 · gap-d86f3c810e17 · SonarQube: AaKVOtrjKEsU7&#95;AKG4rs
- **Bug:** A carriage return between attributes is treated as part of an attribute name rather than whitespace.
- **Test:** separates attribute names at a carriage return · packages/compiler-core/src/tokenizer.nightproof.test.ts
- **Why this test:** Added a test asserting that a carriage return separates attribute names. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-d86f3c810e17.json

#### packages/compiler-core/src/tokenizer.ts:470 · gap-ee695e1cbd8f · SonarQube: AaKVOtrjKEsU7&#95;AKG4rt
- **Bug:** A raw-text element containing consecutive less-than signs immediately before its closing tag may fail to close.
- **Test:** closes a script after a literal less-than sign in HTML mode · packages/compiler-core/src/tokenizer.nightproof.test.ts
- **Why this test:** The new test uses HTML mode so the second consecutive less-than sign must start the script closing tag. It checks that the first sign remains script text and the following paragraph is a sibling. Both tests passed on the original; the mutation was not run.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 2 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 3 (gpt-6.2-astra): CLOSED. Local trace: traces/gap-ee695e1cbd8f.json

#### packages/compiler-core/src/tokenizer.ts:875 · gap-4473c8216c8a · SonarQube: AaKVOtrjKEsU7&#95;AKG4ru
- **Bug:** Short comments such as &#60;&#33;--&#62; are not recognized as closed and may consume the rest of the template.
- **Test:** preserves elements following a short empty comment · packages/compiler-core/src/tokenizer.nightproof.test.ts
- **Why this test:** Added a test that checks a short empty comment closes before a following element. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-4473c8216c8a.json

### packages/runtime-dom/src/apiCustomElement.ts

#### packages/runtime-dom/src/apiCustomElement.ts:261 · gap-48d508abd0e0 · SonarQube: AaKVRJJhKEsU7&#95;AKHdA0
- **Bug:** An SSR custom element with a declarative shadow root fails to hydrate its existing content.
- **Test:** hydrates and updates existing declarative shadow content in an SSR custom element · packages/runtime-dom/src/apiCustomElement.nightproof.test.ts
- **Why this test:** Added an SSR shadow-root hydration test that checks node reuse and interactive updates. It captures warnings to address the earlier refutation. The requested Vitest command passed; the Referee must determine the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-48d508abd0e0.json

#### packages/runtime-dom/src/apiCustomElement.ts:538 · gap-293dc06b82bf · SonarQube: AaKVRJJhKEsU7&#95;AKHdA1
- **Bug:** Changing a custom element's key does not preserve the assigned key on its component vnode, potentially causing incorrect keyed update behavior.
- **Test:** preserves the mounted component when its custom element key changes · packages/runtime-dom/src/apiCustomElement.nightproof.test.ts
- **Why this test:** Added a custom-element key-change test that checks component and DOM preservation. The requested test command passed; the Referee determines the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-293dc06b82bf.json

#### packages/runtime-dom/src/apiCustomElement.ts:725 · gap-13247e26d813 · SonarQube: AaKVRJJhKEsU7&#95;AKHdA2
- **Bug:** Scoped :slotted CSS no longer matches slotted elements in custom elements rendered without a shadow root.
- **Test:** marks light DOM slot content and descendants for scoped slotted selectors · packages/runtime-dom/src/apiCustomElement.nightproof.test.ts
- **Why this test:** Added a test for scoped slotted selectors on light DOM content and descendants. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-13247e26d813.json

#### packages/runtime-dom/src/apiCustomElement.ts:729 · gap-d84507ced790 · SonarQube: AaKVRJJhKEsU7&#95;AKHdA3
- **Bug:** Scoped :slotted styles apply to the root slotted element but not to its nested elements.
- **Test:** marks deeply nested elements in a named light DOM slot · packages/runtime-dom/src/apiCustomElement.nightproof.test.ts
- **Why this test:** Added a named-slot test for a deeply nested element. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-d84507ced790.json

### packages/compiler-core/src/transforms/cacheStatic.ts

#### packages/compiler-core/src/transforms/cacheStatic.ts:143 · gap-5a32b3277b1b · SonarQube: AaKVT7m0cw2ZqsRfgvMp
- **Bug:** A v-for with one static child can reuse a cached vnode where a block is required, causing incorrect list rendering or updates.
- **Test:** keeps a static svg loop child as an uncached block · packages/compiler-core/src/transforms/cacheStatic.nightproof.test.ts
- **Why this test:** Added a test for a static SVG v-for child remaining an uncached block. The specified Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-5a32b3277b1b.json

#### packages/compiler-core/src/transforms/cacheStatic.ts:151 · gap-c1168e756dc3 · SonarQube: AaKVT7m0cw2ZqsRfgvMq
- **Bug:** A v-if branch with one static child can be cached instead of kept as a block, causing incorrect updates when the condition changes.
- **Test:** keeps a static svg conditional child as an uncached block · packages/compiler-core/src/transforms/cacheStatic.nightproof.test.ts
- **Why this test:** Added a test for a static SVG v-if child remaining an uncached block. The requested Vitest command passed both tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-c1168e756dc3.json

#### packages/compiler-core/src/transforms/cacheStatic.ts:318 · gap-4603d53f2083 · SonarQube: AaKVT7m0cw2ZqsRfgvMr
- **Bug:** A binding that depends on a local scope can be treated as static, causing repeated elements to retain the wrong bound value.
- **Test:** does not cache a loop child whose binding references the loop scope · packages/compiler-core/src/transforms/cacheStatic.nightproof.test.ts
- **Why this test:** Added a loop-scope binding cache test. The requested Vitest command passed all three tests. The test assumes a custom binding transform that emits no props.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-4603d53f2083.json

#### packages/compiler-core/src/transforms/cacheStatic.ts:433 · gap-9786b5ccbccb · SonarQube: AaKVT7m0cw2ZqsRfgvMs
- **Bug:** A generated property with a dynamic key can be treated as static, leaving an outdated attribute name or value on screen.
- **Test:** classifies a generated dynamic property key as non-constant · packages/compiler-core/src/transforms/cacheStatic.nightproof.test.ts
- **Why this test:** Added a test for a generated dynamic property key. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-9786b5ccbccb.json

#### packages/compiler-core/src/transforms/cacheStatic.ts:447 · gap-3db097f3de51 · SonarQube: AaKVT7m0cw2ZqsRfgvMt
- **Bug:** Props produced by normalization helpers can be cached despite depending on changing input, leaving classes or styles stale.
- **Test:** does not classify normalized dynamic class props as constant · packages/compiler-core/src/transforms/cacheStatic.nightproof.test.ts
- **Why this test:** Added a test for a normalization helper with a dynamic class argument. The specified Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-3db097f3de51.json

### packages/runtime-core/src/componentOptions.ts

#### packages/runtime-core/src/componentOptions.ts:606 · gap-a6c3ceb7ade3 · SonarQube: AaKVWyZEtbCtXUxgOjD5
- **Bug:** In production, a method called from an event handler can lose its component context, so it may fail to update the component's state.
- **Test:** updates the rendered count through a detached click method in production · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** The test disables development mode before mounting and passes the method itself as the click handler, so the rendered count depends on production method binding. The prescribed check passed (1/1); the bug was not simulated.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 3 (gpt-6.2-astra): CLOSED. Local trace: traces/gap-a6c3ceb7ade3.json

#### packages/runtime-core/src/componentOptions.ts:665 · gap-f7cad9d0da7a · SonarQube: AaKVWyZEtbCtXUxgOjD6
- **Bug:** Object-style computed getters that use this cannot read the component state correctly.
- **Test:** renders component state accessed through this in an object-style computed getter · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** Added a test for an object-style computed getter that reads component state through this. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-f7cad9d0da7a.json

#### packages/runtime-core/src/componentOptions.ts:672 · gap-56b3c9cd7fe4 · SonarQube: AaKVWyZEtbCtXUxgOjD7
- **Bug:** Writing to a writable computed property can fail when its setter uses this to update component state.
- **Test:** updates component state through a writable computed setter using this · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** Added a writable computed setter test that updates component state through this. The requested Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-56b3c9cd7fe4.json

#### packages/runtime-core/src/componentOptions.ts:760 · gap-a153791f1b11 · SonarQube: AaKVWyZEtbCtXUxgOjD8
- **Bug:** A parent assigning to an exposed child property sees the assignment silently ignored.
- **Test:** updates child state when a parent assigns an exposed property · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** Added a test for a parent assigning to an exposed child property. The requested Vitest command passed all four tests; the Referee will determine the verdict.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-a153791f1b11.json

#### packages/runtime-core/src/componentOptions.ts:824 · gap-28d030a7acc6 · SonarQube: AaKVWyZEtbCtXUxgOjD9
- **Bug:** Assigning to an injected ref through the component instance no longer updates the provider's ref.
- **Test:** writes through an injected ref when assigning on the component instance · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** Added a test that assigns to an injected ref through a component instance and checks the provider’s ref and rendered output. The requested Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-28d030a7acc6.json

#### packages/runtime-core/src/componentOptions.ts:902 · gap-5693549aab27 · SonarQube: AaKVWyZEtbCtXUxgOjD-
- **Bug:** A function-style Options API watcher runs immediately on initialization instead of waiting for the watched value to change.
- **Test:** defers a function-style options watcher until its value changes · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** Added a function-style watcher test that explicitly reaches the non-compat branch, checks that the watcher does not run on initialization, and verifies it runs after a change. This addresses the prior refutation’s likely branch-coverage gap; the prescribed test command passed all 6 tests. The Referee must determine whether it fails with the bug.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — The new test did not fail with the bug; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-5693549aab27.json

#### packages/runtime-core/src/componentOptions.ts:973 · gap-1107169a184c · SonarQube: AaKVWyZEtbCtXUxgOjD&#95;
- **Bug:** An expose option declared by an extended component can unexpectedly expose properties on the child component's public instance.
- **Test:** does not restrict the public instance using expose from an extended component · packages/runtime-core/src/componentOptions.nightproof.test.ts
- **Why this test:** Added a test for the public instance of a component extending an expose-declaring base. The requested test command passed all 7 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-1107169a184c.json

### packages/runtime-core/src/compat/global.ts

#### packages/runtime-core/src/compat/global.ts:186 · gap-fc762c8b3936 · SonarQube: AaKVcLJ0fV6pZh3aW3&#95;8
- **Bug:** Options passed to Vue.use are missing from object-style plugins.
- **Test:** forwards all Vue.use options to an object plugin install method · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test that checks object-style plugins receive all options passed to Vue.use. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-fc762c8b3936.json

#### packages/runtime-core/src/compat/global.ts:188 · gap-398f63d0c307 · SonarQube: AaKVcLJ0fV6pZh3aW3&#95;9
- **Bug:** Options passed to Vue.use are missing from function-style plugins.
- **Test:** forwards all Vue.use options to a function plugin · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a function-plugin options forwarding test; the requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-398f63d0c307.json

#### packages/runtime-core/src/compat/global.ts:194 · gap-7026a0fe0986 · SonarQube: AaKVcLJ0fV6pZh3aW3&#95;-
- **Bug:** Globally registered mixins no longer add their hooks or options to components.
- **Test:** registers the supplied global mixin and returns Vue · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test for forwarding a global mixin and returning Vue. The specified Vitest command passed all three tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-7026a0fe0986.json

#### packages/runtime-core/src/compat/global.ts:203 · gap-698b227a9907 · SonarQube: AaKVcLJ0fV6pZh3aW3&#95;&#95;
- **Bug:** Looking up a globally registered component returns undefined.
- **Test:** returns a globally registered component when looked up by name · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test for retrieving a registered component. The requested Vitest command passed all four tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-698b227a9907.json

#### packages/runtime-core/src/compat/global.ts:212 · gap-0aec6274034a · SonarQube: AaKVcLJ0fV6pZh3aW4AA
- **Bug:** Looking up a globally registered directive returns undefined.
- **Test:** returns a globally registered directive when looked up by name · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a directive registration and lookup test. The requested Vitest command passed all five tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-0aec6274034a.json

#### packages/runtime-core/src/compat/global.ts:228 · gap-3af584a71378 · SonarQube: AaKVcLJ0fV6pZh3aW4AB
- **Bug:** Extending an existing constructor loses its component options.
- **Test:** preserves component options when extending a constructor · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test for preserving component options when extending an existing constructor. The requested test command passed all six tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-3af584a71378.json

#### packages/runtime-core/src/compat/global.ts:251 · gap-bf89111280a3 · SonarQube: AaKVcLJ0fV6pZh3aW4AC
- **Bug:** Properties added to Vue.prototype are unavailable on instances of extended constructors.
- **Test:** inherits Vue prototype properties on extended constructor prototypes · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test for prototype-property inheritance by extended constructors. The requested Vitest command passed all 7 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-bf89111280a3.json

#### packages/runtime-core/src/compat/global.ts:260 · gap-81819dbd6c92 · SonarQube: AaKVcLJ0fV6pZh3aW4AD
- **Bug:** Inherited array-valued component options disappear from extended constructors.
- **Test:** copies inherited array options when extending a constructor · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test for copying an inherited array option into an extended constructor. It avoids the previously rejected lifecycle-hook array type; the specified Vitest command passed all 8 tests. No separate type-check was run because only that command was permitted.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-81819dbd6c92.json

#### packages/runtime-core/src/compat/global.ts:374 · gap-990982ff2ec4 · SonarQube: AaKVcLJ0fV6pZh3aW4AE
- **Bug:** Legacy plugins that add properties through app.prototype no longer expose them to components.
- **Test:** exposes properties installed by legacy app prototype plugins · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a legacy plugin prototype-property test. The requested Vitest command passed all 9 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-990982ff2ec4.json

#### packages/runtime-core/src/compat/global.ts:392 · gap-61b9b928b1b1 · SonarQube: AaKVcLJ0fV6pZh3aW4AF
- **Bug:** Global mixins registered on Vue are not applied to newly created apps.
- **Test:** copies Vue global mixins into newly initialized apps · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a test for copying a Vue global mixin into a newly initialized app. The requested Vitest command passed.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-61b9b928b1b1.json

#### packages/runtime-core/src/compat/global.ts:499 · gap-e9e484bbb67d · SonarQube: AaKVcLJ0fV6pZh3aW4AG
- **Bug:** Mounting with a selector targets the document body instead of the requested element.
- **Test:** mounts the legacy root inside the element matching the selector · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added one directly named test that verifies $mount renders inside the selected section rather than the document body. All 11 tests passed with the requested command.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): rejected — Type check failed in the new test file; Pass 2 (gpt-6.1-terra): rejected — Use a single directly named test; Pass 3 (gpt-6.2-astra): CLOSED. Local trace: traces/gap-e9e484bbb67d.json

#### packages/runtime-core/src/compat/global.ts:519 · gap-174bf8440f14 · SonarQube: AaKVcLJ0fV6pZh3aW4AH
- **Bug:** Mounting into a MathML container creates descendants in the SVG namespace instead of MathML.
- **Test:** mounts descendants in the MathML namespace inside a MathML container · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added a MathML mounting test; the requested Vitest command passes all 12 tests. The test supplies a MathMLElement compatibility shim for the test environment.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-174bf8440f14.json

#### packages/runtime-core/src/compat/global.ts:583 · gap-e4be5bed7cef · SonarQube: AaKVcLJ0fV6pZh3aW4AI
- **Bug:** Destroying an unmounted instance no longer runs its beforeDestroy hooks.
- **Test:** calls beforeDestroy when a legacy instance is destroyed before mounting · packages/runtime-core/src/compat/global.nightproof.test.ts
- **Why this test:** Added one test for beforeDestroy on an unmounted legacy instance. The requested Vitest command passed all 13 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-e4be5bed7cef.json

### packages/runtime-dom/src/components/TransitionGroup.ts

#### packages/runtime-dom/src/components/TransitionGroup.ts:124 · gap-fbc20406391a · SonarQube: AaKVht54yNBwEFzw3XO6
- **Bug:** When nested groups move together, inner items can animate the enclosing group's movement a second time.
- **Test:** does not animate nested items for their enclosing group movement · packages/runtime-dom/src/components/TransitionGroup.nightproof.test.ts
- **Why this test:** Added a nested-group movement test; the requested Vitest command passed all 12 tests.
- **Proof:** 3 passes on real code, fails with the bug, earlier gaps still caught. Published after the gate passed.
- **Trail:** Pass 1 (gpt-6.1-terra): CLOSED. Local trace: traces/gap-fbc20406391a.json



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

