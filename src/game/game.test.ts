import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVEL_COLLIDERS,
  PLAYER_SPAWN,
  hasLineOfSight,
  resolvePlayerCollision,
} from './worldLayout';
import { createMadukaBrain, pickRandomLine, stepMadukaAi } from './madukaAi';
import {
  createDefaultSave,
  getHighestUnlockedLevel,
  isLevelUnlocked,
  loadGameProgress,
  migrateSavePayload,
  saveGameProgress,
} from './saveSystem';
import {
  activateBossMasterBreaker,
  applyBossCheckpointState,
  applyBossSlowTool,
  applyMeritPenalty,
  awardRunMerit,
  buildL11FinalChoiceModal,
  buildL4AllyChoiceModal,
  computeMissionVictoryMerit,
  createMissionRuntime,
  evaluateBossFinalEnding,
  getConfessionalForLevel,
  getMissionHudSummary,
  handleBossSecondChanceCatch,
  handleBreakerSequenceInteract,
  handleMissionInteract,
  isExitAllowedByMission,
  notifyBeamHit,
  notifyPaperPlaneDistract,
  reprogramRepairBot,
  resolveMissionChoice,
  stepMissionRuntime,
  toggleHelperBotPause,
  triggerBossBatteryDistraction,
} from './missions';
import { PRINCIPAL_PHASE_LINES } from './lecturers';
import {
  PLAYABLE_AVATARS,
  createPaperAirplane,
  resolveAvatarExpression,
  stepPaperAirplane,
} from './avatarSystem';
import {
  computeHeadBobOffsets,
  computeTargetCameraFov,
  computeTargetCameraRig,
} from './cameraSystem';

test('resolvePlayerCollision keeps player inside bounds and out of solid walls/desks', () => {
  // Spawn is open and unaltered
  const atSpawn = resolvePlayerCollision(PLAYER_SPAWN.x, PLAYER_SPAWN.z, 0.42, LEVEL_COLLIDERS);
  assert.equal(atSpawn.x, PLAYER_SPAWN.x);
  assert.equal(atSpawn.z, PLAYER_SPAWN.z);

  // Pushing into North wall gets clamped outside wall_north (maxZ = -12.1)
  const intoWall = resolvePlayerCollision(0, -12.5, 0.42, LEVEL_COLLIDERS);
  assert.ok(intoWall.z >= -12.1 + 0.41);

  // Pushing into front lectern gets pushed out
  const intoLectern = resolvePlayerCollision(0, -8.8, 0.42, LEVEL_COLLIDERS);
  const insideLectern =
    intoLectern.x > -1.2 && intoLectern.x < 1.2 && intoLectern.z > -9.4 && intoLectern.z < -8.2;
  assert.equal(insideLectern, false);
});

test('hasLineOfSight blocks vision through walls and crouched desk cover', () => {
  // Wall occlusion across office divider (x = 3.6..4.1, z = -12.1..-7.0)
  const throughWall = hasLineOfSight(1.0, -9.5, 7.5, -9.5, false, LEVEL_COLLIDERS);
  assert.equal(throughWall, false);

  // Desk occlusion across desk_l1 (z = -4.8..-3.8)
  const crouchedBehindDesk = hasLineOfSight(-5.0, -6.5, -5.0, -2.5, true, LEVEL_COLLIDERS);
  assert.equal(crouchedBehindDesk, false);

  // Standing player is visible over low 0.95m desk
  const standingOverDesk = hasLineOfSight(-5.0, -6.5, -5.0, -2.5, false, LEVEL_COLLIDERS);
  assert.equal(standingOverDesk, true);

  // Open center aisle has clear line of sight
  const centerAisle = hasLineOfSight(0, -6.2, 0, 5.0, true, LEVEL_COLLIDERS);
  assert.equal(centerAisle, true);
});

test('Maduka AI transitions through all 6 states without wall-vision or teleporting', () => {
  let brain = createMadukaBrain();
  brain = { ...brain, x: 0, z: -6.0, yaw: 0 }; // Facing +Z down center aisle
  assert.equal(brain.aiState, 'PATROL');

  // Player hidden behind office wall at (7.5, -9.5) cannot be seen
  const behindWallStep = stepMadukaAi(
    brain,
    {
      playerX: 7.5,
      playerZ: -9.5,
      playerCrouching: false,
      playerHidden: false,
      flashlightOn: true,
      hallLit: true,
      noiseRadius: 0,
    },
    'standard',
    0.05,
  );
  assert.equal(behindWallStep.next.aiState, 'PATROL');

  // Loud noise in aisle triggers SUSPICIOUS -> INVESTIGATE
  const heardStep = stepMadukaAi(
    brain,
    {
      playerX: 0,
      playerZ: 2.0,
      playerCrouching: false,
      playerHidden: false,
      flashlightOn: false,
      hallLit: true,
      noiseRadius: 11.0,
    },
    'standard',
    0.05,
  );
  assert.equal(heardStep.next.aiState, 'SUSPICIOUS');

  // Player standing directly in front of Maduka escalates to CHASE
  let chasingBrain = heardStep.next;
  for (let i = 0; i < 40; i++) {
    const res = stepMadukaAi(
      chasingBrain,
      {
        playerX: 0,
        playerZ: -1.5,
        playerCrouching: false,
        playerHidden: false,
        flashlightOn: true,
        hallLit: true,
        noiseRadius: 4.5,
      },
      'standard',
      0.05,
    );
    chasingBrain = res.next;
  }
  assert.equal(chasingBrain.aiState, 'CHASE');

  // Player hides inside locker -> Maduka reaches last known point, enters SEARCH, then RETURN_TO_PATROL, then PATROL
  const statesSeen = new Set<string>([chasingBrain.aiState]);
  for (let i = 0; i < 360; i++) {
    const res = stepMadukaAi(
      chasingBrain,
      {
        playerX: -9.8,
        playerZ: -1.5,
        playerCrouching: true,
        playerHidden: true,
        flashlightOn: false,
        hallLit: false,
        noiseRadius: 0,
      },
      'standard',
      0.05,
    );
    chasingBrain = res.next;
    statesSeen.add(chasingBrain.aiState);
  }
  assert.ok(statesSeen.has('SEARCH'));
  assert.ok(statesSeen.has('RETURN_TO_PATROL'));
  assert.equal(chasingBrain.aiState, 'PATROL');
});

test('saveGameProgress and loadGameProgress round-trip cleanly', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;

  const sample = createDefaultSave();
  sample.profile.name = 'Chidi Nwosu';
  sample.profile.avatarId = 'amara';
  sample.bestChapter1TimeSec = 142.5;
  sample.evidenceCollected = 1;

  saveGameProgress(sample, mockStorage);
  const loaded = loadGameProgress(mockStorage);
  assert.ok(loaded !== null);
  assert.equal(loaded.profile.name, 'Chidi Nwosu');
  assert.equal(loaded.profile.avatarId, 'amara');
  assert.equal(loaded.bestChapter1TimeSec, 142.5);
  assert.equal(loaded.evidenceCollected, 1);
});

test('avatarSystem resolves all 5 expressions and glides/lands paper airplane cleanly', () => {
  assert.equal(PLAYABLE_AVATARS.length, 4);
  assert.equal(
    resolveAvatarExpression({
      madukaState: 'CHASE',
      lockdownTriggered: true,
      stamina: 80,
      activeEmote: null,
      determinedTimer: 0,
    }),
    'frightened',
  );
  assert.equal(
    resolveAvatarExpression({
      madukaState: 'INVESTIGATE',
      lockdownTriggered: true,
      stamina: 80,
      activeEmote: null,
      determinedTimer: 0,
    }),
    'surprised',
  );
  assert.equal(
    resolveAvatarExpression({
      madukaState: 'PATROL',
      lockdownTriggered: true,
      stamina: 20,
      activeEmote: null,
      determinedTimer: 0,
    }),
    'exhausted',
  );
  assert.equal(
    resolveAvatarExpression({
      madukaState: 'PATROL',
      lockdownTriggered: true,
      stamina: 90,
      activeEmote: 'spin',
      determinedTimer: 0,
    }),
    'determined',
  );

  let plane = createPaperAirplane(0, 1.5, 4.0, 0, -0.05);
  let landed = false;
  for (let i = 0; i < 120; i++) {
    const res = stepPaperAirplane(plane, 0.05, LEVEL_COLLIDERS);
    plane = res.next;
    if (res.justLanded) {
      landed = true;
      break;
    }
  }
  assert.equal(landed, true);
  assert.ok(plane.z < 4.0);
});

test('cameraSystem adapts FOV for 1P spatial awareness, mobile portrait viewports, and head-bob', () => {
  const desktop1p = computeTargetCameraFov({
    phase: 'playing',
    mode: '1p',
    aspect: 16 / 9,
    sprinting: false,
    crouching: false,
  });
  const desktop3p = computeTargetCameraFov({
    phase: 'playing',
    mode: '3p',
    aspect: 16 / 9,
    sprinting: false,
    crouching: false,
  });
  const mobile1p = computeTargetCameraFov({
    phase: 'playing',
    mode: '1p',
    aspect: 390 / 844,
    sprinting: false,
    crouching: false,
  });
  const sprint1p = computeTargetCameraFov({
    phase: 'playing',
    mode: '1p',
    aspect: 16 / 9,
    sprinting: true,
    crouching: false,
  });

  assert.ok(desktop1p > desktop3p, '1P FOV should be wider than 3P for spatial awareness');
  assert.ok(mobile1p > desktop1p, 'Mobile portrait FOV should widen to preserve sightlines');
  assert.ok(sprint1p > desktop1p, 'Sprinting should widen FOV slightly');

  const rig1p = computeTargetCameraRig({
    mode: '1p',
    aspect: 16 / 9,
    pitch: 0,
    crouching: false,
  });
  assert.ok(rig1p.offsetBack < 0, '1P camera should sit with a slight forward eye offset');

  const mobileRig3p = computeTargetCameraRig({
    mode: '3p',
    aspect: 390 / 844,
    pitch: 0,
    crouching: false,
  });
  const desktopRig3p = computeTargetCameraRig({
    mode: '3p',
    aspect: 16 / 9,
    pitch: 0,
    crouching: false,
  });
  assert.ok(mobileRig3p.offsetRight < desktopRig3p.offsetRight);

  const bob1p = computeHeadBobOffsets({ walkPhase: Math.PI / 4, intensity: 1.0, mode: '1p' });
  const bob3p = computeHeadBobOffsets({ walkPhase: Math.PI / 4, intensity: 1.0, mode: '3p' });
  assert.ok(Math.abs(bob1p.vertical) > 0 && Math.abs(bob1p.horizontal) > 0);
  assert.equal(bob3p.vertical, 0);
  assert.equal(bob3p.horizontal, 0);
  assert.equal(bob3p.roll, 0);
});

import {
  createInitialPhysicsState,
  getSurfaceAt,
  stepPlayerPhysics,
} from './physics';

test('physics engine allows jumping onto/over desks, tactical rolling, and detects floor surfaces', () => {
  assert.equal(getSurfaceAt(0, 2.0, 0, LEVEL_COLLIDERS), 'carpet');
  assert.equal(getSurfaceAt(7.2, -9.0, 0, LEVEL_COLLIDERS), 'carpet');
  assert.equal(getSurfaceAt(-4.5, 2.0, 0, LEVEL_COLLIDERS), 'concrete_tile');
  assert.equal(getSurfaceAt(5.0, -4.3, 0.95, LEVEL_COLLIDERS), 'wood_desk');

  // Stand just south of desk_r1 (z = -3.8), sprint & jump north (-Z) over the desk
  let phys = createInitialPhysicsState(5.0, -3.2);
  let jumped = false;
  let reachedDeskHeightOrOver = false;
  for (let i = 0; i < 40; i++) {
    const res = stepPlayerPhysics(
      phys,
      {
        moveForward: 1,
        moveStrafe: 0,
        yaw: 0,
        crouching: false,
        sprinting: true,
        jumpPressed: i === 2,
        rollPressed: false,
        stamina: 100,
        hiddenInLocker: false,
      },
      LEVEL_COLLIDERS,
      0.03,
    );
    phys = res.next;
    if (res.jumped) jumped = true;
    if (phys.footY >= 0.95 && phys.z <= -3.8) {
      reachedDeskHeightOrOver = true;
    }
  }
  assert.equal(jumped, true);
  assert.equal(reachedDeskHeightOrOver, true, 'Player should jump onto or over the 0.95m desk');

  // Trigger tactical dodge roll from grounded stance
  const rollStart = stepPlayerPhysics(
    createInitialPhysicsState(0, 5.0),
    {
      moveForward: 1,
      moveStrafe: 0,
      yaw: 0,
      crouching: false,
      sprinting: false,
      jumpPressed: false,
      rollPressed: true,
      stamina: 100,
      hiddenInLocker: false,
    },
    LEVEL_COLLIDERS,
    0.03,
  );
  assert.equal(rollStart.startedRoll, true);
  assert.ok(rollStart.next.rollTimer > 0);
  assert.ok(rollStart.horizontalSpeed > 6.5);
  assert.ok(rollStart.staminaDelta < 0);
});

import { CAMPAIGN_LEVELS, TUTORIAL_LEVEL, getLevelDef } from './levels';

test('10 class levels + Principal finale have valid geometry, unique themes, and distinct lecturers', () => {
  assert.equal(CAMPAIGN_LEVELS.length, 11);

  const npcsSeen = new Set<string>();
  const titlesSeen = new Set<string>();
  const classLecturerIds = new Set<string>();

  for (let i = 0; i < CAMPAIGN_LEVELS.length; i++) {
    const lvl = CAMPAIGN_LEVELS[i];
    assert.equal(lvl.id, i + 1);
    assert.ok(!titlesSeen.has(lvl.title), `Duplicate title: ${lvl.title}`);
    titlesSeen.add(lvl.title);

    if (lvl.id <= 10) {
      assert.ok(
        !classLecturerIds.has(lvl.lecturerId),
        `Duplicate class lecturer ${lvl.lecturerId} on Level ${lvl.id}`,
      );
      classLecturerIds.add(lvl.lecturerId);
      assert.notEqual(lvl.lecturerId, 'principal');
    } else {
      assert.equal(lvl.lecturerId, 'principal');
    }

    assert.ok(lvl.npcs.length >= 2, `Level ${lvl.id} should feature at least 2 NPCs`);
    assert.ok(lvl.patrolRoute.length >= 4, `Level ${lvl.id} needs >= 4 patrol waypoints`);

    // Player spawn and lecturer spawn must be free of colliders
    const pSpawnCheck = resolvePlayerCollision(
      lvl.playerSpawn.x,
      lvl.playerSpawn.z,
      0.42,
      lvl.colliders,
      undefined,
      lvl.worldBounds,
    );
    assert.ok(
      Math.hypot(pSpawnCheck.x - lvl.playerSpawn.x, pSpawnCheck.z - lvl.playerSpawn.z) < 0.05,
      `Level ${lvl.id} playerSpawn (${lvl.playerSpawn.x}, ${lvl.playerSpawn.z}) overlaps collider`,
    );

    const mSpawnCheck = resolvePlayerCollision(
      lvl.madukaSpawn.x,
      lvl.madukaSpawn.z,
      0.42,
      lvl.colliders,
      undefined,
      lvl.worldBounds,
    );
    assert.ok(
      Math.hypot(mSpawnCheck.x - lvl.madukaSpawn.x, mSpawnCheck.z - lvl.madukaSpawn.z) < 0.05,
      `Level ${lvl.id} madukaSpawn (${lvl.madukaSpawn.x}, ${lvl.madukaSpawn.z}) overlaps collider`,
    );

    // Every NPC must sit outside colliders
    for (const npc of lvl.npcs) {
      npcsSeen.add(npc.id);
      const npcCheck = resolvePlayerCollision(
        npc.x,
        npc.z,
        0.42,
        lvl.colliders,
        undefined,
        lvl.worldBounds,
      );
      assert.ok(
        Math.hypot(npcCheck.x - npc.x, npcCheck.z - npc.z) < 0.05,
        `Level ${lvl.id} NPC ${npc.name} overlaps collider`,
      );
    }

    // Must contain breaker and exit door; standard levels also have fuse and exit key
    assert.ok(lvl.interactables.some((it) => it.kind === 'breaker'), `Level ${lvl.id} missing breaker`);
    assert.ok(lvl.interactables.some((it) => it.kind === 'exit_door'), `Level ${lvl.id} missing exit_door`);
    if (lvl.mission?.type !== 'boss_phases') {
      assert.ok(lvl.interactables.some((it) => it.itemId === 'breaker_fuse'), `Level ${lvl.id} missing fuse`);
      assert.ok(lvl.interactables.some((it) => it.itemId === 'rear_exit_key'), `Level ${lvl.id} missing key`);
    }
  }

  assert.equal(classLecturerIds.size, 10, 'Expected 10 distinct class lecturers before Principal');

  for (const requiredNpc of ['daniel', 'amara', 'victor', 'nneka', 'bako']) {
    assert.ok(npcsSeen.has(requiredNpc), `Missing NPC ${requiredNpc} across campaign`);
  }

  // Test Level 2 custom emerald carpet zone & Level 11 Principal Sanctum patrol
  const lvl2 = getLevelDef(2);
  assert.equal(getSurfaceAt(-4.0, 0, 0, lvl2.colliders, 0.42, lvl2.carpetZones), 'carpet');
  assert.equal(getSurfaceAt(0, 0, 0, lvl2.colliders, 0.42, lvl2.carpetZones), 'concrete_tile');

  const lvl11 = getLevelDef(11);
  assert.equal(lvl11.npcs.length, 4, 'Principal Sanctum rallies all 4 allies');
  assert.equal(lvl11.lecturerId, 'principal');
  let b11 = createMadukaBrain(lvl11.madukaSpawn);
  const step11 = stepMadukaAi(
    b11,
    {
      playerX: lvl11.playerSpawn.x,
      playerZ: lvl11.playerSpawn.z,
      playerCrouching: false,
      playerHidden: true,
      flashlightOn: false,
      hallLit: false,
      noiseRadius: 0,
    },
    'standard',
    0.05,
    lvl11.colliders,
    lvl11.patrolRoute,
    lvl11.madukaSpeedMultiplier,
  );
  b11 = step11.next;
  assert.equal(b11.aiState, 'PATROL');
});

test('sprint physics increases speed over walking, drains stamina, and recovers when stationary', () => {
  let walkState = createInitialPhysicsState(0, 8.0);
  let sprintState = createInitialPhysicsState(0, 8.0);
  let sprintStamina = 100;

  for (let i = 0; i < 15; i++) {
    const w = stepPlayerPhysics(
      walkState,
      {
        moveForward: 1,
        moveStrafe: 0,
        yaw: 0,
        crouching: false,
        sprinting: false,
        jumpPressed: false,
        rollPressed: false,
        stamina: 100,
        hiddenInLocker: false,
      },
      LEVEL_COLLIDERS,
      0.03,
    );
    walkState = w.next;

    const s = stepPlayerPhysics(
      sprintState,
      {
        moveForward: 1,
        moveStrafe: 0,
        yaw: 0,
        crouching: false,
        sprinting: true,
        jumpPressed: false,
        rollPressed: false,
        stamina: sprintStamina,
        hiddenInLocker: false,
      },
      LEVEL_COLLIDERS,
      0.03,
    );
    sprintState = s.next;
    sprintStamina += s.staminaDelta;
  }

  assert.ok(sprintState.z < walkState.z, 'Sprinting should cover more ground than walking');
  assert.ok(sprintStamina < 100, 'Sprinting should drain stamina');

  const recoverStep = stepPlayerPhysics(
    sprintState,
    {
      moveForward: 0,
      moveStrafe: 0,
      yaw: 0,
      crouching: false,
      sprinting: true,
      jumpPressed: false,
      rollPressed: false,
      stamina: sprintStamina,
      hiddenInLocker: false,
    },
    LEVEL_COLLIDERS,
    0.05,
  );
  assert.ok(recoverStep.staminaDelta > 0, 'Standing still should regenerate stamina even if sprint key held');
});

import { LECTURERS, getLecturerDef, getLecturerForLevel } from './lecturers';
import { computeProximityCueParams } from './audio';

test('lecturers catalog includes 10 distinct class lecturers + Principal Blackwood with cutting-edge stories', () => {
  assert.equal(LECTURERS.length, 11);
  const stories = new Set<string>();
  LECTURERS.forEach((lec, idx) => {
    assert.equal(lec.assignedLevelId, idx + 1);
    assert.ok(lec.storyHook.length > 35, `${lec.id} needs a cutting-edge storyHook`);
    assert.ok(!stories.has(lec.storyHook), `Duplicate storyHook on ${lec.id}`);
    stories.add(lec.storyHook);
  });

  const maduka = getLecturerDef('maduka');
  const misa = getLecturerDef('misa');
  const principal = getLecturerDef('principal');

  assert.equal(maduka.department, 'Computer Science');
  assert.equal(misa.name, 'Mrs. Misa');
  assert.equal(misa.department, 'Sociology');
  assert.equal(misa.eyeColor, '#ff1e2d');
  assert.ok(misa.speedMultiplier > maduka.speedMultiplier);
  assert.equal(principal.isPrincipal, true);
  assert.equal(getLecturerForLevel(11).id, 'principal');

  // Verify stepMadukaAi emits Mrs. Misa's wicked sociology lines when selected
  let brain = createMadukaBrain();
  brain = { ...brain, x: 0, z: -6.0, yaw: 0 };
  const chaseStep = stepMadukaAi(
    brain,
    {
      playerX: 0,
      playerZ: -3.5,
      playerCrouching: false,
      playerHidden: false,
      flashlightOn: true,
      hallLit: true,
      noiseRadius: 0,
    },
    'standard',
    0.05,
    LEVEL_COLLIDERS,
    undefined,
    misa.speedMultiplier,
    misa.lines,
  );
  assert.equal(chaseStep.next.aiState, 'CHASE');
  assert.ok(misa.lines.chase.includes(chaseStep.next.activeLine ?? ''));
});

test('sequential level unlocking enforces clearing previous level before next unlocks', () => {
  assert.equal(isLevelUnlocked(1, []), true);
  assert.equal(isLevelUnlocked(2, []), false);
  assert.equal(isLevelUnlocked(11, [1, 2, 3]), false);
  assert.equal(getHighestUnlockedLevel([], 11), 1);

  assert.equal(isLevelUnlocked(2, [1]), true);
  assert.equal(isLevelUnlocked(3, [1]), false);
  assert.equal(getHighestUnlockedLevel([1], 11), 2);

  assert.equal(isLevelUnlocked(11, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), true);
  assert.equal(getHighestUnlockedLevel([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 11), 11);
});

test('proximity warning audio cue scales louder and faster as lecturer approaches', () => {
  const preLockdown = computeProximityCueParams(3.0, 'PATROL', false);
  assert.equal(preLockdown.active, false);

  const outOfRange = computeProximityCueParams(15.0, 'PATROL', true);
  assert.equal(outOfRange.active, false);

  const far = computeProximityCueParams(11.0, 'PATROL', true);
  const mid = computeProximityCueParams(6.0, 'INVESTIGATE', true);
  const closeChase = computeProximityCueParams(2.5, 'CHASE', true);

  assert.equal(far.active, true);
  assert.equal(mid.active, true);
  assert.equal(closeChase.active, true);

  assert.ok(mid.volume > far.volume, 'Volume should increase as lecturer moves from 11m to 6m');
  assert.ok(closeChase.volume > mid.volume, 'Volume should peak during close CHASE');
  assert.ok(mid.intervalSec < far.intervalSec, 'Pulse interval should tighten as lecturer closes in');
  assert.ok(closeChase.intervalSec < mid.intervalSec, 'Pulse interval should be fastest during close CHASE');
  assert.equal(closeChase.isChase, true);
});

import {
  DEFAULT_CONTROL_SETTINGS,
  computeJoystickVector,
  computeLookDeltas,
  loadControlSettings,
  saveControlSettings,
} from './controls';

import { createInitialTutorialState, getTutorialSummary } from './tutorial';

test('mobile thumbstick computes deadzone, progressive curve, circular clamping, and rim auto-sprint', () => {
  // Micro-jitter inside 16% deadzone produces zero movement
  const tiny = computeJoystickVector(3, -2, 40);
  assert.equal(tiny.moveX, 0);
  assert.equal(tiny.moveY, 0);
  assert.equal(tiny.autoSprinting, false);

  // Mid push up (-dy) walks forward smoothly without triggering rim sprint
  const walkUp = computeJoystickVector(0, -24, 40, 0.16, 0.88, true);
  assert.equal(walkUp.moveX, 0);
  assert.ok(walkUp.moveY > 0.35 && walkUp.moveY < 0.65);
  assert.equal(walkUp.autoSprinting, false);

  // Full diagonal push beyond 88% clamps circularly and enables autoSprinting
  const diagSprint = computeJoystickVector(60, -60, 40, 0.16, 0.88, true);
  assert.ok(Math.hypot(diagSprint.moveX, diagSprint.moveY) <= 1.0001);
  assert.ok(diagSprint.moveX > 0.65 && diagSprint.moveY > 0.65);
  assert.equal(diagSprint.autoSprinting, true);

  // Auto-sprint respects opt-out toggle
  const noAuto = computeJoystickVector(0, -40, 40, 0.16, 0.88, false);
  assert.equal(noAuto.autoSprinting, false);
});

test('cross-device look deltas scale separately for touch vs trackpad, clamp spikes, and respect invertY', () => {
  const normalWheel = computeLookDeltas({
    rawDx: 20,
    rawDy: -15,
    sensitivity: 1.0,
    invertY: false,
    source: 'wheel_trackpad',
  });
  const fastWheel = computeLookDeltas({
    rawDx: 20,
    rawDy: -15,
    sensitivity: 2.0,
    invertY: false,
    source: 'wheel_trackpad',
  });
  const invertedWheel = computeLookDeltas({
    rawDx: 20,
    rawDy: -15,
    sensitivity: 1.0,
    invertY: true,
    source: 'wheel_trackpad',
  });

  assert.ok(normalWheel.dYaw < 0 && normalWheel.dPitch > 0);
  assert.ok(Math.abs(fastWheel.dYaw - normalWheel.dYaw * 2) < 1e-6);
  assert.ok(Math.abs(invertedWheel.dPitch + normalWheel.dPitch) < 1e-6);

  // Phone touch default (0.75x) is calmer than 1.0x and clamps spikes at 42px
  const calmTouch = computeLookDeltas({
    rawDx: 18,
    rawDy: -14,
    sensitivity: DEFAULT_CONTROL_SETTINGS.touchSensitivity,
    invertY: false,
    source: 'touch',
  });
  const fullTouch = computeLookDeltas({
    rawDx: 18,
    rawDy: -14,
    sensitivity: 1.0,
    invertY: false,
    source: 'touch',
  });
  assert.ok(Math.abs(calmTouch.dYaw) < Math.abs(fullTouch.dYaw));
  assert.ok(Math.abs(calmTouch.dPitch) < Math.abs(fullTouch.dPitch));

  const hugeTouch = computeLookDeltas({
    rawDx: 900,
    rawDy: -900,
    sensitivity: 1.0,
    invertY: false,
    source: 'touch',
  });
  const maxAllowedTouch = computeLookDeltas({
    rawDx: 42,
    rawDy: -42,
    sensitivity: 1.0,
    invertY: false,
    source: 'touch',
  });
  assert.equal(hugeTouch.dYaw, maxAllowedTouch.dYaw);
  assert.equal(hugeTouch.dPitch, maxAllowedTouch.dPitch);
});

test('control settings persist and load separate phone touch & laptop sensitivities cleanly', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;

  assert.deepEqual(loadControlSettings(mockStorage), DEFAULT_CONTROL_SETTINGS);
  assert.equal(DEFAULT_CONTROL_SETTINGS.touchSensitivity, 0.75);
  assert.equal(DEFAULT_CONTROL_SETTINGS.lookSensitivity, 1.0);
  assert.equal(DEFAULT_CONTROL_SETTINGS.showConfessionals, true);
  assert.equal(DEFAULT_CONTROL_SETTINGS.reduceScreenShake, false);
  assert.equal(DEFAULT_CONTROL_SETTINGS.reduceFlashing, false);

  saveControlSettings(
    {
      lookSensitivity: 1.6,
      touchSensitivity: 0.55,
      invertY: true,
      autoSprintJoystick: false,
      sprintToggleMode: true,
      showConfessionals: false,
      reduceScreenShake: true,
      reduceFlashing: true,
    },
    mockStorage,
  );

  const loaded = loadControlSettings(mockStorage);
  assert.equal(loaded.lookSensitivity, 1.6);
  assert.equal(loaded.touchSensitivity, 0.55);
  assert.equal(loaded.invertY, true);
  assert.equal(loaded.autoSprintJoystick, false);
  assert.equal(loaded.sprintToggleMode, true);
  assert.equal(loaded.showConfessionals, false);
  assert.equal(loaded.reduceScreenShake, true);
  assert.equal(loaded.reduceFlashing, true);
});

test('tutorial LVL 00 has safe open spawns/NPCs, required escape props, and progressive checklist steps', () => {
  assert.equal(getLevelDef(0).id, 0);
  assert.equal(TUTORIAL_LEVEL.shortCode, 'LVL 00');
  assert.equal(isLevelUnlocked(0, []), true);

  const pSpawn = resolvePlayerCollision(
    TUTORIAL_LEVEL.playerSpawn.x,
    TUTORIAL_LEVEL.playerSpawn.z,
    0.42,
    TUTORIAL_LEVEL.colliders,
  );
  assert.ok(Math.hypot(pSpawn.x - TUTORIAL_LEVEL.playerSpawn.x, pSpawn.z - TUTORIAL_LEVEL.playerSpawn.z) < 0.05);

  const mSpawn = resolvePlayerCollision(
    TUTORIAL_LEVEL.madukaSpawn.x,
    TUTORIAL_LEVEL.madukaSpawn.z,
    0.42,
    TUTORIAL_LEVEL.colliders,
  );
  assert.ok(Math.hypot(mSpawn.x - TUTORIAL_LEVEL.madukaSpawn.x, mSpawn.z - TUTORIAL_LEVEL.madukaSpawn.z) < 0.05);

  for (const npc of TUTORIAL_LEVEL.npcs) {
    const npcCheck = resolvePlayerCollision(npc.x, npc.z, 0.42, TUTORIAL_LEVEL.colliders);
    assert.ok(Math.hypot(npcCheck.x - npc.x, npcCheck.z - npc.z) < 0.05);
  }

  assert.ok(TUTORIAL_LEVEL.interactables.some((it) => it.kind === 'breaker'));
  assert.ok(TUTORIAL_LEVEL.interactables.some((it) => it.kind === 'exit_door'));
  assert.ok(TUTORIAL_LEVEL.interactables.some((it) => it.kind === 'locker'));
  assert.ok(TUTORIAL_LEVEL.interactables.some((it) => it.itemId === 'breaker_fuse'));
  assert.ok(TUTORIAL_LEVEL.interactables.some((it) => it.itemId === 'rear_exit_key'));

  const state = createInitialTutorialState();
  let summary = getTutorialSummary(state);
  assert.equal(summary.completedCount, 0);
  assert.equal(summary.activeStep.id, 'move_look');

  state.movedDistance = 2.5;
  state.lookedRadians = 0.6;
  summary = getTutorialSummary(state);
  assert.equal(summary.completedCount, 1);
  assert.equal(summary.activeStep.id, 'mobility');

  state.jumped = true;
  state.sprinted = true;
  summary = getTutorialSummary(state);
  assert.equal(summary.completedCount, 2);
  assert.equal(summary.activeStep.id, 'stealth_ally');

  state.talkedAlly = true;
  state.crouched = true;
  summary = getTutorialSummary(state);
  assert.equal(summary.completedCount, 3);
  assert.equal(summary.activeStep.id, 'escape_loop');

  state.collectedFuse = true;
  state.restoredPower = true;
  state.collectedKey = true;
  summary = getTutorialSummary(state);
  assert.equal(summary.completedCount, 4);
  assert.equal(summary.allPreExitDone, true);
});

test('Level 1 Faculty of Information Technology has 40x44m layout, 2-min break, 12 roaming NPCs, and 4 secret assignment spots', () => {
  const lvl1 = getLevelDef(1);
  assert.equal(lvl1.title, 'Faculty of Information Technology');
  assert.equal(lvl1.breakSeconds, 120);
  assert.equal(lvl1.startsInLockdown, false);
  assert.ok(lvl1.worldBounds, 'Level 1 should define expanded Faculty of IT worldBounds');
  assert.ok(lvl1.worldBounds.maxX - lvl1.worldBounds.minX >= 38);
  assert.ok(lvl1.worldBounds.maxZ - lvl1.worldBounds.minZ >= 42);

  // Server racks & 4 multi-wing rooms exist
  assert.ok(lvl1.colliders.some((c) => c.kind === 'server_rack'));
  assert.equal(lvl1.npcs.length, 12);
  assert.ok(lvl1.npcs.every((n) => (n.patrolSpan ?? 0) > 0), 'All 12 Level 1 NPCs should actively roam');
  assert.ok(
    lvl1.npcs.filter((n) => n.assignmentClue).length >= 4,
    'Multiple Level 1 NPCs should provide dynamic clues to the hidden assignment',
  );
  assert.ok(
    lvl1.npcs.some((n) => n.rewardType === 'speed_sprint_refill') &&
      lvl1.npcs.some((n) => n.rewardType === 'battery_boost') &&
      lvl1.npcs.some((n) => n.rewardType === 'distract_maduka'),
    'Level 1 NPCs should participate with sprint refills, battery boosts, and distractions',
  );

  const spots = lvl1.hiddenAssignmentSpots ?? [];
  assert.equal(spots.length, 4);
  for (const spot of spots) {
    const check = resolvePlayerCollision(
      spot.x,
      spot.z,
      0.42,
      lvl1.colliders,
      undefined,
      lvl1.worldBounds,
    );
    assert.ok(
      Math.hypot(check.x - spot.x, check.z - spot.z) < 0.05,
      `Hidden assignment spot ${spot.id} overlaps collider`,
    );
  }

  // Maduka AI navigates cleanly inside expanded Faculty bounds
  let brain = createMadukaBrain(lvl1.madukaSpawn);
  for (let i = 0; i < 40; i++) {
    const step = stepMadukaAi(
      brain,
      {
        playerX: -12,
        playerZ: 14,
        playerCrouching: false,
        playerHidden: false,
        flashlightOn: true,
        hallLit: true,
        noiseRadius: 0,
      },
      'standard',
      0.05,
      lvl1.colliders,
      lvl1.patrolRoute,
      lvl1.madukaSpeedMultiplier,
      undefined,
      lvl1.worldBounds,
    );
    brain = step.next;
    assert.ok(
      brain.x >= lvl1.worldBounds.minX &&
        brain.x <= lvl1.worldBounds.maxX &&
        brain.z >= lvl1.worldBounds.minZ &&
        brain.z <= lvl1.worldBounds.maxZ,
    );
  }
});

test('Stage 1 save migration upgrades v1 saves cleanly to v2 with Merit and TrustFlags defaults', () => {
  const legacyV1 = {
    version: 1,
    savedAt: '2026-01-01T00:00:00.000Z',
    profile: {
      avatarId: 'amara',
      name: 'Amara',
      jacketColor: '#2563eb',
      rank: 'B',
    },
    difficulty: 'honors',
    lecturerId: 'misa',
    chapterReached: 3,
    bestChapter1TimeSec: 84,
    evidenceCollected: 1,
    completedLevels: [1, 2],
    bestTimesByLevel: { '1': 84, '2': 95 },
    tutorialCompleted: true,
  };

  const migrated = migrateSavePayload(legacyV1);
  assert.ok(migrated);
  assert.equal(migrated.version, 2);
  assert.deepEqual(migrated.completedLevels, [1, 2]);
  assert.equal(migrated.meritPoints, 0);
  assert.deepEqual(migrated.bestMeritByLevel, {});
  assert.deepEqual(migrated.trustFlags, {});

  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;

  saveGameProgress(
    {
      ...migrated,
      meritPoints: 185,
      bestMeritByLevel: { 1: 85, 2: 100 },
      trustFlags: { l4Ally: 'bako', l5BotReprogrammed: true },
    },
    mockStorage,
  );
  const loaded = loadGameProgress(mockStorage);
  assert.ok(loaded);
  assert.equal(loaded.version, 2);
  assert.equal(loaded.meritPoints, 185);
  assert.equal(loaded.bestMeritByLevel[2], 100);
  assert.equal(loaded.trustFlags.l4Ally, 'bako');
  assert.equal(loaded.trustFlags.l5BotReprogrammed, true);
});

test('Stage 1 pickRandomLine avoids repeating the last spoken line and per-lecturer AI override alters Mrs. Misa tuning', () => {
  const pool = ['Line A', 'Line B', 'Line C'];
  let last: string | null = 'Line A';
  for (let i = 0; i < 12; i++) {
    const picked = pickRandomLine(pool, last, () => 0);
    assert.notEqual(picked, last, 'pickRandomLine should never repeat lastLine when alternatives exist');
    last = picked;
  }

  // Mrs. Misa has keen hearing (1.55x) and narrow FOV (58 deg); Prof. Maduka has no override
  const maduka = getLecturerDef('maduka');
  const misa = getLecturerDef('misa');
  assert.equal(maduka.aiOverride, undefined);
  assert.ok(misa.aiOverride);
  assert.equal(misa.aiOverride.hearingScale, 1.55);
  assert.equal(misa.aiOverride.fovDeg, 58);

  // Off-angle at ~38 deg: Maduka (95 deg FOV -> half 47.5 deg) spots player, Misa (58 deg -> half 29 deg) does not!
  const bBase = { ...createMadukaBrain(), x: 0, z: -6.0, yaw: 0 };
  const inputOffAngle = {
    playerX: 4.7,
    playerZ: 0.0,
    playerCrouching: false,
    playerHidden: false,
    flashlightOn: true,
    hallLit: true,
    noiseRadius: 0,
  };
  const madukaRes = stepMadukaAi(
    bBase,
    inputOffAngle,
    'standard',
    0.1,
    LEVEL_COLLIDERS,
    undefined,
    1.0,
    maduka.lines,
    undefined,
    maduka.aiOverride,
  );
  const misaRes = stepMadukaAi(
    bBase,
    inputOffAngle,
    'standard',
    0.1,
    LEVEL_COLLIDERS,
    undefined,
    1.0,
    misa.lines,
    undefined,
    misa.aiOverride,
  );
  assert.ok(madukaRes.next.suspicion > 0, 'Maduka wide cone should detect at ~38 deg');
  assert.equal(misaRes.next.suspicion, 0, 'Mrs. Misa narrow 58 deg FOV should miss ~38 deg off-axis');

  // Distant footstep noise (~10.5m) with noiseRadius=8: Misa hears (8*1.55=12.4m), Maduka does not
  const inputFarNoise = {
    playerX: 0,
    playerZ: 4.5,
    playerCrouching: false,
    playerHidden: false,
    flashlightOn: false,
    hallLit: false,
    noiseRadius: 8.0,
  };
  const madukaHear = stepMadukaAi(
    bBase,
    inputFarNoise,
    'standard',
    0.1,
    LEVEL_COLLIDERS,
    undefined,
    1.0,
    maduka.lines,
    undefined,
    maduka.aiOverride,
  );
  const misaHear = stepMadukaAi(
    bBase,
    inputFarNoise,
    'standard',
    0.1,
    LEVEL_COLLIDERS,
    undefined,
    1.0,
    misa.lines,
    undefined,
    misa.aiOverride,
  );
  assert.equal(madukaHear.next.aiState, 'PATROL');
  assert.equal(misaHear.next.aiState, 'SUSPICIOUS');
  assert.ok(misaHear.next.suspicion > 0);
});

test('Stage 1 missions L1-L3 handle Merit, Social Experiment collect_in_order + solitary reveal, Gravity Lab race + no-floor bonus, and Confessionals', () => {
  // L1 Merit & Confessional
  const lvl1 = getLevelDef(1);
  const s1 = createMissionRuntime(lvl1, 'standard');
  assert.equal(awardRunMerit(s1, 'ally_daniel', 10), 10);
  assert.equal(awardRunMerit(s1, 'ally_daniel', 10), 0, 'Duplicate milestone must not re-award');
  const v1 = computeMissionVictoryMerit(s1, 0, 2);
  assert.ok(v1.totalRunMerit >= 95);
  assert.ok(getConfessionalForLevel(lvl1, 'start', 'Tunde', 0)?.text.length);
  assert.ok(getConfessionalForLevel(lvl1, 'end', 'Tunde', 160)?.text.length);

  // L2 Social Experiment: plaque, wrong-order reset, correct order unlocks exit without breaker power, solitary warning
  const lvl2 = getLevelDef(2);
  assert.equal(lvl2.requiresPowerRestore, false);
  const s2 = createMissionRuntime(lvl2, 'standard');
  const plaque = lvl2.interactables.find((i) => i.kind === 'plaque')!;
  const book1 = lvl2.interactables.find((i) => i.itemId === 'soc_book_durkheim')!;
  const book2 = lvl2.interactables.find((i) => i.itemId === 'soc_book_deviance')!;
  const book3 = lvl2.interactables.find((i) => i.itemId === 'soc_book_herd')!;
  assert.ok(plaque && book1 && book2 && book3);

  const plaqueRes = handleMissionInteract(s2, plaque, lvl2);
  assert.equal(plaqueRes.handled, true);
  assert.equal(plaqueRes.meritDelta, 10);

  // Out of order first (book2 before book1)
  const wrongFirst = handleMissionInteract(s2, book2, lvl2);
  assert.equal(wrongFirst.resetOrder, true);
  assert.equal(s2.collectedOrder.length, 0);

  // Correct order: Vol I -> Vol II -> Vol III
  const ok1 = handleMissionInteract(s2, book1, lvl2);
  assert.equal(ok1.handled, true);
  assert.equal(s2.solitaryRuleRevealed, true, 'Mid-level twist reveals after first book');

  const solitaryStep = stepMissionRuntime(s2, {
    dt: 0.1,
    playerX: 0,
    playerZ: 0,
    playerHidden: false,
    grounded: true,
    surface: 'concrete_tile',
    nearestAllyDistance: 9.0,
    lecturerState: 'SUSPICIOUS',
    lockdownTriggered: true,
    alertsTriggered: 0,
    level: lvl2,
    difficulty: 'standard',
  });
  assert.equal(solitaryStep.solitaryWarning, true);
  assert.ok((solitaryStep.forceAlertSpike ?? 0) > 0);

  // Wrong Vol III after Vol I resets sequence and hides -> unhides Vol I
  const wrongMid = handleMissionInteract(s2, book3, lvl2);
  assert.equal(wrongMid.resetOrder, true);
  assert.deepEqual(wrongMid.unhideInteractableIds, [book1.id]);

  // Complete full sequence
  handleMissionInteract(s2, book1, lvl2);
  handleMissionInteract(s2, book2, lvl2);
  const ok3 = handleMissionInteract(s2, book3, lvl2);
  assert.equal(ok3.handled, true);
  assert.equal(s2.primaryComplete, true);
  const gateL2 = isExitAllowedByMission(s2, lvl2, true, false, true);
  assert.equal(gateL2.allowed, true, 'L2 should unlock without power restoration once 3 books + key collected');

  // L3 Gravity Lab: timed_race countdown, Victor movement, floor bonus, paper plane intro hint
  const lvl3 = getLevelDef(3);
  assert.equal(lvl3.requiresPowerRestore, false);
  const s3 = createMissionRuntime(lvl3, 'standard');
  assert.ok(s3.raceSecondsRemaining && s3.raceSecondsRemaining > 0);
  assert.ok(lvl3.mission?.paperPlaneIntroHint);

  // Walking on wood_desk preserves floor bonus
  const startVictorZ = s3.victorZ;
  stepMissionRuntime(s3, {
    dt: 1.0,
    playerX: 0,
    playerZ: -6,
    playerHidden: false,
    grounded: true,
    surface: 'wood_desk',
    nearestAllyDistance: 5,
    lecturerState: 'PATROL',
    lockdownTriggered: true,
    alertsTriggered: 0,
    level: lvl3,
    difficulty: 'standard',
  });
  assert.equal(s3.bonusStatus, 'active');
  assert.ok(s3.victorZ !== startVictorZ || s3.victorX !== lvl3.npcs.find((n) => n.id === 'victor')!.x);

  // Touching concrete floor fails floor-is-detention bonus
  stepMissionRuntime(s3, {
    dt: 0.5,
    playerX: 0,
    playerZ: 0,
    playerHidden: false,
    grounded: true,
    surface: 'concrete_tile',
    nearestAllyDistance: 5,
    lecturerState: 'PATROL',
    lockdownTriggered: true,
    alertsTriggered: 0,
    level: lvl3,
    difficulty: 'standard',
  });
  assert.equal(s3.bonusStatus, 'failed');

  // Finishing while Victor has not finished eliminates Victor & awards bonus merit
  const v3 = computeMissionVictoryMerit(s3, 0, 1);
  assert.equal(v3.victorEliminated, true);
  assert.ok(getConfessionalForLevel(lvl3, 'end', 'Tunde', 100, true)?.text.includes('Victor'));

  // Timeout triggers elimination fail
  const s3Timeout = createMissionRuntime(lvl3, 'honors');
  const failStep = stepMissionRuntime(s3Timeout, {
    dt: (s3Timeout.raceSecondsRemaining ?? 60) + 1,
    playerX: 0,
    playerZ: 0,
    playerHidden: false,
    grounded: true,
    surface: 'carpet',
    nearestAllyDistance: 5,
    lecturerState: 'PATROL',
    lockdownTriggered: true,
    alertsTriggered: 0,
    level: lvl3,
    difficulty: 'honors',
  });
  assert.equal(failStep.triggerRaceFail, true);
  assert.equal(getMissionHudSummary(s3, lvl3, true, false, false).raceSeconds !== null, true);
});

test('Stage 2 L4 THE TRIAL handles Bako/Daniel ally trust flags, shortcut fuse grant, and courtroom sprinting objection', () => {
  const lvl4 = getLevelDef(4);
  assert.equal(lvl4.requiresPowerRestore, true);
  assert.ok(lvl4.mission?.objectionZone);
  assert.ok(lvl4.mission?.paperPlaneIntroHint);

  // Choosing Daniel grants fuse + shortcut pass + sets trustFlags.l4Ally = 'daniel'
  const s4Daniel = createMissionRuntime(lvl4, 'standard');
  s4Daniel.activeChoiceModal = buildL4AllyChoiceModal();
  const resDaniel = resolveMissionChoice(s4Daniel, 'daniel');
  assert.equal(resDaniel.handled, true);
  assert.equal(s4Daniel.l4AllyChosen, 'daniel');
  assert.equal(s4Daniel.pendingTrustFlags.l4Ally, 'daniel');
  assert.ok(resDaniel.grantItems?.includes('breaker_fuse'));
  assert.ok(resDaniel.grantItems?.includes('law_shortcut_pass'));
  assert.equal(resDaniel.batteryBoost, 35);

  // Choosing Bako sets intercom decoy & trustFlags.l4Ally = 'bako'
  const s4Bako = createMissionRuntime(lvl4, 'standard');
  s4Bako.activeChoiceModal = buildL4AllyChoiceModal();
  const resBako = resolveMissionChoice(s4Bako, 'bako');
  assert.equal(resBako.handled, true);
  assert.equal(s4Bako.l4AllyChosen, 'bako');
  assert.equal(s4Bako.pendingTrustFlags.l4Ally, 'bako');
  assert.ok(resBako.distractLecturerTo);

  // Walking inside objectionZone does NOT trigger objection
  const walkStep = stepMissionRuntime(s4Bako, {
    dt: 0.1,
    playerX: 0,
    playerZ: 0,
    playerHidden: false,
    playerSprinting: false,
    grounded: true,
    surface: 'carpet',
    nearestAllyDistance: 4,
    lecturerState: 'PATROL',
    lockdownTriggered: true,
    alertsTriggered: 0,
    level: lvl4,
    difficulty: 'standard',
  });
  assert.equal(Boolean(walkStep.triggerObjectionFlash), false);
  assert.equal(s4Bako.bonusStatus, 'active');

  // Sprinting inside objectionZone triggers Spotlight OBJECTION!, alert spike & fails bonus
  const sprintStep = stepMissionRuntime(s4Bako, {
    dt: 0.1,
    playerX: 0,
    playerZ: 0,
    playerHidden: false,
    playerSprinting: true,
    grounded: true,
    surface: 'carpet',
    nearestAllyDistance: 4,
    lecturerState: 'PATROL',
    lockdownTriggered: true,
    alertsTriggered: 0,
    level: lvl4,
    difficulty: 'standard',
  });
  assert.equal(sprintStep.triggerObjectionFlash, true);
  assert.ok((sprintStep.forceAlertSpike ?? 0) > 0);
  assert.equal(s4Bako.bonusStatus, 'failed');
});

test('Stage 2 L5 ROGUE ROBOT unlocks exit via 3 terminals without breaker, patrols & alerts when rogue, and flips to Ally Decoy when reprogrammed', () => {
  const lvl5 = getLevelDef(5);
  assert.equal(lvl5.requiresPowerRestore, false);
  const s5 = createMissionRuntime(lvl5, 'standard', { l4Ally: 'daniel' });

  // L4 trust flag changes L5 opening confessional dynamically
  const l5Confessional = getConfessionalForLevel(lvl5, 'start', 'Tunde', 50, false, { l4Ally: 'daniel' });
  assert.ok(l5Confessional?.text.includes('Daniel'));
  const l5BakoConfessional = getConfessionalForLevel(lvl5, 'start', 'Tunde', 50, false, { l4Ally: 'bako' });
  assert.ok(l5BakoConfessional?.text.includes('Bako'));

  // Rogue Repair-Bot alerts when player is within 4m and not hidden
  const botAlertStep = stepMissionRuntime(s5, {
    dt: 0.1,
    playerX: s5.botX + 1.5,
    playerZ: s5.botZ,
    playerHidden: false,
    grounded: true,
    surface: 'concrete_tile',
    nearestAllyDistance: 5,
    lecturerState: 'PATROL',
    lockdownTriggered: true,
    alertsTriggered: 0,
    level: lvl5,
    difficulty: 'standard',
  });
  assert.ok((botAlertStep.forceAlertSpike ?? 0) > 0);

  // Hack all 3 terminals -> exit opens with key (powerRestored = false)
  const terms = lvl5.interactables.filter((i) => i.kind === 'terminal');
  assert.equal(terms.length, 3);
  for (const term of terms) {
    const res = handleMissionInteract(s5, term, lvl5);
    assert.equal(res.handled, true);
  }
  assert.equal(s5.primaryComplete, true);
  assert.equal(isExitAllowedByMission(s5, lvl5, true, false, true).allowed, true);

  // Reprogramming Repair-Bot awards 45 Merit, sets trustFlags.l5BotReprogrammed, and emits ally decoy pings
  const reprog = reprogramRepairBot(s5);
  assert.equal(reprog.handled, true);
  assert.equal(reprog.meritDelta, 45);
  assert.equal(s5.botReprogrammed, true);
  assert.equal(s5.bonusStatus, 'complete');
  assert.equal(s5.pendingTrustFlags.l5BotReprogrammed, true);

  s5.botDecoyTimer = 0;
  const decoyStep = stepMissionRuntime(s5, {
    dt: 0.05,
    playerX: 0,
    playerZ: 9.0,
    playerHidden: false,
    grounded: true,
    surface: 'carpet',
    nearestAllyDistance: 3,
    lecturerState: 'PATROL',
    lockdownTriggered: true,
    alertsTriggered: 0,
    level: lvl5,
    difficulty: 'standard',
  });
  assert.ok(decoyStep.botDecoyAt);
});

test('Stage 2 L6 COOKING CHALLENGE collects 4 ingredients unseen without power, penalizes if spotted, and sabotages Victor’s tray', () => {
  const lvl6 = getLevelDef(6);
  assert.equal(lvl6.requiresPowerRestore, false);
  const s6 = createMissionRuntime(lvl6, 'standard', { l4Ally: 'bako' });

  const l6Confessional = getConfessionalForLevel(lvl6, 'start', 'Tunde', 80, false, { l4Ally: 'bako' });
  assert.ok(l6Confessional?.text.includes('Mr. Bako'));

  const ingredients = lvl6.interactables.filter((i) => i.itemId?.startsWith('nut_ing_'));
  assert.equal(ingredients.length, 4);

  // Cannot exit until all 4 ingredients collected
  handleMissionInteract(s6, ingredients[0], lvl6);
  assert.equal(isExitAllowedByMission(s6, lvl6, true, false, true).allowed, false);

  for (let i = 1; i < ingredients.length; i++) {
    handleMissionInteract(s6, ingredients[i], lvl6);
  }
  assert.equal(s6.primaryComplete, true);
  assert.equal(isExitAllowedByMission(s6, lvl6, true, false, true).allowed, true);

  // Spotted penalty applies once and reduces run Merit cleanly
  const meritBefore = s6.meritEarnedThisRun;
  const seenStep = stepMissionRuntime(s6, {
    dt: 0.1,
    playerX: 0,
    playerZ: 0,
    playerHidden: false,
    grounded: true,
    surface: 'carpet',
    nearestAllyDistance: 4,
    lecturerState: 'CHASE',
    lockdownTriggered: true,
    alertsTriggered: 1,
    level: lvl6,
    difficulty: 'standard',
  });
  assert.ok(seenStep.toastSpeaker?.includes('-10 MERIT'));
  assert.equal(s6.meritEarnedThisRun, meritBefore - 10);

  // Sabotage Victor's tray awards +35 Merit and completes bonus
  const tray = lvl6.interactables.find((i) => i.kind === 'sabotage_tray')!;
  assert.ok(tray);
  const sabRes = handleMissionInteract(s6, tray, lvl6);
  assert.equal(sabRes.handled, true);
  assert.equal(sabRes.meritDelta, 35);
  assert.equal(s6.traySabotaged, true);
  assert.equal(s6.bonusStatus, 'complete');
});

test('Stage 2 L7 THE AUDIT enforces Danjuma lit-room vision override, 3 ledger clues, wrong-guess Merit penalty, and right accusation trust persistence', () => {
  const lvl7 = getLevelDef(7);
  assert.equal(lvl7.ambientLit, true);
  assert.equal(lvl7.requiresPowerRestore, false);

  const danjuma = getLecturerDef('danjuma');
  const maduka = getLecturerDef('maduka');
  assert.ok(danjuma.aiOverride);
  assert.equal(danjuma.aiOverride.sightRangeLit, 22.5);

  // At 20m in a lit room, Danjuma spots player while baseline Maduka (16m lit range) does not
  const farLitBrain = { ...createMadukaBrain(), x: 0, z: -10.0, yaw: 0 };
  const farLitInput = {
    playerX: 0,
    playerZ: 10.0,
    playerCrouching: false,
    playerHidden: false,
    flashlightOn: false,
    hallLit: true,
    noiseRadius: 0,
  };
  const madukaFar = stepMadukaAi(
    farLitBrain,
    farLitInput,
    'standard',
    0.1,
    lvl7.colliders,
    undefined,
    1.0,
    maduka.lines,
    lvl7.worldBounds,
    maduka.aiOverride,
  );
  const danjumaFar = stepMadukaAi(
    farLitBrain,
    farLitInput,
    'standard',
    0.1,
    lvl7.colliders,
    undefined,
    1.0,
    danjuma.lines,
    lvl7.worldBounds,
    danjuma.aiOverride,
  );
  assert.equal(madukaFar.next.suspicion, 0, 'Maduka 16m lit cap should not spot at 20m');
  assert.ok(danjumaFar.next.suspicion > 0, 'Danjuma 22.5m lit override should spot across Vault at 20m');

  // Audit mission: desk refuses modal before 3 clues collected
  const s7 = createMissionRuntime(lvl7, 'standard', {}, 1); // runNonce=1 -> amara is traitor
  assert.equal(s7.traitorNpcId, 'amara');
  const desk = lvl7.interactables.find((i) => i.kind === 'confront_desk')!;
  const earlyDesk = handleMissionInteract(s7, desk, lvl7);
  assert.equal(earlyDesk.openChoiceModal, undefined);

  const clues = lvl7.interactables.filter((i) => i.itemId?.startsWith('eco_ledger_clue_'));
  assert.equal(clues.length, 3);
  for (const clue of clues) {
    const cRes = handleMissionInteract(s7, clue, lvl7);
    assert.equal(cRes.handled, true);
    assert.ok(cRes.toastText?.length);
  }
  assert.equal(applyMeritPenalty(s7, 0), 0);

  // Confront desk now opens L7 modal
  const readyDesk = handleMissionInteract(s7, desk, lvl7);
  assert.ok(readyDesk.openChoiceModal);
  assert.equal(readyDesk.openChoiceModal.kind, 'l7_confront');

  // Wrong accusation deducts 20 Merit, raises alert spike, and fails bonus
  const wrongRes = resolveMissionChoice(s7, 'nneka');
  assert.equal(wrongRes.correct, false);
  assert.equal(wrongRes.meritDelta, -20);
  assert.ok((wrongRes.forceAlertSpike ?? 0) > 0);
  assert.equal(s7.bonusStatus, 'failed');
  assert.equal(s7.primaryComplete, false);

  // Re-open and pick true informant (amara) -> unlocks exit & sets trustFlags.l7Accused
  handleMissionInteract(s7, desk, lvl7);
  const rightRes = resolveMissionChoice(s7, 'amara');
  assert.equal(rightRes.correct, true);
  assert.equal(rightRes.meritDelta, 45);
  assert.equal(s7.primaryComplete, true);
  assert.equal(s7.pendingTrustFlags.l7Accused, 'amara');
  assert.equal(isExitAllowedByMission(s7, lvl7, true, false, true).allowed, true);
});

test('Stage 3 L8 CIRCUIT BREAKER enforces Adeyemi dark/flashlight AI override, Light-Bot escort & noise pause, and 1->2->3 breaker order', () => {
  const lvl8 = getLevelDef(8);
  assert.equal(lvl8.requiresPowerRestore, false);

  const adeyemi = getLecturerDef('adeyemi');
  const maduka = getLecturerDef('maduka');
  assert.ok(adeyemi.aiOverride);
  assert.equal(adeyemi.aiOverride.sightRangeDark, 4.5);
  assert.equal(adeyemi.aiOverride.flashlightSightBonus, 11.0);

  // Use open room colliders (no interior wall occlusion) to isolate sightRangeDark + flashlightSightBonus
  const openRoom = lvl8.colliders.filter((c) => c.kind === 'wall' && c.id.startsWith('wall_'));
  const aiBrain = { ...createMadukaBrain(), x: 0, z: -10.0, yaw: 0 };

  // At 7m in pitch black with flashlight OFF -> Adeyemi (4.5m dark) cannot spot player
  const darkNoFlash = stepMadukaAi(
    aiBrain,
    {
      playerX: 0,
      playerZ: -3.0,
      playerCrouching: false,
      playerHidden: false,
      flashlightOn: false,
      hallLit: false,
      noiseRadius: 0,
    },
    'standard',
    0.1,
    openRoom,
    undefined,
    1.0,
    adeyemi.lines,
    lvl8.worldBounds,
    adeyemi.aiOverride,
  );
  assert.equal(darkNoFlash.next.suspicion, 0);

  // At 13m in pitch black with flashlight ON -> Adeyemi (4.5 + 11.0 = 15.5m) spots beam while Maduka (4.2 + 3.2 = 7.4m) does not
  const darkFlashInput = {
    playerX: 0,
    playerZ: 3.0,
    playerCrouching: false,
    playerHidden: false,
    flashlightOn: true,
    hallLit: false,
    noiseRadius: 0,
  };
  const madukaFlash = stepMadukaAi(
    aiBrain,
    darkFlashInput,
    'standard',
    0.1,
    openRoom,
    undefined,
    1.0,
    maduka.lines,
    lvl8.worldBounds,
    maduka.aiOverride,
  );
  const adeyemiFlash = stepMadukaAi(
    aiBrain,
    darkFlashInput,
    'standard',
    0.1,
    openRoom,
    undefined,
    1.0,
    adeyemi.lines,
    lvl8.worldBounds,
    adeyemi.aiOverride,
  );
  assert.equal(madukaFlash.next.suspicion, 0);
  assert.ok(adeyemiFlash.next.suspicion > 0, 'Adeyemi should track flashlight beam at 13m in dark');

  // Escort Light-Bot follows & emits noise until paused, reacts to L5 trust flag
  const s8 = createMissionRuntime(lvl8, 'standard', { l5BotReprogrammed: true });
  assert.ok(
    getConfessionalForLevel(lvl8, 'start', 'Tunde', 100, false, { l5BotReprogrammed: true })?.text.includes(
      'Repair-Bot',
    ),
  );
  const escortStep = stepMissionRuntime(s8, {
    dt: 0.25,
    playerX: 2.0,
    playerZ: 6.5,
    playerHidden: false,
    grounded: true,
    surface: 'concrete_tile',
    nearestAllyDistance: 5,
    lecturerState: 'PATROL',
    lockdownTriggered: true,
    alertsTriggered: 0,
    level: lvl8,
    difficulty: 'standard',
  });
  assert.ok((escortStep.helperBotNoiseRadius ?? 0) > 4.0);

  const pauseRes = toggleHelperBotPause(s8);
  assert.equal(pauseRes.handled, true);
  assert.equal(s8.helperBotPaused, true);
  const pausedStep = stepMissionRuntime(s8, {
    dt: 0.1,
    playerX: 2.0,
    playerZ: 6.5,
    playerHidden: false,
    grounded: true,
    surface: 'concrete_tile',
    nearestAllyDistance: 5,
    lecturerState: 'PATROL',
    lockdownTriggered: true,
    alertsTriggered: 0,
    level: lvl8,
    difficulty: 'standard',
  });
  assert.equal(pausedStep.helperBotNoiseRadius, 0);

  // Sequential 1 -> 2 -> 3 breakers
  const wrongFirst = handleBreakerSequenceInteract(s8, 'breaker_seq_2', lvl8);
  assert.equal(wrongFirst.restored, false);
  assert.equal(s8.restoredBreakerIds.length, 0);

  const b1 = handleBreakerSequenceInteract(s8, 'breaker_seq_1', lvl8);
  const b2 = handleBreakerSequenceInteract(s8, 'breaker_seq_2', lvl8);
  assert.equal(b1.restored, true);
  assert.equal(b2.restored, true);
  assert.equal(isExitAllowedByMission(s8, lvl8, true, false, true).allowed, false);

  const b3 = handleBreakerSequenceInteract(s8, 'breaker_panel', lvl8);
  assert.equal(b3.restored, true);
  assert.equal(b3.allDone, true);
  assert.equal(s8.primaryComplete, true);
  assert.equal(isExitAllowedByMission(s8, lvl8, true, false, true).allowed, true);
});

test('Stage 3 L9 MIND GAMES verifies Coker near-NPC suspicion override, class expulsion vote flags, paper airplane bonus, and save migration', () => {
  const lvl9 = getLevelDef(9);
  assert.equal(lvl9.requiresPowerRestore, true);

  const coker = getLecturerDef('coker');
  assert.ok(coker.aiOverride);
  assert.equal(coker.aiOverride.suspicionNearNpcScale, 1.85);

  const cBrain = { ...createMadukaBrain(), x: 0, z: -8.0, yaw: 0 };
  const baseInput = {
    playerX: 0,
    playerZ: 2.0,
    playerCrouching: false,
    playerHidden: false,
    flashlightOn: false,
    hallLit: true,
    noiseRadius: 0,
  };
  const awayNpc = stepMadukaAi(
    cBrain,
    { ...baseInput, nearNpc: false },
    'standard',
    0.1,
    lvl9.colliders,
    undefined,
    1.0,
    coker.lines,
    lvl9.worldBounds,
    coker.aiOverride,
  );
  const nearNpc = stepMadukaAi(
    cBrain,
    { ...baseInput, nearNpc: true },
    'standard',
    0.1,
    lvl9.colliders,
    undefined,
    1.0,
    coker.lines,
    lvl9.worldBounds,
    coker.aiOverride,
  );
  assert.ok(
    nearNpc.next.suspicion > awayNpc.next.suspicion * 1.5,
    'Coker suspicion should ramp faster when player is near NPCs',
  );

  // Vote ballot box -> Victor expulsion
  const s9Victor = createMissionRuntime(lvl9, 'standard', { l7Accused: 'amara' });
  assert.ok(
    getConfessionalForLevel(lvl9, 'start', 'Tunde', 120, false, { l7Accused: 'amara' })?.text.includes(
      'Danjuma',
    ),
  );
  const ballotBox = lvl9.interactables.find((i) => i.kind === 'vote_box')!;
  const openVote = handleMissionInteract(s9Victor, ballotBox, lvl9);
  assert.equal(openVote.openChoiceModal?.kind, 'l9_vote');

  const resVictor = resolveMissionChoice(s9Victor, 'victor');
  assert.equal(resVictor.handled, true);
  assert.equal(s9Victor.victorExpelledInL9, true);
  assert.equal(s9Victor.pendingTrustFlags.l9Expelled, 'victor');
  assert.equal(s9Victor.pendingTrustFlags.l9VictorSpared, false);
  assert.equal(isExitAllowedByMission(s9Victor, lvl9, true, true, true).allowed, true);

  // Defy ballot -> spares Victor + +35 Merit + alert spike + paper airplane bonus
  const s9Defy = createMissionRuntime(lvl9, 'standard');
  handleMissionInteract(s9Defy, ballotBox, lvl9);
  const resDefy = resolveMissionChoice(s9Defy, 'defy_spare');
  assert.equal(resDefy.meritDelta, 35);
  assert.ok((resDefy.forceAlertSpike ?? 0) > 0);
  assert.equal(s9Defy.pendingTrustFlags.l9Expelled, 'none');
  assert.equal(s9Defy.pendingTrustFlags.l9VictorSpared, true);

  const planeBonus = notifyPaperPlaneDistract(s9Defy, true);
  assert.equal(planeBonus.awardedBonus, true);
  assert.equal(planeBonus.meritDelta, 35);
  assert.equal(s9Defy.bonusStatus, 'complete');

  // Save migration preserves L9 Finale trust flags cleanly
  const migrated = migrateSavePayload({
    ...createDefaultSave(),
    trustFlags: { l9Expelled: 'amara', l9VictorSpared: true },
  });
  assert.equal(migrated?.trustFlags.l9Expelled, 'amara');
  assert.equal(migrated?.trustFlags.l9VictorSpared, true);
});

test('Stage 3 L10 THE ARCHIVE collects 3 Principal Merit docs, reveals Dr. Musa confession, and tracks 0-beam-hit bonus', () => {
  const lvl10 = getLevelDef(10);
  assert.equal(lvl10.requiresPowerRestore, false);
  assert.equal(lvl10.hazardBeams.length, 3);

  const docs = lvl10.interactables.filter((i) => i.itemId?.startsWith('his_doc_'));
  assert.equal(docs.length, 3);

  const s10Clean = createMissionRuntime(lvl10, 'standard');
  for (let i = 0; i < 2; i++) {
    const r = handleMissionInteract(s10Clean, docs[i], lvl10);
    assert.equal(r.handled, true);
    assert.equal(s10Clean.primaryComplete, false);
  }
  const r3 = handleMissionInteract(s10Clean, docs[2], lvl10);
  assert.equal(r3.handled, true);
  assert.equal(s10Clean.primaryComplete, true);
  assert.ok(r3.toastText?.includes('DR. MUSA CONFESSES'));
  assert.ok(r3.lecturerAlertLine?.includes('SANCTUM'));
  assert.equal(isExitAllowedByMission(s10Clean, lvl10, true, false, true).allowed, true);

  const cleanVictory = computeMissionVictoryMerit(s10Clean, 0, 2);
  assert.equal(cleanVictory.secondaryBonus, 40);

  // Taking a clocktower beam hit forfeits 0-beam-hit bonus
  const s10Hit = createMissionRuntime(lvl10, 'standard');
  notifyBeamHit(s10Hit);
  assert.equal(s10Hit.beamHitsL10, 1);
  assert.equal(s10Hit.bonusStatus, 'failed');
  const hitVictory = computeMissionVictoryMerit(s10Hit, 1, 2);
  assert.equal(hitVictory.secondaryBonus, 0);
});

test('Stage 4 L11 THE FINAL EXAM Phase 1->2->3 flow, +15% chase speed, 3s locker rip-open, battery pulse, and difficulty timers', () => {
  const lvl11 = getLevelDef(11);
  assert.equal(lvl11.mission?.type, 'boss_phases');
  assert.equal(lvl11.hazardBeams.length, 5);
  assert.ok(lvl11.confessionals?.start && lvl11.confessionals?.end);

  const seals = lvl11.interactables.filter((i) => i.itemId?.startsWith('merit_seal_'));
  assert.equal(seals.length, 3);

  const s11 = createMissionRuntime(lvl11, 'standard');
  assert.equal(s11.bossPhase, 1);
  assert.equal(s11.bossCheckpointPhase, 1);
  assert.equal(getMissionHudSummary(s11, lvl11, true, false, false).progressBadge, 'MERIT SEALS 0/3');

  // Cannot throw Master Breaker during Phase 1
  const lockedBrk = activateBossMasterBreaker(s11, 'standard');
  assert.equal(s11.bossPhase, 1);
  assert.ok(lockedBrk.toastSpeaker.includes('BREAKER LOCKED'));

  // Claim Seals 1..2 trigger alarms; Seal 3 triggers Phase 2: THE HUNT
  const r1 = handleMissionInteract(s11, seals[0], lvl11);
  assert.equal(r1.handled, true);
  assert.equal(s11.bossPhase, 1);
  assert.ok(r1.toastSpeaker?.includes('ALARM'));

  handleMissionInteract(s11, seals[1], lvl11);
  assert.equal(s11.bossPhase, 1);

  const r3 = handleMissionInteract(s11, seals[2], lvl11);
  assert.equal(r3.handled, true);
  assert.equal(s11.bossPhase, 2);
  assert.equal(s11.bossCheckpointPhase, 2);
  assert.equal(s11.bossPhaseBanner, 'PHASE 2: THE HUNT');
  assert.equal(isExitAllowedByMission(s11, lvl11, true, false, false).allowed, false);

  // Phase 2+ hiding in locker triggers ~1.8s warning and rips door open at 3.0s
  const lockerSteps = stepMissionRuntime(s11, {
    dt: 2.0,
    playerX: 0,
    playerZ: 0,
    playerSprinting: false,
    playerHidden: true,
    grounded: true,
    surface: 'carpet',
    alertsTriggered: 0,
    lockdownTriggered: true,
    lecturerState: 'CHASE',
    nearestAllyDistance: 20,
    level: lvl11,
    difficulty: 'standard',
  });
  assert.equal(lockerSteps.triggerBossTelegraph, true);
  assert.equal(lockerSteps.forceLockerEject, undefined);

  const lockerEject = stepMissionRuntime(s11, {
    dt: 1.1,
    playerX: 0,
    playerZ: 0,
    playerSprinting: false,
    playerHidden: true,
    grounded: true,
    surface: 'carpet',
    alertsTriggered: 0,
    lockdownTriggered: true,
    lecturerState: 'CHASE',
    nearestAllyDistance: 20,
    level: lvl11,
    difficulty: 'standard',
  });
  assert.equal(lockerEject.forceLockerEject, true);
  assert.ok((lockerEject.forceAlertSpike ?? 0) >= 30);

  // Battery Arc Distraction slows Principal & deducts 20% battery
  const pulseLow = triggerBossBatteryDistraction(s11, 10, 0, 0);
  assert.equal(pulseLow.triggered, false);
  const pulseOk = triggerBossBatteryDistraction(s11, 60, 2, -2);
  assert.equal(pulseOk.triggered, true);
  assert.equal(pulseOk.batteryCost, 20);
  assert.ok(s11.bossSlowTimer >= 4.0);

  // Master Breaker unlocks Phase 3 & scales countdown timer with difficulty
  const brkRes = activateBossMasterBreaker(s11, 'honors');
  assert.equal(brkRes.handled, true);
  assert.equal(s11.bossPhase, 3);
  assert.equal(s11.bossCheckpointPhase, 3);
  assert.equal(s11.phase3SecondsRemaining, 36);
  assert.equal(s11.bossPhaseBanner, 'PHASE 3: THE FINAL EXAM');
  assert.equal(isExitAllowedByMission(s11, lvl11, true, true, false).allowed, true);

  const s11Relaxed = createMissionRuntime(lvl11, 'relaxed');
  for (const s of seals) handleMissionInteract(s11Relaxed, s, lvl11);
  activateBossMasterBreaker(s11Relaxed, 'relaxed');
  assert.equal(s11Relaxed.phase3SecondsRemaining, 55);

  // stepMadukaAi Phase 2+ permanent chase moves faster than normal chase speed, and slowFactor slows him
  const principalDef = getLecturerDef('principal');
  const startBrain = { ...createMadukaBrain(), x: 0, z: -2.0, yaw: 0 };
  const input = {
    playerX: 0,
    playerZ: 1.5,
    playerCrouching: false,
    playerHidden: false,
    flashlightOn: true,
    hallLit: true,
    noiseRadius: 0,
  };
  const normalChase = stepMadukaAi(
    { ...startBrain, aiState: 'CHASE', stateTimer: 5 },
    input,
    'standard',
    0.05,
    lvl11.colliders,
    undefined,
    1.0,
    principalDef.lines,
    lvl11.worldBounds,
  );
  const bossHuntChase = stepMadukaAi(
    { ...startBrain, aiState: 'PATROL' },
    input,
    'standard',
    0.05,
    lvl11.colliders,
    undefined,
    1.0,
    principalDef.lines,
    lvl11.worldBounds,
    principalDef.aiOverride,
    {
      permanentChase: true,
      chaseSpeedScale: 1.15,
      slowFactor: 1.0,
      telegraphRange: 4.4,
      chaseLinePool: PRINCIPAL_PHASE_LINES[2],
    },
  );
  const bossSlowed = stepMadukaAi(
    { ...startBrain, aiState: 'CHASE', stateTimer: 5 },
    input,
    'standard',
    0.05,
    lvl11.colliders,
    undefined,
    1.0,
    principalDef.lines,
    lvl11.worldBounds,
    principalDef.aiOverride,
    {
      permanentChase: true,
      chaseSpeedScale: 1.15,
      slowFactor: 0.45,
      telegraphRange: 4.4,
      chaseLinePool: PRINCIPAL_PHASE_LINES[3],
    },
  );
  assert.equal(bossHuntChase.next.aiState, 'CHASE');
  assert.equal(bossHuntChase.lungeTelegraph, true);
  assert.ok(bossHuntChase.next.z > normalChase.next.z);
  assert.ok(bossSlowed.next.z < bossHuntChase.next.z);
  assert.ok(PRINCIPAL_PHASE_LINES[3].every((l) => l.length <= 42));
});

test('Stage 4 L11 Fairness & Dual Endings: Phase checkpoints, Second Chance knockback, ally assists, and GRADUATE vs EXPOSE MERIT', () => {
  const lvl11 = getLevelDef(11);
  const s11 = createMissionRuntime(lvl11, 'standard', {
    l4Ally: 'bako',
    l5BotReprogrammed: true,
    l9VictorSpared: true,
  });

  // Saved allies trigger decoy assists + slow Principal during Phase 1/2
  const allyTick = stepMissionRuntime(s11, {
    dt: 9.0,
    playerX: 0,
    playerZ: 5,
    playerSprinting: false,
    playerHidden: false,
    grounded: true,
    surface: 'carpet',
    alertsTriggered: 0,
    lockdownTriggered: true,
    lecturerState: 'PATROL',
    nearestAllyDistance: 20,
    level: lvl11,
    difficulty: 'standard',
  });
  assert.ok(allyTick.botDecoyAt);
  assert.ok(allyTick.toastSpeaker?.includes('ALLY ASSIST'));
  assert.ok(s11.bossSlowTimer > 0);

  // Restore directly to Phase 3 Checkpoint
  const cp3 = applyBossCheckpointState(s11, 3, 'standard');
  assert.equal(s11.bossPhase, 3);
  assert.equal(s11.masterBreakerThrown, true);
  assert.equal(s11.phase3SecondsRemaining, 45);
  assert.equal(cp3.collectedSealIds.length, 3);

  // First catch in Phase 3 knocks player back & grants 2s invulnerability (Second Chance)
  const sc1 = handleBossSecondChanceCatch(s11, 0, 2.0, 0, 0.5, lvl11.colliders, lvl11.worldBounds);
  assert.equal(sc1.saved, true);
  assert.ok(sc1.knockZ > 2.5);
  assert.equal(s11.bossSecondChanceUsed, true);
  assert.equal(s11.bossInvulnTimer, 2.0);

  // Second catch in Phase 3 fails normally
  const sc2 = handleBossSecondChanceCatch(s11, 0, 2.0, 0, 0.5, lvl11.colliders, lvl11.worldBounds);
  assert.equal(sc2.saved, false);

  // Dual Ending gating: Low Merit + No Allies locks EXPOSE PROJECT MERIT
  const lowModal = buildL11FinalChoiceModal(40, {});
  assert.equal(lowModal.options[0].disabled, undefined);
  assert.equal(lowModal.options[1].disabled, true);

  // High Merit or Saved Allies unlocks EXPOSE PROJECT MERIT
  const allyEval = evaluateBossFinalEnding(60, { l5BotReprogrammed: true });
  assert.equal(allyEval.exposeUnlocked, true);
  assert.equal(allyEval.allyBackingCount, 1);

  const fullModal = buildL11FinalChoiceModal(210, {
    l4Ally: 'daniel',
    l5BotReprogrammed: true,
    l9VictorSpared: true,
  });
  assert.equal(fullModal.options[1].disabled, false);

  // Resolving l11_final_choice updates bossEndingChoice & awards expose bonus
  s11.activeChoiceModal = fullModal;
  const exposeRes = resolveMissionChoice(s11, 'expose_merit');
  assert.equal(exposeRes.handled, true);
  assert.equal(s11.bossEndingChoice, 'expose_merit');
  assert.equal(exposeRes.meritDelta, 35);

  const s11Quiet = createMissionRuntime(lvl11, 'standard');
  s11Quiet.activeChoiceModal = buildL11FinalChoiceModal(50, {});
  const quietRes = resolveMissionChoice(s11Quiet, 'graduate_quiet');
  assert.equal(quietRes.handled, true);
  assert.equal(s11Quiet.bossEndingChoice, 'graduate_quiet');
  assert.equal(quietRes.meritDelta, 0);

  applyBossSlowTool(s11Quiet, 2.5);
  assert.equal(s11Quiet.bossSlowTimer, 2.5);
});








