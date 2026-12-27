# ADR 0011: Fermion stays parked behind its module

- **Status**: Superseded by [0032](0032-uploaded-video.md) on 2026-12-27: the owner gave up Fermion. Accepted on 2026-11-11.
  Its module, webhook and settings are removed (issue #45), and so are its values in the database (issue #113). The text
  below is the decision as it was.
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Related**: [System design](../start-here/01-system-design.md)

## Context

Fermion was chosen for video with DRM, live classes and coding labs. Testpress acquired
Fermion in May 2026; its announcement promises the same product and roadmap but says nothing
about the API or the coding labs. Most Fermion code in the repository is unused: there is no
upload flow, labs are placeholders, and the webhook accepts unauthenticated calls when its
secret is unset.

## Decision

Build nothing further on Fermion. Keep its module as the only place its types appear.
Make its webhook fail closed. Lessons use external video URLs and live sessions use external
meeting links until a vendor decision is made. The product direction's Horizon 2 plan for
coding exercises is in-browser runtimes, which need no vendor.

## Rejected

- **Deepening the Fermion integration now.** Vendor risk with no revenue depending on it.
- **Deleting the module.** It costs nothing parked and documents the seam.

## Consequences

- No DRM. Acceptable until a recorded catalogue is worth protecting.
- Live sessions depend on an external link fallback (issue old#53).

## Revisit when

Testpress publishes API commitments, or recorded content becomes a revenue line that needs
DRM. The vendor register is kept in Notion (Elluminar / Infrastructure & Vendors).
