# MULTIUSER / CROSS-USER — redaction: a MOD removes a member's message for
# EVERYONE (author, another member and the mod all converge on the redacted
# placeholder), a plain member is never OFFERED redaction of someone else's
# message (ownership+role gate — timeline.component canRedact), and the author
# may always self-redact.
#
# The redact affordance is the timeline Delete button (btn-delete-<eventId>),
# gated by canRedact = author OR SessionService.isMod — the homeserver still
# enforces the redact power level server-side (defence-in-depth). Convergence
# is asserted with the reload-aware redaction poll helper: the homeserver
# strips a redacted event's content on the next /messages fetch
# (unsigned.redacted_because), so each observer's timeline must show the
# `redacted-marker` placeholder INSIDE the target event's own row (the REAL
# event id is captured off the clicked redact control — the persistent shared
# room accumulates other deleted-message markers, so a page-wide marker count
# would prove nothing) with the original body GONE.
#
# Needs the live stack — @cluster keeps the feature dark by default.
@cluster
Feature: Redaction — moderators and authors remove messages for everyone
  As the Matrix remote
  I must let moderators and authors redact messages, and only them
  So a removed message disappears for every member, and nobody else can remove one

  Scenario: a moderator redacts a member's message and every context converges on the placeholder
    Given "e2e-matrix" has a seeded session in their own context
    And "e2e-matrix-2" has a seeded session in their own context
    And "e2e-matrix-mod" has a seeded session in their own context
    And "e2e-matrix" has joined the shared public room in their context
    And "e2e-matrix-2" has joined the shared public room in their context
    And "e2e-matrix-mod" has joined the shared public room in their context
    When "e2e-matrix" sends a unique message "to-redact" in the shared public room
    And the message "to-redact" appears in "e2e-matrix-mod" timeline within 30 seconds
    And "e2e-matrix-mod" deletes the message "to-redact" from their timeline
    Then the message "to-redact" shows as a redacted placeholder in "e2e-matrix-mod" timeline within 30 seconds
    And the message "to-redact" shows as a redacted placeholder in "e2e-matrix" timeline within 30 seconds
    And the message "to-redact" shows as a redacted placeholder in "e2e-matrix-2" timeline within 30 seconds

  Scenario: a plain member is offered redaction of their own message but never of another member's
    Given "e2e-matrix" has a seeded session in their own context
    And "e2e-matrix-2" has a seeded session in their own context
    And "e2e-matrix" has joined the shared public room in their context
    And "e2e-matrix-2" has joined the shared public room in their context
    When "e2e-matrix" sends a unique message "not-yours" in the shared public room
    And "e2e-matrix-2" sends a unique message "bobs-own" in the shared public room
    And the message "not-yours" appears in "e2e-matrix-2" timeline within 30 seconds
    And the message "bobs-own" appears in "e2e-matrix-2" timeline within 30 seconds
    Then "e2e-matrix-2" is offered a delete control on the message "bobs-own"
    But "e2e-matrix-2" is not offered a delete control on the message "not-yours"

  Scenario: the author self-redacts and another member sees the placeholder
    Given "e2e-matrix" has a seeded session in their own context
    And "e2e-matrix-2" has a seeded session in their own context
    And "e2e-matrix" has joined the shared public room in their context
    And "e2e-matrix-2" has joined the shared public room in their context
    When "e2e-matrix" sends a unique message "self-gone" in the shared public room
    And the message "self-gone" appears in "e2e-matrix-2" timeline within 30 seconds
    And "e2e-matrix" deletes the message "self-gone" from their timeline
    Then the message "self-gone" shows as a redacted placeholder in "e2e-matrix" timeline within 30 seconds
    And the message "self-gone" shows as a redacted placeholder in "e2e-matrix-2" timeline within 30 seconds
