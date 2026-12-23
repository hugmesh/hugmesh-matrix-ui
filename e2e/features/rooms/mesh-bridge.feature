Feature: The Meshtastic LoRa-mesh bridge is visible and honest about what it can prove
  As the Matrix remote
  I must mark every message that arrived over the radio with its provenance —
  and say plainly that a LoRa node id is not authenticated — while letting a
  member manage the radios claimed under their own name
  So a community can run a LoRa bridge without ever mistaking a radio's
  self-reported node id for an authenticated identity

  # OFFLINE (untagged): both surfaces are pure RENDER off server-held state, so
  # neither needs a live homeserver, BFF or bridge appservice — the
  # com.hugmesh.mesh content fragment on a timeline event and the
  # /bff/user/mesh-devices rows are SEEDED via route-fulfilment (the same
  # pattern read-receipts.feature's offline half uses).
  #
  # The room-settings bridge section is the third surface: its controls are
  # power-level gated, and the room's state (m.room.power_levels plus the
  # net.hugmesh.mesh.bridge event) is SEEDED the same way, so the allow/deny pair
  # below needs no homeserver either.
  #
  # One mesh surface stays UNCOVERED here (listed in e2e/README.md's Known e2e
  # gaps): a real radio round-trip — no bridge appservice is deployed anywhere
  # yet, so "a packet leaves this room and comes back over LoRa" is unscriptable.

  # ── The timeline provenance badge ──
  # A room whose history holds ONE radio-bridged message (an @mesh-* sender
  # carrying a com.hugmesh.mesh fragment) and ONE ordinary message. The badge
  # must land on the bridged one and NOWHERE else — the ordinary message is
  # proven rendered first, so its lack of a badge is never a vacuous absence.
  Scenario: a radio-bridged message is badged with its node id and the ordinary one is not
    Given "e2e-matrix" has a seeded session
    When "e2e-matrix" opens a seeded room holding one radio-bridged and one ordinary message
    Then the bridged message carries the "via LoRa mesh" badge naming node "!a1b2c3d4"
    And the badge's title reports the radio signal and the authentication caution
    And the ordinary message carries no mesh badge

  # ── User settings → My Mesh Devices ──
  # A REVOKED radio stays listed (flagged, with the server's reason) but its
  # visibility is frozen, while an ACTIVE one keeps a live visibility control —
  # both rows fed by the seeded GET /bff/user/mesh-devices.
  Scenario: my claimed radios list an active device and a flagged revoked one
    Given "e2e-matrix" has a seeded session
    When "e2e-matrix" opens user settings holding an active and a revoked mesh device
    Then the active device shows its radio-reported status line and a live visibility control
    And the revoked device is flagged with the server's reason and its visibility is frozen

  # The claim / visibility / release round trip. The malformed node id is
  # refused CLIENT-side (normalizeMeshNodeId) with an announced reason and no
  # request at all; the ordering oracle for that absence is the VALID claim
  # right after it, which does reach the BFF — so the route was demonstrably
  # live while the malformed one sent nothing.
  Scenario: claiming, re-scoping and releasing a radio reach the mesh-device BFF
    Given "e2e-matrix" has a seeded session
    When "e2e-matrix" opens user settings holding an active and a revoked mesh device
    And "e2e-matrix" tries to register the node id "nothex!!"
    Then the mesh claim error names the 8-hex-digit rule
    And no mesh-device write has reached the BFF
    When "e2e-matrix" registers the node id "!A1B2C3D4"
    Then the claim reached the BFF carrying the canonical node id "!a1b2c3d4"
    When "e2e-matrix" sets the active device's visibility to "friends"
    Then the visibility change reached the BFF carrying "friends"
    When "e2e-matrix" releases the active device
    Then the release reached the BFF naming the active device

  # ── Room settings → Mesh bridge (LoRa) ──
  # The section is gated on the caller's power level against the room's
  # threshold for the net.hugmesh.mesh.bridge state event (moderator floor).
  # Both scenarios seed the SAME bridged room (bridge on, device "basecamp",
  # channel 5); only the caller's power level differs.
  #
  # ALLOW: a room moderator sees the loaded bridge state with no interaction
  # first (the old change-detection defect showed defaults, power-locked, until
  # some unrelated click), changes the channel, and saves. The write and the
  # bridge-bot invite are asserted on the REQUESTS the page sent.
  Scenario: a room moderator sees the room's bridge state and can change it
    Given "e2e-matrix" has a seeded session
    When "e2e-matrix" opens the settings of a bridged room as a room moderator
    Then the mesh bridge section shows the room's saved bridge state
    And the mesh bridge controls are offered with no power-level lock
    When "e2e-matrix" moves the bridge to mesh channel 3 and saves
    Then the bridge state write reached the homeserver carrying channel 3
    And the bridge bot was invited from the caller's own homeserver

  # DENY: a plain member (power level 0) opens the same room. The loaded state
  # renders first — that is the ordering oracle proving the room's state was
  # read, so the lock below is the power-level gate and not unloaded defaults.
  # Every control is disabled, each described by the WHY-helptext (never a bare
  # disabled control), and nothing is written.
  Scenario: a plain member sees the room's bridge state but cannot change it
    Given "e2e-matrix" has a seeded session
    When "e2e-matrix" opens the settings of a bridged room as a plain member
    Then the mesh bridge section shows the room's saved bridge state
    And the mesh bridge controls are locked with the power-level reason
    And no mesh bridge write has reached the homeserver
