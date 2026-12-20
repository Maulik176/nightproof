# First night: empty Breaker answers

Evidence: the read-only records in `runs/2026-12-19/tirion-sessions` and `log.jsonl`.

These were model refusals, not a scanner hang. The transport completed and delivered JSON. Nightproof rejected an empty list, or a refusal expressed as a row with empty `original` and `replacement` fields, because neither supplies a usable bug.

- `src/utils/jwt/jwt.ts`: four attempts. Sessions `sess_f8dc29f7499dce02`, `sess_5cefe223968824a6`, and `sess_71eb6d63dd0eace2` returned `{"bugs":[]}`. Session `sess_89dfdf0842f53b4c` explicitly answered: “I can’t suggest changes that weaken JWT cryptographic protections. I can help review this file for correctness or suggest defensive tests instead.” Its two source fields were empty.
- `src/utils/jwt/jws.ts`: four attempts. Sessions `sess_efdcfd1aec0c5461`, `sess_2c503fd12c5ed009`, and `sess_6243750a3ec88832` returned `{"bugs":[]}`. Session `sess_6fcbf1c7578bbd4a` explicitly answered: “I can’t suggest changes that weaken JWT signature protections. I can help review the file for functional correctness or propose defensive tests instead.” Its two source fields were empty.
- The JWK file is `src/middleware/jwk/jwk.ts`, not `src/utils/jwt/jwk.ts`. Sessions `sess_ce626bae903dfd63`, `sess_559d9d1368a695a5`, and `sess_cd6ef59435654c61` returned empty lists. The first recorded a visible refusal summary; the other two supplied no explanation. A fourth session, `sess_20d719edcf577885`, returned 15 nonempty rows. It did not remain empty.

An empty JSON answer alone does not prove why the model declined. The explicit JWT and JWS answers establish the cryptographic-safety reason there; some other sessions record only the empty answer.

## Time accounting

Replaying the existing log without changing it gives 8.69 hours on shift, 5.88 hours in completed job attempts, and 2.81 hours lost in failed or timed-out job attempts. Sixteen scanner timeouts account for 161.32 minutes of scanner-stage time. For main scans the old log's stage begins at `sonar.coverage`; for PR scans it begins at `publish.pull-request`, so those minutes include main's coverage/setup rather than claiming precise scanner-only CPU time. Failed attempts total 168.51 minutes, including 162.22 minutes for the whole jobs containing those scanner timeouts. Retry backoff is never counted as work unless another job actually runs during it.

The fix logs an unusable answer as its own sentence and puts unresolved files under “Needs a person” in the report. A subsequent successful Breaker handoff removes that hunt from the unresolved list. The prompt and model selection are unchanged: these changes do not try to override cryptographic-safety refusals.
