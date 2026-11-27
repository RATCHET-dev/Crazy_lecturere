import type { AvatarEmoteId, AvatarExpression, AvatarId } from './avatarSystem';
import type { SurfaceMaterial } from './physics';

export type GamePhase = 'title' | 'playing' | 'paused' | 'victory' | 'gameover';
export type DifficultyLevel = 'relaxed' | 'standard' | 'honors';
export type StudentRank = 'S' | 'A' | 'B' | 'C';
export type LecturerId =
  | 'maduka'
  | 'misa'
  | 'balogun'
  | 'nwankwo'
  | 'babatunde'
  | 'osei'
  | 'danjuma'
  | 'adeyemi'
  | 'coker'
  | 'musa'
  | 'principal';

export type MadukaAiState =
  | 'PATROL'
  | 'SUSPICIOUS'
  | 'INVESTIGATE'
  | 'CHASE'
  | 'SEARCH'
  | 'RETURN_TO_PATROL';

export type ItemId =
  | 'assignment_note'
  | 'breaker_fuse'
  | 'rear_exit_key'
  | 'merit_dossier'
  | 'battery_pack'
  | 'soc_book_durkheim'
  | 'soc_book_deviance'
  | 'soc_book_herd'
  | 'law_shortcut_pass'
  | 'nut_ing_pepper'
  | 'nut_ing_stock'
  | 'nut_ing_rice'
  | 'nut_ing_spice'
  | 'eco_ledger_clue_1'
  | 'eco_ledger_clue_2'
  | 'eco_ledger_clue_3'
  | 'his_doc_ledger'
  | 'his_doc_blueprint'
  | 'his_doc_memo'
  | 'merit_seal_1'
  | 'merit_seal_2'
  | 'merit_seal_3';

export type MissionType =
  | 'classic'
  | 'collect_in_order'
  | 'timed_race'
  | 'hack_terminals'
  | 'escort'
  | 'find_traitor'
  | 'vote_choice'
  | 'find_clues'
  | 'boss_phases';

export interface LecturerAiOverride {
  sightRangeLit?: number;
  sightRangeDark?: number;
  flashlightSightBonus?: number;
  fovDeg?: number;
  hearingScale?: number;
  suspicionGainRate?: number;
  suspicionNearNpcScale?: number;
}

export interface TrustFlags {
  l4Ally?: 'bako' | 'daniel' | null;
  l5BotReprogrammed?: boolean;
  l7Accused?: string | null;
  l9Expelled?: string | null;
  l9VictorSpared?: boolean;
}

export interface ConfessionalPair {
  start: string;
  end: string;
  highMeritEnd?: string;
}

export interface MissionChoiceOption {
  id: string;
  label: string;
  detail: string;
  disabled?: boolean;
}

export interface MissionChoiceModalState {
  kind: 'l4_ally' | 'l7_confront' | 'l9_vote' | 'l11_final_choice';
  title: string;
  subtitle: string;
  options: MissionChoiceOption[];
}

export interface MissionDef {
  id: string;
  type: MissionType;
  title: string;
  hudTitle: string;
  bonusTitle: string;
  replacesPowerRestore?: boolean;
  orderedItemIds?: ItemId[];
  riddleHint?: string;
  raceLimitSeconds?: Record<DifficultyLevel, number>;
  meritReward: number;
  bonusMeritReward: number;
  paperPlaneIntroHint?: string;
  victorRacePath?: { x: number; z: number }[];
  // L4 Law Trial: posted no-sprint rule zone
  objectionZone?: { minX: number; maxX: number; minZ: number; maxZ: number };
  // L5 Engineering: 3 terminals + malfunctioning Repair-Bot patrol
  terminalIds?: string[];
  botPatrolPath?: { x: number; z: number }[];
  // L6 Nutrition: 4 unordered cooking ingredients + tray sabotage
  ingredientItemIds?: ItemId[];
  sabotageInteractableId?: string;
  // L7 Economics Audit: 3 clues + 3 suspect NPCs
  clueItemIds?: ItemId[];
  suspectNpcIds?: NpcId[];
  // L8 Electronics Circuit Breaker: 3 sequential breakers + light-bot escort
  breakerSequenceIds?: string[];
  // L9 Mind Games: Class vote interactable
  voteInteractableId?: string;
  // L10 The Archive: 3 Principal Merit documents
  archiveDocItemIds?: ItemId[];
  // L11 Boss Phases: 3 Merit Seals + Master Breaker + Phase 3 escape countdown
  sealItemIds?: ItemId[];
  masterBreakerId?: string;
  phase3Seconds?: Record<DifficultyLevel, number>;
}

export interface InventoryItem {
  id: ItemId;
  name: string;
  description: string;
}

export type AabbBoxKind = 'wall' | 'desk' | 'pillar' | 'door_locked' | 'locker' | 'server_rack';

export interface AabbBox {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  kind: AabbBoxKind;
}

export interface WorldBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface HiddenSpotDef {
  id: string;
  wingName: string;
  hintText: string;
  x: number;
  y: number;
  z: number;
}

export interface InteractableDef {
  id: string;
  kind:
    | 'pickup'
    | 'breaker'
    | 'locker'
    | 'exit_door'
    | 'office_desk'
    | 'npc_note'
    | 'plaque'
    | 'terminal'
    | 'sabotage_tray'
    | 'bot_override'
    | 'confront_desk'
    | 'vote_box';
  label: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  itemId?: ItemId;
}

export type NpcId =
  | 'daniel'
  | 'amara'
  | 'victor'
  | 'nneka'
  | 'bako'
  | 'chidi'
  | 'zainab'
  | 'femi'
  | 'kemi'
  | 'sadiq'
  | 'ifeoma'
  | 'ebuka';

export interface CarpetZone {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  color?: number;
}

export interface HazardBeamDef {
  id: string;
  baseX: number;
  baseZ: number;
  length: number;
  orientation: 'x' | 'z'; // 'x' = beam spans along X, sweeps along Z; 'z' = spans along Z, sweeps along X
  sweepAmplitude: number;
  sweepSpeed: number;
  beamHeight: number; // <= 0.55 means jump over; 0.95..1.25 means crouch/roll under
  color?: number;
}

export interface NpcDef {
  id: NpcId;
  name: string;
  role: string;
  x: number;
  z: number;
  yaw: number;
  behavior: 'ally' | 'rival_snitch' | 'guard_helper';
  dialogueLines: string[];
  rewardType?:
    | 'battery_boost'
    | 'distract_maduka'
    | 'power_assist'
    | 'merit_clue'
    | 'assignment_clue'
    | 'speed_sprint_refill';
  rewardText?: string;
  assignmentClue?: boolean;
  patrolAxis?: 'x' | 'z';
  patrolSpan?: number;
  patrolSpeed?: number;
}

export interface LevelTheme {
  floorColor: number;
  wallColor: number;
  deskColor: number;
  fogColor: number;
  fogDensity: number;
  hemiIntensity: number;
  lampColor: number;
  chalkboardHeading: string;
  chalkboardLines: string[];
  plaqueText: string;
}

export interface LevelWaypoint {
  x: number;
  z: number;
  lookYaw: number;
  dwellSeconds: number;
}

export interface LevelDef {
  id: number;
  shortCode: string;
  title: string;
  subtitle: string;
  crazyTwist: string;
  gimmickTag: string;
  lecturerId: LecturerId;
  startsInLockdown: boolean;
  requiresPowerRestore: boolean;
  ambientLit?: boolean;
  madukaSpeedMultiplier: number;
  breakSeconds?: number;
  worldBounds?: WorldBounds;
  hiddenAssignmentSpots?: HiddenSpotDef[];
  mission?: MissionDef;
  confessionals?: ConfessionalPair;
  playerSpawn: { x: number; z: number; yaw: number };
  madukaSpawn: { x: number; z: number; yaw: number };
  patrolRoute: LevelWaypoint[];
  colliders: AabbBox[];
  carpetZones: CarpetZone[];
  interactables: InteractableDef[];
  npcs: NpcDef[];
  hazardBeams: HazardBeamDef[];
  theme: LevelTheme;
  victoryTitle: string;
  victorySummary: string;
}

export interface ProtagonistProfile {
  avatarId: AvatarId;
  name: string;
  jacketColor: string;
  rank: StudentRank;
}

export interface GameHudSnapshot {
  levelId: number;
  totalLevels: number;
  levelTitle: string;
  crazyTwist: string;
  chapterTitle: string;
  objectiveText: string;
  missionLine: string;
  missionProgress?: string;
  bonusTitle?: string;
  bonusStatus?: 'active' | 'complete' | 'failed';
  meritPoints: number;
  meritEarnedRun: number;
  raceTimerSeconds: number | null;
  victorEliminated?: boolean;
  solitaryWarning?: boolean;
  objectionFlash?: boolean;
  repairBotReprogrammed?: boolean;
  helperBotPaused?: boolean;
  activeChoiceModal?: MissionChoiceModalState | null;
  pendingTrustFlags?: Partial<TrustFlags>;
  paperPlaneHint?: string | null;
  confessional: { speaker: string; text: string; timing: 'start' | 'end' } | null;
  stamina: number;
  battery: number;
  flashlightOn: boolean;
  crouching: boolean;
  sprinting: boolean;
  hiddenInLockerId: string | null;
  nearPrompt: string | null;
  nearInteractableId: string | null;
  inventory: InventoryItem[];
  powerRestored: boolean;
  lockdownTriggered: boolean;
  breakSecondsRemaining: number | null;
  lecturerId: LecturerId;
  lecturerName: string;
  madukaState: MadukaAiState;
  madukaDistance: number;
  suspicionLevel: number;
  dialogueSpeaker: string | null;
  dialogueText: string | null;
  elapsedSeconds: number;
  alertsTriggered: number;
  evidenceCollected: number;
  npcsTalkedCount: number;
  npcsTotalCount: number;
  rank: StudentRank;
  cameraMode: '1p' | '3p';
  expression: AvatarExpression;
  activeEmote: AvatarEmoteId | null;
  planeReady: boolean;
  rolling: boolean;
  grounded: boolean;
  surface: SurfaceMaterial;
  endingKind:
    | 'freedom_ch1'
    | 'graduate_quiet'
    | 'expose_merit'
    | 'caught'
    | 'race_timeout'
    | null;
  endingTitle?: string;
  endingSummary?: string;
  bossPhase?: 1 | 2 | 3;
  bossPhaseBanner?: string | null;
  sealsCollected?: number;
  sealsTotal?: number;
  bossCheckpointPhase?: 1 | 2 | 3;
  bossSecondChanceUsed?: boolean;
  bossInvulnActive?: boolean;
  bossLockerWarningSeconds?: number | null;
  bossSlowedSeconds?: number;
  bossTelegraphActive?: boolean;
  bossBatteryShockReady?: boolean;
  tutorial?: {
    completedCount: number;
    totalCount: number;
    activeStepTitle: string;
    phoneHint: string;
    laptopHint: string;
    allPreExitDone: boolean;
    steps: { id: string; title: string; done: boolean }[];
  };
}

export interface SaveGamePayload {
  version: 2;
  savedAt: string;
  profile: ProtagonistProfile;
  difficulty: DifficultyLevel;
  lecturerId: LecturerId;
  chapterReached: number;
  bestChapter1TimeSec: number | null;
  evidenceCollected: number;
  completedLevels: number[];
  bestTimesByLevel: Record<number, number>;
  tutorialCompleted?: boolean;
  meritPoints: number;
  bestMeritByLevel: Record<number, number>;
  trustFlags: TrustFlags;
}

