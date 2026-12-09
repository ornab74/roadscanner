# Encrypted job booklets — proposed application layer

**Status: design requirements, not implemented or cryptographically reviewed.**
The OpenSSH fork supplies transport policy. This document records the separate
application protection needed if jobs must remain confidential and authorized
through queues, storage, relays, backups or delayed execution.

## Objective and boundary

A booklet is an immutable, authenticated job bundle addressed to one execution
service. A service accepts typed, allowlisted operations after validating the
entire authorization unit. A language model may propose a job plan, but a
deterministic policy engine owns acceptance. The design does not provide an
arbitrary shell-command channel or an autonomous model-controlled executor.

Encrypt before the first intermediary that should not see the data. Only the
intended recipient should hold the corresponding decryption authority. If
the DigitalOcean VM is that recipient and performs the operation, plaintext
necessarily exists there. Protecting against the execution environment itself
would require a different computation/trust model, not an extra encoding step.

## Separation of responsibilities

| Responsibility | Owner | Required invariant |
| --- | --- | --- |
| Network transport | Reviewed OpenSSH | Required negotiated PQ KEX, peer authentication and AEAD |
| Recipient enrollment | Operator-controlled trust registry | Keys are bound to the intended service and epoch |
| Object encryption | Maintained envelope/streaming implementation selected after review | One defined wire format and unique key/nonce pairs |
| Producer authentication | Separate signing authority | A valid ciphertext alone cannot authorize a job |
| Authorization | Deterministic policy service | Intended recipient, scope, expiry and operation are allowed |
| Assembly | Bounded staging service | Complete authenticated bundle before execution |
| Replay/idempotency | Durable transactional ledger | A consumed operation cannot run again after recovery |
| Execution | Restricted service identity | Allowlisted typed operations with explicit resource limits |
| Audit | Separate log service/key | Decisions and identifiers without sensitive plaintext |

## Format requirements

Prefer an existing maintained encrypted-object or streaming-AEAD format that
can satisfy these requirements. Selecting that implementation and its exact
KEM/KDF/signature composition remains an explicit design decision. No new
handshake, combiner or security level is claimed by this document.

The authenticated manifest must bind a protocol/version, opaque booklet ID,
producer identity, recipient identity/key epoch, operation type, authorized
scope, creation/expiry policy, policy version, exact content length, chunk
count/order and a commitment to the complete contents. Encoding must be
canonical and unambiguous, with bounded field lengths and rejection of
unknown critical fields. Sensitive fields belong inside encrypted content;
AEAD associated data is authenticated but remains visible.

Each record must be inseparable from its manifest/booklet, recipient, record
type, sequence/index and key context. The receiver must reject missing,
appended, duplicate, cross-booklet or reordered records according to the
defined format. No chunk may cause an action before the complete job's
cryptographic and authorization checks have succeeded.

## AES-GCM lifecycle requirements

Use a maintained implementation with full-length authentication tags and
documented record/key usage limits. Allocate independent key contexts and
ensure that a key/nonce pair is never repeated, including across crashes,
parallel workers, retries, VM snapshots and cloned machines. A counter reset
is not safe merely because a process restarted. Retransmit immutable
ciphertext verbatim; changed content needs a fresh encryption allocation.

These are protocol obligations rather than an instruction to add arbitrary
randomness. AEAD alone does not provide replay prevention or access control.
Those limits, and rollback/nonce considerations, are documented in
[RFC 5116](https://www.rfc-editor.org/rfc/rfc5116.html).

## Authorization and recovery

Public recipient encryption keys normally allow anyone to produce a
ciphertext for that recipient. Require independently authenticated producers
and check their actual permission for the target operation. Keep transport,
envelope, producer-signing and audit keys separate, with documented rotation,
revocation, backup and incident-recovery behavior.

Persist job acceptance/consumption and coordinate it with side effects.
Explicitly define retry behavior when a worker crashes before, during or
after execution. Expiry does not prevent replays inside the allowed interval.
Avoid a promise of exactly-once execution across arbitrary external systems;
use operation-specific idempotency or transactional boundaries that can be
tested.

Static recipient-key envelope encryption does not automatically provide
forward secrecy after that private key is stolen. Use an established,
authenticated ephemeral-session design when that property is required. Do
not confuse recoverable encrypted archives with ephemeral session secrecy.
[RFC 9180, section 9.7](https://www.rfc-editor.org/rfc/rfc9180.html#section-9.7)
illustrates the static-recipient limitation; HPKE's name alone does not mean
post-quantum cryptography.

## LLMs, palette labels and physical randomness

| Idea | Useful role | Security claim that is not made |
| --- | --- | --- |
| LLM | Explain redacted policy failures, draft typed job plans and tests | Key entropy, signature verification, nonce allocation, decryption or final authorization |
| Color palette | Visual display of authenticated classification/policy IDs | Extra secret key bits or stronger AES/KEM security |
| Padding/grouping | Evaluated size buckets or bounded traffic shaping for a defined observer model | Hiding timing/volume automatically or increasing cipher key strength |
| Quantum random source | A separately validated local entropy input with health tests and defined failure behavior | A guarantee from the word quantum alone |
| Decoherence hardware | A separate research interface after hardware and measurable claims are specified | A replacement for the KEM/AEAD, remote erasure or an ability to hide plaintext from its executing host |

Model output and simulated quantum noise are not treated as secret entropy.
Use the platform's established cryptographic randomness interfaces. A proposed
physical entropy source must be evaluated under an appropriate model and
validation process, including conditioning and health testing; see
[NIST SP 800-90B](https://csrc.nist.gov/pubs/sp/800/90/b/final).

The inspected Roadscanner Python code publishes its palette metadata in the
envelope, and `ColorSync.sample()` assigns `entropy_norm` a constant `1.0`.
Those fields are not a measured min-entropy estimate. The existing Worker
derives KEM/signing key pairs from one retained report root; that is a
different custody boundary from an independent producer and recipient.
These source observations motivate explicit keys and policy boundaries in a
future booklet layer; they do not identify a deployed disclosure mechanism.

## Required acceptance work before implementation is activated

1. Select a maintained implementation and document its exact algorithm suite,
   interoperable format, threat model and key ownership.
2. Demonstrate rejection of altered content/context, wrong recipients and
   unauthorized/revoked producers before any execution.
3. Exercise missing/reordered/duplicate/appended/cross-booklet records and
   truncated bundles against the selected format's intended semantics.
4. Test retries, restarts and cloned state for nonce allocation safety and
   replay/idempotency behavior.
5. Bound incomplete bundles, record sizes, total work, memory and storage.
6. Confirm that models, telemetry, temporary files and audit records receive
   only their explicitly permitted nonsecret data.
7. Review the integrated protocol and perform an independent security review
   before treating the booklet channel as a production control.

ML-KEM establishes shared secrets and ML-DSA authenticates signed messages;
neither by itself specifies this application workflow. Parameter names such
as ML-KEM-1024 are not interchangeable SSH algorithm identifiers. See
[FIPS 203](https://csrc.nist.gov/pubs/fips/203/final) and
[FIPS 204](https://csrc.nist.gov/pubs/fips/204/final).
