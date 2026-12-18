@cluster
Feature: Full-text message search is scoped to the searcher's own rooms
  As the Matrix remote
  I must return search results only from rooms the searcher can see
  So a private room's content is never discoverable through search by a non-member

  Scenario: a member finds their own message through search (ALLOW)
    Given "e2e-matrix" has a seeded session in their own context
    And "e2e-matrix" creates an invite-only room in their context
    And "e2e-matrix" sends a unique message "findable" in their new room
    When "e2e-matrix" searches for "findable" in their context
    Then "e2e-matrix" finds a search result for "findable" within 30 seconds

  # DENY: the SAME message, provably searchable by its own room's member
  # (asserted first, in this scenario, so the term's existence is beyond
  # doubt), is never surfaced to an outsider who was never invited — the
  # homeserver's /search only indexes rooms the caller has joined.
  Scenario: a non-member's search never surfaces a private room's provably-existing message (DENY)
    Given "e2e-matrix" has a seeded session in their own context
    And "e2e-matrix" creates an invite-only room in their context
    And "e2e-matrix" sends a unique message "hidden" in their new room
    And "e2e-tenant2-matrix" has a seeded session in their own context
    When "e2e-matrix" searches for "hidden" in their context
    Then "e2e-matrix" finds a search result for "hidden" within 30 seconds
    When "e2e-tenant2-matrix" searches for "hidden" in their context
    Then "e2e-tenant2-matrix" finds no search results for "hidden"
