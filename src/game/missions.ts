import { SurfaceMaterial } from './physics';
import { WORLD_BOUNDS, resolvePlayerCollision } from './worldLayout';
import {
  DifficultyLevel,
  InteractableDef,
  ItemId,
  LevelDef,
  MadukaAiState,
  MissionChoiceModalState,
  MissionDef,
  NpcId,
  TrustFlags,
} from './types';

export interface MissionRuntimeState {
  levelId: number;
  mission: MissionDef | null;
  primaryComplete: boolean;
  bonusStatus: 'active' | 'complete' | 'failed';
  meritEarnedThisRun: number;
  awardedMilestones: Set<string>;
  // L2 collect_in_order + solitary rule
  collectedOrder: ItemId[];
  collectedBookInteractableIds: string[];
  riddleRead: boolean;
  solitaryRuleRevealed: boolean;
  solitaryPenaltyCooldown: number;
  // L3 timed_race + Victor race + floor bonus + plane intro
  raceSecondsRemaining: number | null;
  raceExpired: boolean;
  victorWaypointIdx: number;
  victorX: number;
  victorZ: number;
  victorYaw: number;
  victorDistractTimer: number;
  victorFinished: boolean;
  victorEliminated: boolean;
  leftStartPadForFloorCheck: boolean;
  paperPlaneHintTimer: number;
  // L4 Law Trial: Ally choice + posted rule spotlight objection
  l4AllyChosen: 'bako' | 'daniel' | null;
  objectionCooldown: number;
  objectionFlashTimer: number;
  // L5 Cyber Lab: 3 terminals + malfunctioning Repair-Bot
  hackedTerminalIds: string[];
  botX: number;
  botZ: number;
  botYaw: number;
  botWaypointIdx: number;
  botReprogrammed: boolean;
  botAlertCooldown: number;
  botDecoyTimer: number;
  // L6 Cooking Challenge: 4 ingredients + stealth check + sabotage tray
  collectedIngredientIds: ItemId[];
  traySabotaged: boolean;
  // L7 Audit: 3 ledger clues + traitor deduction + confrontation modal
  traitorNpcId: NpcId;
  collectedClueIds: ItemId[];
  wrongAccusations: number;
  // L8 Circuit Breaker: Light-Bot escort + 3 sequential breakers
  restoredBreakerIds: string[];
  helperBotX: number;
  helperBotZ: number;
  helperBotYaw: number;
  helperBotPaused: boolean;
  helperBotPulseTimer: number;
  // L9 Mind Games: Class expulsion vote + paper plane distraction bonus
  l9VoteCast: string | null;
  victorExpelledInL9: boolean;
  planeDistractedInL9: boolean;
  // L10 The Archive: 3 Principal Merit documents + 0-beam-hit bonus
  collectedDocIds: ItemId[];
  beamHitsL10: number;
  activeChoiceModal: MissionChoiceModalState | null;
  // Persistent trust flags produced during this run
  pendingTrustFlags: Partial<TrustFlags>;
}

export interface MissionStepContext {
  dt: number;
  playerX: number;
  playerZ: number;
  playerHidden: boolean;
  playerSprinting?: boolean;
  grounded: boolean;
  surface: SurfaceMaterial;
  nearestAllyDistance: number;
  lecturerState: MadukaAiState;
  lockdownTriggered: boolean;
  alertsTriggered: number;
  level: LevelDef;
  difficulty: DifficultyLevel;
}

export interface MissionStepResult {
  toastSpeaker?: string;
  toastText?: string;
  lecturerLine?: string;
  triggerBell?: boolean;
  forceAlertSpike?: number;
  triggerRaceFail?: boolean;
  triggerObjectionFlash?: boolean;
  botDecoyAt?: { x: number; z: number } | null;
  helperBotNoiseRadius?: number;
  solitaryWarning: boolean;
}

export interface MissionInteractResult {
  handled: boolean;
  unlockTriggered?: boolean;
  resetOrder?: boolean;
  toastSpeaker?: string;
  toastText?: string;
  lecturerAlertLine?: string;
  meritDelta: number;
  hideInteractableId?: string;
  unhideInteractableIds?: string[];
  removeItemIds?: ItemId[];
  openChoiceModal?: MissionChoiceModalState;
  terminalHackedId?: string;
}

export interface MissionChoiceResolution {
  handled: boolean;
  correct?: boolean;
  meritDelta: number;
  grantItems?: ItemId[];
  batteryBoost?: number;
  distractLecturerTo?: { x: number; z: number };
  forceAlertSpike?: number;
  toastSpeaker?: string;
  toastText?: string;
  lecturerLine?: string;
}

const AUDIT_SUSPECTS: NpcId[] = ['nneka', 'amara', 'chidi'];

const AUDIT_CLUE_TEMPLATES: Record<
  'nneka' | 'amara' | 'chidi',
  { clue1: string; clue2: string; clue3: string; label: string }
> = {
  nneka: {
    label: 'Nneka Eze',
    clue1: 'Ledger Clue I: Danjuma’s informant checked out files with an Archive Insider pass.',
    clue2: 'Ledger Clue II: Receipt ink traces back to the West side near the Archive booth.',
    clue3: 'Ledger Clue III: Counter-signature initials read "N.E." — Nneka Eze!',
  },
  amara: {
    label: 'Amara Johnson',
    clue1: 'Ledger Clue I: Danjuma’s informant used a Library Sleuth access badge.',
    clue2: 'Ledger Clue II: Torn ledger ribbon was dropped along the Center-East aisle.',
    clue3: 'Ledger Clue III: Counter-signature initials read "A.J." — Amara Johnson!',
  },
  chidi: {
    label: 'Chidi Nwosu',
    clue1: 'Ledger Clue I: Informant expense voucher billed to Audio-Visual Tech Dept.',
    clue2: 'Ledger Clue II: Chalk footprints lead straight toward the South-East corner.',
    clue3: 'Ledger Clue III: Counter-signature initials read "C.N." — Chidi Nwosu!',
  },
};

export function createMissionRuntime(
  level: LevelDef,
  difficulty: DifficultyLevel,
  _trustFlags: TrustFlags = {},
  runNonce = 0,
): MissionRuntimeState {
  const mission = level.mission ?? null;
  const raceLimit =
    mission?.type === 'timed_race' && mission.raceLimitSeconds
      ? mission.raceLimitSeconds[difficulty] ?? mission.raceLimitSeconds.standard
      : null;
  const victorNpc = level.npcs.find((n) => n.id === 'victor');
  const botStart = mission?.botPatrolPath?.[0];
  const suspectPool = (mission?.suspectNpcIds?.length ? mission.suspectNpcIds : AUDIT_SUSPECTS) as NpcId[];
  const traitorNpcId = suspectPool[Math.abs(runNonce) % suspectPool.length];

  return {
    levelId: level.id,
    mission,
    primaryComplete: mission
      ? (mission.type === 'classic' &&
          !(mission.ingredientItemIds && mission.ingredientItemIds.length > 0)) ||
        mission.type === 'timed_race'
      : true,
    bonusStatus: 'active',
    meritEarnedThisRun: 0,
    awardedMilestones: new Set<string>(),
    collectedOrder: [],
    collectedBookInteractableIds: [],
    riddleRead: false,
    solitaryRuleRevealed: false,
    solitaryPenaltyCooldown: 0,
    raceSecondsRemaining: raceLimit,
    raceExpired: false,
    victorWaypointIdx: 0,
    victorX: victorNpc?.x ?? 4.5,
    victorZ: victorNpc?.z ?? 9.0,
    victorYaw: victorNpc?.yaw ?? 0,
    victorDistractTimer: 0,
    victorFinished: false,
    victorEliminated: false,
    leftStartPadForFloorCheck: false,
    paperPlaneHintTimer: mission?.paperPlaneIntroHint ? 8.5 : 0,
    l4AllyChosen: null,
    objectionCooldown: 0,
    objectionFlashTimer: 0,
    hackedTerminalIds: [],
    botX: botStart?.x ?? -7.5,
    botZ: botStart?.z ?? -1.5,
    botYaw: 0,
    botWaypointIdx: 0,
    botReprogrammed: false,
    botAlertCooldown: 0,
    botDecoyTimer: 0,
    collectedIngredientIds: [],
    traySabotaged: false,
    traitorNpcId,
    collectedClueIds: [],
    wrongAccusations: 0,
    restoredBreakerIds: [],
    helperBotX: level.playerSpawn.x - 1.4,
    helperBotZ: Math.min(10.8, level.playerSpawn.z + 1.0),
    helperBotYaw: level.playerSpawn.yaw,
    helperBotPaused: false,
    helperBotPulseTimer: 0,
    l9VoteCast: null,
    victorExpelledInL9: false,
    planeDistractedInL9: false,
    collectedDocIds: [],
    beamHitsL10: 0,
    activeChoiceModal: null,
    pendingTrustFlags: {},
  };
}

export function awardRunMerit(
  state: MissionRuntimeState,
  milestoneKey: string,
  points: number,
): number {
  if (points <= 0 || state.awardedMilestones.has(milestoneKey)) return 0;
  state.awardedMilestones.add(milestoneKey);
  state.meritEarnedThisRun += points;
  return points;
}

export function applyMeritPenalty(state: MissionRuntimeState, points: number): number {
  if (points <= 0) return 0;
  const before = state.meritEarnedThisRun;
  state.meritEarnedThisRun = Math.max(0, state.meritEarnedThisRun - points);
  return state.meritEarnedThisRun - before;
}

export function buildL4AllyChoiceModal(): MissionChoiceModalState {
  return {
    kind: 'l4_ally',
    title: 'LAW-215 · Choose Your Trial Ally',
    subtitle:
      'Pick one ally for Sector B. Whoever you snub will remember it in future wings!',
    options: [
      {
        id: 'bako',
        label: 'Side with Mr. Bako (Intercom Decoy)',
        detail: 'Bako repeatedly jams East intercoms to lure Dr. Nwankwo away.',
      },
      {
        id: 'daniel',
        label: 'Side with Daniel Okafor (Shortcut Pass)',
        detail: 'Daniel hands over a spare 30A Fuse, Shortcut Pass & +35% Battery right now.',
      },
    ],
  };
}

export function buildL7ConfrontModal(): MissionChoiceModalState {
  return {
    kind: 'l7_confront',
    title: 'ECO-402 · Confront Danjuma’s Informant',
    subtitle:
      'Choose who is leaking audit reports to Prof. Danjuma. A wrong accusation costs Merit Points!',
    options: [
      {
        id: 'nneka',
        label: 'Confront Nneka Eze',
        detail: 'Archive Insider · Stationed at West side of Vault',
      },
      {
        id: 'amara',
        label: 'Confront Amara Johnson',
        detail: 'Library Sleuth · Stationed at Center-East of Vault',
      },
      {
        id: 'chidi',
        label: 'Confront Chidi Nwosu',
        detail: 'Audio-Visual Tech · Stationed at South-East corner',
      },
    ],
  };
}

export function buildL9VoteModal(): MissionChoiceModalState {
  return {
    kind: 'l9_vote',
    title: 'PSY-410 · Class 410 Expulsion Vote',
    subtitle:
      'Prof. Coker demands you cast a deciding ballot. Your vote echoes into the Final Exam!',
    options: [
      {
        id: 'victor',
        label: 'Vote to Expel Victor Adebayo',
        detail:
          'Silences Victor’s snitch patrol immediately in L9 (+25 Merit), but he will resent you in the Finale.',
      },
      {
        id: 'amara',
        label: 'Vote to Expel Amara (Play Along & Spare Victor)',
        detail:
          'Spares Victor so he owes you a Finale distraction (+15 Merit), though Amara turns guarded.',
      },
      {
        id: 'defy_spare',
        label: 'Defy the Ballot & Protect Everyone (Spare Victor)',
        detail:
          'Earn +35 Integrity Merit & keep Victor indebted for the Finale — but Coker hears your defiance!',
      },
    ],
  };
}

export function toggleHelperBotPause(state: MissionRuntimeState): MissionInteractResult {
  if (state.mission?.type !== 'escort') {
    return { handled: false, meritDelta: 0 };
  }
  state.helperBotPaused = !state.helperBotPaused;
  return {
    handled: true,
    toastSpeaker: state.helperBotPaused ? 'HELPER BOT · PAUSED' : 'HELPER BOT · ESCORTING',
    toastText: state.helperBotPaused
      ? 'Light-Bot servo muted! It stopped humming—resume it when you need light ahead.'
      : 'Light-Bot following again! Its lamp illuminates the maze, but its servos hum!',
    meritDelta: 0,
  };
}

export function handleBreakerSequenceInteract(
  state: MissionRuntimeState,
  breakerId: string,
  level: LevelDef,
): {
  handled: boolean;
  restored: boolean;
  allDone: boolean;
  sequenceNumber: number;
  totalBreakers: number;
  meritDelta: number;
  toastSpeaker: string;
  toastText: string;
  lecturerLine?: string;
} {
  const seq = state.mission?.breakerSequenceIds;
  if (state.mission?.type !== 'escort' || !seq || seq.length === 0) {
    return {
      handled: false,
      restored: false,
      allDone: false,
      sequenceNumber: 0,
      totalBreakers: 0,
      meritDelta: 0,
      toastSpeaker: '',
      toastText: '',
    };
  }
  if (state.restoredBreakerIds.includes(breakerId)) {
    return {
      handled: true,
      restored: false,
      allDone: state.primaryComplete,
      sequenceNumber: state.restoredBreakerIds.length,
      totalBreakers: seq.length,
      meritDelta: 0,
      toastSpeaker: 'BREAKER ALREADY ONLINE',
      toastText: `Circuit ${state.restoredBreakerIds.length}/${seq.length} already powered.`,
    };
  }

  const expectedId = seq[state.restoredBreakerIds.length];
  if (breakerId !== expectedId) {
    const nextIdx = state.restoredBreakerIds.length + 1;
    const targetDef = level.interactables.find((i) => i.id === expectedId);
    return {
      handled: true,
      restored: false,
      allDone: false,
      sequenceNumber: state.restoredBreakerIds.length,
      totalBreakers: seq.length,
      meritDelta: 0,
      toastSpeaker: `SEQUENCE LOCKED · NEED #${nextIdx}`,
      toastText: `Restore Breakers in sequence 1→2→3! Next up: ${targetDef?.label ?? expectedId}.`,
    };
  }

  state.restoredBreakerIds.push(breakerId);
  const count = state.restoredBreakerIds.length;
  const total = seq.length;
  const meritDelta = awardRunMerit(state, `l8_brk_${count}`, 18);
  const allDone = count >= total;
  if (allDone) {
    state.primaryComplete = true;
  }

  return {
    handled: true,
    restored: true,
    allDone,
    sequenceNumber: count,
    totalBreakers: total,
    meritDelta,
    toastSpeaker: allDone ? `ALL BREAKERS ONLINE (${total}/${total})` : `BREAKER #${count}/${total} RESTORED`,
    toastText: allDone
      ? 'Grid restored! Grab the Blackout Exit Key (North Desk) and escape South!'
      : `Helper Bot jump-started Breaker #${count}! Proceed to Breaker #${count + 1}.`,
    lecturerLine: allDone
      ? 'WHO RESTORED ALL THREE BLACKOUT BREAKERS?!'
      : `CIRCUIT SURGE ON BREAKER #${count}! ADEYEMI IS TRACKING THAT HUM!`,
  };
}

export function notifyPaperPlaneDistract(
  state: MissionRuntimeState,
  distractedTarget: boolean,
): { awardedBonus: boolean; meritDelta: number } {
  if (state.levelId === 9 && distractedTarget && !state.planeDistractedInL9) {
    state.planeDistractedInL9 = true;
    state.bonusStatus = 'complete';
    const meritDelta = awardRunMerit(state, 'l9_plane_distract', state.mission?.bonusMeritReward ?? 35);
    return { awardedBonus: meritDelta > 0, meritDelta };
  }
  return { awardedBonus: false, meritDelta: 0 };
}

export function notifyBeamHit(state: MissionRuntimeState): void {
  if (state.levelId === 10) {
    state.beamHitsL10 += 1;
    if (state.bonusStatus === 'active') {
      state.bonusStatus = 'failed';
    }
  }
}

export function reprogramRepairBot(state: MissionRuntimeState): MissionInteractResult {
  if (state.levelId !== 5 || state.botReprogrammed) {
    return { handled: false, meritDelta: 0 };
  }
  state.botReprogrammed = true;
  state.bonusStatus = 'complete';
  state.botDecoyTimer = 1.0;
  state.pendingTrustFlags.l5BotReprogrammed = true;
  const meritDelta = awardRunMerit(state, 'l5_bot_reprogrammed', state.mission?.bonusMeritReward ?? 45);
  return {
    handled: true,
    toastSpeaker: 'REPAIR-BOT REPROGRAMMED!',
    toastText:
      'Repair-Bot switched to Ally Decoy Mode! It will now lure Engr. Babatunde away—and help in the Final Exam!',
    meritDelta,
  };
}

export function resolveMissionChoice(
  state: MissionRuntimeState,
  optionId: string,
): MissionChoiceResolution {
  const modal = state.activeChoiceModal;
  if (!modal) return { handled: false, meritDelta: 0 };
  state.activeChoiceModal = null;

  if (modal.kind === 'l4_ally') {
    const ally: 'bako' | 'daniel' = optionId === 'daniel' ? 'daniel' : 'bako';
    state.l4AllyChosen = ally;
    state.pendingTrustFlags.l4Ally = ally;
    const meritDelta = awardRunMerit(state, 'l4_ally_choice', 20);

    if (ally === 'bako') {
      return {
        handled: true,
        correct: true,
        meritDelta,
        distractLecturerTo: { x: 9.0, z: -5.8 },
        toastSpeaker: 'MR. BAKO · ALLY LOCKED',
        toastText:
          'Bako blasted the East Wing intercom decoy! Daniel looks hurt—he will remember that slight.',
        lecturerLine: 'WHO IS PLAYING RADIO STATIC IN THE EAST WING?!',
      };
    }

    return {
      handled: true,
      correct: true,
      meritDelta,
      grantItems: ['breaker_fuse', 'law_shortcut_pass'],
      batteryBoost: 35,
      toastSpeaker: 'DANIEL OKAFOR · ALLY LOCKED',
      toastText:
        'Daniel slipped you a spare 30A Fuse, Shortcut Pass & +35% Battery! Mr. Bako steps back coldly.',
    };
  }

  if (modal.kind === 'l7_confront') {
    state.pendingTrustFlags.l7Accused = optionId;
    if (optionId === state.traitorNpcId) {
      state.primaryComplete = true;
      if (state.wrongAccusations === 0) {
        state.bonusStatus = 'complete';
      }
      const reward = awardRunMerit(state, 'l7_traitor_caught', 45);
      const label =
        AUDIT_CLUE_TEMPLATES[state.traitorNpcId as 'nneka' | 'amara' | 'chidi']?.label ??
        optionId.toUpperCase();
      return {
        handled: true,
        correct: true,
        meritDelta: reward,
        toastSpeaker: 'INFORMANT EXPOSED!',
        toastText: `${label} confessed to slipping Danjuma audit notes! Vault Exit is cleared—grab the Golden Key!`,
        lecturerLine: 'WHAT?! YOU EXPOSED MY OWN INSIDER DURING AN ACTIVE AUDIT?!',
      };
    }

    // Wrong guess: deduct Merit Points & trigger alert!
    state.wrongAccusations += 1;
    state.bonusStatus = 'failed';
    const penalty = applyMeritPenalty(state, 20);
    return {
      handled: true,
      correct: false,
      meritDelta: penalty,
      forceAlertSpike: 40,
      toastSpeaker: 'WRONG ACCUSATION! (-20 MERIT)',
      toastText:
        'Wrong student! Your Merit Points dropped and Prof. Danjuma heard the argument—check your 3 Ledger Clues!',
      lecturerLine: 'DEFAMATION IN MY VAULT?! EXECUTING IMMEDIATE AUDIT PURSUIT!',
    };
  }

  if (modal.kind === 'l9_vote') {
    state.l9VoteCast = optionId;
    state.primaryComplete = true;

    if (optionId === 'victor') {
      state.pendingTrustFlags.l9Expelled = 'victor';
      state.pendingTrustFlags.l9VictorSpared = false;
      state.victorExpelledInL9 = true;
      const reward = awardRunMerit(state, 'l9_vote_cast', 25);
      return {
        handled: true,
        correct: true,
        meritDelta: reward,
        toastSpeaker: 'VICTOR EXPELLED FROM ARENA',
        toastText:
          'Victor’s snitch badge was revoked immediately (+25 Merit)! Now restore the West Breaker & grab the Honor Key.',
        lecturerLine: 'YOU VOTED VICTOR OUT?! SAVAGE... YET ADMIRABLY RUTHLESS!',
      };
    }

    if (optionId === 'amara') {
      state.pendingTrustFlags.l9Expelled = 'amara';
      state.pendingTrustFlags.l9VictorSpared = true;
      const reward = awardRunMerit(state, 'l9_vote_cast', 15);
      return {
        handled: true,
        correct: true,
        meritDelta: reward,
        toastSpeaker: 'VICTOR SPARED · AMARA TARGETED',
        toastText:
          'You spared Victor to win his Finale favor (+15 Merit). Keep tossing Paper Planes if he gets close!',
        lecturerLine: 'INTERESTING VOTE! LET US SEE IF AMARA FORGIVES YOU!',
      };
    }

    // Defy vote & protect everyone
    state.pendingTrustFlags.l9Expelled = 'none';
    state.pendingTrustFlags.l9VictorSpared = true;
    const reward = awardRunMerit(state, 'l9_vote_cast', 35);
    return {
      handled: true,
      correct: true,
      meritDelta: reward,
      forceAlertSpike: 22,
      toastSpeaker: 'BALLOT DEFIED! (+35 MERIT)',
      toastText:
        'You tore up the expulsion ballot and spared Victor! Coker is furious—use [Q] Paper Planes to slip past!',
      lecturerLine: 'YOU TORE UP MY PSY-410 BALLOT?! NOBODY DEFIES PROJECT MERIT!',
    };
  }

  return { handled: false, meritDelta: 0 };
}

export function handleMissionInteract(
  state: MissionRuntimeState,
  interactable: InteractableDef,
  level: LevelDef,
): MissionInteractResult {
  const mission = state.mission;
  if (!mission) {
    return { handled: false, meritDelta: 0 };
  }

  // Shelf / Rule Plaque inspection
  if (interactable.kind === 'plaque') {
    const bonus = awardRunMerit(state, 'plaque_read', 10);
    state.riddleRead = true;
    return {
      handled: true,
      toastSpeaker: `${level.shortCode} NOTICE`,
      toastText:
        mission.riddleHint ??
        'Riddle: First gather Queue Etiquette (Vol I), then Anatomy of Deviance (Vol II), then Herd Panic (Vol III).',
      meritDelta: bonus,
    };
  }

  // L5: Hack 3 Engineering Terminals
  if (mission.type === 'hack_terminals' && interactable.kind === 'terminal') {
    if (state.hackedTerminalIds.includes(interactable.id)) {
      return {
        handled: true,
        toastSpeaker: 'TERMINAL ALREADY HACKED',
        toastText: `Firewall bypassed (${state.hackedTerminalIds.length}/${mission.terminalIds?.length ?? 3}).`,
        meritDelta: 0,
      };
    }
    state.hackedTerminalIds.push(interactable.id);
    const needed = mission.terminalIds?.length ?? 3;
    const meritDelta = awardRunMerit(state, `hack_${interactable.id}`, 15);
    const done = state.hackedTerminalIds.length >= needed;
    if (done) {
      state.primaryComplete = true;
    }
    return {
      handled: true,
      terminalHackedId: interactable.id,
      toastSpeaker: done
        ? `ALL TERMINALS HACKED (${needed}/${needed})`
        : `TERMINAL HACKED (${state.hackedTerminalIds.length}/${needed})`,
      toastText: done
        ? 'Lab firewalls down! Grab the Lab Keycard and escape South!'
        : `Override uploaded (${state.hackedTerminalIds.length}/${needed}). Hack the remaining lab terminals!`,
      meritDelta,
    };
  }

  // L5: Bonus Bot Override Console
  if (interactable.kind === 'bot_override') {
    return reprogramRepairBot(state);
  }

  // L6: Cooking Challenge (4 ingredients) + Sabotage Victor's Tray
  if (interactable.kind === 'sabotage_tray') {
    if (state.traySabotaged) {
      return { handled: true, meritDelta: 0 };
    }
    state.traySabotaged = true;
    state.bonusStatus = 'complete';
    const meritDelta = awardRunMerit(state, 'l6_sabotage_tray', mission.bonusMeritReward);
    return {
      handled: true,
      hideInteractableId: interactable.id,
      toastSpeaker: "VICTOR'S TRAY SABOTAGED!",
      toastText:
        'You loaded triple cayenne pepper into Victor’s tasting bowl! Head Chef promotion? Denied.',
      meritDelta,
    };
  }

  if (
    mission.ingredientItemIds &&
    interactable.itemId &&
    mission.ingredientItemIds.includes(interactable.itemId)
  ) {
    if (!state.collectedIngredientIds.includes(interactable.itemId)) {
      state.collectedIngredientIds.push(interactable.itemId);
    }
    const total = mission.ingredientItemIds.length;
    const meritDelta = awardRunMerit(state, `ing_${interactable.itemId}`, 12);
    const done = state.collectedIngredientIds.length >= total;
    if (done) {
      state.primaryComplete = true;
    }
    return {
      handled: true,
      hideInteractableId: interactable.id,
      toastSpeaker: done
        ? `ALL INGREDIENTS (${total}/${total})`
        : `INGREDIENT ${state.collectedIngredientIds.length}/${total}`,
      toastText: done
        ? 'Banquet recipe complete! Snatch the Exit Key from the Serving Counter without being spotted!'
        : `Collected ${state.collectedIngredientIds.length}/${total} ingredients across the banquet islands!`,
      meritDelta,
    };
  }

  // L7: Audit Ledger Clues + Audit Confrontation Desk
  if (
    mission.type === 'find_traitor' &&
    mission.clueItemIds &&
    interactable.itemId &&
    mission.clueItemIds.includes(interactable.itemId)
  ) {
    if (!state.collectedClueIds.includes(interactable.itemId)) {
      state.collectedClueIds.push(interactable.itemId);
    }
    const meritDelta = awardRunMerit(state, `clue_${interactable.itemId}`, 15);
    const traitorKey = (state.traitorNpcId in AUDIT_CLUE_TEMPLATES
      ? state.traitorNpcId
      : 'nneka') as 'nneka' | 'amara' | 'chidi';
    const tpl = AUDIT_CLUE_TEMPLATES[traitorKey];
    const clueMsg =
      interactable.itemId === 'eco_ledger_clue_1'
        ? tpl.clue1
        : interactable.itemId === 'eco_ledger_clue_2'
          ? tpl.clue2
          : tpl.clue3;
    const doneClues = state.collectedClueIds.length >= mission.clueItemIds.length;
    return {
      handled: true,
      hideInteractableId: interactable.id,
      toastSpeaker: `AUDIT LEDGER (${state.collectedClueIds.length}/${mission.clueItemIds.length})`,
      toastText: doneClues
        ? `${clueMsg} All 3 clues found—head to the Audit Tribunal Desk to confront the traitor!`
        : clueMsg,
      meritDelta,
    };
  }

  if (mission.type === 'find_traitor' && interactable.kind === 'confront_desk') {
    if (state.primaryComplete) {
      return {
        handled: true,
        toastSpeaker: 'AUDIT RESOLVED',
        toastText: 'Informant already exposed! Grab Dean’s Golden Key and escape South.',
        meritDelta: 0,
      };
    }
    const needed = mission.clueItemIds?.length ?? 3;
    if (state.collectedClueIds.length < needed) {
      return {
        handled: true,
        toastSpeaker: `FIND LEDGER CLUES (${state.collectedClueIds.length}/${needed})`,
        toastText: `Collect all ${needed} Ledger Clues around the Trophy Vault before convening the Audit Tribunal!`,
        meritDelta: 0,
      };
    }
    const modal = buildL7ConfrontModal();
    state.activeChoiceModal = modal;
    return {
      handled: true,
      openChoiceModal: modal,
      meritDelta: 0,
    };
  }

  // L9: Open Class 410 Expulsion Ballot Box
  if (mission.type === 'vote_choice' && interactable.kind === 'vote_box') {
    if (state.l9VoteCast) {
      return {
        handled: true,
        toastSpeaker: 'BALLOT ALREADY CAST',
        toastText:
          'Your PSY-410 vote is locked! Restore the Arena Breaker, grab the Honor Key, and escape South!',
        meritDelta: 0,
      };
    }
    const modal = buildL9VoteModal();
    state.activeChoiceModal = modal;
    return {
      handled: true,
      openChoiceModal: modal,
      meritDelta: 0,
    };
  }

  // L10: Find 3 Archive Documents proving Principal Blackwood runs Project Merit
  if (
    mission.type === 'find_clues' &&
    mission.archiveDocItemIds &&
    interactable.itemId &&
    mission.archiveDocItemIds.includes(interactable.itemId)
  ) {
    if (!state.collectedDocIds.includes(interactable.itemId)) {
      state.collectedDocIds.push(interactable.itemId);
    }
    const total = mission.archiveDocItemIds.length;
    const meritDelta = awardRunMerit(state, `doc_${interactable.itemId}`, 18);
    const done = state.collectedDocIds.length >= total;
    if (done) {
      state.primaryComplete = true;
    }

    const docDetail =
      interactable.itemId === 'his_doc_ledger'
        ? '1998 Founding Ledger: Project Merit’s sole signature belongs to Principal Chief O. Blackwood!'
        : interactable.itemId === 'his_doc_blueprint'
          ? 'Surveillance Schematic: Every campus camera & repair-bot feeds straight into the Principal’s Sanctum!'
          : 'Classified Decree: Students who fail Merit Trials are permanently erased from graduation rolls!';

    return {
      handled: true,
      hideInteractableId: interactable.id,
      toastSpeaker: done
        ? `ALL 3 ARCHIVE DOCUMENTS (${total}/${total})`
        : `ARCHIVE DOCUMENT ${state.collectedDocIds.length}/${total}`,
      toastText: done
        ? `${docDetail} DR. MUSA CONFESSES: "Blackwood built Project Merit—I only locked HIS-499 to warn you before GRAD-500!"`
        : docDetail,
      lecturerAlertLine: done
        ? 'THE ARCHIVE IS OPEN... TAKE THE TRUTH INTO THE PRINCIPAL’S SANCTUM AND SURVIVE!'
        : undefined,
      meritDelta,
    };
  }

  // L2 collect_in_order Sociology Books
  if (
    mission.type === 'collect_in_order' &&
    mission.orderedItemIds &&
    interactable.itemId &&
    mission.orderedItemIds.includes(interactable.itemId)
  ) {
    const expectedIdx = state.collectedOrder.length;
    const expectedId = mission.orderedItemIds[expectedIdx];

    if (interactable.itemId === expectedId) {
      state.collectedOrder.push(interactable.itemId);
      state.collectedBookInteractableIds.push(interactable.id);
      const meritDelta = awardRunMerit(state, `book_step_${expectedIdx + 1}`, 15);
      const totalBooks = mission.orderedItemIds.length;
      const done = state.collectedOrder.length >= totalBooks;
      if (done) {
        state.primaryComplete = true;
      }

      const midLevelReveal =
        state.collectedOrder.length === 1 && !state.solitaryRuleRevealed
          ? ' SOCIAL EXPERIMENT TWIST: Mrs. Misa punishes anyone caught ALONE — stay near classmates!'
          : '';
      if (state.collectedOrder.length >= 1) {
        state.solitaryRuleRevealed = true;
      }

      return {
        handled: true,
        hideInteractableId: interactable.id,
        toastSpeaker: done ? 'BOOKS COMPLETE (3/3)' : `BOOK ${state.collectedOrder.length}/${totalBooks} COLLECTED`,
        toastText: done
          ? 'All 3 Sociology volumes secured in order! Grab the Archive Key and head to the South Exit!'
          : `Correct volume (${state.collectedOrder.length}/${totalBooks})!${midLevelReveal}`,
        meritDelta,
      };
    }

    // Wrong order! Reset sequence & alert Mrs. Misa
    const toUnhide = [...state.collectedBookInteractableIds];
    const toRemove = [...state.collectedOrder];
    state.collectedOrder = [];
    state.collectedBookInteractableIds = [];
    state.primaryComplete = false;
    const penalty = applyMeritPenalty(state, 5);

    return {
      handled: true,
      resetOrder: true,
      unhideInteractableIds: toUnhide,
      removeItemIds: toRemove,
      toastSpeaker: 'WRONG BOOK ORDER!',
      toastText:
        mission.riddleHint ??
        'Sequence reset! Read the South Shelf Plaque: Vol I -> Vol II -> Vol III.',
      lecturerAlertLine:
        'OUT OF ORDER?! In SOC-204, disrupting the syllabus sequence is punishable deviance!',
      meritDelta: penalty,
    };
  }

  return { handled: false, meritDelta: 0 };
}

export function stepMissionRuntime(
  state: MissionRuntimeState,
  ctx: MissionStepContext,
): MissionStepResult {
  const result: MissionStepResult = { solitaryWarning: false };
  const mission = state.mission;
  if (!mission) return result;

  if (state.paperPlaneHintTimer > 0) {
    state.paperPlaneHintTimer = Math.max(0, state.paperPlaneHintTimer - ctx.dt);
  }
  if (state.objectionCooldown > 0) {
    state.objectionCooldown = Math.max(0, state.objectionCooldown - ctx.dt);
  }
  if (state.objectionFlashTimer > 0) {
    state.objectionFlashTimer = Math.max(0, state.objectionFlashTimer - ctx.dt);
  }

  // L2: Stay near allies during Social Experiment or face solitary punishment
  if (mission.type === 'collect_in_order' && mission.orderedItemIds) {
    if (ctx.alertsTriggered > 0 && state.bonusStatus === 'active') {
      state.bonusStatus = 'failed';
    }
    if (state.solitaryPenaltyCooldown > 0) {
      state.solitaryPenaltyCooldown = Math.max(0, state.solitaryPenaltyCooldown - ctx.dt);
    }
    if (state.solitaryRuleRevealed && !ctx.playerHidden) {
      const isAlone = ctx.nearestAllyDistance > 5.8;
      if (isAlone && ctx.lockdownTriggered) {
        result.solitaryWarning = true;
        if (
          (ctx.lecturerState === 'SUSPICIOUS' ||
            ctx.lecturerState === 'INVESTIGATE' ||
            ctx.lecturerState === 'CHASE') &&
          state.solitaryPenaltyCooldown <= 0
        ) {
          state.solitaryPenaltyCooldown = 6.5;
          result.forceAlertSpike = 24;
          result.lecturerLine =
            'CAUGHT ALONE! Solitary deviance doubles your suspicion in SOC-204!';
          result.toastSpeaker = 'SOCIAL EXPERIMENT PENALTY';
          result.toastText = 'You were spotted alone! Move closer to Amara, Nneka, or Daniel!';
        }
      }
    }
  }

  // L3: Timed Race + Victor Rival Racer + No-Touch-Concrete-Floor Bonus
  if (mission.type === 'timed_race') {
    if (state.raceSecondsRemaining !== null && !state.raceExpired) {
      state.raceSecondsRemaining = Math.max(0, state.raceSecondsRemaining - ctx.dt);
      if (state.raceSecondsRemaining === 0) {
        state.raceExpired = true;
        result.triggerRaceFail = true;
        result.triggerBell = true;
        result.lecturerLine = 'ELIMINATION BELL! Time expired — Prof. Balogun disqualifies you!';
        return result;
      }
    }

    if (ctx.surface === 'wood_desk') {
      state.leftStartPadForFloorCheck = true;
    }
    if (ctx.grounded && ctx.surface === 'concrete_tile' && state.bonusStatus === 'active') {
      state.bonusStatus = 'failed';
      result.toastSpeaker = 'BONUS FAILED';
      result.toastText = 'You stepped onto the concrete floor — Floor-is-Detention bonus lost!';
    }

    if (state.victorDistractTimer > 0) {
      state.victorDistractTimer = Math.max(0, state.victorDistractTimer - ctx.dt);
    } else if (
      mission.victorRacePath &&
      !state.victorFinished &&
      state.victorWaypointIdx < mission.victorRacePath.length
    ) {
      const wp = mission.victorRacePath[state.victorWaypointIdx];
      const dx = wp.x - state.victorX;
      const dz = wp.z - state.victorZ;
      const dist = Math.hypot(dx, dz);
      const speed =
        ctx.difficulty === 'relaxed' ? 2.45 : ctx.difficulty === 'honors' ? 3.35 : 2.9;
      if (dist <= 0.25) {
        state.victorWaypointIdx += 1;
        if (state.victorWaypointIdx >= mission.victorRacePath.length) {
          state.victorFinished = true;
          result.toastSpeaker = 'VICTOR REACHED FINISH';
          result.toastText = 'Victor crossed early — beat the Elimination Bell to survive!';
        }
      } else {
        const step = Math.min(dist, speed * ctx.dt);
        state.victorX += (dx / dist) * step;
        state.victorZ += (dz / dist) * step;
        state.victorYaw = Math.atan2(dx, dz);
      }
    }
  }

  // L4: Posted Tribunal Rule — Sprinting inside Central Courtroom Zone triggers Spotlight OBJECTION!
  if (
    mission.objectionZone &&
    ctx.playerSprinting &&
    !ctx.playerHidden &&
    state.objectionCooldown <= 0
  ) {
    const z = mission.objectionZone;
    const inZone =
      ctx.playerX >= z.minX &&
      ctx.playerX <= z.maxX &&
      ctx.playerZ >= z.minZ &&
      ctx.playerZ <= z.maxZ;
    if (inZone) {
      state.objectionCooldown = 5.5;
      state.objectionFlashTimer = 1.6;
      if (state.bonusStatus === 'active') {
        state.bonusStatus = 'failed';
      }
      result.triggerObjectionFlash = true;
      result.forceAlertSpike = 28;
      result.toastSpeaker = 'SPOTLIGHT OBJECTION!';
      result.toastText =
        'Posted Rule broken: NO SPRINTING in the Central Tribunal Aisle! Dr. Nwankwo spotted your spotlight!';
      result.lecturerLine =
        'OBJECTION! SPRINTING IN MY TRIBUNAL AISLE IS CONTEMPT OF LAW!';
    }
  }

  // L5: Malfunctioning Repair-Bot Patrol (Rogue siren vs Reprogrammed Ally Decoy)
  if (mission.type === 'hack_terminals' && mission.botPatrolPath && mission.botPatrolPath.length > 0) {
    if (state.botAlertCooldown > 0) {
      state.botAlertCooldown = Math.max(0, state.botAlertCooldown - ctx.dt);
    }
    if (state.botDecoyTimer > 0) {
      state.botDecoyTimer = Math.max(0, state.botDecoyTimer - ctx.dt);
    }

    const wp = mission.botPatrolPath[state.botWaypointIdx % mission.botPatrolPath.length];
    const dx = wp.x - state.botX;
    const dz = wp.z - state.botZ;
    const distWp = Math.hypot(dx, dz);
    const botSpeed = state.botReprogrammed
      ? 2.3
      : ctx.difficulty === 'relaxed'
        ? 1.95
        : ctx.difficulty === 'honors'
          ? 2.7
          : 2.3;
    if (distWp <= 0.25) {
      state.botWaypointIdx = (state.botWaypointIdx + 1) % mission.botPatrolPath.length;
    } else {
      const step = Math.min(distWp, botSpeed * ctx.dt);
      state.botX += (dx / distWp) * step;
      state.botZ += (dz / distWp) * step;
      state.botYaw = Math.atan2(dx, dz);
    }

    if (!state.botReprogrammed) {
      const distPlayer = Math.hypot(ctx.playerX - state.botX, ctx.playerZ - state.botZ);
      if (!ctx.playerHidden && distPlayer <= 4.0 && state.botAlertCooldown <= 0) {
        state.botAlertCooldown = 6.5;
        result.forceAlertSpike = 25;
        result.toastSpeaker = 'REPAIR-BOT ALARM!';
        result.toastText =
          'Rogue Repair-Bot pinged your location to Engr. Babatunde! Approach it to Reprogram (+45 Merit)!';
        result.lecturerLine = 'REPAIR-BOT TELEMETRY ALERT! LOCKING ONTO STUDENT SIGNAL!';
      }
    } else if (state.botDecoyTimer === 0 && ctx.lockdownTriggered) {
      state.botDecoyTimer = 9.0;
      result.botDecoyAt = { x: state.botX, z: state.botZ };
    }
  }

  // L6: Cooking Challenge — getting spotted raiding banquet tables costs Merit and draws Mama Grace's wrath
  if (
    mission.ingredientItemIds &&
    mission.ingredientItemIds.length > 0 &&
    ctx.alertsTriggered > 0 &&
    !state.awardedMilestones.has('l6_seen_penalty')
  ) {
    state.awardedMilestones.add('l6_seen_penalty');
    applyMeritPenalty(state, 10);
    result.toastSpeaker = 'SPOTTED BY MAMA GRACE! (-10 MERIT)';
    result.toastText =
      'She caught you eyeing the banquet pots! Break line of sight behind the island counters!';
    result.lecturerLine = 'HANDS OFF MY JOLLOF POT UNTIL YOU PASS NUT-201!';
  }

  // L8: Helper Bot Escort — illuminates dark corridors behind player while emitting noise
  if (mission.type === 'escort') {
    if (ctx.alertsTriggered > 1 && state.bonusStatus === 'active') {
      state.bonusStatus = 'failed';
    }
    if (!state.helperBotPaused) {
      const targetX = ctx.playerX - 0.9;
      const targetZ = ctx.playerZ + 1.1;
      const dx = targetX - state.helperBotX;
      const dz = targetZ - state.helperBotZ;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.65) {
        const moveStep = Math.min(dist - 0.55, 4.1 * ctx.dt);
        const slid = resolvePlayerCollision(
          state.helperBotX + (dx / dist) * moveStep,
          state.helperBotZ + (dz / dist) * moveStep,
          0.32,
          ctx.level.colliders,
          undefined,
          ctx.level.worldBounds ?? WORLD_BOUNDS,
        );
        state.helperBotX = slid.x;
        state.helperBotZ = slid.z;
        state.helperBotYaw = Math.atan2(dx, dz);
      }
      state.helperBotPulseTimer += ctx.dt;
      // Helper robot hums audibly while escorting (pausing silences it)
      result.helperBotNoiseRadius = dist > 0.8 ? 8.2 : 5.4;
    } else {
      result.helperBotNoiseRadius = 0;
    }
  }

  // L10: Beam hit fails 0-beam-hit bonus
  if (mission.type === 'find_clues' && state.beamHitsL10 > 0 && state.bonusStatus === 'active') {
    state.bonusStatus = 'failed';
  }

  // L1: Bonus status mirrors 0 alerts cleanly
  if (
    mission.type === 'classic' &&
    !mission.objectionZone &&
    ctx.alertsTriggered > 0 &&
    state.bonusStatus === 'active'
  ) {
    state.bonusStatus = 'failed';
  }

  return result;
}

export function isExitAllowedByMission(
  state: MissionRuntimeState,
  level: LevelDef,
  hasAssignment: boolean,
  powerRestored: boolean,
  hasKey: boolean,
): { allowed: boolean; blockedPrompt?: string } {
  if (!hasAssignment) {
    return {
      allowed: false,
      blockedPrompt: level.breakSeconds
        ? 'Exit Locked — Find Hidden CS-301 Assignment First'
        : 'Exit Locked — Collect Assignment First',
    };
  }

  const mission = state.mission;
  if (mission?.type === 'collect_in_order') {
    const needed = mission.orderedItemIds?.length ?? 3;
    if (!state.primaryComplete) {
      return {
        allowed: false,
        blockedPrompt: `Exit Locked — Collect Books in Order (${state.collectedOrder.length}/${needed})`,
      };
    }
  }

  if (mission?.type === 'hack_terminals') {
    const needed = mission.terminalIds?.length ?? 3;
    if (!state.primaryComplete) {
      return {
        allowed: false,
        blockedPrompt: `Exit Locked — Hack Terminals (${state.hackedTerminalIds.length}/${needed})`,
      };
    }
  }

  if (mission?.ingredientItemIds && mission.ingredientItemIds.length > 0) {
    const needed = mission.ingredientItemIds.length;
    if (!state.primaryComplete) {
      return {
        allowed: false,
        blockedPrompt: `Exit Locked — Collect Banquet Ingredients (${state.collectedIngredientIds.length}/${needed})`,
      };
    }
  }

  if (mission?.type === 'find_traitor' && !state.primaryComplete) {
    const cluesNeeded = mission.clueItemIds?.length ?? 3;
    return {
      allowed: false,
      blockedPrompt:
        state.collectedClueIds.length < cluesNeeded
          ? `Exit Locked — Find Ledger Clues (${state.collectedClueIds.length}/${cluesNeeded})`
          : 'Exit Locked — Confront the Informant at Audit Desk',
    };
  }

  if (mission?.type === 'escort') {
    const needed = mission.breakerSequenceIds?.length ?? 3;
    if (!state.primaryComplete) {
      return {
        allowed: false,
        blockedPrompt: `Exit Locked — Restore Breakers in Order (${state.restoredBreakerIds.length}/${needed})`,
      };
    }
  }

  if (mission?.type === 'vote_choice' && !state.primaryComplete) {
    return {
      allowed: false,
      blockedPrompt: 'Exit Locked — Cast Class 410 Expulsion Vote First',
    };
  }

  if (mission?.type === 'find_clues' && !state.primaryComplete) {
    const needed = mission.archiveDocItemIds?.length ?? 3;
    return {
      allowed: false,
      blockedPrompt: `Exit Locked — Find Archive Documents (${state.collectedDocIds.length}/${needed})`,
    };
  }

  const needsPower = mission?.replacesPowerRestore ? false : level.requiresPowerRestore;
  if (needsPower && !powerRestored) {
    return {
      allowed: false,
      blockedPrompt: 'Electronic Lock Unpowered — Restore Breaker',
    };
  }

  if (!hasKey) {
    return {
      allowed: false,
      blockedPrompt: 'Locked — Needs Exit Key',
    };
  }

  return { allowed: true };
}

export function computeMissionVictoryMerit(
  state: MissionRuntimeState,
  alertsTriggered: number,
  npcsTalkedCount: number,
): {
  totalRunMerit: number;
  stealthBonus: number;
  primaryBonus: number;
  secondaryBonus: number;
  victorEliminated: boolean;
} {
  const mission = state.mission;
  let victorEliminated = false;

  if (mission?.type === 'timed_race' && !state.victorFinished && !state.raceExpired) {
    victorEliminated = true;
    state.victorEliminated = true;
    awardRunMerit(state, 'beat_victor', 25);
  }

  const primaryBonus = mission
    ? awardRunMerit(state, 'primary_clear', mission.meritReward)
    : awardRunMerit(state, 'primary_clear', 40);

  const stealthRaw = alertsTriggered === 0 ? 30 : alertsTriggered === 1 ? 15 : 0;
  const stealthBonus = awardRunMerit(state, 'stealth_bonus', stealthRaw);

  let secondaryBonus = 0;
  const passiveCleanBonus =
    mission?.type === 'classic' ||
    mission?.type === 'collect_in_order' ||
    mission?.type === 'timed_race' ||
    mission?.type === 'find_traitor' ||
    mission?.type === 'escort' ||
    mission?.type === 'find_clues';
  if (mission && passiveCleanBonus && state.bonusStatus === 'active') {
    state.bonusStatus = 'complete';
    secondaryBonus = awardRunMerit(state, 'secondary_bonus', mission.bonusMeritReward);
  }

  if (npcsTalkedCount >= 2) {
    awardRunMerit(state, 'team_player', 10);
  }

  return {
    totalRunMerit: state.meritEarnedThisRun,
    stealthBonus,
    primaryBonus,
    secondaryBonus,
    victorEliminated,
  };
}

export function getMissionHudSummary(
  state: MissionRuntimeState,
  level: LevelDef,
  hasAssignment: boolean,
  powerRestored: boolean,
  hasKey: boolean,
): {
  hudLine: string;
  progressBadge?: string;
  raceSeconds: number | null;
} {
  if (level.id === 0) {
    return {
      hudLine: 'Orientation: Complete checklist & exit South',
      raceSeconds: null,
    };
  }

  const mission = state.mission;
  if (!mission) {
    return {
      hudLine: level.subtitle,
      raceSeconds: null,
    };
  }

  if (mission.type === 'collect_in_order') {
    const needed = mission.orderedItemIds?.length ?? 3;
    const count = state.collectedOrder.length;
    if (!state.primaryComplete) {
      const nextLabel =
        count === 0 ? 'Vol I (W)' : count === 1 ? 'Vol II (E)' : 'Vol III (NW)';
      return {
        hudLine: state.solitaryRuleRevealed
          ? `Books ${count}/${needed}: Find ${nextLabel} · Stay near allies`
          : `Read Plaque & collect Books in order (${count}/${needed})`,
        progressBadge: `${count}/${needed} BOOKS`,
        raceSeconds: null,
      };
    }
    return {
      hudLine: hasKey
        ? 'Books 3/3 complete — Unlock the South Exit Gate!'
        : 'Books 3/3 complete — Grab Archive Key (North Desk)!',
      progressBadge: `${needed}/${needed} BOOKS`,
      raceSeconds: null,
    };
  }

  if (mission.type === 'timed_race') {
    const secs = state.raceSecondsRemaining !== null ? Math.ceil(state.raceSecondsRemaining) : null;
    const floorTag = state.bonusStatus === 'active' ? 'No-Floor Bonus Active' : 'Floor Touched';
    return {
      hudLine: hasKey
        ? `Sprint to South Exit before Elimination Bell! (${floorTag})`
        : `Grab Podium Key & beat Victor to Exit! (${floorTag})`,
      progressBadge: state.victorFinished ? 'VICTOR AHEAD' : 'BEAT VICTOR',
      raceSeconds: secs,
    };
  }

  // L4 Law Trial
  if (mission.objectionZone) {
    const allyBadge = state.l4AllyChosen ? `ALLY: ${state.l4AllyChosen.toUpperCase()}` : 'PICK ALLY';
    if (!state.l4AllyChosen) {
      return {
        hudLine: 'Talk to Mr. Bako or Daniel to pick Trial Ally · No Sprinting in Aisle!',
        progressBadge: allyBadge,
        raceSeconds: null,
      };
    }
    if (!powerRestored) {
      return {
        hudLine: 'Grab Fuse & restore West Breaker · Walk calmly in Center Aisle',
        progressBadge: allyBadge,
        raceSeconds: null,
      };
    }
    return {
      hudLine: hasKey
        ? 'Unlock the South Security Blast Door & escape!'
        : 'Grab Master Key from Central Booth without sprinting!',
      progressBadge: allyBadge,
      raceSeconds: null,
    };
  }

  // L5 Hack 3 Terminals + Reprogram Repair-Bot
  if (mission.type === 'hack_terminals') {
    const needed = mission.terminalIds?.length ?? 3;
    const hacked = state.hackedTerminalIds.length;
    const botTag = state.botReprogrammed ? 'BOT: ALLY' : 'BOT: ROGUE';
    if (!state.primaryComplete) {
      return {
        hudLine: `Hack Terminals (${hacked}/${needed}) · Approach Bot to Reprogram!`,
        progressBadge: `${hacked}/${needed} TERM · ${botTag}`,
        raceSeconds: null,
      };
    }
    return {
      hudLine: hasKey
        ? 'Terminals 3/3 hacked — Escape through Biometric South Exit!'
        : 'Terminals 3/3 hacked — Grab North Lab Keycard!',
      progressBadge: `${needed}/${needed} TERM · ${botTag}`,
      raceSeconds: null,
    };
  }

  // L6 Cooking Challenge (4 Ingredients + Sabotage Tray)
  if (mission.ingredientItemIds && mission.ingredientItemIds.length > 0) {
    const needed = mission.ingredientItemIds.length;
    const count = state.collectedIngredientIds.length;
    const trayTag = state.traySabotaged ? 'TRAY RUINED' : 'TRAY READY';
    if (!state.primaryComplete) {
      return {
        hudLine: `Gather Banquet Ingredients (${count}/${needed}) unseen · Bonus: Victor’s Tray`,
        progressBadge: `${count}/${needed} ING · ${trayTag}`,
        raceSeconds: null,
      };
    }
    return {
      hudLine: hasKey
        ? 'Recipe complete — Escape out the Courtyard Exit!'
        : 'All 4 ingredients ready — Snatch Key from Serving Counter!',
      progressBadge: `${needed}/${needed} ING · ${trayTag}`,
      raceSeconds: null,
    };
  }

  // L7 Audit: Find 3 Ledger Clues & Confront Traitor
  if (mission.type === 'find_traitor') {
    const cluesNeeded = mission.clueItemIds?.length ?? 3;
    const cluesCount = state.collectedClueIds.length;
    if (cluesCount < cluesNeeded) {
      return {
        hudLine: `Find ${cluesNeeded} Vault Ledger Clues (${cluesCount}/${cluesNeeded}) to expose informant`,
        progressBadge: `${cluesCount}/${cluesNeeded} CLUES`,
        raceSeconds: null,
      };
    }
    if (!state.primaryComplete) {
      return {
        hudLine: 'All 3 Clues found — Confront informant at Center Audit Desk!',
        progressBadge: '3/3 CLUES · ACCUSE',
        raceSeconds: null,
      };
    }
    return {
      hudLine: hasKey
        ? 'Informant exposed — Escape Vault South Seal!'
        : 'Informant exposed — Grab Dean’s Golden Key (North Desk)!',
      progressBadge: 'AUDIT SOLVED',
      raceSeconds: null,
    };
  }

  // L8: Escort Helper Light-Bot + Restore 3 Sequential Breakers
  if (mission.type === 'escort') {
    const needed = mission.breakerSequenceIds?.length ?? 3;
    const count = state.restoredBreakerIds.length;
    const botTag = state.helperBotPaused ? 'BOT QUIET' : 'BOT LIT';
    if (!state.primaryComplete) {
      return {
        hudLine: `Escort Light-Bot · Restore Breakers 1→2→3 (${count}/${needed})`,
        progressBadge: `${count}/${needed} BRK · ${botTag}`,
        raceSeconds: null,
      };
    }
    return {
      hudLine: hasKey
        ? 'Grid 3/3 online — Escape South Blackout Door!'
        : 'Grid 3/3 online — Grab Blackout Exit Key (North Desk)!',
      progressBadge: `${needed}/${needed} BRK · ${botTag}`,
      raceSeconds: null,
    };
  }

  // L9: Mind Games (Class Vote + Paper Plane Distractions)
  if (mission.type === 'vote_choice') {
    const voteBadge = state.l9VoteCast ? 'VOTE CAST' : 'VOTE PENDING';
    const planeTag = state.planeDistractedInL9 ? 'PLANE HIT' : 'USE PLANE';
    if (!state.l9VoteCast) {
      return {
        hudLine: 'Cast Class 410 Vote at Ballot Box · Toss Paper Planes!',
        progressBadge: `${voteBadge} · ${planeTag}`,
        raceSeconds: null,
      };
    }
    if (!powerRestored) {
      return {
        hudLine: 'Vote cast — Grab East Fuse & restore West Breaker!',
        progressBadge: `${voteBadge} · ${planeTag}`,
        raceSeconds: null,
      };
    }
    return {
      hudLine: hasKey
        ? 'Escape through the Arena Exit Arch!'
        : 'Grab Merit Honor Key (North Desk) — Dodge Coker!',
      progressBadge: `${voteBadge} · ${planeTag}`,
      raceSeconds: null,
    };
  }

  // L10: The Archive (3 Documents + 3 Clocktower Beams)
  if (mission.type === 'find_clues') {
    const needed = mission.archiveDocItemIds?.length ?? 3;
    const count = state.collectedDocIds.length;
    if (!state.primaryComplete) {
      return {
        hudLine: `Find ${needed} Archive Documents (${count}/${needed}) · Dodge 3 Beams`,
        progressBadge: `${count}/${needed} DOCS`,
        raceSeconds: null,
      };
    }
    return {
      hudLine: hasKey
        ? 'Truth uncovered — Cross the Sanctum Bridge Exit!'
        : 'Documents 3/3 found — Grab Sanctum Bridge Key (North)!',
      progressBadge: `${needed}/${needed} DOCS`,
      raceSeconds: null,
    };
  }

  // Classic (L1 Faculty of IT)
  if (!hasAssignment) {
    return {
      hudLine: 'Ask IT allies for clues & find hidden Assignment',
      raceSeconds: null,
    };
  }
  if (!powerRestored) {
    return {
      hudLine: 'Grab North 30A Fuse & restore West Breaker',
      raceSeconds: null,
    };
  }
  if (!hasKey) {
    return {
      hudLine: 'Grab South Gate Key from Center Podium',
      raceSeconds: null,
    };
  }
  return {
    hudLine: 'Unlock the Faculty South Gate & escape!',
    raceSeconds: null,
  };
}

export function getConfessionalForLevel(
  level: LevelDef,
  timing: 'start' | 'end',
  speakerName: string,
  meritPointsTotal: number,
  victorEliminated?: boolean,
  trustFlags?: TrustFlags,
): { speaker: string; text: string; timing: 'start' | 'end' } | null {
  if (!level.confessionals || level.id === 0) return null;
  if (timing === 'start') {
    let startText = level.confessionals.start;
    if (level.id === 5 && trustFlags?.l4Ally === 'daniel') {
      startText =
        'Daniel is still buzzing after I picked his shortcut in Sector B—good thing too, because this robotics lab has a rogue Repair-Bot.';
    } else if (level.id === 5 && trustFlags?.l4Ally === 'bako') {
      startText =
        'Daniel gave me the side-eye because I teamed up with Mr. Bako earlier. Can we please focus on not getting tased by a Repair-Bot?';
    } else if (level.id === 6 && trustFlags?.l4Ally === 'bako') {
      startText =
        'Mr. Bako has my back after Sector B! Four ingredients across the banquet islands—and let me season Victor’s bowl with pure regret.';
    } else if (level.id === 6 && trustFlags?.l4Ally === 'daniel') {
      startText =
        'Mr. Bako is still salty I trusted Daniel over his intercom earlier. Time to quietly raid Mama Grace’s banquet tables anyway.';
    } else if (level.id === 8 && trustFlags?.l5BotReprogrammed) {
      startText =
        'After flipping Babatunde’s Repair-Bot in B-202, they stuck me with this squeaky Light-Bot in a blackout maze. At least it keeps my flashlight off!';
    } else if (level.id === 9 && trustFlags?.l7Accused) {
      startText =
        'Still thinking about exposing Prof. Danjuma’s informant in the Vault—and now Prof. Coker wants a full Class 410 expulsion vote?! Watch Victor squirm.';
    }
    return {
      speaker: `${speakerName} · Confessional Cam`,
      text: startText,
      timing: 'start',
    };
  }
  if (level.id === 3 && victorEliminated) {
    return {
      speaker: `${speakerName} · Confessional Cam`,
      text: 'Beat the elimination bell AND watched Victor get eliminated at the buzzer. Applied physics never looked so sweet!',
      timing: 'end',
    };
  }
  if (meritPointsTotal >= 150 && level.confessionals.highMeritEnd) {
    return {
      speaker: `${speakerName} · Confessional Cam`,
      text: level.confessionals.highMeritEnd,
      timing: 'end',
    };
  }
  return {
    speaker: `${speakerName} · Confessional Cam`,
    text: level.confessionals.end,
    timing: 'end',
  };
}
