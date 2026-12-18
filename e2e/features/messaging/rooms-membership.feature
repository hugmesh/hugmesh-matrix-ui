# MULTIUSER / CROSS-USER — room membership lifecycle: public join ALLOW,
# invite-only DENY→invited ALLOW, moderator kick revoking visibility, and the
# cross-tenant enumeration DENY with a REAL oracle (the room is proven to exist
# in tenant A by its member BEFORE the tenant-B absence is asserted — a 404 on
# a fabricated id proves nothing).
#
# The invite-only pair follows the honest-oracle rule end-to-end: the VICTIM
# (alice) creates the room through the real UI, its REAL id is captured from
# her rendered room list, she posts a secret message into it, and only then is
# the attacker's (bob's) DENY asserted — announced join rejection, room absent
# from his list, secret never rendered to him — followed by the invited ALLOW
# where the SAME secret becomes visible to him.
#
# Needs the live stack — @cluster keeps the feature dark by default.
@cluster
Feature: Room membership — join, invite, kick and cross-tenant enumeration
  As the Matrix remote
  I must grant room visibility exactly to current members
  So joining, inviting and kicking each change what a user can see

  Scenario: joining a public room grants timeline visibility (ALLOW)
    Given "e2e-matrix-2" has a seeded session in their own context
    When "e2e-matrix-2" has joined the shared public room in their context
    Then the shared public room is listed for "e2e-matrix-2"
    And "e2e-matrix-2" sees the shared public room timeline render in their context

  Scenario: an invite-only room denies an uninvited user, then admits them once invited
    Given "e2e-matrix" has a seeded session in their own context
    And "e2e-matrix" creates an invite-only room in their context
    And "e2e-matrix" sends a unique message "secret" in their new room
    And "e2e-matrix-2" has a seeded session in their own context
    When "e2e-matrix-2" attempts to join the captured room by id in their context
    Then "e2e-matrix-2" sees an announced join rejection
    And the captured room is not listed for "e2e-matrix-2"
    And "e2e-matrix-2" is denied the captured room history and the message "secret" is not shown
    When "e2e-matrix" invites "e2e-matrix-2" to their new room
    And "e2e-matrix-2" joins the captured room by id in their context
    Then the message "secret" appears in "e2e-matrix-2" timeline within 30 seconds

  # RACE-FREE ordering: the victim's OWN server-fetched room list drops the
  # room FIRST (his side of the revocation), THEN the post-kick message is
  # sent and proven to exist via the moderator's echo, and the final absence
  # is a FRESH server-answered history fetch — a kicked user can never receive
  # an in-room canary, so the oracle is the server's post-send response, not a
  # snapshot of a sync stream that may simply not have caught up yet.
  Scenario: a moderator kick revokes a member's room visibility
    Given "e2e-matrix-2" has a seeded session in their own context
    And "e2e-matrix-2" has joined the shared public room in their context
    And "e2e-matrix-mod" has a seeded session in their own context
    And "e2e-matrix-mod" has joined the shared public room in their context
    When "e2e-matrix-mod" kicks "e2e-matrix-2" from the shared public room
    Then the shared public room drops from "e2e-matrix-2" room list within 30 seconds
    When "e2e-matrix-mod" sends a unique message "after-kick" in the shared public room
    Then "e2e-matrix-mod" sees their message "after-kick" echoed in their own timeline within 30 seconds
    And a fresh history fetch never shows "e2e-matrix-2" the message "after-kick"

  Scenario: a tenant-b user cannot enumerate a tenant-a room that provably exists
    Given "e2e-matrix" has a seeded session in their own context
    And "e2e-matrix" has joined the shared public room in their context
    And the shared public room is listed for "e2e-matrix"
    When "e2e-tenant2-matrix" has a seeded session in their own context
    And "e2e-tenant2-matrix" requests the joined rooms in their context
    Then the shared public room is not listed for "e2e-tenant2-matrix"
