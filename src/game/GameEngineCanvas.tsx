import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  DifficultyLevel,
  GameHudSnapshot,
  GamePhase,
  HazardBeamDef,
  HiddenSpotDef,
  InventoryItem,
  ItemId,
  LecturerId,
  LevelDef,
  NpcDef,
  ProtagonistProfile,
  TrustFlags,
} from './types';
import { LecturerDef, PRINCIPAL_PHASE_LINES, getLecturerDef } from './lecturers';
import {
  ITEM_CATALOG,
  WORLD_BOUNDS,
  hasLineOfSight,
  resolvePlayerCollision,
} from './worldLayout';
import {
  CAMPAIGN_LEVELS,
  NPC_PALETTES,
  getLevelDef,
} from './levels';
import {
  createMadukaBrain,
  MadukaBrainState,
  stepMadukaAi,
} from './madukaAi';
import { GameAudioEngine, computeProximityCueParams } from './audio';
import {
  AvatarEmoteId,
  AvatarId,
  PLAYFUL_MADUKA_LINES,
  PaperAirplaneState,
  createPaperAirplane,
  getAvatarDef,
  resolveAvatarExpression,
  stepPaperAirplane,
} from './avatarSystem';
import {
  computeHeadBobOffsets,
  computeTargetCameraFov,
  computeTargetCameraRig,
} from './cameraSystem';
import {
  PHYSICS_CONSTANTS,
  PlayerPhysicsState,
  SurfaceMaterial,
  createInitialPhysicsState,
  resolveHorizontalCollision3D,
  stepPlayerPhysics,
} from './physics';
import {
  ControlSettings,
  DEFAULT_CONTROL_SETTINGS,
  clampSensitivity,
  computeLookDeltas,
} from './controls';
import {
  TutorialProgressState,
  createInitialTutorialState,
  getTutorialSummary,
} from './tutorial';
import {
  MissionRuntimeState,
  activateBossMasterBreaker,
  applyBossCheckpointState,
  applyBossSlowTool,
  awardRunMerit,
  buildL11FinalChoiceModal,
  buildL4AllyChoiceModal,
  computeMissionVictoryMerit,
  createMissionRuntime,
  evaluateBossFinalEnding,
  getConfessionalForLevel,
  getMissionHudSummary,
  handleBreakerSequenceInteract,
  handleBossSecondChanceCatch,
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

export interface MobileInputState {
  moveX: number; // -1..1
  moveY: number; // -1..1 (up is +1)
  lookDeltaX: number;
  lookDeltaY: number;
}

export interface GameEngineHandle {
  resetRun: () => void;
  toggleFlashlight: () => void;
  toggleCrouch: () => void;
  toggleCameraMode: () => void;
  triggerEmote: (emote: AvatarEmoteId) => void;
  triggerInteract: () => void;
  triggerJump: () => void;
  triggerRoll: () => void;
  toggleSprint: () => void;
  dismissConfessional: () => void;
  resolveMissionChoice: (optionId: string) => void;
  dismissMissionChoice: () => void;
  setMuted: (muted: boolean) => void;
  applyMobileLook: (dx: number, dy: number) => void;
  setMobileMove: (mx: number, my: number) => void;
  setMobileSprint: (sprinting: boolean) => void;
  triggerBossBatteryPulse: () => void;
  retryBossCheckpoint: (checkpointPhase: 1 | 2 | 3) => void;
}

interface GameEngineCanvasProps {
  gamePhase: GamePhase;
  difficulty: DifficultyLevel;
  profile: ProtagonistProfile;
  levelId: number;
  lecturerId: LecturerId;
  runNonce: number;
  baseMeritPoints?: number;
  trustFlags?: TrustFlags;
  controlSettings?: ControlSettings;
  onHudUpdate: (snapshot: GameHudSnapshot) => void;
  onPhaseChange: (phase: GamePhase, snapshot: GameHudSnapshot) => void;
  engineHandleRef: React.MutableRefObject<GameEngineHandle | null>;
}

function createChalkboardTex(heading: string, lines: string[]): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#16221c';
    ctx.fillRect(0, 0, 512, 256);

    ctx.fillStyle = 'rgba(235, 240, 230, 0.88)';
    ctx.font = 'bold 20px Georgia, serif';
    ctx.fillText(heading, 26, 44, 460);

    const line0 = lines[0] ?? 'PROF. AUGUSTUS B. MADUKA';
    ctx.font = line0.length > 50 ? '12px monospace' : '13px monospace';
    ctx.fillStyle = '#d99b43';
    ctx.fillText(line0, 26, 78, 460);

    ctx.font = '13px monospace';
    ctx.fillStyle = 'rgba(220, 226, 218, 0.78)';
    ctx.fillText(lines[1] ?? '', 26, 120, 460);
    ctx.fillText(lines[2] ?? '', 26, 152, 460);

    ctx.strokeStyle = 'rgba(235, 240, 230, 0.4)';
    ctx.strokeRect(26, 194, 235, 38);
    ctx.fillText('THE BLACKWOOD EXPERIMENT', 38, 218);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTileFloorTex(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1b2028';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 256; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 256);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(256, i);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 10);
  return tex;
}

function buildMadukaMesh(): {
  group: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  pointerArm: THREE.Group;
  flashlight: THREE.SpotLight;
  flashlightTarget: THREE.Object3D;
} {
  // Matches maduka_turnaround_4c84d9fe.svg (178 cm)
  const group = new THREE.Group();

  const jacketMat = new THREE.MeshStandardMaterial({ color: 0x26272c, roughness: 0.78, metalness: 0.06 });
  const trousersMat = new THREE.MeshStandardMaterial({ color: 0x33353b, roughness: 0.82, metalness: 0.04 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x17171a, roughness: 0.45, metalness: 0.15 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: 0xe9e4d8, roughness: 0.65 });
  const tieMat = new THREE.MeshStandardMaterial({ color: 0x6a1b25, roughness: 0.55 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0x8a5a3c, roughness: 0.6, metalness: 0.03 });
  const neckMat = new THREE.MeshStandardMaterial({ color: 0x7a4d33, roughness: 0.65 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x1e1e22, roughness: 0.85 });
  const templeMat = new THREE.MeshStandardMaterial({ color: 0x8c8c92, roughness: 0.75 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.25, metalness: 0.8 });
  const watchMat = new THREE.MeshStandardMaterial({ color: 0xc9ccd1, roughness: 0.2, metalness: 0.9 });
  const scleraMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2 });

  // Ground contact shadow
  const shadowDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.46, 24),
    new THREE.MeshBasicMaterial({ color: 0x050608, transparent: true, opacity: 0.45, depthWrite: false }),
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.015;
  group.add(shadowDisc);

  // Legs + Shoes pivoted at hip (y = 0.86)
  const buildLeg = (xOff: number) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(xOff, 0.86, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.8, 0.16), trousersMat);
    leg.position.set(0, -0.4, 0);
    leg.castShadow = true;
    legPivot.add(leg);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.075, 0.25), shoeMat);
    shoe.position.set(0, -0.822, 0.04);
    shoe.castShadow = true;
    legPivot.add(shoe);
    group.add(legPivot);
    return legPivot;
  };
  const leftLeg = buildLeg(-0.115);
  const rightLeg = buildLeg(0.115);

  // Shirt torso + open dark charcoal blazer panels revealing collar & burgundy tie
  const shirtBody = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.56, 0.21), shirtMat);
  shirtBody.position.set(0, 1.15, 0.005);
  group.add(shirtBody);

  for (const side of [-1, 1]) {
    const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.59, 0.235), jacketMat);
    lapel.position.set(side * 0.135, 1.14, 0);
    lapel.castShadow = true;
    group.add(lapel);
  }
  const backPanel = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.59, 0.11), jacketMat);
  backPanel.position.set(0, 1.14, -0.065);
  backPanel.castShadow = true;
  group.add(backPanel);

  // Collar + Burgundy Tie
  const collar = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 0.2), shirtMat);
  collar.position.set(0, 1.43, 0.02);
  group.add(collar);

  const tie = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.34, 0.03), tieMat);
  tie.position.set(0, 1.24, 0.125);
  group.add(tie);

  // Left resting arm with white cuff, silver watch & hand
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.26, 1.38, 0);
  const leftSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.52, 0.12), jacketMat);
  leftSleeve.position.set(0, -0.25, 0);
  leftArm.add(leftSleeve);
  const leftCuff = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.04, 0.125), shirtMat);
  leftCuff.position.set(0, -0.52, 0);
  leftArm.add(leftCuff);
  const watch = new THREE.Mesh(new THREE.BoxGeometry(0.122, 0.03, 0.13), watchMat);
  watch.position.set(0, -0.49, 0);
  leftArm.add(watch);
  const leftHand = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 10), skinMat);
  leftHand.position.set(0, -0.58, 0);
  leftArm.add(leftHand);
  group.add(leftArm);

  // Right pointer/flashlight arm
  const pointerArm = new THREE.Group();
  pointerArm.position.set(0.26, 1.38, 0);
  const rightSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.52, 0.12), jacketMat);
  rightSleeve.rotation.x = -Math.PI / 4.2;
  rightSleeve.position.set(0, -0.18, 0.16);
  pointerArm.add(rightSleeve);
  const rightCuff = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.04, 0.125), shirtMat);
  rightCuff.rotation.x = -Math.PI / 4.2;
  rightCuff.position.set(0, -0.36, 0.34);
  pointerArm.add(rightCuff);
  const rightHand = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 10), skinMat);
  rightHand.position.set(0, -0.41, 0.39);
  pointerArm.add(rightHand);
  const ruler = new THREE.Mesh(
    new THREE.BoxGeometry(0.03, 0.018, 0.62),
    new THREE.MeshStandardMaterial({ color: 0x9b6b3b, roughness: 0.45 }),
  );
  ruler.position.set(0, -0.41, 0.66);
  pointerArm.add(ruler);
  group.add(pointerArm);

  // Neck + Head + Silvering Temples + Stern Brows + Rectangular Spectacles
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.068, 0.12, 10), neckMat);
  neck.position.set(0, 1.49, 0);
  group.add(neck);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.25, 0.21), skinMat);
  head.position.set(0, 1.66, 0);
  head.castShadow = true;
  group.add(head);

  const hairTop = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.085, 0.225), hairMat);
  hairTop.position.set(0, 1.775, -0.01);
  group.add(hairTop);

  const hairBack = new THREE.Mesh(new THREE.BoxGeometry(0.225, 0.17, 0.06), hairMat);
  hairBack.position.set(0, 1.67, -0.095);
  group.add(hairBack);

  for (const side of [-1, 1]) {
    const temple = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.07, 0.075), templeMat);
    temple.position.set(side * 0.112, 1.71, -0.01);
    group.add(temple);

    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.018, 0.02), hairMat);
    brow.position.set(side * 0.052, 1.7, 0.108);
    brow.rotation.z = side * -0.12;
    group.add(brow);

    const sclera = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.024, 0.015), scleraMat);
    sclera.position.set(side * 0.048, 1.665, 0.106);
    group.add(sclera);

    const pupil = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.018), pupilMat);
    pupil.position.set(side * 0.048, 1.665, 0.11);
    group.add(pupil);

    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.046, 0.016), frameMat);
    frame.position.set(side * 0.05, 1.665, 0.116);
    group.add(frame);
  }
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.012, 0.016), frameMat);
  bridge.position.set(0, 1.668, 0.116);
  group.add(bridge);

  // Maduka SpotLight beam (+Z local)
  const flashlight = new THREE.SpotLight(0xffe1a6, 6.5, 18, Math.PI / 4.2, 0.48, 1.6);
  flashlight.position.set(0, 1.55, 0.32);
  const flashlightTarget = new THREE.Object3D();
  flashlightTarget.position.set(0, 0.6, 7.5);
  group.add(flashlight);
  group.add(flashlightTarget);
  flashlight.target = flashlightTarget;

  return { group, leftLeg, rightLeg, pointerArm, flashlight, flashlightTarget };
}

function buildLecturerMesh(lecturer: LecturerDef): ReturnType<typeof buildMadukaMesh> {
  if (lecturer.id === 'maduka') return buildMadukaMesh();

  const vis = lecturer.visual;
  const group = new THREE.Group();
  const isFemale = vis.silhouette === 'female';
  const isPrincipal = vis.silhouette === 'principal';

  const blazerMat = new THREE.MeshStandardMaterial({
    color: vis.jacketColor,
    roughness: isPrincipal ? 0.55 : 0.7,
    metalness: isPrincipal ? 0.18 : 0.08,
  });
  const lowerMat = new THREE.MeshStandardMaterial({ color: vis.pantsOrSkirtColor, roughness: 0.78, metalness: 0.05 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: vis.shirtColor, roughness: 0.55 });
  const accentMat = new THREE.MeshStandardMaterial({
    color: vis.tieOrAccentColor,
    roughness: 0.4,
    metalness: isPrincipal ? 0.65 : 0.15,
  });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x160e12, roughness: 0.35, metalness: 0.25 });
  const skinMat = new THREE.MeshStandardMaterial({ color: vis.skinColor, roughness: 0.58, metalness: 0.03 });
  const hairMat = new THREE.MeshStandardMaterial({ color: vis.hairColor, roughness: 0.8 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x22252c, roughness: 0.25, metalness: 0.82 });

  const eyeSocketMat = new THREE.MeshStandardMaterial({ color: 0x1a080c, roughness: 0.4 });
  const scleraMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });
  const glowEyeMat = vis.eyeGlowColor
    ? new THREE.MeshStandardMaterial({
        color: vis.eyeGlowColor,
        emissive: vis.eyeGlowColor,
        emissiveIntensity: 2.7,
        roughness: 0.15,
      })
    : new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2 });

  // Ground contact shadow
  const shadowDisc = new THREE.Mesh(
    new THREE.CircleGeometry(isPrincipal ? 0.54 : 0.45, 24),
    new THREE.MeshBasicMaterial({ color: 0x050608, transparent: true, opacity: 0.45, depthWrite: false }),
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.015;
  group.add(shadowDisc);

  // Legs
  const buildLeg = (xOff: number) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(xOff, 0.85, 0);
    const leg = new THREE.Mesh(
      new THREE.BoxGeometry(isFemale ? 0.115 : 0.14, 0.79, isFemale ? 0.125 : 0.16),
      isFemale ? skinMat : lowerMat,
    );
    leg.position.set(0, -0.395, 0);
    leg.castShadow = true;
    legPivot.add(leg);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(isFemale ? 0.125 : 0.145, 0.072, 0.24), shoeMat);
    shoe.position.set(0, -0.81, 0.04);
    shoe.castShadow = true;
    legPivot.add(shoe);
    group.add(legPivot);
    return legPivot;
  };
  const leftLeg = buildLeg(isFemale ? -0.095 : -0.115);
  const rightLeg = buildLeg(isFemale ? 0.095 : 0.115);

  // Skirt for female lecturers or ceremonial robe lower drape for Principal
  if (isFemale) {
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.215, 0.46, 12), lowerMat);
    skirt.position.set(0, 0.74, 0);
    skirt.castShadow = true;
    group.add(skirt);
  } else if (isPrincipal) {
    const robeSkirt = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.7, 12), blazerMat);
    robeSkirt.position.set(0, 0.62, 0);
    robeSkirt.castShadow = true;
    group.add(robeSkirt);
  }

  // Torso + Open Blazer + Tie/Sash
  const torsoW = isFemale ? 0.33 : isPrincipal ? 0.45 : 0.39;
  const torsoH = isFemale ? 0.51 : 0.57;
  const torsoY = isFemale ? 1.17 : 1.15;

  const shirtBody = new THREE.Mesh(new THREE.BoxGeometry(torsoW, torsoH, 0.2), shirtMat);
  shirtBody.position.set(0, torsoY, 0.008);
  group.add(shirtBody);

  for (const side of [-1, 1]) {
    const lapel = new THREE.Mesh(new THREE.BoxGeometry(torsoW * 0.38, torsoH + 0.03, 0.22), blazerMat);
    lapel.position.set(side * (torsoW * 0.35), torsoY, 0);
    lapel.castShadow = true;
    group.add(lapel);
  }
  const backPanel = new THREE.Mesh(new THREE.BoxGeometry(torsoW + 0.04, torsoH + 0.03, 0.1), blazerMat);
  backPanel.position.set(0, torsoY, -0.06);
  backPanel.castShadow = true;
  group.add(backPanel);

  if (isPrincipal) {
    // Ceremonial gold sash & shoulder mantle
    const sash = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.56, 0.24), accentMat);
    sash.position.set(0, 1.16, 0.01);
    sash.rotation.z = 0.32;
    group.add(sash);
    const collarMantle = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.09, 0.27), accentMat);
    collarMantle.position.set(0, 1.43, 0);
    group.add(collarMantle);
  } else if (!isFemale) {
    const tie = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.34, 0.03), accentMat);
    tie.position.set(0, 1.24, 0.12);
    group.add(tie);
  }

  // Left arm
  const leftArm = new THREE.Group();
  leftArm.position.set(isFemale ? -0.23 : -0.27, 1.38, 0);
  const leftSleeve = new THREE.Mesh(new THREE.BoxGeometry(isFemale ? 0.095 : 0.11, 0.5, 0.11), blazerMat);
  leftSleeve.position.set(0, -0.24, 0);
  leftArm.add(leftSleeve);
  const leftHand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 10), skinMat);
  leftHand.position.set(0, -0.54, 0);
  leftArm.add(leftHand);
  group.add(leftArm);

  // Right pointer arm + Lecturer-specific handheld prop
  const pointerArm = new THREE.Group();
  pointerArm.position.set(isFemale ? 0.23 : 0.27, 1.38, 0);
  const rightSleeve = new THREE.Mesh(new THREE.BoxGeometry(isFemale ? 0.095 : 0.11, 0.5, 0.11), blazerMat);
  rightSleeve.rotation.x = -Math.PI / 4.2;
  rightSleeve.position.set(0, -0.17, 0.15);
  pointerArm.add(rightSleeve);
  const rightHand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 10), skinMat);
  rightHand.position.set(0, -0.39, 0.37);
  pointerArm.add(rightHand);

  if (vis.prop === 'scepter') {
    const staff = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, 0.95, 10),
      new THREE.MeshStandardMaterial({ color: 0x1e1b18, roughness: 0.4, metalness: 0.5 }),
    );
    staff.rotation.x = Math.PI / 2;
    staff.position.set(0, -0.38, 0.65);
    pointerArm.add(staff);
    const orb = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.075),
      new THREE.MeshStandardMaterial({ color: 0xfde047, emissive: 0xfbbf24, emissiveIntensity: 1.6 }),
    );
    orb.position.set(0, -0.38, 1.14);
    pointerArm.add(orb);
  } else if (vis.prop === 'tablet' || vis.prop === 'ledger' || vis.prop === 'clipboard') {
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.03, 0.28),
      new THREE.MeshStandardMaterial({
        color: vis.prop === 'tablet' ? 0x0ea5e9 : vis.tieOrAccentColor,
        emissive: vis.prop === 'tablet' ? 0x22d3ee : 0x000000,
        emissiveIntensity: vis.prop === 'tablet' ? 0.7 : 0,
        roughness: 0.4,
      }),
    );
    board.position.set(0, -0.39, 0.52);
    pointerArm.add(board);
  } else if (vis.prop === 'gavel' || vis.prop === 'ladle') {
    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 0.48, 8),
      new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.5 }),
    );
    handle.rotation.x = Math.PI / 2;
    handle.position.set(0, -0.39, 0.58);
    pointerArm.add(handle);
    const headProp = new THREE.Mesh(
      vis.prop === 'ladle' ? new THREE.SphereGeometry(0.075, 10, 10) : new THREE.BoxGeometry(0.14, 0.06, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x9ca3af, metalness: 0.75, roughness: 0.25 }),
    );
    headProp.position.set(0, -0.39, 0.82);
    pointerArm.add(headProp);
  } else {
    const baton = new THREE.Mesh(
      new THREE.BoxGeometry(0.026, 0.022, 0.62),
      new THREE.MeshStandardMaterial({
        color: vis.tieOrAccentColor,
        emissive: vis.prop === 'stun_rod' ? 0xa855f7 : 0x000000,
        emissiveIntensity: vis.prop === 'stun_rod' ? 1.1 : 0,
        roughness: 0.35,
      }),
    );
    baton.position.set(0, -0.39, 0.64);
    pointerArm.add(baton);
  }
  group.add(pointerArm);

  // Neck + Head + Hair + Cap/Crown/Bun + Brows + Eyes + Glasses
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.062, 0.12, 10), skinMat);
  neck.position.set(0, 1.49, 0);
  group.add(neck);

  const head = new THREE.Mesh(new THREE.BoxGeometry(isFemale ? 0.205 : 0.22, 0.245, 0.205), skinMat);
  head.position.set(0, 1.66, 0);
  head.castShadow = true;
  group.add(head);

  const hairCap = new THREE.Mesh(new THREE.BoxGeometry(0.225, 0.088, 0.22), hairMat);
  hairCap.position.set(0, 1.775, -0.008);
  group.add(hairCap);

  const hairBack = new THREE.Mesh(new THREE.BoxGeometry(0.22, isFemale ? 0.23 : 0.17, 0.07), hairMat);
  hairBack.position.set(0, isFemale ? 1.64 : 1.67, -0.092);
  group.add(hairBack);

  if (vis.hasBun) {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.088, 12, 12), hairMat);
    bun.position.set(0, 1.84, -0.085);
    group.add(bun);
  }

  if (vis.hasCapOrCrown) {
    if (isPrincipal) {
      // Ceremonial Principal Mortarboard / Crown Cap
      const capBase = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 0.08, 12), blazerMat);
      capBase.position.set(0, 1.83, -0.01);
      group.add(capBase);
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.025, 0.34), blazerMat);
      board.position.set(0, 1.88, -0.01);
      group.add(board);
      const tassel = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.14, 0.03), accentMat);
      tassel.position.set(0.16, 1.82, 0.12);
      group.add(tassel);
    } else {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.25), accentMat);
      cap.position.set(0, 1.82, 0.01);
      group.add(cap);
    }
  }

  for (const side of [-1, 1]) {
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.017, 0.02), hairMat);
    brow.position.set(side * 0.048, 1.702, 0.106);
    brow.rotation.z = side * (isFemale || isPrincipal ? -0.22 : -0.14);
    group.add(brow);

    if (vis.eyeGlowColor) {
      const socket = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.026, 0.014), eyeSocketMat);
      socket.position.set(side * 0.046, 1.666, 0.102);
      group.add(socket);
      const eyeMesh = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.02, 0.018), glowEyeMat);
      eyeMesh.position.set(side * 0.046, 1.666, 0.107);
      group.add(eyeMesh);
    } else {
      const sclera = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.024, 0.014), scleraMat);
      sclera.position.set(side * 0.048, 1.665, 0.105);
      group.add(sclera);
      const pupil = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.018), glowEyeMat);
      pupil.position.set(side * 0.048, 1.665, 0.109);
      group.add(pupil);
    }

    if (vis.hasGlasses) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.044, 0.016), frameMat);
      frame.position.set(side * 0.049, 1.665, 0.115);
      group.add(frame);
    }
  }

  if (vis.hasGlasses) {
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.012, 0.016), frameMat);
    bridge.position.set(0, 1.668, 0.115);
    group.add(bridge);
  }

  if (isFemale) {
    const lips = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.016, 0.015), accentMat);
    lips.position.set(0, 1.592, 0.104);
    lips.rotation.z = -0.06;
    group.add(lips);
  }

  if (vis.eyeGlowColor) {
    const eyeGlow = new THREE.PointLight(vis.eyeGlowColor, 1.45, 2.8, 1.5);
    eyeGlow.position.set(0, 1.67, 0.22);
    group.add(eyeGlow);
  }

  const flashlight = new THREE.SpotLight(vis.spotlightColor, 6.8, 18.5, Math.PI / 4.2, 0.48, 1.6);
  flashlight.position.set(0, 1.55, 0.32);
  const flashlightTarget = new THREE.Object3D();
  flashlightTarget.position.set(0, 0.6, 7.5);
  group.add(flashlight);
  group.add(flashlightTarget);
  flashlight.target = flashlightTarget;

  return { group, leftLeg, rightLeg, pointerArm, flashlight, flashlightTarget };
}

function buildProtagonistMesh(initialProfile: ProtagonistProfile): {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  glassesGroup: THREE.Group;
  headbandMesh: THREE.Mesh;
  backpackGroup: THREE.Group;
  satchelGroup: THREE.Group;
  hoodieMat: THREE.MeshStandardMaterial;
  trimMat: THREE.MeshStandardMaterial;
  skinMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
} {
  const def = getAvatarDef(initialProfile.avatarId);
  const group = new THREE.Group();
  const bodyPivot = new THREE.Group();
  group.add(bodyPivot);

  const hoodieMat = new THREE.MeshStandardMaterial({
    color: initialProfile.jacketColor,
    roughness: 0.72,
    metalness: 0.05,
  });
  const trimColor = new THREE.Color(initialProfile.jacketColor).multiplyScalar(0.78);
  const trimMat = new THREE.MeshStandardMaterial({ color: trimColor, roughness: 0.78, metalness: 0.05 });
  const jeansMat = new THREE.MeshStandardMaterial({ color: 0x2b3445, roughness: 0.85 });
  const sneakerMat = new THREE.MeshStandardMaterial({ color: 0xedeadc, roughness: 0.55 });
  const soleMat = new THREE.MeshStandardMaterial({ color: 0xe0a526, roughness: 0.6 });
  const skinMat = new THREE.MeshStandardMaterial({ color: def.skinColor, roughness: 0.6 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x121214, roughness: 0.85 });
  const packMat = new THREE.MeshStandardMaterial({ color: 0x3a3a3f, roughness: 0.75 });
  const packPocketMat = new THREE.MeshStandardMaterial({ color: 0x2f2f34, roughness: 0.75 });
  const accentMat = new THREE.MeshStandardMaterial({ color: def.accentColor, roughness: 0.45 });
  const stringMat = new THREE.MeshStandardMaterial({ color: 0xe9e4d8, roughness: 0.6 });
  const watchBandMat = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.4 });
  const watchScreenMat = new THREE.MeshStandardMaterial({
    color: 0x6fd0c8,
    emissive: 0x6fd0c8,
    emissiveIntensity: 0.65,
  });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e2228, roughness: 0.3, metalness: 0.8 });
  const scleraMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2 });

  const shadowDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.44, 24),
    new THREE.MeshBasicMaterial({ color: 0x050608, transparent: true, opacity: 0.45, depthWrite: false }),
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.015;
  group.add(shadowDisc);

  // Jeans + Cream/Mustard-Sole Sneakers
  const buildLeg = (xOff: number) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(xOff, 0.84, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.77, 0.16), jeansMat);
    leg.position.set(0, -0.385, 0);
    leg.castShadow = true;
    legPivot.add(leg);
    const sneaker = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.068, 0.25), sneakerMat);
    sneaker.position.set(0, -0.785, 0.04);
    legPivot.add(sneaker);
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.026, 0.255), soleMat);
    sole.position.set(0, -0.827, 0.04);
    legPivot.add(sole);
    bodyPivot.add(legPivot);
    return legPivot;
  };
  const leftLeg = buildLeg(-0.115);
  const rightLeg = buildLeg(0.115);

  // Hoodie Torso + Hem + Kangaroo Pocket + Drawstrings + Chest Badge
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.23), hoodieMat);
  torso.position.set(0, 1.13, 0);
  torso.castShadow = true;
  bodyPivot.add(torso);

  const hem = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.065, 0.238), trimMat);
  hem.position.set(0, 0.87, 0);
  bodyPivot.add(hem);

  const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.16, 0.04), trimMat);
  pocket.position.set(0, 0.99, 0.125);
  bodyPivot.add(pocket);

  const chestBadge = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.02), accentMat);
  chestBadge.position.set(0.12, 1.29, 0.122);
  bodyPivot.add(chestBadge);

  for (const side of [-1, 1]) {
    const drawstring = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.18, 0.015), stringMat);
    drawstring.position.set(side * 0.032, 1.29, 0.124);
    bodyPivot.add(drawstring);
  }

  const hoodCollar = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.09, 0.25), trimMat);
  hoodCollar.position.set(0, 1.43, -0.01);
  bodyPivot.add(hoodCollar);

  // Backpack Style (Tunde & Daniel)
  const backpackGroup = new THREE.Group();
  const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.54, 0.17), packMat);
  backpack.position.set(0, 1.16, -0.19);
  backpack.castShadow = true;
  backpackGroup.add(backpack);
  const packPocket = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.05), packPocketMat);
  packPocket.position.set(0, 1.04, -0.28);
  backpackGroup.add(packPocket);
  const packStripe = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.024, 0.055), accentMat);
  packStripe.position.set(0, 1.15, -0.28);
  backpackGroup.add(packStripe);
  for (const side of [-1, 1]) {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 0.25), accentMat);
    strap.position.set(side * 0.135, 1.21, 0);
    backpackGroup.add(strap);
  }
  backpackGroup.visible = def.packStyle === 'backpack';
  bodyPivot.add(backpackGroup);

  // Crossbody Satchel Style (Amara & Victor)
  const satchelGroup = new THREE.Group();
  const satchelStrap = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.55, 0.26), accentMat);
  satchelStrap.position.set(0, 1.15, 0);
  satchelStrap.rotation.z = 0.55;
  satchelGroup.add(satchelStrap);
  const satchelBag = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.26, 0.28), packMat);
  satchelBag.position.set(-0.24, 0.9, -0.05);
  satchelGroup.add(satchelBag);
  satchelGroup.visible = def.packStyle === 'satchel';
  bodyPivot.add(satchelGroup);

  // Left Arm (with smartwatch!) + Right Arm
  const buildArm = (side: number, hasWatch: boolean) => {
    const armPivot = new THREE.Group();
    armPivot.position.set(side * 0.27, 1.36, 0);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.5, 0.12), hoodieMat);
    sleeve.position.set(0, -0.24, 0);
    armPivot.add(sleeve);
    const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.116, 0.055, 0.126), trimMat);
    cuff.position.set(0, -0.5, 0);
    armPivot.add(cuff);
    if (hasWatch) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.122, 0.035, 0.132), watchBandMat);
      band.position.set(0, -0.525, 0);
      armPivot.add(band);
      const screen = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.024, 0.02), watchScreenMat);
      screen.position.set(0, -0.525, 0.068);
      armPivot.add(screen);
    }
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 10), skinMat);
    hand.position.set(0, -0.58, 0);
    armPivot.add(hand);
    bodyPivot.add(armPivot);
    return armPivot;
  };
  const leftArm = buildArm(1, true);
  const rightArm = buildArm(-1, false);

  // Pivoted Head Group (tilts, nods, shakes during playful emotes!)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.44, 0);
  bodyPivot.add(headGroup);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.066, 0.11, 10), skinMat);
  neck.position.set(0, 0.03, 0);
  headGroup.add(neck);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.215, 0.24, 0.205), skinMat);
  head.position.set(0, 0.19, 0);
  head.castShadow = true;
  headGroup.add(head);

  const hairTop = new THREE.Mesh(new THREE.BoxGeometry(0.226, 0.085, 0.218), hairMat);
  hairTop.position.set(0, 0.3, -0.01);
  headGroup.add(hairTop);

  const hairBack = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.06), hairMat);
  hairBack.position.set(0, 0.2, -0.09);
  headGroup.add(hairBack);

  const headbandMesh = new THREE.Mesh(new THREE.BoxGeometry(0.232, 0.032, 0.225), accentMat);
  headbandMesh.position.set(0, 0.265, -0.005);
  headbandMesh.visible = Boolean(def.headbandColor);
  headGroup.add(headbandMesh);

  const glassesGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.016, 0.018), hairMat);
    brow.position.set(side * 0.048, 0.23, 0.104);
    headGroup.add(brow);
    const sclera = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.024, 0.015), scleraMat);
    sclera.position.set(side * 0.048, 0.195, 0.104);
    headGroup.add(sclera);
    const pupil = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 0.018), pupilMat);
    pupil.position.set(side * 0.048, 0.195, 0.108);
    headGroup.add(pupil);

    const rim = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.042, 0.016), frameMat);
    rim.position.set(side * 0.048, 0.195, 0.114);
    glassesGroup.add(rim);
  }
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.012, 0.016), frameMat);
  bridge.position.set(0, 0.198, 0.114);
  glassesGroup.add(bridge);
  glassesGroup.visible = def.hasGlasses;
  headGroup.add(glassesGroup);

  return {
    group,
    bodyPivot,
    headGroup,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    glassesGroup,
    headbandMesh,
    backpackGroup,
    satchelGroup,
    hoodieMat,
    trimMat,
    skinMat,
    accentMat,
  };
}

function buildFirstPersonArm(initialProfile: ProtagonistProfile): {
  group: THREE.Group;
  hoodieMat: THREE.MeshStandardMaterial;
  trimMat: THREE.MeshStandardMaterial;
  skinMat: THREE.MeshStandardMaterial;
} {
  const def = getAvatarDef(initialProfile.avatarId);
  const group = new THREE.Group();
  const hoodieMat = new THREE.MeshStandardMaterial({ color: initialProfile.jacketColor, roughness: 0.72 });
  const trimMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(initialProfile.jacketColor).multiplyScalar(0.78),
    roughness: 0.78,
  });
  const skinMat = new THREE.MeshStandardMaterial({ color: def.skinColor, roughness: 0.6 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x262930, roughness: 0.35, metalness: 0.8 });
  const lensMat = new THREE.MeshStandardMaterial({
    color: 0xfff1d6,
    emissive: 0xffe4b3,
    emissiveIntensity: 0.85,
  });

  const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.095, 0.42), hoodieMat);
  sleeve.position.set(0.28, -0.24, -0.34);
  sleeve.rotation.x = 0.08;
  group.add(sleeve);

  const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.102, 0.102, 0.055), trimMat);
  cuff.position.set(0.275, -0.22, -0.54);
  cuff.rotation.x = 0.08;
  group.add(cuff);

  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 10), skinMat);
  hand.position.set(0.27, -0.21, -0.59);
  group.add(hand);

  const torchBody = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.022, 0.22, 10), metalMat);
  torchBody.rotation.x = Math.PI / 2;
  torchBody.position.set(0.27, -0.19, -0.62);
  group.add(torchBody);

  const torchHead = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.026, 0.055, 12), metalMat);
  torchHead.rotation.x = Math.PI / 2;
  torchHead.position.set(0.27, -0.19, -0.73);
  group.add(torchHead);

  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.03, 12), lensMat);
  lens.rotation.y = Math.PI;
  lens.position.set(0.27, -0.19, -0.76);
  group.add(lens);

  return { group, hoodieMat, trimMat, skinMat };
}

function buildPaperAirplaneMesh(): THREE.Group {
  const g = new THREE.Group();
  const paperMat = new THREE.MeshStandardMaterial({
    color: 0xf7f3e8,
    emissive: 0xd99b43,
    emissiveIntensity: 0.25,
    roughness: 0.55,
    side: THREE.DoubleSide,
  });
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.42, 3), paperMat);
  body.rotation.x = -Math.PI / 2;
  body.scale.set(1.6, 1, 0.22);
  g.add(body);
  return g;
}

function buildStudentDeskMesh(
  width: number,
  woodMat: THREE.Material,
  steelMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const top = new THREE.Mesh(new THREE.BoxGeometry(width, 0.08, 0.75), woodMat);
  top.position.set(0, 0.88, 0);
  top.castShadow = true;
  top.receiveShadow = true;
  g.add(top);

  const modesty = new THREE.Mesh(new THREE.BoxGeometry(width - 0.1, 0.62, 0.06), woodMat);
  modesty.position.set(0, 0.52, -0.32);
  modesty.castShadow = true;
  modesty.receiveShadow = true;
  g.add(modesty);

  const legGeo = new THREE.BoxGeometry(0.07, 0.86, 0.07);
  for (const lx of [-width * 0.45, 0, width * 0.45]) {
    const leg = new THREE.Mesh(legGeo, steelMat);
    leg.position.set(lx, 0.43, -0.28);
    g.add(leg);
  }
  return g;
}

function buildLockerMesh(lockerMat: THREE.Material, accentMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.2, 1.2), lockerMat);
  body.position.set(0, 1.1, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  const vent = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.35, 0.6), accentMat);
  vent.position.set(0.56, 1.65, 0);
  g.add(vent);

  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.18, 0.05), accentMat);
  handle.position.set(0.57, 1.1, 0.38);
  g.add(handle);
  return g;
}

function buildRepairBotMesh(): {
  group: THREE.Group;
  antenna: THREE.Group;
  visorMat: THREE.MeshStandardMaterial;
  beaconMat: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshBasicMaterial;
} {
  // Composite 7-part Repair-Bot pivoted at bottom-center (y = 0)
  const group = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.38, metalness: 0.72 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45, metalness: 0.35 });
  const treadMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85, metalness: 0.1 });
  const visorMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 1.9,
    roughness: 0.2,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 2.2,
    roughness: 0.2,
  });
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xef4444,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
  });

  // 1. Status Floor Ring
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.56, 24), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.02;
  group.add(ring);

  // 2. Tracked Chassis Base + Dual Wheel Pods
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.18, 0.62), hullMat);
  chassis.position.set(0, 0.16, 0);
  chassis.castShadow = true;
  group.add(chassis);
  for (const side of [-1, 1]) {
    const tread = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.64, 12), treadMat);
    tread.rotation.x = Math.PI / 2;
    tread.position.set(side * 0.29, 0.11, 0);
    group.add(tread);
  }

  // 3. Cylindrical Core Torso + Hazard Collar
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.46, 14), hullMat);
  torso.position.set(0, 0.48, 0);
  torso.castShadow = true;
  group.add(torso);
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.08, 14), trimMat);
  collar.position.set(0, 0.68, 0);
  group.add(collar);

  // 4. Dual Manipulator Claws
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.34), trimMat);
    arm.position.set(side * 0.29, 0.52, 0.14);
    group.add(arm);
  }

  // 5. Scanner Head + Glowing Visor Eye (+Z forward)
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.24, 0.34), hullMat);
  head.position.set(0, 0.86, 0.02);
  head.castShadow = true;
  group.add(head);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.085, 0.05), visorMat);
  visor.position.set(0, 0.87, 0.185);
  group.add(visor);

  // 6. Rotating Telemetry Antenna + Beacon Tip
  const antenna = new THREE.Group();
  antenna.position.set(0, 0.98, -0.02);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.28, 8), trimMat);
  mast.position.set(0, 0.14, 0);
  antenna.add(mast);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), beaconMat);
  beacon.position.set(0, 0.3, 0);
  antenna.add(beacon);
  group.add(antenna);

  return { group, antenna, visorMat, beaconMat, ringMat };
}

function buildHelperBotMesh(): {
  group: THREE.Group;
  antenna: THREE.Group;
  visorMat: THREE.MeshStandardMaterial;
  beaconMat: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshBasicMaterial;
  lamp: THREE.PointLight;
} {
  const bot = buildRepairBotMesh();
  bot.group.scale.setScalar(0.74);
  bot.visorMat.color.setHex(0x38bdf8);
  bot.visorMat.emissive.setHex(0x38bdf8);
  bot.beaconMat.color.setHex(0x38bdf8);
  bot.beaconMat.emissive.setHex(0x38bdf8);
  bot.ringMat.color.setHex(0x38bdf8);

  const lamp = new THREE.PointLight(0x7dd3fc, 6.2, 11.5, 1.1);
  lamp.position.set(0, 1.18, 0.15);
  bot.group.add(lamp);

  return { ...bot, lamp };
}

function buildNpcMesh(npc: NpcDef): {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  rightArm: THREE.Group;
  ringMesh: THREE.Mesh;
} {
  const pal = NPC_PALETTES[npc.id];
  const group = new THREE.Group();
  const bodyPivot = new THREE.Group();
  group.add(bodyPivot);

  const coatMat = new THREE.MeshStandardMaterial({ color: pal.coatColor, roughness: 0.72 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pal.pantsColor, roughness: 0.85 });
  const skinMat = new THREE.MeshStandardMaterial({ color: pal.skinColor, roughness: 0.6 });
  const accentMat = new THREE.MeshStandardMaterial({ color: pal.accentColor, roughness: 0.45 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x151518, roughness: 0.85 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x1c1c20, roughness: 0.5 });

  // Ground beacon ring so player immediately spots Blackwood NPCs
  const ringColor = npc.behavior === 'rival_snitch' ? 0xef4444 : pal.accentColor;
  const ringMesh = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.52, 24),
    new THREE.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    }),
  );
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.y = 0.02;
  group.add(ringMesh);

  const makeLeg = (xOff: number) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(xOff, 0.82, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.76, 0.15), pantsMat);
    leg.position.set(0, -0.38, 0);
    leg.castShadow = true;
    legPivot.add(leg);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.07, 0.23), shoeMat);
    shoe.position.set(0, -0.785, 0.035);
    legPivot.add(shoe);
    bodyPivot.add(legPivot);
    return legPivot;
  };
  const leftLeg = makeLeg(-0.11);
  const rightLeg = makeLeg(0.11);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.55, 0.22), coatMat);
  torso.position.set(0, 1.12, 0);
  torso.castShadow = true;
  bodyPivot.add(torso);

  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.36, 0.03), accentMat);
  stripe.position.set(0, 1.18, 0.115);
  bodyPivot.add(stripe);

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.26, 1.34, 0);
  const lSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.48, 0.11), coatMat);
  lSleeve.position.set(0, -0.23, 0);
  leftArm.add(lSleeve);
  const lHand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), skinMat);
  lHand.position.set(0, -0.51, 0);
  leftArm.add(lHand);
  bodyPivot.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.26, 1.34, 0);
  const rSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.48, 0.11), coatMat);
  rSleeve.position.set(0, -0.23, 0);
  rightArm.add(rSleeve);
  const rHand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), skinMat);
  rHand.position.set(0, -0.51, 0);
  rightArm.add(rHand);
  if (
    pal.prop === 'book' ||
    pal.prop === 'clipboard' ||
    pal.prop === 'folder' ||
    pal.prop === 'tablet'
  ) {
    const propMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.04, 0.24),
      new THREE.MeshStandardMaterial({
        color: pal.accentColor,
        emissive: pal.prop === 'tablet' ? pal.accentColor : 0x000000,
        emissiveIntensity: pal.prop === 'tablet' ? 0.55 : 0,
        roughness: 0.45,
      }),
    );
    propMesh.position.set(0, -0.49, 0.13);
    rightArm.add(propMesh);
  } else if (pal.prop === 'torch') {
    const torch = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, 0.22, 8),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0xfacc15, emissiveIntensity: 0.4 }),
    );
    torch.rotation.x = Math.PI / 2;
    torch.position.set(0, -0.48, 0.12);
    rightArm.add(torch);
  }
  bodyPivot.add(rightArm);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.064, 0.12, 8), skinMat);
  neck.position.set(0, 1.435, 0);
  bodyPivot.add(neck);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.23, 0.2), skinMat);
  head.position.set(0, 1.59, 0);
  head.castShadow = true;
  bodyPivot.add(head);

  const hair = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.215), hairMat);
  hair.position.set(0, 1.71, -0.01);
  bodyPivot.add(hair);

  if (pal.hasCap) {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.235, 0.075, 0.25), coatMat);
    cap.position.set(0, 1.74, 0.02);
    bodyPivot.add(cap);
  }
  if (pal.hasGlasses) {
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e2228, metalness: 0.7 });
    for (const side of [-1, 1]) {
      const rim = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.04, 0.015), frameMat);
      rim.position.set(side * 0.046, 1.6, 0.108);
      bodyPivot.add(rim);
    }
  }

  const scleraMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x111111 });
  for (const side of [-1, 1]) {
    const sc = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.022, 0.014), scleraMat);
    sc.position.set(side * 0.045, 1.6, 0.102);
    bodyPivot.add(sc);
    const pu = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 0.016), pupilMat);
    pu.position.set(side * 0.045, 1.6, 0.106);
    bodyPivot.add(pu);
  }

  group.position.set(npc.x, 0, npc.z);
  group.rotation.y = npc.yaw;
  return { group, bodyPivot, leftLeg, rightLeg, rightArm, ringMesh };
}

export function GameEngineCanvas({
  gamePhase,
  difficulty,
  profile,
  levelId,
  lecturerId,
  runNonce,
  baseMeritPoints = 0,
  trustFlags = {},
  controlSettings = DEFAULT_CONTROL_SETTINGS,
  onHudUpdate,
  onPhaseChange,
  engineHandleRef,
}: GameEngineCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);

  const phaseRef = useRef<GamePhase>(gamePhase);
  const difficultyRef = useRef<DifficultyLevel>(difficulty);
  const profileRef = useRef<ProtagonistProfile>(profile);
  const levelIdRef = useRef<number>(levelId);
  const lecturerIdRef = useRef<LecturerId>(lecturerId);
  const runNonceRef = useRef<number>(runNonce);
  const baseMeritPointsRef = useRef<number>(baseMeritPoints);
  const trustFlagsRef = useRef<TrustFlags>(trustFlags);
  const controlSettingsRef = useRef<ControlSettings>(controlSettings);
  const onHudUpdateRef = useRef(onHudUpdate);
  const onPhaseChangeRef = useRef(onPhaseChange);

  phaseRef.current = gamePhase;
  difficultyRef.current = difficulty;
  profileRef.current = profile;
  levelIdRef.current = levelId;
  lecturerIdRef.current = lecturerId;
  runNonceRef.current = runNonce;
  baseMeritPointsRef.current = baseMeritPoints;
  trustFlagsRef.current = trustFlags;
  controlSettingsRef.current = controlSettings;
  onHudUpdateRef.current = onHudUpdate;
  onPhaseChangeRef.current = onPhaseChange;

  const resetFnRef = useRef<(() => void) | null>(null);
  const syncProfileRef = useRef<((prof: ProtagonistProfile) => void) | null>(null);
  const syncLecturerRef = useRef<((id: LecturerId) => void) | null>(null);

  useEffect(() => {
    if (runNonce > 0 || levelId > 0) {
      resetFnRef.current?.();
    }
  }, [runNonce, levelId]);

  useEffect(() => {
    syncProfileRef.current?.(profile);
  }, [profile]);

  useEffect(() => {
    syncLecturerRef.current?.(lecturerId);
  }, [lecturerId]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const audio = new GameAudioEngine();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0d1118);
    scene.fog = new THREE.FogExp2(0x0d1118, 0.028);

    const camera = new THREE.PerspectiveCamera(64, width / height, 0.1, 115);
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Lighting rig: Cool Campus Hemisphere + Moonlight Directional + Hall Ceiling Lamps + Player Flashlight
    const hemiLight = new THREE.HemisphereLight(0xa3c0e6, 0x332820, 1.35);
    scene.add(hemiLight);

    const moonDir = new THREE.DirectionalLight(0xb8d0f2, 0.9);
    moonDir.position.set(-14, 18, 8);
    if (!isSoftwareGl) {
      moonDir.castShadow = true;
      moonDir.shadow.mapSize.set(1024, 1024);
      moonDir.shadow.camera.near = 1;
      moonDir.shadow.camera.far = 65;
      moonDir.shadow.camera.left = -22;
      moonDir.shadow.camera.right = 22;
      moonDir.shadow.camera.top = 22;
      moonDir.shadow.camera.bottom = -22;
      moonDir.shadow.bias = -0.0005;
    }
    scene.add(moonDir);

    const hallLampA = new THREE.PointLight(0xffdca3, 8.5, 24, 1.0);
    hallLampA.position.set(0, 4.1, -5.0);
    scene.add(hallLampA);

    const hallLampB = new THREE.PointLight(0xffdca3, 7.5, 24, 1.0);
    hallLampB.position.set(0, 4.1, 4.8);
    scene.add(hallLampB);

    const officeLamp = new THREE.PointLight(0xffb454, 6.0, 12, 1.1);
    officeLamp.position.set(7.8, 2.5, -9.8);
    scene.add(officeLamp);

    const exitLight = new THREE.PointLight(0xef4444, 3.2, 9, 1.2);
    exitLight.position.set(0, 3.3, 11.4);
    scene.add(exitLight);

    // Player Flashlight mounted to camera
    const playerFlashlight = new THREE.SpotLight(0xfff1d6, 12.0, 26, Math.PI / 4.8, 0.45, 1.1);
    const playerFlashTarget = new THREE.Object3D();
    playerFlashTarget.position.set(0, -0.05, -10);
    camera.add(playerFlashlight);
    camera.add(playerFlashTarget);
    playerFlashlight.target = playerFlashTarget;
    scene.add(camera);

    // Materials
    const floorTex = createTileFloorTex();
    floorTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: floorTex,
      roughness: 0.78,
      metalness: 0.08,
    });
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x2c3442,
      roughness: 0.82,
      metalness: 0.06,
    });
    const woodMat = new THREE.MeshStandardMaterial({
      color: 0x6b4830,
      roughness: 0.68,
      metalness: 0.05,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x3b4452,
      roughness: 0.35,
      metalness: 0.75,
    });
    const lockerMat = new THREE.MeshStandardMaterial({
      color: 0x435161,
      roughness: 0.42,
      metalness: 0.62,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd99b43,
      roughness: 0.25,
      metalness: 0.85,
    });

    // Persistent Room Shell
    const floor = new THREE.Mesh(new THREE.BoxGeometry(24.5, 0.2, 26), floorMat);
    floor.position.set(0, -0.1, 0);
    floor.receiveShadow = true;
    scene.add(floor);

    const ceiling = new THREE.Mesh(
      new THREE.BoxGeometry(24.5, 0.2, 26),
      new THREE.MeshStandardMaterial({ color: 0x1e242e, roughness: 0.9 }),
    );
    ceiling.position.set(0, 4.9, 0);
    scene.add(ceiling);

    // Dynamic Level Container (rebuilt cleanly whenever levelId changes)
    const levelGroup = new THREE.Group();
    scene.add(levelGroup);

    const exitSignMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xef4444,
      emissiveIntensity: 1.3,
    });
    const breakerLedMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xef4444,
      emissiveIntensity: 1.6,
    });
    const sharedLevelMats = new Set<THREE.Material>([
      floorMat,
      wallMat,
      woodMat,
      steelMat,
      lockerMat,
      brassMat,
      exitSignMat,
      breakerLedMat,
    ]);

    const disposeLevelChild = (root: THREE.Object3D) => {
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) {
          mesh.geometry.dispose();
        }
        const rawMat = mesh.material;
        if (rawMat) {
          const mats = Array.isArray(rawMat) ? rawMat : [rawMat];
          for (const mat of mats) {
            if (sharedLevelMats.has(mat)) continue;
            const stdMat = mat as THREE.MeshStandardMaterial;
            if (stdMat.map && stdMat.map !== floorTex) {
              stdMat.map.dispose();
            }
            mat.dispose();
          }
        }
      });
    };

    let activeLevel: LevelDef = getLevelDef(levelIdRef.current);
    let rearDoorMesh: THREE.Mesh | null = null;
    let activeChalkTex: THREE.CanvasTexture | null = null;
    const pickupMeshes = new Map<string, THREE.Object3D>();
    const terminalScreenMats = new Map<string, THREE.MeshStandardMaterial>();
    const breakerLedMats = new Map<string, THREE.MeshStandardMaterial>();
    let repairBotVisual: ReturnType<typeof buildRepairBotMesh> | null = null;
    let helperBotVisual: ReturnType<typeof buildHelperBotMesh> | null = null;
    let objectionSpotlightMesh: THREE.Mesh | null = null;
    let objectionPointLight: THREE.PointLight | null = null;

    interface NpcRuntimeActor {
      def: NpcDef;
      visual: ReturnType<typeof buildNpcMesh>;
      x: number;
      z: number;
      yaw: number;
      talkIndex: number;
      rewarded: boolean;
      distractTimer: number;
      snitchCooldown: number;
    }
    let npcActors: NpcRuntimeActor[] = [];

    interface HazardBeamRuntime {
      def: HazardBeamDef;
      beamMesh: THREE.Mesh;
      currentX: number;
      currentZ: number;
    }
    let hazardBeamActors: HazardBeamRuntime[] = [];

    let activeHiddenSpot: HiddenSpotDef | null = activeLevel.hiddenAssignmentSpots?.length
      ? activeLevel.hiddenAssignmentSpots[runNonceRef.current % activeLevel.hiddenAssignmentSpots.length]
      : null;

    const rebuildLevelScene = (lvl: LevelDef) => {
      activeLevel = lvl;
      activeHiddenSpot = lvl.hiddenAssignmentSpots?.length
        ? lvl.hiddenAssignmentSpots[runNonceRef.current % lvl.hiddenAssignmentSpots.length]
        : null;
      while (levelGroup.children.length > 0) {
        const child = levelGroup.children[0];
        levelGroup.remove(child);
        disposeLevelChild(child);
      }
      pickupMeshes.clear();
      terminalScreenMats.clear();
      breakerLedMats.clear();
      repairBotVisual = null;
      helperBotVisual = null;
      objectionSpotlightMesh = null;
      objectionPointLight = null;
      npcActors = [];
      hazardBeamActors = [];
      rearDoorMesh = null;
      if (activeChalkTex) {
        activeChalkTex.dispose();
        activeChalkTex = null;
      }

      // Scale room floor, ceiling, tile repeat & perimeter lighting cleanly to lvl.worldBounds
      const bounds = lvl.worldBounds ?? WORLD_BOUNDS;
      const roomW = bounds.maxX - bounds.minX + 1.5;
      const roomD = bounds.maxZ - bounds.minZ + 1.5;
      const centerX = (bounds.minX + bounds.maxX) / 2;
      const centerZ = (bounds.minZ + bounds.maxZ) / 2;
      floor.scale.set(roomW / 24.5, 1, roomD / 26);
      floor.position.set(centerX, -0.1, centerZ);
      ceiling.scale.set(roomW / 24.5, 1, roomD / 26);
      ceiling.position.set(centerX, 4.9, centerZ);
      floorTex.repeat.set(
        Math.max(10, Math.round(roomW / 2.2)),
        Math.max(10, Math.round(roomD / 2.2)),
      );

      // Apply Level Theme
      scene.background = new THREE.Color(lvl.theme.fogColor);
      scene.fog = new THREE.FogExp2(lvl.theme.fogColor, lvl.theme.fogDensity);
      floorMat.color.setHex(lvl.theme.floorColor).lerp(new THREE.Color(0xffffff), 0.72);
      wallMat.color.setHex(lvl.theme.wallColor);
      woodMat.color.setHex(lvl.theme.deskColor);
      hallLampA.color.setHex(lvl.theme.lampColor);
      hallLampB.color.setHex(lvl.theme.lampColor);
      hallLampA.position.set(centerX, 4.2, centerZ - roomD * 0.22);
      hallLampB.position.set(centerX, 4.2, centerZ + roomD * 0.22);

      // Extra interior lighting for sprawling multi-wing buildings (e.g. 40x44m Faculty of IT)
      if (roomW > 28 || roomD > 30) {
        const wingLights: Array<[number, number, number]> = [
          [-12.5, 4.2, -15.0], // NW Server Vault
          [12.5, 4.2, -15.0],  // NE Prof. Maduka Office & SE Studio
          [-13.0, 4.2, 3.5],   // W Cybersecurity Lab
          [13.0, 4.2, 3.5],    // E Network Ops Lab
          [0, 4.2, 14.5],      // South Faculty Concourse
        ];
        for (const [lx, ly, lz] of wingLights) {
          const wl = new THREE.PointLight(lvl.theme.lampColor, 7.2, 24, 1.0);
          wl.position.set(lx, ly, lz);
          levelGroup.add(wl);
        }
      }

      const serverRackMat = new THREE.MeshStandardMaterial({
        color: 0x151e29,
        roughness: 0.42,
        metalness: 0.58,
      });
      const serverLedMat = new THREE.MeshStandardMaterial({
        color: 0x22d3ee,
        emissive: 0x10b981,
        emissiveIntensity: 1.5,
      });

      // Build Architecture from lvl.colliders (1:1 match with collision)
      for (const box of lvl.colliders) {
        const w = box.maxX - box.minX;
        const d = box.maxZ - box.minZ;
        const cx = (box.minX + box.maxX) / 2;
        const cz = (box.minZ + box.maxZ) / 2;

        if (box.kind === 'desk') {
          if (
            box.id.includes('lectern') ||
            box.id === 'office_desk' ||
            box.id.includes('plinth') ||
            box.id.includes('counter')
          ) {
            const m = new THREE.Mesh(new THREE.BoxGeometry(w, box.height, d), woodMat);
            m.position.set(cx, box.height / 2, cz);
            m.castShadow = true;
            m.receiveShadow = true;
            levelGroup.add(m);
          } else {
            const desk = buildStudentDeskMesh(w, woodMat, steelMat);
            desk.position.set(cx, 0, cz);
            levelGroup.add(desk);
          }
        } else if (box.kind === 'server_rack') {
          const rack = new THREE.Group();
          rack.position.set(cx, 0, cz);
          const cab = new THREE.Mesh(new THREE.BoxGeometry(w, box.height, d), serverRackMat);
          cab.position.set(0, box.height / 2, 0);
          cab.castShadow = true;
          cab.receiveShadow = true;
          rack.add(cab);
          const ledStripL = new THREE.Mesh(
            new THREE.BoxGeometry(0.05, box.height * 0.72, d * 0.8),
            serverLedMat,
          );
          ledStripL.position.set(-w / 2 - 0.01, box.height * 0.52, 0);
          rack.add(ledStripL);
          const ledStripR = new THREE.Mesh(
            new THREE.BoxGeometry(0.05, box.height * 0.72, d * 0.8),
            serverLedMat,
          );
          ledStripR.position.set(w / 2 + 0.01, box.height * 0.52, 0);
          rack.add(ledStripR);
          levelGroup.add(rack);
        } else if (box.kind === 'locker') {
          const locker = buildLockerMesh(lockerMat, brassMat);
          if (cx > 0) locker.rotation.y = Math.PI;
          locker.position.set(cx, 0, cz);
          levelGroup.add(locker);
        } else if (box.kind === 'door_locked') {
          const doorMat = new THREE.MeshStandardMaterial({
            color: 0x4b2f20,
            roughness: 0.65,
            metalness: 0.12,
          });
          rearDoorMesh = new THREE.Mesh(new THREE.BoxGeometry(w, box.height, d), doorMat);
          rearDoorMesh.position.set(cx, box.height / 2, cz);
          levelGroup.add(rearDoorMesh);
        } else {
          const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(w, box.height, d), wallMat);
          wallMesh.position.set(cx, box.height / 2, cz);
          wallMesh.receiveShadow = true;
          levelGroup.add(wallMesh);
        }
      }

      // Build Level Carpet Zones
      for (const zone of lvl.carpetZones) {
        const zw = zone.maxX - zone.minX;
        const zd = zone.maxZ - zone.minZ;
        const carpetMesh = new THREE.Mesh(
          new THREE.BoxGeometry(zw, 0.02, zd),
          new THREE.MeshStandardMaterial({ color: zone.color ?? 0x3b1f23, roughness: 0.92 }),
        );
        carpetMesh.position.set((zone.minX + zone.maxX) / 2, 0.015, (zone.minZ + zone.maxZ) / 2);
        carpetMesh.receiveShadow = true;
        levelGroup.add(carpetMesh);
      }

      // Chalkboard (adapts automatically to level or active lecturer override)
      const lecturerForBoard = getLecturerDef(lecturerIdRef.current);
      const boardHeading =
        lecturerForBoard.id !== lvl.lecturerId
          ? `BLACKWOOD UNIVERSITY · ${lecturerForBoard.courseCode}`
          : lvl.theme.chalkboardHeading;
      const boardLines =
        lecturerForBoard.id !== lvl.lecturerId
          ? [
              `${lecturerForBoard.name.toUpperCase()} · ${lecturerForBoard.department.toUpperCase()}`,
              lecturerForBoard.signatureQuote.toUpperCase().slice(0, 56),
              `ESCAPE ${lecturerForBoard.courseCode} TO ADVANCE!`,
            ]
          : lvl.theme.chalkboardLines;
      activeChalkTex = createChalkboardTex(boardHeading, boardLines);
      activeChalkTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      const chalkboardMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: activeChalkTex,
        roughness: 0.85,
      });
      const chalkboard = new THREE.Mesh(
        new THREE.BoxGeometry(roomW > 28 ? 8.2 : 6.8, 2.2, 0.1),
        chalkboardMat,
      );
      chalkboard.position.set(roomW > 28 ? 0 : -1.5, 2.45, bounds.minZ + 0.08);
      levelGroup.add(chalkboard);

      // Exit Sign above South Door
      const exitDef = lvl.interactables.find((i) => i.kind === 'exit_door');
      const exitZ = (exitDef?.z ?? 11.7) + 0.45;
      const exitSign = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.3, 0.16), exitSignMat);
      exitSign.position.set(exitDef?.x ?? 0, 3.35, exitZ);
      levelGroup.add(exitSign);
      exitLight.position.set(exitDef?.x ?? 0, 3.3, exitZ - 0.55);

      // Auxiliary Breaker Boxes (supports 1 standard breaker or L8 sequential 3-breaker grid)
      for (const breakerDef of lvl.interactables) {
        if (breakerDef.kind !== 'breaker') continue;
        const xSign = breakerDef.x > 0 ? -1 : 1;
        const breakerGroup = new THREE.Group();
        breakerGroup.position.set(breakerDef.x + xSign * 0.05, 1.45, breakerDef.z);
        const breakerBox = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.85, 0.65), steelMat);
        breakerGroup.add(breakerBox);
        const bLedMat = new THREE.MeshStandardMaterial({
          color: 0xef4444,
          emissive: 0xef4444,
          emissiveIntensity: 1.6,
        });
        const breakerLed = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 10), bLedMat);
        breakerLed.position.set(xSign * 0.16, 0.24, 0.16);
        breakerGroup.add(breakerLed);
        breakerLedMats.set(breakerDef.id, bLedMat);
        levelGroup.add(breakerGroup);
      }

      // Pre-build reusable Courtroom Spotlight Cone for L4 Objection rule
      if (lvl.mission?.objectionZone) {
        objectionSpotlightMesh = new THREE.Mesh(
          new THREE.CylinderGeometry(0.25, 1.45, 4.6, 18, 1, true),
          new THREE.MeshBasicMaterial({
            color: 0x93c5fd,
            transparent: true,
            opacity: 0.28,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        objectionSpotlightMesh.position.set(0, 2.3, 0);
        objectionSpotlightMesh.visible = false;
        levelGroup.add(objectionSpotlightMesh);

        objectionPointLight = new THREE.PointLight(0x93c5fd, 0, 9, 1.2);
        objectionPointLight.position.set(0, 3.2, 0);
        levelGroup.add(objectionPointLight);
      }

      // Pre-build composite Repair-Bot for L5 Engineering Lab and L11 Sanctum Security Patrol
      if (lvl.mission?.botPatrolPath?.length) {
        repairBotVisual = buildRepairBotMesh();
        const bStart = lvl.mission.botPatrolPath[0];
        repairBotVisual.group.position.set(bStart.x, 0, bStart.z);
        levelGroup.add(repairBotVisual.group);
      }

      // Pre-build escort Helper Light-Bot for L8 Blackout Maze
      if (lvl.mission?.type === 'escort') {
        helperBotVisual = buildHelperBotMesh();
        helperBotVisual.group.position.set(
          lvl.playerSpawn.x - 1.4,
          0,
          Math.min(10.8, lvl.playerSpawn.z + 1.0),
        );
        levelGroup.add(helperBotVisual.group);
      }

      // Pickup & Mission Visual Meshes
      for (const item of lvl.interactables) {
        if (item.kind === 'plaque') {
          const pg = new THREE.Group();
          pg.position.set(item.x, item.y, item.z);
          const stand = new THREE.Mesh(
            new THREE.BoxGeometry(0.14, 0.9, 0.14),
            new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.5 }),
          );
          stand.position.set(0, -0.45, 0);
          pg.add(stand);
          const board = new THREE.Mesh(
            new THREE.BoxGeometry(0.58, 0.36, 0.08),
            new THREE.MeshStandardMaterial({
              color: 0xd99b43,
              emissive: 0xd99b43,
              emissiveIntensity: 0.45,
              roughness: 0.35,
              metalness: 0.65,
            }),
          );
          pg.add(board);
          levelGroup.add(pg);
        } else if (item.kind === 'terminal') {
          const tg = new THREE.Group();
          tg.position.set(item.x, 0, item.z);
          const base = new THREE.Mesh(
            new THREE.BoxGeometry(0.52, item.y, 0.44),
            new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.6 }),
          );
          base.position.set(0, item.y / 2, 0);
          tg.add(base);
          const screenMat = new THREE.MeshStandardMaterial({
            color: 0x38bdf8,
            emissive: 0x38bdf8,
            emissiveIntensity: 1.4,
            roughness: 0.25,
          });
          const screen = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.32, 0.06), screenMat);
          screen.position.set(0, item.y + 0.18, 0.06);
          screen.rotation.x = -0.28;
          tg.add(screen);
          terminalScreenMats.set(item.id, screenMat);
          levelGroup.add(tg);
        } else if (item.kind === 'sabotage_tray') {
          const trayGroup = new THREE.Group();
          trayGroup.position.set(item.x, item.y, item.z);
          const platter = new THREE.Mesh(
            new THREE.BoxGeometry(0.54, 0.04, 0.38),
            new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.85, roughness: 0.22 }),
          );
          trayGroup.add(platter);
          const bowl = new THREE.Mesh(
            new THREE.CylinderGeometry(0.14, 0.09, 0.12, 12),
            new THREE.MeshStandardMaterial({
              color: 0xf97316,
              emissive: 0xf97316,
              emissiveIntensity: 0.5,
              roughness: 0.35,
            }),
          );
          bowl.position.set(0, 0.07, 0);
          trayGroup.add(bowl);
          levelGroup.add(trayGroup);
          pickupMeshes.set(item.id, trayGroup);
        } else if (item.kind === 'confront_desk') {
          const podium = new THREE.Group();
          podium.position.set(item.x, 0, item.z);
          const stand = new THREE.Mesh(
            new THREE.BoxGeometry(0.75, 0.9, 0.52),
            new THREE.MeshStandardMaterial({ color: 0x4c1d95, roughness: 0.55, metalness: 0.2 }),
          );
          stand.position.set(0, 0.45, 0);
          podium.add(stand);
          const crest = new THREE.Mesh(
            new THREE.BoxGeometry(0.55, 0.08, 0.36),
            new THREE.MeshStandardMaterial({
              color: 0xfbbf24,
              emissive: 0xf59e0b,
              emissiveIntensity: 0.75,
              roughness: 0.3,
              metalness: 0.7,
            }),
          );
          crest.position.set(0, 0.95, 0);
          podium.add(crest);
          levelGroup.add(podium);
        } else if (item.kind === 'vote_box') {
          const votePodium = new THREE.Group();
          votePodium.position.set(item.x, 0, item.z);
          const stand = new THREE.Mesh(
            new THREE.BoxGeometry(0.72, 0.9, 0.52),
            new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.52, metalness: 0.22 }),
          );
          stand.position.set(0, 0.45, 0);
          votePodium.add(stand);
          const ballotTop = new THREE.Mesh(
            new THREE.BoxGeometry(0.56, 0.1, 0.38),
            new THREE.MeshStandardMaterial({
              color: 0xfef08a,
              emissive: 0xf59e0b,
              emissiveIntensity: 0.85,
              roughness: 0.3,
              metalness: 0.65,
            }),
          );
          ballotTop.position.set(0, 0.96, 0);
          votePodium.add(ballotTop);
          levelGroup.add(votePodium);
        } else if (item.kind === 'pickup' || item.kind === 'office_desk' || item.kind === 'npc_note') {
          const g = new THREE.Group();
          const useHidden = item.id === 'pickup_assignment' && activeHiddenSpot !== null;
          g.position.set(
            useHidden ? activeHiddenSpot!.x : item.x,
            useHidden ? activeHiddenSpot!.y : item.y,
            useHidden ? activeHiddenSpot!.z : item.z,
          );
          const color =
            item.itemId === 'rear_exit_key'
              ? 0xf59e0b
              : item.itemId === 'breaker_fuse'
                ? 0x38bdf8
                : item.itemId === 'assignment_note'
                  ? 0xfef3c7
                  : item.itemId === 'merit_dossier'
                    ? 0xc084fc
                    : item.itemId === 'soc_book_durkheim'
                      ? 0x38bdf8
                      : item.itemId === 'soc_book_deviance'
                        ? 0xfb7185
                        : item.itemId === 'soc_book_herd'
                          ? 0xa78bfa
                          : item.itemId?.startsWith('nut_ing_')
                            ? 0xfb923c
                            : item.itemId?.startsWith('eco_ledger_clue_')
                              ? 0xfbbf24
                              : item.itemId?.startsWith('his_doc_')
                                ? 0xfde047
                                : item.itemId?.startsWith('merit_seal_')
                                  ? 0xfde047
                                  : 0x34d399;

          const isSocBook = item.itemId?.startsWith('soc_book_') ?? false;
          const isIngredient = item.itemId?.startsWith('nut_ing_') ?? false;
          const isArchiveDoc = item.itemId?.startsWith('his_doc_') ?? false;
          const isMeritSeal = item.itemId?.startsWith('merit_seal_') ?? false;
          const mesh = new THREE.Mesh(
            item.itemId === 'rear_exit_key'
              ? new THREE.TorusGeometry(0.14, 0.04, 10, 18)
              : isMeritSeal
                ? new THREE.OctahedronGeometry(0.22, 0)
                : isIngredient
                  ? new THREE.CylinderGeometry(0.16, 0.14, 0.16, 12)
                  : isSocBook
                    ? new THREE.BoxGeometry(0.28, 0.12, 0.38)
                    : isArchiveDoc
                      ? new THREE.BoxGeometry(0.36, 0.08, 0.44)
                      : new THREE.BoxGeometry(0.32, 0.1, 0.4),
            new THREE.MeshStandardMaterial({
              color,
              emissive: color,
              emissiveIntensity: isArchiveDoc || isMeritSeal ? 0.95 : 0.65,
              roughness: 0.3,
              metalness: isMeritSeal ? 0.72 : 0.4,
            }),
          );
          if (isSocBook) {
            mesh.rotation.x = 0.25;
          }
          g.add(mesh);
          levelGroup.add(g);
          pickupMeshes.set(item.id, g);
        }
      }

      // Build 3D Blackwood University NPCs
      for (const npc of lvl.npcs) {
        const visual = buildNpcMesh(npc);
        levelGroup.add(visual.group);
        npcActors.push({
          def: npc,
          visual,
          x: npc.x,
          z: npc.z,
          yaw: npc.yaw,
          talkIndex: 0,
          rewarded: false,
          distractTimer: 0,
          snitchCooldown: 0,
        });
      }

      // Build Sweeping Security / Clocktower Hazard Beams
      for (const hb of lvl.hazardBeams) {
        const beamMat = new THREE.MeshStandardMaterial({
          color: hb.color ?? 0xef4444,
          emissive: hb.color ?? 0xef4444,
          emissiveIntensity: 1.5,
          transparent: true,
          opacity: 0.85,
        });
        const beamGeo =
          hb.orientation === 'x'
            ? new THREE.CylinderGeometry(0.032, 0.032, hb.length, 8)
            : new THREE.CylinderGeometry(0.032, 0.032, hb.length, 8);
        const beamMesh = new THREE.Mesh(beamGeo, beamMat);
        if (hb.orientation === 'x') {
          beamMesh.rotation.z = Math.PI / 2;
        } else {
          beamMesh.rotation.x = Math.PI / 2;
        }
        beamMesh.position.set(hb.baseX, hb.beamHeight, hb.baseZ);
        if (hb.id === 'pr_beam_5') {
          beamMesh.visible = false;
        }
        levelGroup.add(beamMesh);
        hazardBeamActors.push({
          def: hb,
          beamMesh,
          currentX: hb.baseX,
          currentZ: hb.baseZ,
        });
      }
    };

    // Antagonist Lecturers (All 10 Class Lecturers + Principal Blackwood, lazily instantiated) & Protagonist 3D Actors
    const lecturerVisualCache = new Map<LecturerId, ReturnType<typeof buildMadukaMesh>>();
    const getOrCreateLecturerVisual = (id: LecturerId): ReturnType<typeof buildMadukaMesh> => {
      const existing = lecturerVisualCache.get(id);
      if (existing) return existing;
      const built = buildLecturerMesh(getLecturerDef(id));
      lecturerVisualCache.set(id, built);
      scene.add(built.group);
      return built;
    };
    const showActiveLecturerVisual = (id: LecturerId) => {
      const activeVis = getOrCreateLecturerVisual(id);
      for (const [cachedId, vis] of lecturerVisualCache) {
        vis.group.visible = cachedId === id;
      }
      return activeVis;
    };
    showActiveLecturerVisual(lecturerIdRef.current);

    const protagonistVisual = buildProtagonistMesh(profileRef.current);
    scene.add(protagonistVisual.group);

    const fpArm = buildFirstPersonArm(profileRef.current);
    camera.add(fpArm.group);

    const paperPlaneMesh = buildPaperAirplaneMesh();
    paperPlaneMesh.visible = false;
    scene.add(paperPlaneMesh);

    syncProfileRef.current = (prof: ProtagonistProfile) => {
      const def = getAvatarDef(prof.avatarId as AvatarId);
      protagonistVisual.hoodieMat.color.set(prof.jacketColor);
      protagonistVisual.trimMat.color.set(prof.jacketColor).multiplyScalar(0.78);
      protagonistVisual.skinMat.color.set(def.skinColor);
      protagonistVisual.accentMat.color.set(def.accentColor);
      protagonistVisual.glassesGroup.visible = def.hasGlasses;
      protagonistVisual.headbandMesh.visible = Boolean(def.headbandColor);
      protagonistVisual.backpackGroup.visible = def.packStyle === 'backpack';
      protagonistVisual.satchelGroup.visible = def.packStyle === 'satchel';

      fpArm.hoodieMat.color.set(prof.jacketColor);
      fpArm.trimMat.color.set(prof.jacketColor).multiplyScalar(0.78);
      fpArm.skinMat.color.set(def.skinColor);
    };

    syncLecturerRef.current = (id: LecturerId) => {
      showActiveLecturerVisual(id);
      if (phaseRef.current === 'title') {
        rebuildLevelScene(activeLevel);
      }
    };

    rebuildLevelScene(activeLevel);

    // --- Mutable Game Simulation State (Zero-GC inside RAF) ---
    let physicsState: PlayerPhysicsState = createInitialPhysicsState(
      activeLevel.playerSpawn.x,
      activeLevel.playerSpawn.z,
    );
    let currentSurface: SurfaceMaterial = 'carpet';
    let queuedJump = false;
    let queuedRoll = false;
    let playerX = activeLevel.playerSpawn.x;
    let playerZ = activeLevel.playerSpawn.z;
    let playerYaw = activeLevel.playerSpawn.yaw;
    let playerPitch = -0.06;
    let playerEyeY = 1.65;
    let grounded = true;
    let stamina = 100;
    let battery = 100;
    let flashlightOn = true;
    let crouching = false;
    let cameraMode: '1p' | '3p' = '3p';
    let hiddenInLockerId: string | null = null;
    let preHideX = activeLevel.playerSpawn.x;
    let preHideZ = activeLevel.playerSpawn.z;
    let playerWalkPhase = 0;
    let camSmoothX = activeLevel.playerSpawn.x;
    let camSmoothY = 1.65;
    let camSmoothZ = activeLevel.playerSpawn.z + 2.35;
    let camOffsetBack = 2.35;
    let camOffsetRight = 0.56;
    let camOffsetUp = 0.23;
    let camBobIntensity = 0;
    let camRoll = 0;

    let activeEmote: AvatarEmoteId | null = null;
    let emoteTimer = 0;
    let emoteDuration = 1.0;
    let determinedTimer = 0;
    let planeCooldown = 0;
    let squashSpring = 1.0;
    let squashVel = 0;
    let titleTurntableSpin = 0;
    let paperPlaneState: PaperAirplaneState = {
      active: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      age: 0,
      landed: false,
    };

    let lockdownTriggered = activeLevel.startsInLockdown;
    let breakSecondsRemaining: number | null = activeLevel.breakSeconds ?? null;
    let powerRestored = false;
    let collectedIds = new Set<string>();
    let inventory: InventoryItem[] = [];
    let madukaBrain: MadukaBrainState = createMadukaBrain(activeLevel.madukaSpawn);
    let elapsedSeconds = 0;
    let alertsTriggered = 0;
    let footstepAccum = 0;
    let proximityCueTimer = 0;
    let madukaWalkPhase = 0;
    let hudEmitTimer = 0;
    let titleOrbitAngle = 0;
    let beamHitCooldown = 0;
    let npcTalkedIds = new Set<string>();
    let npcLineSpeaker: string | null = null;
    let npcLineText: string | null = null;
    let npcLineTimer = 0;
    let tutorialState: TutorialProgressState = createInitialTutorialState();
    let missionState: MissionRuntimeState = createMissionRuntime(
      activeLevel,
      difficultyRef.current,
      trustFlagsRef.current,
      runNonceRef.current,
    );
    let activeConfessional: { speaker: string; text: string; timing: 'start' | 'end' } | null =
      getConfessionalForLevel(
        activeLevel,
        'start',
        profileRef.current.name,
        baseMeritPointsRef.current,
        false,
        trustFlagsRef.current,
      );
    let confessionalTimer = activeConfessional ? 7.0 : 0;
    let solitaryWarningActive = false;
    let bossCameraShakeTimer = 0;
    let bossTelegraphCooldown = 0;
    let bossTelegraphVisualTimer = 0;
    let bossAlarmPulseTimer = 0;
    let bossCountdownTickAccum = 0;

    // Input Tracking (Edge vs Held)
    const keysHeld = new Set<string>();
    const mobileMove = { x: 0, y: 0 };
    let mobileAutoSprint = false;
    let sprintToggled = false;
    let sprintExhausted = false;
    let isActivelySprinting = false;
    let isPointerDragging = false;
    let lastMouseX = 0;
    let lastMouseY = 0;
    let activeTouchId: number | null = null;
    let touchStartX = 0;
    let touchStartY = 0;
    let lastTouchX = 0;
    let lastTouchY = 0;
    let touchTotalDist = 0;

    const getInventoryHas = (id: ItemId) => inventory.some((i) => i.id === id);
    const levelRequiresAssignment = () =>
      activeLevel.interactables.some((i) => i.itemId === 'assignment_note');
    const hasAssignmentObjectiveMet = () =>
      !levelRequiresAssignment() || getInventoryHas('assignment_note');

    const computeObjectiveText = (): string => {
      const activeLecturer = getLecturerDef(lecturerIdRef.current);
      if (activeLevel.id === 0) {
        if (!powerRestored && !getInventoryHas('breaker_fuse')) {
          return 'Orientation: Follow the checklist, grab the East 30A Fuse & restore West Breaker!';
        }
        if (!powerRestored) {
          return 'Orientation: Insert the 30A Fuse into the West Wall Breaker!';
        }
        if (!getInventoryHas('rear_exit_key')) {
          return 'Orientation: Grab the Exit Key on the West Desk!';
        }
        return 'Orientation Complete: Unlock the South Exit Door to start Level 1!';
      }
      if (!hasAssignmentObjectiveMet()) {
        if (activeLevel.breakSeconds) {
          if (breakSecondsRemaining !== null && breakSecondsRemaining > 0) {
            const secs = Math.ceil(breakSecondsRemaining);
            const mm = Math.floor(secs / 60);
            const ss = String(secs % 60).padStart(2, '0');
            return `Break ${mm}:${ss}: Ask IT students for clues & find the hidden ${activeLecturer.courseCode} Assignment!`;
          }
          return `BREAK OVER · RUN! Find the hidden ${activeLecturer.courseCode} Assignment & avoid ${activeLecturer.shortName}!`;
        }
        return `Collect your ${activeLecturer.courseCode} Assignment from ${activeLecturer.shortName}'s Office (North-East)`;
      }
      if (!powerRestored && !getInventoryHas('breaker_fuse')) {
        return `Find the 30A Ceramic Fuse · ${activeLevel.crazyTwist}`;
      }
      if (!powerRestored) {
        return 'Insert the 30A Fuse into the Electrical Breaker (West Wall)';
      }
      if (!getInventoryHas('rear_exit_key')) {
        return 'Retrieve the Exit Key to unlock the South Escape Door!';
      }
      return 'Unlock the South Exit Door and escape!';
    };

    const buildHudSnapshot = (
      nearPrompt: string | null,
      nearId: string | null,
      endingKind: GameHudSnapshot['endingKind'] = null,
      endingTitle?: string,
      endingSummary?: string,
    ): GameHudSnapshot => {
      const activeLecturer = getLecturerDef(lecturerIdRef.current);
      const tutorialSummary =
        activeLevel.id === 0 ? getTutorialSummary(tutorialState) : undefined;
      const missionSummary = getMissionHudSummary(
        missionState,
        activeLevel,
        hasAssignmentObjectiveMet(),
        powerRestored,
        getInventoryHas('rear_exit_key'),
      );
      const paperPlaneHint =
        missionState.paperPlaneHintTimer > 0 && missionState.mission?.paperPlaneIntroHint
          ? missionState.mission.paperPlaneIntroHint
          : null;
      const isBoss = missionState.mission?.type === 'boss_phases';
      return {
        levelId: activeLevel.id,
        totalLevels: CAMPAIGN_LEVELS.length,
        levelTitle: activeLevel.title,
        crazyTwist: activeLevel.crazyTwist,
        chapterTitle: `${activeLevel.shortCode} · ${activeLevel.title}`,
        objectiveText: computeObjectiveText(),
        missionLine: missionSummary.hudLine,
        missionProgress: missionSummary.progressBadge,
        bonusTitle: missionState.mission?.bonusTitle,
        bonusStatus: missionState.bonusStatus,
        meritPoints: baseMeritPointsRef.current + missionState.meritEarnedThisRun,
        meritEarnedRun: missionState.meritEarnedThisRun,
        raceTimerSeconds: missionSummary.raceSeconds,
        victorEliminated: missionState.victorEliminated,
        solitaryWarning: solitaryWarningActive,
        objectionFlash: missionState.objectionFlashTimer > 0,
        repairBotReprogrammed: missionState.botReprogrammed,
        helperBotPaused: missionState.helperBotPaused,
        activeChoiceModal: missionState.activeChoiceModal,
        pendingTrustFlags: missionState.pendingTrustFlags,
        paperPlaneHint,
        confessional: controlSettingsRef.current.showConfessionals ? activeConfessional : null,
        stamina: Math.round(stamina),
        battery: Math.round(battery),
        flashlightOn,
        crouching,
        sprinting: isActivelySprinting || (sprintToggled && !sprintExhausted && !crouching),
        hiddenInLockerId,
        nearPrompt,
        nearInteractableId: nearId,
        inventory: [...inventory],
        powerRestored,
        lockdownTriggered,
        breakSecondsRemaining:
          breakSecondsRemaining !== null ? Math.ceil(breakSecondsRemaining) : null,
        lecturerId: activeLecturer.id,
        lecturerName: activeLecturer.name,
        madukaState: madukaBrain.aiState,
        madukaDistance: Math.round(Math.hypot(madukaBrain.x - playerX, madukaBrain.z - playerZ)),
        suspicionLevel: Math.round(madukaBrain.suspicion),
        dialogueSpeaker:
          npcLineTimer > 0 && npcLineText
            ? npcLineSpeaker
            : madukaBrain.activeLine
              ? activeLecturer.name
              : null,
        dialogueText: npcLineTimer > 0 && npcLineText ? npcLineText : madukaBrain.activeLine,
        elapsedSeconds: Math.round(elapsedSeconds),
        alertsTriggered,
        evidenceCollected: getInventoryHas('merit_dossier') ? 1 : 0,
        npcsTalkedCount: npcTalkedIds.size,
        npcsTotalCount: activeLevel.npcs.length,
        rank: profileRef.current.rank,
        cameraMode,
        expression: resolveAvatarExpression({
          madukaState: madukaBrain.aiState,
          lockdownTriggered,
          stamina,
          activeEmote,
          determinedTimer,
        }),
        activeEmote,
        planeReady: planeCooldown <= 0,
        rolling: physicsState.rollTimer > 0,
        grounded: physicsState.grounded,
        surface: currentSurface,
        endingKind,
        endingTitle,
        endingSummary,
        bossPhase: isBoss ? missionState.bossPhase : undefined,
        bossPhaseBanner: isBoss ? missionState.bossPhaseBanner : null,
        sealsCollected: isBoss ? missionState.collectedSealIds.length : undefined,
        sealsTotal: isBoss ? (missionState.mission?.sealItemIds?.length ?? 3) : undefined,
        bossCheckpointPhase: isBoss ? missionState.bossCheckpointPhase : undefined,
        bossSecondChanceUsed: isBoss ? missionState.bossSecondChanceUsed : undefined,
        bossInvulnActive: isBoss ? missionState.bossInvulnTimer > 0 : undefined,
        bossLockerWarningSeconds:
          isBoss && missionState.bossPhase >= 2 && hiddenInLockerId
            ? Math.max(0, Number((3.0 - missionState.bossLockerHideTimer).toFixed(1)))
            : null,
        bossSlowedSeconds: isBoss ? Math.ceil(missionState.bossSlowTimer) : undefined,
        bossTelegraphActive: isBoss ? bossTelegraphVisualTimer > 0 : undefined,
        bossBatteryShockReady:
          isBoss && battery >= 20 && missionState.bossBatteryPulseCooldown <= 0,
        tutorial: tutorialSummary
          ? {
              completedCount: tutorialSummary.completedCount,
              totalCount: tutorialSummary.totalCount,
              activeStepTitle: tutorialSummary.activeStep.title,
              phoneHint: tutorialSummary.activeStep.phoneHint,
              laptopHint: tutorialSummary.activeStep.laptopHint,
              allPreExitDone: tutorialSummary.allPreExitDone,
              steps: tutorialSummary.steps.map((s) => ({
                id: s.id,
                title: s.title,
                done: s.done,
              })),
            }
          : undefined,
      };
    };

    const resetRun = () => {
      const targetLevel = getLevelDef(levelIdRef.current);
      if (targetLevel.id !== activeLevel.id || levelGroup.children.length === 0) {
        rebuildLevelScene(targetLevel);
      }

      physicsState = createInitialPhysicsState(
        targetLevel.playerSpawn.x,
        targetLevel.playerSpawn.z,
      );
      currentSurface = 'carpet';
      queuedJump = false;
      queuedRoll = false;
      playerX = targetLevel.playerSpawn.x;
      playerZ = targetLevel.playerSpawn.z;
      playerYaw = targetLevel.playerSpawn.yaw;
      playerPitch = -0.06;
      playerEyeY = 1.65;
      grounded = true;
      stamina = 100;
      battery = 100;
      flashlightOn = true;
      crouching = false;
      hiddenInLockerId = null;
      const startRig = computeTargetCameraRig({
        mode: cameraMode,
        aspect: camera.aspect,
        pitch: playerPitch,
        crouching: false,
      });
      camOffsetBack = startRig.offsetBack;
      camOffsetRight = startRig.offsetRight;
      camOffsetUp = startRig.offsetUp;
      camBobIntensity = 0;
      camRoll = 0;
      camSmoothX = targetLevel.playerSpawn.x;
      camSmoothY = 1.65;
      camSmoothZ = targetLevel.playerSpawn.z + Math.max(0, startRig.offsetBack);
      mobileMove.x = 0;
      mobileMove.y = 0;
      mobileAutoSprint = false;
      sprintToggled = false;
      sprintExhausted = false;
      isActivelySprinting = false;
      activeEmote = null;
      emoteTimer = 0;
      determinedTimer = 0;
      planeCooldown = 0;
      squashSpring = 1.0;
      squashVel = 0;
      paperPlaneState.active = false;
      paperPlaneMesh.visible = false;

      lockdownTriggered = targetLevel.startsInLockdown;
      breakSecondsRemaining = targetLevel.breakSeconds ?? null;
      activeHiddenSpot = targetLevel.hiddenAssignmentSpots?.length
        ? targetLevel.hiddenAssignmentSpots[
            runNonceRef.current % targetLevel.hiddenAssignmentSpots.length
          ]
        : null;
      powerRestored = false;
      collectedIds = new Set<string>();
      inventory = [];
      madukaBrain = createMadukaBrain(targetLevel.madukaSpawn);
      elapsedSeconds = 0;
      alertsTriggered = 0;
      footstepAccum = 0;
      proximityCueTimer = 0;
      beamHitCooldown = 0;
      npcTalkedIds = new Set<string>();
      npcLineSpeaker = null;
      npcLineText = null;
      npcLineTimer = 0;
      tutorialState = createInitialTutorialState();
      missionState = createMissionRuntime(
        targetLevel,
        difficultyRef.current,
        trustFlagsRef.current,
        runNonceRef.current,
      );
      activeConfessional = getConfessionalForLevel(
        targetLevel,
        'start',
        profileRef.current.name,
        baseMeritPointsRef.current,
        false,
        trustFlagsRef.current,
      );
      confessionalTimer = activeConfessional ? 7.0 : 0;
      solitaryWarningActive = false;
      bossCameraShakeTimer = 0;
      bossTelegraphCooldown = 0;
      bossTelegraphVisualTimer = 0;
      bossAlarmPulseTimer = 0;
      bossCountdownTickAccum = 0;
      keysHeld.clear();

      if (repairBotVisual && targetLevel.mission?.botPatrolPath?.length) {
        const bStart = targetLevel.mission.botPatrolPath[0];
        repairBotVisual.group.position.set(bStart.x, 0, bStart.z);
        repairBotVisual.visorMat.color.setHex(0xef4444);
        repairBotVisual.visorMat.emissive.setHex(0xef4444);
        repairBotVisual.beaconMat.color.setHex(0xef4444);
        repairBotVisual.beaconMat.emissive.setHex(0xef4444);
        repairBotVisual.ringMat.color.setHex(0xef4444);
      }
      if (helperBotVisual) {
        helperBotVisual.group.position.set(missionState.helperBotX, 0, missionState.helperBotZ);
        helperBotVisual.group.rotation.y = missionState.helperBotYaw;
        helperBotVisual.visorMat.color.setHex(0x38bdf8);
        helperBotVisual.visorMat.emissive.setHex(0x38bdf8);
        helperBotVisual.beaconMat.color.setHex(0x38bdf8);
        helperBotVisual.beaconMat.emissive.setHex(0x38bdf8);
        helperBotVisual.ringMat.color.setHex(0x38bdf8);
        helperBotVisual.lamp.intensity = 6.2;
      }
      if (objectionSpotlightMesh) objectionSpotlightMesh.visible = false;
      if (objectionPointLight) objectionPointLight.intensity = 0;
      for (const [, smat] of terminalScreenMats) {
        smat.color.setHex(0x38bdf8);
        smat.emissive.setHex(0x38bdf8);
      }

      for (const npcActor of npcActors) {
        npcActor.x = npcActor.def.x;
        npcActor.z = npcActor.def.z;
        npcActor.yaw = npcActor.def.yaw;
        npcActor.talkIndex = 0;
        npcActor.rewarded = false;
        npcActor.distractTimer = 0;
        npcActor.snitchCooldown = 0;
        npcActor.visual.group.visible = true;
        npcActor.visual.group.position.set(npcActor.x, 0, npcActor.z);
        npcActor.visual.group.rotation.y = npcActor.yaw;
      }

      for (const [id, mesh] of pickupMeshes) {
        mesh.visible = true;
        if (id === 'pickup_assignment' && activeHiddenSpot) {
          mesh.position.set(activeHiddenSpot.x, activeHiddenSpot.y, activeHiddenSpot.z);
        }
      }
      const isDimLockdown = targetLevel.startsInLockdown && targetLevel.id !== 0;
      hemiLight.intensity = targetLevel.theme.hemiIntensity * (isDimLockdown ? 0.72 : 1.0);
      hallLampA.intensity = isDimLockdown ? 3.2 : 8.5;
      hallLampB.intensity = isDimLockdown ? 2.8 : 7.5;
      exitSignMat.color.setHex(0xef4444);
      exitSignMat.emissive.setHex(0xef4444);
      exitLight.color.setHex(0xef4444);
      breakerLedMat.color.setHex(0xef4444);
      breakerLedMat.emissive.setHex(0xef4444);
      for (const [, bLedMat] of breakerLedMats) {
        bLedMat.color.setHex(0xef4444);
        bLedMat.emissive.setHex(0xef4444);
      }
      if (rearDoorMesh) {
        rearDoorMesh.position.x = 0;
      }
      for (const hb of hazardBeamActors) {
        hb.beamMesh.visible = hb.def.id !== 'pr_beam_5';
        hb.beamMesh.scale.set(1, 1, 1);
      }

      onHudUpdateRef.current(buildHudSnapshot(null, null));
    };

    const retryBossCheckpoint = (checkpointPhase: 1 | 2 | 3) => {
      if (activeLevel.id !== 11 || missionState.mission?.type !== 'boss_phases') {
        resetRun();
        return;
      }
      const cp = applyBossCheckpointState(missionState, checkpointPhase, difficultyRef.current);
      hiddenInLockerId = null;
      crouching = false;
      stamina = 100;
      battery = Math.max(battery, 85);
      sprintExhausted = false;
      sprintToggled = false;
      queuedJump = false;
      queuedRoll = false;
      beamHitCooldown = 0;
      bossCameraShakeTimer = 0;
      bossTelegraphCooldown = 0;
      bossTelegraphVisualTimer = 0;
      bossAlarmPulseTimer = 0;
      bossCountdownTickAccum = 0;
      playerX = cp.spawnX;
      playerZ = cp.spawnZ;
      physicsState = createInitialPhysicsState(cp.spawnX, cp.spawnZ);
      madukaBrain = createMadukaBrain({
        x: cp.principalX,
        z: cp.principalZ,
        yaw: 0,
      });
      if (checkpointPhase >= 2) {
        madukaBrain.aiState = 'CHASE';
        madukaBrain.lastKnownPlayerX = cp.spawnX;
        madukaBrain.lastKnownPlayerZ = cp.spawnZ;
        madukaBrain.targetX = cp.spawnX;
        madukaBrain.targetZ = cp.spawnZ;
      }
      for (const sealItemId of cp.collectedSealIds) {
        const sealDef = activeLevel.interactables.find((i) => i.itemId === sealItemId);
        if (sealDef) {
          collectedIds.add(sealDef.id);
          const mesh = pickupMeshes.get(sealDef.id);
          if (mesh) mesh.visible = false;
        }
        if (!getInventoryHas(sealItemId)) {
          inventory = [...inventory, ITEM_CATALOG[sealItemId]];
        }
      }
      if (checkpointPhase >= 3) {
        powerRestored = true;
        exitSignMat.color.setHex(0x22c55e);
        exitSignMat.emissive.setHex(0x22c55e);
        exitLight.color.setHex(0x22c55e);
        breakerLedMat.color.setHex(0x22c55e);
        breakerLedMat.emissive.setHex(0x22c55e);
        for (const [, bLedMat] of breakerLedMats) {
          bLedMat.color.setHex(0x22c55e);
          bLedMat.emissive.setHex(0x22c55e);
        }
      }
      for (const hb of hazardBeamActors) {
        hb.beamMesh.visible = hb.def.id !== 'pr_beam_5' || checkpointPhase === 3;
      }
      keysHeld.clear();
      onHudUpdateRef.current(buildHudSnapshot(null, null));
    };

    resetFnRef.current = resetRun;

    const findNearestInteractable = (): { prompt: string; id: string } | null => {
      if (hiddenInLockerId) {
        return { prompt: '[E] Exit Locker', id: hiddenInLockerId };
      }

      let bestDist = Infinity;
      let best: { prompt: string; id: string } | null = null;

      // L5: Prioritize Repair-Bot reprogram prompt if player gets close enough
      if (activeLevel.id === 5 && !missionState.botReprogrammed) {
        const dBot = Math.hypot(missionState.botX - playerX, missionState.botZ - playerZ);
        if (dBot <= 3.1) {
          return {
            id: 'repair_bot_unit',
            prompt: '[E] Reprogram Repair-Bot (Bonus Ally)',
          };
        }
      }

      // Check friendly/helper NPCs first within 2.8m (always takes priority over locked door notices)
      for (const npcActor of npcActors) {
        if (npcActor.def.behavior === 'rival_snitch') continue;
        const d = Math.hypot(npcActor.x - playerX, npcActor.z - playerZ);
        if (d <= 2.8 && d < bestDist) {
          bestDist = d;
          const allyChooseTag =
            activeLevel.id === 4 &&
            !missionState.l4AllyChosen &&
            (npcActor.def.id === 'bako' || npcActor.def.id === 'daniel')
              ? `Choose Trial Ally: ${npcActor.def.name}`
              : `Talk to ${npcActor.def.name} (${npcActor.def.role})`;
          best = {
            id: `npc_${npcActor.def.id}`,
            prompt: `[E] ${allyChooseTag}`,
          };
        }
      }

      if (best) return best;

      // L8: Allow pausing/resuming the escort Light-Bot when no nearer world interactable/NPC overrides it
      if (activeLevel.mission?.type === 'escort') {
        const dHelperBot = Math.hypot(missionState.helperBotX - playerX, missionState.helperBotZ - playerZ);
        if (dHelperBot <= 2.4) {
          bestDist = dHelperBot;
          best = {
            id: 'helper_bot_unit',
            prompt: missionState.helperBotPaused
              ? '[E] Resume Helper Light-Bot'
              : '[E] Pause Helper Light-Bot (Quiet)',
          };
        }
      }

      for (const item of activeLevel.interactables) {
        if (collectedIds.has(item.id)) continue;
        const ix =
          item.id === 'pickup_assignment' && activeHiddenSpot ? activeHiddenSpot.x : item.x;
        const iz =
          item.id === 'pickup_assignment' && activeHiddenSpot ? activeHiddenSpot.z : item.z;
        const d = Math.hypot(ix - playerX, iz - playerZ);
        const exitGate = isExitAllowedByMission(
          missionState,
          activeLevel,
          hasAssignmentObjectiveMet(),
          powerRestored,
          getInventoryHas('rear_exit_key'),
        );
        const effectiveRadius =
          item.kind === 'exit_door' && !exitGate.allowed
            ? Math.min(item.radius, 1.85)
            : item.radius;
        if (d <= effectiveRadius && d < bestDist) {
          if (item.kind === 'breaker') {
            if (missionState.mission?.type === 'escort' && missionState.mission.breakerSequenceIds) {
              if (missionState.restoredBreakerIds.includes(item.id)) continue;
              const expectedId =
                missionState.mission.breakerSequenceIds[missionState.restoredBreakerIds.length];
              bestDist = d;
              best = {
                id: item.id,
                prompt:
                  expectedId === item.id
                    ? `[E] ${item.label}`
                    : `Locked — Restore Breaker #${missionState.restoredBreakerIds.length + 1} First`,
              };
            } else if (missionState.mission?.type === 'boss_phases') {
              if (missionState.masterBreakerThrown) continue;
              bestDist = d;
              best = {
                id: item.id,
                prompt:
                  missionState.bossPhase === 1
                    ? `Locked — Claim Merit Seals (${missionState.collectedSealIds.length}/3) First`
                    : '[E] Flip Sanctum Master Breaker (Start Phase 3!)',
              };
            } else {
              if (powerRestored) continue;
              bestDist = d;
              best = {
                id: item.id,
                prompt: getInventoryHas('breaker_fuse')
                  ? '[E] Insert Fuse & Restore Power'
                  : 'Electrical Breaker (Needs 30A Ceramic Fuse)',
              };
            }
          } else if (item.kind === 'exit_door') {
            bestDist = d;
            if (!exitGate.allowed) {
              best = {
                id: item.id,
                prompt: exitGate.blockedPrompt ?? 'Locked — Needs Exit Key',
              };
            } else {
              best = { id: item.id, prompt: `[E] Unlock ${item.label}` };
            }
          } else if (item.kind === 'locker') {
            bestDist = d;
            best = { id: item.id, prompt: `[E] Hide in ${item.label}` };
          } else if (item.kind === 'terminal') {
            bestDist = d;
            const hacked = missionState.hackedTerminalIds.includes(item.id);
            best = {
              id: item.id,
              prompt: hacked ? 'Terminal Firewall Bypassed' : `[E] ${item.label}`,
            };
          } else {
            bestDist = d;
            best = { id: item.id, prompt: `[E] ${item.label}` };
          }
        }
      }
      return best;
    };

    const handleInteract = () => {
      if (phaseRef.current !== 'playing') return;
      if (missionState.activeChoiceModal) return;

      if (hiddenInLockerId) {
        hiddenInLockerId = null;
        playerX = preHideX;
        playerZ = preHideZ;
        physicsState = createInitialPhysicsState(preHideX, preHideZ);
        audio.playClick();
        onHudUpdateRef.current(buildHudSnapshot(null, null));
        return;
      }

      const nearest = findNearestInteractable();
      if (!nearest) return;

      // L5 Reprogram Moving Repair-Bot directly
      if (nearest.id === 'repair_bot_unit') {
        const res = reprogramRepairBot(missionState);
        if (res.handled) {
          if (repairBotVisual) {
            repairBotVisual.visorMat.color.setHex(0x22c55e);
            repairBotVisual.visorMat.emissive.setHex(0x22c55e);
            repairBotVisual.beaconMat.color.setHex(0x22c55e);
            repairBotVisual.beaconMat.emissive.setHex(0x22c55e);
            repairBotVisual.ringMat.color.setHex(0x22c55e);
          }
          npcLineSpeaker = res.toastSpeaker ?? 'REPAIR-BOT';
          npcLineText = res.toastText ?? 'Repair-Bot switched to Ally mode!';
          npcLineTimer = 5.4;
          audio.playVictoryChime();
          onHudUpdateRef.current(buildHudSnapshot(null, null));
        }
        return;
      }

      // L8 Pause / Resume Escort Helper Light-Bot
      if (nearest.id === 'helper_bot_unit') {
        const res = toggleHelperBotPause(missionState);
        if (res.handled) {
          if (helperBotVisual) {
            const hex = missionState.helperBotPaused ? 0xf59e0b : 0x38bdf8;
            helperBotVisual.visorMat.color.setHex(hex);
            helperBotVisual.visorMat.emissive.setHex(hex);
            helperBotVisual.beaconMat.color.setHex(hex);
            helperBotVisual.beaconMat.emissive.setHex(hex);
            helperBotVisual.ringMat.color.setHex(hex);
            helperBotVisual.lamp.intensity = missionState.helperBotPaused ? 1.4 : 6.2;
          }
          npcLineSpeaker = res.toastSpeaker ?? 'HELPER BOT';
          npcLineText = res.toastText ?? 'Helper Bot toggled!';
          npcLineTimer = 4.6;
          audio.playClick();
          onHudUpdateRef.current(buildHudSnapshot(nearest.prompt, nearest.id));
        }
        return;
      }

      // Handle NPC conversation, L4 Trial Ally Choice, Trust Flag reactions & buffs
      if (nearest.id.startsWith('npc_')) {
        const npcId = nearest.id.replace('npc_', '');
        const npcActor = npcActors.find((n) => n.def.id === npcId);
        if (npcActor) {
          if (
            activeLevel.id === 4 &&
            !missionState.l4AllyChosen &&
            (npcActor.def.id === 'bako' || npcActor.def.id === 'daniel')
          ) {
            npcTalkedIds.add(npcActor.def.id);
            missionState.activeChoiceModal = buildL4AllyChoiceModal();
            document.exitPointerLock?.();
            audio.playClick();
            onHudUpdateRef.current(buildHudSnapshot(null, null));
            return;
          }

          npcTalkedIds.add(npcActor.def.id);
          tutorialState.talkedAlly = true;
          awardRunMerit(missionState, `ally_${npcActor.def.id}`, 10);

          // Respect L4 snubbed ally distrust in L4
          if (
            activeLevel.id === 4 &&
            missionState.l4AllyChosen &&
            missionState.l4AllyChosen !== npcActor.def.id
          ) {
            npcLineSpeaker = `${npcActor.def.name} · Distrustful`;
            npcLineText =
              npcActor.def.id === 'bako'
                ? 'You sided with Daniel’s sketchy shortcut over campus security? Do not expect intercom favors from me!'
                : 'Chose Bako’s loud walkie-talkie over my bypass? Good luck crossing the wing yourself!';
            npcLineTimer = 5.0;
            audio.playClick();
            onHudUpdateRef.current(buildHudSnapshot(nearest.prompt, nearest.id));
            return;
          }

          let line =
            npcActor.def.dialogueLines[npcActor.talkIndex % npcActor.def.dialogueLines.length];
          npcActor.talkIndex += 1;

          // React in L5 & L6 to L4 trust flag
          if (activeLevel.id === 5 && npcActor.def.id === 'daniel') {
            if (trustFlagsRef.current.l4Ally === 'daniel') {
              awardRunMerit(missionState, 'l4_daniel_synergy', 10);
              line =
                'My LAW-215 partner! Watch me overload Babatunde’s North buzzer (+10 Merit Ally Bonus)!';
            } else if (trustFlagsRef.current.l4Ally === 'bako') {
              line =
                'Still hanging with Mr. Bako after Sector B? Tch—I’ll still ping the North terminal once.';
            }
          } else if (activeLevel.id === 6 && npcActor.def.id === 'bako') {
            if (trustFlagsRef.current.l4Ally === 'bako') {
              awardRunMerit(missionState, 'l4_bako_synergy', 10);
              line =
                'My Sector B partner! Grab this full security cell and vault right over Mama Grace’s tables (+10 Merit)!';
            } else if (trustFlagsRef.current.l4Ally === 'daniel') {
              line =
                'Daniel’s favorite rebel shows up hungry! Here’s a spare battery—watch Mama Grace’s ladle!';
            }
          }

          npcLineSpeaker = `${npcActor.def.name} · ${npcActor.def.role}`;
          npcLineText = line;
          npcLineTimer = 5.4;
          audio.playPickup();

          if (!npcActor.rewarded && npcActor.def.rewardType) {
            if (npcActor.def.rewardType === 'battery_boost') {
              npcActor.rewarded = true;
              battery = Math.min(100, battery + 38);
              if (npcActor.def.rewardText && activeLevel.id !== 5 && activeLevel.id !== 6) {
                npcLineText = npcActor.def.rewardText;
              }
            } else if (npcActor.def.rewardType === 'speed_sprint_refill') {
              npcActor.rewarded = true;
              stamina = 100;
              sprintExhausted = false;
              if (npcActor.def.rewardText) npcLineText = npcActor.def.rewardText;
            } else if (npcActor.def.rewardType === 'assignment_clue') {
              npcActor.rewarded = true;
              if (activeHiddenSpot) {
                npcLineText = `Clue: The CS-301 Assignment is ${activeHiddenSpot.hintText}`;
              }
            } else if (npcActor.def.rewardType === 'distract_maduka' && activeLevel.id !== 0) {
              if (activeLevel.breakSeconds && !lockdownTriggered) {
                npcLineText =
                  'Hold on—wait until the 2:00 break ends so I can lure Maduka away when he chases!';
              } else {
                npcActor.rewarded = true;
                const decoyX = playerX > 0 ? -9.5 : 9.5;
                const decoyZ = playerZ > 0 ? -10.5 : 6.0;
                madukaBrain = {
                  ...madukaBrain,
                  aiState: 'INVESTIGATE',
                  targetX: decoyX,
                  targetZ: decoyZ,
                  suspicion: Math.max(madukaBrain.suspicion, 55),
                  stateTimer: 5.5,
                  activeLine: 'WHO MADE THAT RACKET?! WAIT RIGHT THERE!',
                  lineTimer: 3.5,
                };
                if (npcActor.def.rewardText) npcLineText = npcActor.def.rewardText;
              }
            }
          }

          if (
            npcActor.def.assignmentClue &&
            activeHiddenSpot &&
            npcActor.def.rewardType !== 'assignment_clue'
          ) {
            npcLineText = `${npcLineText} (Tip: CS-301 Assignment is ${activeHiddenSpot.hintText})`;
          }

          onHudUpdateRef.current(buildHudSnapshot(nearest.prompt, nearest.id));
        }
        return;
      }

      const def = activeLevel.interactables.find((i) => i.id === nearest.id);
      if (!def) return;

      if (def.kind === 'locker') {
        preHideX = playerX;
        preHideZ = playerZ;
        hiddenInLockerId = def.id;
        crouching = true;
        tutorialState.hidInLocker = true;
        playerX = def.x;
        playerZ = def.z;
        physicsState = createInitialPhysicsState(def.x, def.z);
        playerYaw = def.x < 0 ? -Math.PI / 2 : Math.PI / 2;
        audio.playClick();
        onHudUpdateRef.current(buildHudSnapshot('[E] Exit Locker', def.id));
        return;
      }

      if (def.kind === 'breaker') {
        if (missionState.mission?.type === 'escort') {
          const seqRes = handleBreakerSequenceInteract(missionState, def.id, activeLevel);
          if (seqRes.handled) {
            if (seqRes.restored) {
              const ledMat = breakerLedMats.get(def.id);
              if (ledMat) {
                ledMat.color.setHex(0x22c55e);
                ledMat.emissive.setHex(0x22c55e);
              }
              const frac = seqRes.sequenceNumber / Math.max(1, seqRes.totalBreakers);
              hemiLight.intensity = activeLevel.theme.hemiIntensity + frac * 0.55;
              hallLampA.intensity = 2.8 + frac * 4.2;
              hallLampB.intensity = 2.6 + frac * 3.8;
              if (seqRes.allDone) {
                powerRestored = true;
                exitSignMat.color.setHex(0x22c55e);
                exitSignMat.emissive.setHex(0x22c55e);
                exitLight.color.setHex(0x22c55e);
                audio.playLockdownBell();
                audio.playVictoryChime();
              } else {
                audio.playPickup();
              }
              if (seqRes.lecturerLine && lockdownTriggered) {
                const xOff = def.x > 0 ? -1.5 : 1.5;
                madukaBrain = {
                  ...madukaBrain,
                  aiState: 'INVESTIGATE',
                  targetX: def.x + xOff,
                  targetZ: def.z,
                  suspicion: Math.max(madukaBrain.suspicion, 68),
                  stateTimer: 5.0,
                  activeLine: seqRes.lecturerLine,
                  lineTimer: 3.8,
                };
              }
            } else {
              audio.playClick();
            }
            npcLineSpeaker = seqRes.toastSpeaker;
            npcLineText = seqRes.toastText;
            npcLineTimer = 5.2;
            onHudUpdateRef.current(buildHudSnapshot(null, null));
            return;
          }
        }

        if (missionState.mission?.type === 'boss_phases') {
          const bossBrk = activateBossMasterBreaker(missionState, difficultyRef.current);
          if (bossBrk.handled) {
            if (bossBrk.meritDelta > 0) {
              powerRestored = true;
              breakerLedMat.color.setHex(0x22c55e);
              breakerLedMat.emissive.setHex(0x22c55e);
              const bLedMat = breakerLedMats.get(def.id);
              if (bLedMat) {
                bLedMat.color.setHex(0x22c55e);
                bLedMat.emissive.setHex(0x22c55e);
              }
              exitSignMat.color.setHex(0x22c55e);
              exitSignMat.emissive.setHex(0x22c55e);
              exitLight.color.setHex(0x22c55e);
              for (const hb of hazardBeamActors) {
                if (hb.def.id === 'pr_beam_5') hb.beamMesh.visible = true;
              }
              audio.playLockdownBell();
              audio.playBossLungeSting();
              madukaBrain = {
                ...madukaBrain,
                aiState: 'CHASE',
                targetX: playerX,
                targetZ: playerZ,
                lastKnownPlayerX: playerX,
                lastKnownPlayerZ: playerZ,
                suspicion: 100,
                stateTimer: 9.0,
                activeLine: bossBrk.lecturerLine,
                lineTimer: 4.0,
              };
            } else {
              audio.playClick();
            }
            npcLineSpeaker = bossBrk.toastSpeaker;
            npcLineText = bossBrk.toastText;
            npcLineTimer = 5.4;
            onHudUpdateRef.current(buildHudSnapshot(null, null));
            return;
          }
        }

        if (!getInventoryHas('breaker_fuse') || powerRestored) {
          audio.playClick();
          return;
        }
        powerRestored = true;
        tutorialState.restoredPower = true;
        inventory = inventory.filter((i) => i.id !== 'breaker_fuse');
        hemiLight.intensity = activeLevel.theme.hemiIntensity;
        hallLampA.intensity = 6.8;
        hallLampB.intensity = 6.2;
        breakerLedMat.color.setHex(0x22c55e);
        breakerLedMat.emissive.setHex(0x22c55e);
        const bLedMat = breakerLedMats.get(def.id);
        if (bLedMat) {
          bLedMat.color.setHex(0x22c55e);
          bLedMat.emissive.setHex(0x22c55e);
        }
        exitSignMat.color.setHex(0x22c55e);
        exitSignMat.emissive.setHex(0x22c55e);
        exitLight.color.setHex(0x22c55e);
        audio.playLockdownBell();
        if (activeLevel.id !== 0 && lockdownTriggered) {
          madukaBrain = {
            ...madukaBrain,
            aiState: 'INVESTIGATE',
            targetX: def.x + 1.5,
            targetZ: def.z,
            suspicion: 65,
            stateTimer: 5.0,
            activeLine: 'WHO TOUCHED THE AUXILIARY BREAKER?!',
            lineTimer: 3.5,
          };
        } else if (activeLevel.id !== 0) {
          madukaBrain = {
            ...madukaBrain,
            activeLine: 'Power restored! Grab the South Gate Key and finish your escape before break ends!',
            lineTimer: 4.0,
          };
        } else {
          madukaBrain = {
            ...madukaBrain,
            activeLine: 'Breaker restored! Now grab the Exit Key on the West Desk and head to the South Door!',
            lineTimer: 4.5,
          };
        }
        onHudUpdateRef.current(buildHudSnapshot(null, null));
        return;
      }

      if (def.kind === 'exit_door') {
        const exitGate = isExitAllowedByMission(
          missionState,
          activeLevel,
          hasAssignmentObjectiveMet(),
          powerRestored,
          getInventoryHas('rear_exit_key'),
        );
        if (exitGate.allowed) {
          if (missionState.mission?.type === 'boss_phases' && !missionState.bossEndingChoice) {
            const totalMerit = baseMeritPointsRef.current + missionState.meritEarnedThisRun;
            const mergedTrust = { ...trustFlagsRef.current, ...missionState.pendingTrustFlags };
            missionState.activeChoiceModal = buildL11FinalChoiceModal(totalMerit, mergedTrust);
            document.exitPointerLock?.();
            audio.playVictoryChime();
            onHudUpdateRef.current(buildHudSnapshot(null, null));
            return;
          }
          if (rearDoorMesh) rearDoorMesh.position.x = 2.1;
          const victoryMerit = computeMissionVictoryMerit(
            missionState,
            alertsTriggered,
            npcTalkedIds.size,
          );
          activeConfessional = getConfessionalForLevel(
            activeLevel,
            'end',
            profileRef.current.name,
            baseMeritPointsRef.current + missionState.meritEarnedThisRun,
            victoryMerit.victorEliminated,
            { ...trustFlagsRef.current, ...missionState.pendingTrustFlags },
          );
          confessionalTimer = 0;
          audio.playVictoryChime();
          document.exitPointerLock?.();
          onPhaseChangeRef.current('victory', buildHudSnapshot(null, null, 'freedom_ch1'));
        } else {
          audio.playClick();
        }
        return;
      }

      // Mission-specific interactables (Shelf Plaque, Ordered Books, Terminals, Ingredients, Tray, Audit Clues, Confront Desk)
      const missionInteract = handleMissionInteract(missionState, def, activeLevel);
      if (missionInteract.handled) {
        if (missionInteract.openChoiceModal) {
          document.exitPointerLock?.();
          audio.playClick();
          onHudUpdateRef.current(buildHudSnapshot(null, null));
          return;
        }
        if (missionInteract.terminalHackedId) {
          const smat = terminalScreenMats.get(missionInteract.terminalHackedId);
          if (smat) {
            smat.color.setHex(0x22c55e);
            smat.emissive.setHex(0x22c55e);
          }
        }
        if (missionInteract.hideInteractableId) {
          collectedIds.add(missionInteract.hideInteractableId);
          const mesh = pickupMeshes.get(missionInteract.hideInteractableId);
          if (mesh) mesh.visible = false;
          if (def.itemId && !getInventoryHas(def.itemId)) {
            inventory = [...inventory, ITEM_CATALOG[def.itemId]];
          }
        }
        if (missionInteract.unhideInteractableIds) {
          for (const id of missionInteract.unhideInteractableIds) {
            collectedIds.delete(id);
            const mesh = pickupMeshes.get(id);
            if (mesh) mesh.visible = true;
          }
        }
        if (missionInteract.removeItemIds && missionInteract.removeItemIds.length > 0) {
          const rm = new Set(missionInteract.removeItemIds);
          inventory = inventory.filter((it) => !rm.has(it.id));
        }
        if (missionInteract.toastText) {
          npcLineSpeaker = missionInteract.toastSpeaker ?? `${activeLevel.shortCode} MISSION`;
          npcLineText = missionInteract.toastText;
          npcLineTimer = 5.6;
        }
        if (missionInteract.resetOrder) {
          alertsTriggered += 1;
          audio.playAlertStinger();
          if (lockdownTriggered) {
            madukaBrain = {
              ...madukaBrain,
              aiState: 'INVESTIGATE',
              targetX: playerX,
              targetZ: playerZ,
              suspicion: Math.max(madukaBrain.suspicion, 78),
              stateTimer: 5.5,
              activeLine:
                missionInteract.lecturerAlertLine ??
                'OUT OF ORDER?! Disrupting the syllabus order triggers immediate scrutiny!',
              lineTimer: 4.0,
            };
          }
        } else if (def.itemId?.startsWith('merit_seal_')) {
          audio.playLockdownBell();
          alertsTriggered += 1;
          if (missionState.bossPhase >= 2) {
            audio.playBossLungeSting();
            madukaBrain = {
              ...madukaBrain,
              aiState: 'CHASE',
              targetX: playerX,
              targetZ: playerZ,
              lastKnownPlayerX: playerX,
              lastKnownPlayerZ: playerZ,
              suspicion: 100,
              stateTimer: 9.0,
              activeLine: missionInteract.lecturerAlertLine ?? 'LOCKDOWN! RUN ALL YOU WANT!',
              lineTimer: 3.8,
            };
          } else {
            madukaBrain = {
              ...madukaBrain,
              aiState: 'INVESTIGATE',
              targetX: def.x,
              targetZ: def.z,
              suspicion: Math.max(madukaBrain.suspicion, 72),
              stateTimer: 6.0,
              activeLine: missionInteract.lecturerAlertLine ?? 'WHO TOUCHED MY MERIT SEAL?!',
              lineTimer: 3.6,
            };
          }
        } else {
          audio.playPickup();
        }
        onHudUpdateRef.current(buildHudSnapshot(null, null));
        return;
      }

      // Pickups / Office Assignment / Project Merit Dossier
      if (def.itemId && !collectedIds.has(def.id)) {
        collectedIds.add(def.id);
        const mesh = pickupMeshes.get(def.id);
        if (mesh) mesh.visible = false;

        if (def.itemId === 'battery_pack') {
          battery = Math.min(100, battery + 45);
          audio.playPickup();
        } else {
          if (def.itemId === 'breaker_fuse') {
            tutorialState.collectedFuse = true;
            if (activeLevel.id === 8) {
              awardRunMerit(missionState, 'l8_surge_fuse', 15);
            }
          }
          if (def.itemId === 'rear_exit_key') tutorialState.collectedKey = true;
          if (def.itemId === 'merit_dossier') {
            awardRunMerit(missionState, 'merit_dossier', 15);
          }
          if (def.itemId === 'assignment_note') {
            awardRunMerit(missionState, 'assignment_found', 10);
          }
          inventory = [...inventory, ITEM_CATALOG[def.itemId]];
          audio.playPickup();
        }

        if (def.id === 'pickup_assignment' && !lockdownTriggered) {
          if (activeLevel.breakSeconds && breakSecondsRemaining !== null && breakSecondsRemaining > 0) {
            determinedTimer = 2.5;
            madukaBrain = {
              ...madukaBrain,
              activeLine:
                'You found the hidden CS-301 Assignment! Grab the 30A Fuse, Gate Key & escape before your break hits 0:00!',
              lineTimer: 4.8,
            };
          } else {
            lockdownTriggered = true;
            determinedTimer = 2.5;
            hemiLight.intensity = 0.85;
            hallLampA.intensity = 3.0;
            hallLampB.intensity = 2.6;
            audio.playLockdownBell();
            const activeLecturer = getLecturerDef(lecturerIdRef.current);
            madukaBrain = {
              ...madukaBrain,
              aiState: 'PATROL',
              activeLine: activeLecturer.lines.lockdown,
              lineTimer: 4.5,
            };
          }
        } else {
          determinedTimer = 1.6;
          if (def.id === 'pickup_merit_memo') {
            const activeLecturer = getLecturerDef(lecturerIdRef.current);
            madukaBrain = {
              ...madukaBrain,
              activeLine:
                madukaBrain.activeLine ??
                (activeLecturer.id === 'maduka'
                  ? 'Reading confidential Project Merit memos? How very Rank C of you.'
                  : `Snooping through confidential records? ${activeLecturer.shortName} remembers every face.`),
              lineTimer: 4.0,
            };
          }
        }

        onHudUpdateRef.current(buildHudSnapshot(null, null));
      }
    };

    const triggerEmote = (emote: AvatarEmoteId) => {
      if (hiddenInLockerId) return;
      if (phaseRef.current !== 'playing' && phaseRef.current !== 'title') return;

      if (emote === 'throw_plane') {
        if (phaseRef.current === 'playing' && planeCooldown > 0) return;
        planeCooldown = 1.6;
        const originX = phaseRef.current === 'title' ? 1.1 : playerX;
        const originY = phaseRef.current === 'title' ? 1.38 : playerEyeY - 0.1;
        const originZ = phaseRef.current === 'title' ? -2.1 : playerZ;
        const launchYaw = phaseRef.current === 'title' ? 0.45 : playerYaw;
        const launchPitch = phaseRef.current === 'title' ? 0.08 : playerPitch;
        paperPlaneState = createPaperAirplane(originX, originY, originZ, launchYaw, launchPitch);
        paperPlaneMesh.visible = true;
        audio.playPaperWhoosh();
        squashSpring = 1.14;
        activeEmote = 'throw_plane';
        emoteDuration = 0.55;
        emoteTimer = emoteDuration;
      } else if (emote === 'wave') {
        audio.playPickup();
        squashSpring = 1.16;
        activeEmote = 'wave';
        emoteDuration = 1.3;
        emoteTimer = emoteDuration;
      } else if (emote === 'boogie') {
        audio.playBoogiePop();
        squashSpring = 0.84;
        activeEmote = 'boogie';
        emoteDuration = 2.2;
        emoteTimer = emoteDuration;
      } else if (emote === 'spin') {
        if (phaseRef.current === 'playing') {
          if (stamina < 16) return;
          stamina = Math.max(0, stamina - 16);
          const dashX = playerX - Math.sin(playerYaw) * 1.4;
          const dashZ = playerZ - Math.cos(playerYaw) * 1.4;
          const res = resolvePlayerCollision(
            dashX,
            dashZ,
            0.42,
            activeLevel.colliders,
            undefined,
            activeLevel.worldBounds ?? WORLD_BOUNDS,
          );
          playerX = res.x;
          playerZ = res.z;
        }
        audio.playSpinWhoosh();
        squashSpring = 1.24;
        activeEmote = 'spin';
        emoteDuration = 0.65;
        emoteTimer = emoteDuration;
      } else if (emote === 'taunt') {
        audio.playTauntAhem();
        squashSpring = 1.12;
        activeEmote = 'taunt';
        emoteDuration = 1.0;
        emoteTimer = emoteDuration;
      }

      if (phaseRef.current === 'playing') {
        const activeLecturer = getLecturerDef(lecturerIdRef.current);
        const lines = PLAYFUL_MADUKA_LINES[emote];
        const chosenLine =
          activeLecturer.id !== 'maduka'
            ? activeLecturer.lines.playfulReact
            : lines[Math.floor(Math.random() * lines.length)];
        const dist = Math.hypot(madukaBrain.x - playerX, madukaBrain.z - playerZ);

        if (activeLevel.id !== 0 && (emote === 'taunt' || emote === 'boogie')) {
          const lureRadius = emote === 'taunt' ? 10.5 : 5.5;
          if (lockdownTriggered && dist <= lureRadius + 4) {
            madukaBrain = {
              ...madukaBrain,
              aiState: 'INVESTIGATE',
              targetX: playerX,
              targetZ: playerZ,
              suspicion: Math.max(madukaBrain.suspicion, 58),
              stateTimer: 4.5,
              activeLine: chosenLine,
              lineTimer: 3.2,
            };
          } else {
            madukaBrain = { ...madukaBrain, activeLine: chosenLine, lineTimer: 3.0 };
          }
        } else if (emote !== 'throw_plane' && dist < 12) {
          madukaBrain = { ...madukaBrain, activeLine: chosenLine, lineTimer: 3.0 };
        }
        const near = findNearestInteractable();
        onHudUpdateRef.current(buildHudSnapshot(near?.prompt ?? null, near?.id ?? null));
      }
    };

    engineHandleRef.current = {
      resetRun,
      toggleFlashlight: () => {
        if (battery > 0) {
          flashlightOn = !flashlightOn;
          audio.playClick();
        }
      },
      toggleCrouch: () => {
        if (!hiddenInLockerId) {
          crouching = !crouching;
          if (crouching) sprintToggled = false;
          const near = findNearestInteractable();
          onHudUpdateRef.current(buildHudSnapshot(near?.prompt ?? null, near?.id ?? null));
        }
      },
      toggleCameraMode: () => {
        cameraMode = cameraMode === '1p' ? '3p' : '1p';
        audio.playClick();
        const near = findNearestInteractable();
        onHudUpdateRef.current(buildHudSnapshot(near?.prompt ?? null, near?.id ?? null));
      },
      triggerEmote,
      triggerInteract: handleInteract,
      triggerJump: () => {
        if (phaseRef.current === 'playing' && !hiddenInLockerId) {
          crouching = false;
          queuedJump = true;
        }
      },
      triggerRoll: () => {
        if (phaseRef.current === 'playing' && !hiddenInLockerId) {
          queuedRoll = true;
        }
      },
      toggleSprint: () => {
        if (phaseRef.current === 'playing' && !hiddenInLockerId) {
          if (sprintExhausted && !sprintToggled) return;
          sprintToggled = !sprintToggled;
          if (sprintToggled && crouching) crouching = false;
          audio.playClick();
          const near = findNearestInteractable();
          onHudUpdateRef.current(buildHudSnapshot(near?.prompt ?? null, near?.id ?? null));
        }
      },
      dismissConfessional: () => {
        activeConfessional = null;
        confessionalTimer = 0;
        const near = findNearestInteractable();
        onHudUpdateRef.current(buildHudSnapshot(near?.prompt ?? null, near?.id ?? null));
      },
      resolveMissionChoice: (optionId: string) => {
        const prevModalKind = missionState.activeChoiceModal?.kind;
        const res = resolveMissionChoice(missionState, optionId);
        if (!res.handled) return;
        if (prevModalKind === 'l11_final_choice' && missionState.bossEndingChoice) {
          if (rearDoorMesh) rearDoorMesh.position.x = 2.1;
          const victoryMerit = computeMissionVictoryMerit(
            missionState,
            alertsTriggered,
            npcTalkedIds.size,
          );
          const totalMerit = baseMeritPointsRef.current + victoryMerit.totalRunMerit;
          const mergedTrust = { ...trustFlagsRef.current, ...missionState.pendingTrustFlags };
          const evalEnding = evaluateBossFinalEnding(totalMerit, mergedTrust);
          activeConfessional = getConfessionalForLevel(
            activeLevel,
            'end',
            profileRef.current.name,
            totalMerit,
            victoryMerit.victorEliminated,
            mergedTrust,
          );
          confessionalTimer = 0;
          audio.playVictoryChime();
          document.exitPointerLock?.();
          const isExpose = missionState.bossEndingChoice === 'expose_merit';
          onPhaseChangeRef.current(
            'victory',
            buildHudSnapshot(
              null,
              null,
              isExpose ? 'expose_merit' : 'graduate_quiet',
              isExpose ? evalEnding.exposeTitle : evalEnding.graduateTitle,
              isExpose ? evalEnding.exposeSummary : evalEnding.graduateSummary,
            ),
          );
          return;
        }
        if (res.grantItems) {
          for (const itemId of res.grantItems) {
            if (!getInventoryHas(itemId)) {
              inventory = [...inventory, ITEM_CATALOG[itemId]];
            }
          }
        }
        if (res.batteryBoost) {
          battery = Math.min(100, battery + res.batteryBoost);
        }
        if (res.distractLecturerTo) {
          madukaBrain = {
            ...madukaBrain,
            aiState: 'INVESTIGATE',
            targetX: res.distractLecturerTo.x,
            targetZ: res.distractLecturerTo.z,
            suspicion: Math.max(madukaBrain.suspicion, 60),
            stateTimer: 5.8,
            activeLine: res.lecturerLine ?? madukaBrain.activeLine,
            lineTimer: res.lecturerLine ? 3.8 : madukaBrain.lineTimer,
          };
        }
        if (res.forceAlertSpike) {
          alertsTriggered += 1;
          audio.playAlertStinger();
          madukaBrain = {
            ...madukaBrain,
            aiState: 'INVESTIGATE',
            targetX: playerX,
            targetZ: playerZ,
            suspicion: Math.min(100, madukaBrain.suspicion + res.forceAlertSpike),
            stateTimer: 6.0,
            activeLine: res.lecturerLine ?? madukaBrain.activeLine,
            lineTimer: res.lecturerLine ? 4.0 : madukaBrain.lineTimer,
          };
        } else {
          audio.playPickup();
        }
        if (res.toastText) {
          npcLineSpeaker = res.toastSpeaker ?? `${activeLevel.shortCode} CHOICE`;
          npcLineText = res.toastText;
          npcLineTimer = 5.8;
        }
        const near = findNearestInteractable();
        onHudUpdateRef.current(buildHudSnapshot(near?.prompt ?? null, near?.id ?? null));
      },
      dismissMissionChoice: () => {
        missionState.activeChoiceModal = null;
        const near = findNearestInteractable();
        onHudUpdateRef.current(buildHudSnapshot(near?.prompt ?? null, near?.id ?? null));
      },
      setMuted: (muted) => {
        audio.setMuted(muted);
      },
      applyMobileLook: (dx, dy) => {
        const cfg = controlSettingsRef.current;
        const { dYaw, dPitch } = computeLookDeltas({
          rawDx: dx,
          rawDy: dy,
          sensitivity: cfg.touchSensitivity,
          invertY: cfg.invertY,
          source: 'touch',
        });
        playerYaw += dYaw;
        playerPitch = THREE.MathUtils.clamp(playerPitch + dPitch, -1.25, 1.25);
        tutorialState.lookedRadians += Math.abs(dYaw) + Math.abs(dPitch);
      },
      setMobileMove: (mx, my) => {
        mobileMove.x = THREE.MathUtils.clamp(mx, -1, 1);
        mobileMove.y = THREE.MathUtils.clamp(my, -1, 1);
      },
      setMobileSprint: (sprinting) => {
        mobileAutoSprint = sprinting;
        if (sprinting && crouching) crouching = false;
      },
      triggerBossBatteryPulse: () => {
        if (phaseRef.current !== 'playing' || hiddenInLockerId) return;
        const pulse = triggerBossBatteryDistraction(missionState, battery, playerX, playerZ);
        if (!pulse.triggered) {
          if (pulse.toastText) {
            npcLineSpeaker = pulse.toastSpeaker;
            npcLineText = pulse.toastText;
            npcLineTimer = 3.2;
            audio.playClick();
            const near = findNearestInteractable();
            onHudUpdateRef.current(buildHudSnapshot(near?.prompt ?? null, near?.id ?? null));
          }
          return;
        }
        battery = Math.max(0, battery - pulse.batteryCost);
        if (battery === 0) flashlightOn = false;
        audio.playTelegraphCue();
        bossTelegraphVisualTimer = 0.45;
        madukaBrain = {
          ...madukaBrain,
          lastKnownPlayerX: pulse.decoyTarget?.x ?? madukaBrain.lastKnownPlayerX,
          lastKnownPlayerZ: pulse.decoyTarget?.z ?? madukaBrain.lastKnownPlayerZ,
          targetX: pulse.decoyTarget?.x ?? madukaBrain.targetX,
          targetZ: pulse.decoyTarget?.z ?? madukaBrain.targetZ,
          activeLine: 'AAGH! MY EYES—TURN OFF THAT ARC!',
          lineTimer: 3.0,
        };
        npcLineSpeaker = pulse.toastSpeaker;
        npcLineText = pulse.toastText;
        npcLineTimer = 4.2;
        const near = findNearestInteractable();
        onHudUpdateRef.current(buildHudSnapshot(near?.prompt ?? null, near?.id ?? null));
      },
      retryBossCheckpoint,
    };

    // Window & Canvas Input Listeners
    const onKeyDown = (e: KeyboardEvent) => {
      if (phaseRef.current !== 'playing') return;

      if (e.code === 'KeyE' && !e.repeat) {
        e.preventDefault();
        handleInteract();
        return;
      }
      if (e.code === 'KeyQ' && !e.repeat) {
        e.preventDefault();
        triggerEmote('throw_plane');
        return;
      }
      if (e.code === 'KeyR' && !e.repeat) {
        e.preventDefault();
        if (!hiddenInLockerId) queuedRoll = true;
        return;
      }
      if (e.code === 'Digit1' && !e.repeat) {
        triggerEmote('wave');
        return;
      }
      if (e.code === 'Digit2' && !e.repeat) {
        triggerEmote('boogie');
        return;
      }
      if (e.code === 'Digit3' && !e.repeat) {
        triggerEmote('spin');
        return;
      }
      if (e.code === 'KeyG' && !e.repeat) {
        triggerEmote('taunt');
        return;
      }
      if (e.code === 'KeyB' && !e.repeat && missionState.mission?.type === 'boss_phases') {
        e.preventDefault();
        engineHandleRef.current?.triggerBossBatteryPulse();
        return;
      }
      if (e.code === 'KeyV' && !e.repeat) {
        cameraMode = cameraMode === '1p' ? '3p' : '1p';
        audio.playClick();
        const near = findNearestInteractable();
        onHudUpdateRef.current(buildHudSnapshot(near?.prompt ?? null, near?.id ?? null));
        return;
      }
      if (e.code === 'KeyF' && !e.repeat) {
        if (battery > 0) {
          flashlightOn = !flashlightOn;
          audio.playClick();
        }
        return;
      }
      if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && !e.repeat && !hiddenInLockerId) {
        if (crouching) crouching = false;
        if (controlSettingsRef.current.sprintToggleMode) {
          if (!sprintExhausted || sprintToggled) {
            sprintToggled = !sprintToggled;
          }
        }
      }
      if ((e.code === 'KeyC' || e.code === 'ControlLeft') && !e.repeat) {
        if (!hiddenInLockerId) {
          crouching = !crouching;
          if (crouching) sprintToggled = false;
        }
        return;
      }
      if (e.code === 'Space' && !e.repeat && !hiddenInLockerId) {
        e.preventDefault();
        if (crouching) crouching = false;
        queuedJump = true;
        return;
      }

      keysHeld.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysHeld.delete(e.code);
    };

    const clearHeldInputs = () => {
      keysHeld.clear();
      isPointerDragging = false;
      activeTouchId = null;
      mobileMove.x = 0;
      mobileMove.y = 0;
      mobileAutoSprint = false;
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (phaseRef.current === 'title') {
        isPointerDragging = true;
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
        const emotes: AvatarEmoteId[] = ['wave', 'boogie', 'spin', 'throw_plane'];
        triggerEmote(emotes[Math.floor(Math.random() * emotes.length)]);
        return;
      }
      if (phaseRef.current !== 'playing') return;
      isPointerDragging = true;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      if (document.pointerLockElement !== renderer.domElement) {
        try {
          const maybePromise = renderer.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
          if (maybePromise && typeof maybePromise.catch === 'function') {
            maybePromise.catch(() => {});
          }
        } catch {
          // Pointer lock optional; drag-look and trackpad wheel-look remain active
        }
      }
    };

    const onMouseUp = () => {
      isPointerDragging = false;
    };

    const onMouseMove = (e: MouseEvent) => {
      if (phaseRef.current === 'title' && isPointerDragging) {
        const dx = THREE.MathUtils.clamp(e.clientX - lastMouseX, -65, 65);
        lastMouseX = e.clientX;
        titleTurntableSpin += dx * 0.015;
        return;
      }
      if (phaseRef.current !== 'playing') return;
      const cfg = controlSettingsRef.current;
      if (document.pointerLockElement === renderer.domElement) {
        const { dYaw, dPitch } = computeLookDeltas({
          rawDx: e.movementX,
          rawDy: e.movementY,
          sensitivity: cfg.lookSensitivity,
          invertY: cfg.invertY,
          source: 'pointer_lock',
        });
        playerYaw += dYaw;
        playerPitch = THREE.MathUtils.clamp(playerPitch + dPitch, -1.3, 1.3);
        tutorialState.lookedRadians += Math.abs(dYaw) + Math.abs(dPitch);
      } else if (isPointerDragging) {
        const rawDx = e.clientX - lastMouseX;
        const rawDy = e.clientY - lastMouseY;
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
        const { dYaw, dPitch } = computeLookDeltas({
          rawDx,
          rawDy,
          sensitivity: cfg.lookSensitivity,
          invertY: cfg.invertY,
          source: 'mouse_drag',
        });
        playerYaw += dYaw;
        playerPitch = THREE.MathUtils.clamp(playerPitch + dPitch, -1.3, 1.3);
        tutorialState.lookedRadians += Math.abs(dYaw) + Math.abs(dPitch);
      }
    };

    // Two-finger laptop trackpad swipe rotates camera cleanly without click-holding
    const onWheel = (e: WheelEvent) => {
      if (phaseRef.current !== 'playing' || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      const cfg = controlSettingsRef.current;
      const { dYaw, dPitch } = computeLookDeltas({
        rawDx: e.deltaX,
        rawDy: e.deltaY,
        sensitivity: cfg.lookSensitivity,
        invertY: cfg.invertY,
        source: 'wheel_trackpad',
      });
      playerYaw += dYaw;
      playerPitch = THREE.MathUtils.clamp(playerPitch + dPitch, -1.3, 1.3);
      tutorialState.lookedRadians += Math.abs(dYaw) + Math.abs(dPitch);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (phaseRef.current !== 'playing' && phaseRef.current !== 'title') return;
      if (activeTouchId !== null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      activeTouchId = t.identifier;
      touchStartX = t.clientX;
      touchStartY = t.clientY;
      lastTouchX = t.clientX;
      lastTouchY = t.clientY;
      touchTotalDist = 0;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (activeTouchId === null) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier !== activeTouchId) continue;
        e.preventDefault();
        const rawDx = t.clientX - lastTouchX;
        const rawDy = t.clientY - lastTouchY;
        lastTouchX = t.clientX;
        lastTouchY = t.clientY;
        touchTotalDist += Math.hypot(rawDx, rawDy);

        if (phaseRef.current === 'title') {
          titleTurntableSpin += THREE.MathUtils.clamp(rawDx, -65, 65) * 0.018;
        } else if (phaseRef.current === 'playing') {
          const cfg = controlSettingsRef.current;
          const { dYaw, dPitch } = computeLookDeltas({
            rawDx,
            rawDy,
            sensitivity: cfg.touchSensitivity,
            invertY: cfg.invertY,
            source: 'touch',
          });
          playerYaw += dYaw;
          playerPitch = THREE.MathUtils.clamp(playerPitch + dPitch, -1.25, 1.25);
          tutorialState.lookedRadians += Math.abs(dYaw) + Math.abs(dPitch);
        }
        break;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (activeTouchId === null) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier !== activeTouchId) continue;
        if (
          phaseRef.current === 'title' &&
          touchTotalDist < 12 &&
          Math.hypot(t.clientX - touchStartX, t.clientY - touchStartY) < 12
        ) {
          const emotes: AvatarEmoteId[] = ['wave', 'boogie', 'spin', 'throw_plane'];
          triggerEmote(emotes[Math.floor(Math.random() * emotes.length)]);
        }
        activeTouchId = null;
        break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearHeldInputs);
    document.addEventListener('visibilitychange', clearHeldInputs);
    renderer.domElement.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    renderer.domElement.addEventListener('touchstart', onTouchStart, { passive: true });
    renderer.domElement.addEventListener('touchmove', onTouchMove, { passive: false });
    renderer.domElement.addEventListener('touchend', onTouchEnd);
    renderer.domElement.addEventListener('touchcancel', onTouchEnd);

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(container);

    let frameId = 0;
    let disposed = false;
    let lastTimeMs = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const forwardVec = new THREE.Vector3();
    const rightVec = new THREE.Vector3();

    function tick() {
      if (disposed) return;
      const nowMs = performance.now();
      const rawDt = (nowMs - lastTimeMs) / 1000;
      lastTimeMs = nowMs;
      const dt = Math.min(rawDt, 0.12);

      // Rotate floating pickups gently
      for (const [, mesh] of pickupMeshes) {
        if (mesh.visible) {
          mesh.rotation.y += dt * 1.6;
        }
      }

      // Step playful timers, squash-stretch spring & paper airplane projectile
      if (planeCooldown > 0) planeCooldown = Math.max(0, planeCooldown - dt);
      if (determinedTimer > 0) determinedTimer = Math.max(0, determinedTimer - dt);
      if (emoteTimer > 0) {
        emoteTimer = Math.max(0, emoteTimer - dt);
        if (emoteTimer === 0) activeEmote = null;
      }
      const springForce = (1.0 - squashSpring) * 140 - squashVel * 16;
      squashVel += springForce * dt;
      squashSpring = THREE.MathUtils.clamp(squashSpring + squashVel * dt, 0.72, 1.32);

      if (npcLineTimer > 0) {
        npcLineTimer = Math.max(0, npcLineTimer - dt);
        if (npcLineTimer === 0) {
          npcLineText = null;
          npcLineSpeaker = null;
        }
      }
      if (beamHitCooldown > 0) {
        beamHitCooldown = Math.max(0, beamHitCooldown - dt);
      }

      if (paperPlaneState.active) {
        const planeStep = stepPaperAirplane(
          paperPlaneState,
          dt,
          activeLevel.colliders,
          activeLevel.worldBounds ?? WORLD_BOUNDS,
        );
        paperPlaneState = planeStep.next;
        paperPlaneMesh.visible = paperPlaneState.active;
        paperPlaneMesh.position.set(paperPlaneState.x, paperPlaneState.y, paperPlaneState.z);
        paperPlaneMesh.rotation.y = paperPlaneState.yaw;
        paperPlaneMesh.rotation.z = paperPlaneState.landed ? 0.15 : Math.sin(paperPlaneState.age * 9) * 0.25;
        if (planeStep.justLanded) {
          audio.playClick();
          let distractedTarget = false;
          // Distract Victor snitch / race AI if throwing paper airplane near him!
          for (const npcActor of npcActors) {
            if (npcActor.def.id === 'victor' && missionState.victorExpelledInL9) {
              continue;
            }
            if (npcActor.def.behavior === 'rival_snitch') {
              const dPlane = Math.hypot(npcActor.x - paperPlaneState.x, npcActor.z - paperPlaneState.z);
              if (dPlane <= 11.5) {
                distractedTarget = true;
                npcActor.distractTimer = 6.5;
                if (missionState.mission?.type === 'timed_race') {
                  missionState.victorDistractTimer = 5.5;
                  missionState.paperPlaneHintTimer = 0;
                }
                npcLineSpeaker = npcActor.def.name;
                npcLineText = npcActor.def.dialogueLines[1] ?? 'Wait—who threw a paper airplane?!';
                npcLineTimer = 4.0;
              }
            }
          }
          if (phaseRef.current === 'playing' && lockdownTriggered && activeLevel.id !== 0) {
            const dLec = Math.hypot(madukaBrain.x - paperPlaneState.x, madukaBrain.z - paperPlaneState.z);
            if (dLec <= 14.5) {
              distractedTarget = true;
            }
            if (missionState.mission?.type === 'boss_phases' && dLec <= 15.5) {
              applyBossSlowTool(missionState, 4.5);
            }
            madukaBrain = {
              ...madukaBrain,
              aiState: missionState.bossPhase >= 2 ? 'CHASE' : 'INVESTIGATE',
              targetX: paperPlaneState.x,
              targetZ: paperPlaneState.z,
              suspicion: Math.max(madukaBrain.suspicion, 70),
              stateTimer: 5.5,
              activeLine:
                missionState.mission?.type === 'boss_phases'
                  ? 'THROWING PAPER PLANES IN THE FINAL EXAM?!'
                  : PLAYFUL_MADUKA_LINES.throw_plane[0],
              lineTimer: 3.8,
            };
          }
          const planeBonus = notifyPaperPlaneDistract(missionState, distractedTarget);
          if (planeBonus.awardedBonus) {
            npcLineSpeaker = 'PAPER PLANE DECOY! (+35 MERIT)';
            npcLineText = 'Clean toss! Coker and Victor took the origami bait!';
            npcLineTimer = 4.4;
          }
        }
      }

      const applyEmotePose = (
        baseYaw: number,
        moveSwing: number,
        chasedPanic: boolean,
      ) => {
        const progress = activeEmote ? 1 - emoteTimer / emoteDuration : 0;
        protagonistVisual.bodyPivot.position.set(0, 0, 0);
        protagonistVisual.bodyPivot.rotation.set(0, 0, 0);
        protagonistVisual.headGroup.rotation.set(0, 0, 0);
        protagonistVisual.leftArm.rotation.set(-moveSwing * 0.65, 0, 0);
        protagonistVisual.rightArm.rotation.set(moveSwing * 0.65, 0, 0);
        protagonistVisual.leftLeg.rotation.x = moveSwing;
        protagonistVisual.rightLeg.rotation.x = -moveSwing;

        if (chasedPanic) {
          // Hilarious comic panic flail while sprinting away from Maduka
          const flail = Math.sin(nowMs * 0.022);
          protagonistVisual.leftArm.rotation.set(-2.3 + flail * 0.45, 0, 0.35);
          protagonistVisual.rightArm.rotation.set(-2.3 - flail * 0.45, 0, -0.35);
          protagonistVisual.headGroup.rotation.z = flail * 0.14;
        }

        if (activeEmote === 'wave') {
          protagonistVisual.rightArm.rotation.set(-2.5, 0, -0.35 + Math.sin(progress * Math.PI * 6) * 0.38);
          protagonistVisual.headGroup.rotation.z = 0.16;
          protagonistVisual.bodyPivot.position.y = Math.abs(Math.sin(progress * Math.PI * 2)) * 0.08;
        } else if (activeEmote === 'boogie') {
          const beat = progress * Math.PI * 8;
          protagonistVisual.bodyPivot.position.y = Math.abs(Math.sin(beat)) * 0.12;
          protagonistVisual.bodyPivot.rotation.z = Math.sin(beat * 0.5) * 0.12;
          protagonistVisual.leftArm.rotation.set(-1.3 + Math.sin(beat) * 0.9, 0, 0.4);
          protagonistVisual.rightArm.rotation.set(-1.3 - Math.sin(beat) * 0.9, 0, -0.4);
          protagonistVisual.leftLeg.rotation.x = Math.sin(beat) * 0.35;
          protagonistVisual.rightLeg.rotation.x = -Math.sin(beat) * 0.35;
          protagonistVisual.headGroup.rotation.z = -Math.sin(beat * 0.5) * 0.18;
        } else if (activeEmote === 'spin') {
          protagonistVisual.group.rotation.y = baseYaw + progress * Math.PI * 2;
          protagonistVisual.leftArm.rotation.z = 1.1;
          protagonistVisual.rightArm.rotation.z = -1.1;
          protagonistVisual.bodyPivot.position.y = Math.sin(progress * Math.PI) * 0.25;
        } else if (activeEmote === 'throw_plane') {
          protagonistVisual.rightArm.rotation.x = -2.2 + Math.min(1, progress * 2.5) * 2.0;
          protagonistVisual.bodyPivot.rotation.x = 0.12 * Math.sin(progress * Math.PI);
        } else if (activeEmote === 'taunt') {
          protagonistVisual.leftArm.rotation.set(-1.4, 0, 0.3);
          protagonistVisual.headGroup.rotation.z = Math.sin(progress * Math.PI * 4) * 0.2;
          protagonistVisual.bodyPivot.position.y = Math.abs(Math.sin(progress * Math.PI * 3)) * 0.07;
        }

        if (physicsState.rollTimer > 0 && phaseRef.current === 'playing') {
          const rollProgress = 1 - physicsState.rollTimer / PHYSICS_CONSTANTS.rollDuration;
          protagonistVisual.bodyPivot.position.y = 0.56;
          protagonistVisual.bodyPivot.rotation.x = -rollProgress * Math.PI * 2;
          protagonistVisual.leftArm.rotation.set(-1.5, 0, 0.25);
          protagonistVisual.rightArm.rotation.set(-1.5, 0, -0.25);
          protagonistVisual.leftLeg.rotation.x = 0.85;
          protagonistVisual.rightLeg.rotation.x = 0.85;
        }

        const invXZ = 1 / Math.sqrt(squashSpring);
        protagonistVisual.bodyPivot.scale.set(
          invXZ,
          squashSpring *
            (physicsState.rollTimer > 0 && phaseRef.current === 'playing'
              ? 0.78
              : crouching && phaseRef.current === 'playing'
                ? 0.72
                : 1.0),
          invXZ,
        );
      };

      if (phaseRef.current === 'title') {
        // Title screen: Showcase BOTH turnaround characters with responsive desktop/mobile FOV
        const targetTitleFov = computeTargetCameraFov({
          phase: 'title',
          mode: '3p',
          aspect: camera.aspect,
          sprinting: false,
          crouching: false,
        });
        const nextTitleFov = THREE.MathUtils.damp(camera.fov, targetTitleFov, 9, dt);
        if (Math.abs(nextTitleFov - camera.fov) > 0.02) {
          camera.fov = nextTitleFov;
          camera.updateProjectionMatrix();
        }
        fpArm.group.visible = false;
        protagonistVisual.group.visible = true;

        titleOrbitAngle += dt * 0.22;
        const isNarrowMobile = camera.aspect < 0.85;
        camera.position.set(
          (isNarrowMobile ? 0.65 : 1.4) + Math.sin(titleOrbitAngle) * 0.18,
          1.58,
          (isNarrowMobile ? 1.85 : 1.2) + Math.cos(titleOrbitAngle) * 0.15,
        );
        camera.lookAt(isNarrowMobile ? 0.15 : -1.6, 1.22, -6.5);

        // Protagonist stands in open right foreground looking toward Maduka & chalkboard (plus interactive poke/spin!)
        protagonistVisual.group.position.set(1.1, 0, -2.1);
        const titleBaseYaw = 2.35 + titleTurntableSpin;
        protagonistVisual.group.rotation.y = titleBaseYaw;
        applyEmotePose(titleBaseYaw, 0, false);

        // Active Lecturer stands clearly beside the lectern in front of the chalkboard
        const titleLecturer = showActiveLecturerVisual(lecturerIdRef.current);
        titleLecturer.group.position.set(-0.85, 0, -7.6);
        titleLecturer.group.rotation.y = 0.35 + Math.sin(titleOrbitAngle * 1.4) * 0.12;
        titleLecturer.leftLeg.rotation.x = 0;
        titleLecturer.rightLeg.rotation.x = 0;
      } else if (phaseRef.current === 'playing' && !missionState.activeChoiceModal) {
        elapsedSeconds += dt;

        // Laptop Keyboard Camera Look (J/L turn yaw, I/K tilt pitch)
        const cfg = controlSettingsRef.current;
        const sens = clampSensitivity(cfg.lookSensitivity);
        const keyTurnInput = (keysHeld.has('KeyJ') ? 1 : 0) - (keysHeld.has('KeyL') ? 1 : 0);
        const keyPitchInput = (keysHeld.has('KeyI') ? 1 : 0) - (keysHeld.has('KeyK') ? 1 : 0);
        if (keyTurnInput !== 0) {
          const dYaw = keyTurnInput * 2.25 * sens * dt;
          playerYaw += dYaw;
          tutorialState.lookedRadians += Math.abs(dYaw);
        }
        if (keyPitchInput !== 0) {
          const pitchSign = cfg.invertY ? -1 : 1;
          const dPitch = keyPitchInput * 1.45 * sens * pitchSign * dt;
          playerPitch = THREE.MathUtils.clamp(playerPitch + dPitch, -1.25, 1.25);
          tutorialState.lookedRadians += Math.abs(dPitch);
        }

        // Realistic 3D Kinematics (Momentum, Table Vaulting/Jumping, Sprinting, Rolling & Surface Audio)
        let moveForward =
          (keysHeld.has('KeyW') || keysHeld.has('ArrowUp') ? 1 : 0) -
          (keysHeld.has('KeyS') || keysHeld.has('ArrowDown') ? 1 : 0) +
          mobileMove.y;
        let moveStrafe =
          (keysHeld.has('KeyD') || keysHeld.has('ArrowRight') ? 1 : 0) -
          (keysHeld.has('KeyA') || keysHeld.has('ArrowLeft') ? 1 : 0) +
          mobileMove.x;

        const moveMag = Math.hypot(moveForward, moveStrafe);
        if (moveMag > 1) {
          moveForward /= moveMag;
          moveStrafe /= moveMag;
        }

        if (stamina <= 1.5) {
          sprintExhausted = true;
          sprintToggled = false;
          mobileAutoSprint = false;
        } else if (stamina >= 18) {
          sprintExhausted = false;
        }

        const shiftHeld = !cfg.sprintToggleMode && (keysHeld.has('ShiftLeft') || keysHeld.has('ShiftRight'));
        const wantSprint =
          (shiftHeld || sprintToggled || (cfg.autoSprintJoystick && mobileAutoSprint)) &&
          !crouching &&
          !hiddenInLockerId &&
          !sprintExhausted &&
          moveMag > 0.1 &&
          stamina > 1.5;
        isActivelySprinting = wantSprint;

        const physStep = stepPlayerPhysics(
          physicsState,
          {
            moveForward,
            moveStrafe,
            yaw: playerYaw,
            crouching,
            sprinting: wantSprint,
            jumpPressed: queuedJump,
            rollPressed: queuedRoll,
            stamina,
            hiddenInLocker: Boolean(hiddenInLockerId),
          },
          activeLevel.colliders,
          dt,
          activeLevel.carpetZones,
          activeLevel.worldBounds ?? WORLD_BOUNDS,
        );
        queuedJump = false;
        queuedRoll = false;
        physicsState = physStep.next;
        playerX = physicsState.x;
        playerZ = physicsState.z;
        grounded = physicsState.grounded;
        currentSurface = physStep.surface;
        stamina = THREE.MathUtils.clamp(stamina + physStep.staminaDelta, 0, 100);

        if (physStep.distMoved > 0.001) {
          tutorialState.movedDistance += physStep.distMoved;
          if (wantSprint) tutorialState.sprinted = true;
        }
        if (crouching) tutorialState.crouched = true;
        if (hiddenInLockerId) tutorialState.hidInLocker = true;

        if (physStep.jumped) {
          tutorialState.jumped = true;
          squashSpring = 1.18;
          audio.playJumpPush(physStep.surface);
        }
        if (physStep.startedRoll) {
          tutorialState.rolled = true;
          squashSpring = 0.76;
          audio.playRollWhoosh(physStep.surface);
        }
        if (physStep.landedImpactSpeed > 0.8) {
          squashSpring = THREE.MathUtils.clamp(0.86 - physStep.landedImpactSpeed * 0.03, 0.7, 0.86);
          audio.playLandImpact(physStep.landedImpactSpeed, physStep.surface);
        }

        const isRolling = physicsState.rollTimer > 0;
        let noiseRadius = 0;

        if (!hiddenInLockerId && physStep.distMoved > 0.001 && grounded && !isRolling) {
          playerWalkPhase += physStep.distMoved * 4.2;

          const surfaceMult =
            physStep.surface === 'carpet'
              ? 0.65
              : physStep.surface === 'wood_desk'
                ? 1.18
                : 1.05;
          noiseRadius =
            (crouching ? 1.5 : wantSprint ? 11.4 : 4.9) * surfaceMult;

          footstepAccum += physStep.distMoved;
          const stepStride = crouching ? 0.92 : wantSprint ? 1.52 : 1.24;
          if (footstepAccum >= stepStride) {
            footstepAccum = 0;
            audio.playDynamicFootstep({
              surface: physStep.surface,
              speedRatio: physStep.horizontalSpeed / PHYSICS_CONSTANTS.walkSpeed,
              crouching,
              sprinting: wantSprint,
            });
          }
        } else if (isRolling) {
          noiseRadius = physStep.surface === 'carpet' ? 2.4 : 4.5;
        } else {
          playerWalkPhase *= 0.9;
        }

        if (physStep.landedImpactSpeed > 2.2) {
          noiseRadius = Math.max(noiseRadius, physStep.surface === 'carpet' ? 3.5 : 6.8);
        }

        // Smooth Stance Eye Elevation separately from physics footY so jump arcs & falls never double-damp
        const stanceEye = hiddenInLockerId
          ? 1.35
          : isRolling
            ? 0.78
            : crouching
              ? 0.92
              : 1.65;
        playerEyeY = THREE.MathUtils.damp(playerEyeY, stanceEye, 14, dt);
        const worldEyeY = physicsState.footY + playerEyeY;

        // Flashlight battery drain
        if (flashlightOn && battery > 0) {
          battery = Math.max(0, battery - dt * 1.45);
          if (battery === 0) flashlightOn = false;
        }
        playerFlashlight.intensity = flashlightOn && battery > 0 ? 12.0 : 0;

        // Sync Protagonist 3D model + playful emotes + Smooth 1P/3P Camera System
        const effectiveMode: '1p' | '3p' =
          cameraMode === '3p' && !hiddenInLockerId ? '3p' : '1p';

        const targetFov = computeTargetCameraFov({
          phase: 'playing',
          mode: effectiveMode,
          aspect: camera.aspect,
          sprinting: wantSprint || isRolling,
          crouching: crouching || isRolling,
        });
        const nextFov = THREE.MathUtils.damp(camera.fov, targetFov, 9, dt);
        if (Math.abs(nextFov - camera.fov) > 0.02) {
          camera.fov = nextFov;
          camera.updateProjectionMatrix();
        }

        const rigTarget = computeTargetCameraRig({
          mode: effectiveMode,
          aspect: camera.aspect,
          pitch: playerPitch,
          crouching,
        });
        camOffsetBack = THREE.MathUtils.damp(camOffsetBack, rigTarget.offsetBack, 14, dt);
        camOffsetRight = THREE.MathUtils.damp(camOffsetRight, rigTarget.offsetRight, 14, dt);
        camOffsetUp = THREE.MathUtils.damp(camOffsetUp, rigTarget.offsetUp, 14, dt);

        const targetBobIntensity =
          physStep.horizontalSpeed > 0.25 && grounded && !hiddenInLockerId && !isRolling
            ? crouching
              ? 0.55
              : wantSprint
                ? 1.4
                : 1.0
            : 0;
        camBobIntensity = THREE.MathUtils.damp(camBobIntensity, targetBobIntensity, 10, dt);
        const bob = computeHeadBobOffsets({
          walkPhase: playerWalkPhase,
          intensity: camBobIntensity,
          mode: effectiveMode,
        });
        const rollCameraTilt =
          isRolling && effectiveMode === '1p'
            ? Math.sin((1 - physicsState.rollTimer / PHYSICS_CONSTANTS.rollDuration) * Math.PI) * 0.24
            : 0;
        camRoll = THREE.MathUtils.damp(camRoll, bob.roll + rollCameraTilt, 12, dt);

        protagonistVisual.group.position.set(playerX, physicsState.footY, playerZ);
        const basePlayYaw = playerYaw + Math.PI;
        protagonistVisual.group.rotation.y = basePlayYaw;
        const pSwing =
          physStep.horizontalSpeed > 0.25 && grounded && !hiddenInLockerId && !isRolling
            ? Math.sin(playerWalkPhase) * 0.45
            : 0;
        const chasedPanic = lockdownTriggered && madukaBrain.aiState === 'CHASE' && wantSprint;
        applyEmotePose(basePlayYaw, pSwing, chasedPanic);

        const showThirdPersonModel = camOffsetBack > 0.38 && !hiddenInLockerId;
        protagonistVisual.group.visible = showThirdPersonModel;
        fpArm.group.visible = !showThirdPersonModel && !hiddenInLockerId;
        fpArm.group.position.set(
          -bob.horizontal * 0.45,
          bob.vertical * 0.45 + Math.sin(playerWalkPhase * 2) * 0.005 - (isRolling ? 0.14 : 0),
          0,
        );
        fpArm.group.rotation.x = activeEmote === 'throw_plane' ? -0.35 : isRolling ? -0.45 : 0;

        const sinY = Math.sin(playerYaw);
        const cosY = Math.cos(playerYaw);
        const totalRight = camOffsetRight + bob.horizontal;
        const desiredX = playerX + sinY * camOffsetBack + cosY * totalRight;
        const desiredZ = playerZ + cosY * camOffsetBack - sinY * totalRight;
        const camResolved = resolveHorizontalCollision3D(
          desiredX,
          desiredZ,
          physicsState.footY + 0.85,
          effectiveMode === '1p' ? 0.22 : 0.3,
          activeLevel.colliders,
          activeLevel.worldBounds ?? WORLD_BOUNDS,
        );
        const desiredY = worldEyeY + camOffsetUp + bob.vertical;

        const camLambda = effectiveMode === '1p' ? 24 : 18;
        camSmoothX = THREE.MathUtils.damp(camSmoothX, camResolved.x, camLambda, dt);
        camSmoothY = THREE.MathUtils.damp(camSmoothY, desiredY, 22, dt);
        camSmoothZ = THREE.MathUtils.damp(camSmoothZ, camResolved.z, camLambda, dt);

        if (bossCameraShakeTimer > 0) bossCameraShakeTimer = Math.max(0, bossCameraShakeTimer - dt);
        if (bossTelegraphCooldown > 0) bossTelegraphCooldown = Math.max(0, bossTelegraphCooldown - dt);
        if (bossTelegraphVisualTimer > 0) bossTelegraphVisualTimer = Math.max(0, bossTelegraphVisualTimer - dt);
        const allowShake = !cfg.reduceScreenShake && bossCameraShakeTimer > 0;
        const shakeAmt = allowShake ? (bossCameraShakeTimer / 0.35) * 0.055 : 0;
        const shakeX = allowShake ? Math.sin(nowMs * 0.09) * shakeAmt : 0;
        const shakeY = allowShake ? Math.cos(nowMs * 0.11) * shakeAmt * 0.7 : 0;

        camera.position.set(camSmoothX + shakeX, camSmoothY + shakeY, camSmoothZ);
        camera.rotation.order = 'YXZ';
        camera.rotation.y = playerYaw;
        camera.rotation.x = playerPitch;
        camera.rotation.z = camRoll;

        // Animate & Roam Participating NPCs + Snitch Patrol AI + Nearest Ally / Any-NPC Distance (Zero-GC)
        let nearestAllyDistance = Infinity;
        let nearestAnyNpcDist = Infinity;
        for (const npcActor of npcActors) {
          if (npcActor.def.id === 'victor' && missionState.victorExpelledInL9) {
            npcActor.visual.group.visible = false;
            continue;
          }
          npcActor.visual.group.visible = true;
          if (npcActor.distractTimer > 0) npcActor.distractTimer = Math.max(0, npcActor.distractTimer - dt);
          if (npcActor.snitchCooldown > 0) npcActor.snitchCooldown = Math.max(0, npcActor.snitchCooldown - dt);

          const idleBob = Math.sin(elapsedSeconds * 2.4 + npcActor.def.x) * 0.02;
          npcActor.visual.bodyPivot.position.y = idleBob;
          const distP = Math.hypot(playerX - npcActor.x, playerZ - npcActor.z);
          if (distP < nearestAnyNpcDist) {
            nearestAnyNpcDist = distP;
          }
          if (npcActor.def.behavior !== 'rival_snitch' && distP < nearestAllyDistance) {
            nearestAllyDistance = distP;
          }
          const distMadukaToNpc = Math.hypot(madukaBrain.x - npcActor.x, madukaBrain.z - npcActor.z);
          const nearPlayerTalkPause = npcActor.def.behavior !== 'rival_snitch' && distP < 2.6;

          if (missionState.mission?.type === 'timed_race' && npcActor.def.id === 'victor') {
            npcActor.x = missionState.victorX;
            npcActor.z = missionState.victorZ;
            npcActor.yaw = missionState.victorYaw;
            if (!missionState.victorFinished && missionState.victorDistractTimer <= 0) {
              const stride = Math.sin(elapsedSeconds * 8.2) * 0.36;
              npcActor.visual.leftLeg.rotation.x = stride;
              npcActor.visual.rightLeg.rotation.x = -stride;
            } else {
              npcActor.visual.leftLeg.rotation.x *= 0.8;
              npcActor.visual.rightLeg.rotation.x *= 0.8;
            }
          } else if (npcActor.def.patrolSpan && npcActor.distractTimer <= 0 && !nearPlayerTalkPause) {
            const spd = npcActor.def.patrolSpeed ?? (npcActor.def.behavior === 'rival_snitch' ? 2.2 : 1.35);
            const offset =
              Math.sin(elapsedSeconds * (spd / Math.max(1, npcActor.def.patrolSpan)) * 1.8) *
              npcActor.def.patrolSpan;
            const prevX = npcActor.x;
            const prevZ = npcActor.z;
            const targetX = npcActor.def.patrolAxis === 'x' ? npcActor.def.x + offset : npcActor.def.x;
            const targetZ = npcActor.def.patrolAxis === 'z' ? npcActor.def.z + offset : npcActor.def.z;
            const slidNpc = resolvePlayerCollision(
              targetX,
              targetZ,
              0.36,
              activeLevel.colliders,
              undefined,
              activeLevel.worldBounds ?? WORLD_BOUNDS,
            );
            npcActor.x = slidNpc.x;
            npcActor.z = slidNpc.z;
            const dxMove = npcActor.x - prevX;
            const dzMove = npcActor.z - prevZ;
            if (Math.hypot(dxMove, dzMove) > 0.002) {
              npcActor.yaw = Math.atan2(dxMove, dzMove);
              const stride = Math.sin(elapsedSeconds * (npcActor.def.behavior === 'rival_snitch' ? 7.5 : 5.5)) * 0.32;
              npcActor.visual.leftLeg.rotation.x = stride;
              npcActor.visual.rightLeg.rotation.x = -stride;
            } else {
              npcActor.visual.leftLeg.rotation.x *= 0.8;
              npcActor.visual.rightLeg.rotation.x *= 0.8;
            }
          } else {
            npcActor.visual.leftLeg.rotation.x *= 0.8;
            npcActor.visual.rightLeg.rotation.x *= 0.8;
            if (npcActor.def.behavior !== 'rival_snitch' && distP < 5.5) {
              npcActor.yaw = Math.atan2(playerX - npcActor.x, playerZ - npcActor.z);
            }
          }

          // Helpful allies wave/react excitedly when Prof. Maduka sprints close by
          if (npcActor.def.behavior !== 'rival_snitch' && lockdownTriggered && madukaBrain.aiState === 'CHASE' && distMadukaToNpc < 6.0) {
            npcActor.visual.rightArm.rotation.x = -2.1 + Math.sin(elapsedSeconds * 11) * 0.35;
          } else {
            npcActor.visual.rightArm.rotation.x *= 0.85;
          }

          // Snitch behavior: warns verbally during break, snitches to Maduka once lockdown/chase begins
          if (npcActor.def.behavior === 'rival_snitch' && npcActor.distractTimer <= 0) {
            if (
              !hiddenInLockerId &&
              distP <= 7.5 &&
              npcActor.snitchCooldown <= 0 &&
              hasLineOfSight(npcActor.x, npcActor.z, playerX, playerZ, crouching, activeLevel.colliders)
            ) {
              if (lockdownTriggered) {
                npcActor.snitchCooldown = 5.5;
                alertsTriggered += 1;
                audio.playAlertStinger();
                npcLineSpeaker = npcActor.def.name;
                npcLineText = npcActor.def.dialogueLines[0];
                npcLineTimer = 3.8;
                const activeLecturer = getLecturerDef(lecturerIdRef.current);
                madukaBrain = {
                  ...madukaBrain,
                  aiState: 'INVESTIGATE',
                  targetX: playerX,
                  targetZ: playerZ,
                  suspicion: Math.max(madukaBrain.suspicion, 80),
                  stateTimer: 5.5,
                  activeLine: activeLecturer.lines.snitchAlert,
                  lineTimer: 3.5,
                };
              } else if (distP <= 4.2) {
                npcActor.snitchCooldown = 9.0;
                npcLineSpeaker = `${npcActor.def.name} · ${npcActor.def.role}`;
                npcLineText = 'Enjoy your 2:00 break while it lasts—the second the bell rings I am calling Maduka!';
                npcLineTimer = 3.5;
              }
            }
          }

          npcActor.visual.group.position.set(npcActor.x, 0, npcActor.z);
          npcActor.visual.group.rotation.y = npcActor.yaw;
        }

        // Step Sweeping Security / Clocktower Hazard Beams + L11 Boss Phase Escalation & 0.5s Telegraphs
        const isBossMode = missionState.mission?.type === 'boss_phases';
        const diffBeamScale =
          difficultyRef.current === 'relaxed'
            ? 0.84
            : difficultyRef.current === 'honors'
              ? 1.18
              : 1.0;
        const phaseBeamScale = isBossMode
          ? missionState.bossPhase === 3
            ? 1.48 * diffBeamScale
            : missionState.bossPhase === 2
              ? 1.28 * diffBeamScale
              : diffBeamScale
          : 1.0;

        for (const hb of hazardBeamActors) {
          if (hb.def.id === 'pr_beam_5') {
            hb.beamMesh.visible = isBossMode && missionState.bossPhase === 3;
            if (!hb.beamMesh.visible) continue;
          }
          const sweep =
            Math.sin(elapsedSeconds * hb.def.sweepSpeed * phaseBeamScale) *
            hb.def.sweepAmplitude;
          if (hb.def.orientation === 'x') {
            hb.currentX = hb.def.baseX;
            hb.currentZ = hb.def.baseZ + sweep;
          } else {
            hb.currentX = hb.def.baseX + sweep;
            hb.currentZ = hb.def.baseZ;
          }
          hb.beamMesh.position.set(hb.currentX, hb.def.beamHeight, hb.currentZ);

          if (isBossMode && !hiddenInLockerId) {
            const distBeamAxis =
              hb.def.orientation === 'x'
                ? Math.abs(playerZ - hb.currentZ)
                : Math.abs(playerX - hb.currentX);
            const approachingBeam = distBeamAxis <= 1.1 && distBeamAxis > 0.34;
            hb.beamMesh.scale.setScalar(approachingBeam ? 1.38 : 1.0);
            if (approachingBeam && bossTelegraphCooldown <= 0) {
              bossTelegraphCooldown = 1.35;
              bossTelegraphVisualTimer = 0.5;
              audio.playTelegraphCue();
            }
          }

          if (!hiddenInLockerId && beamHitCooldown <= 0) {
            const halfLen = hb.def.length / 2;
            const withinBeam =
              hb.def.orientation === 'x'
                ? Math.abs(playerX - hb.currentX) <= halfLen && Math.abs(playerZ - hb.currentZ) <= 0.34
                : Math.abs(playerZ - hb.currentZ) <= halfLen && Math.abs(playerX - hb.currentX) <= 0.34;

            if (withinBeam) {
              const clearedLow = hb.def.beamHeight <= 0.55 && physicsState.footY >= 0.34;
              const clearedHigh = hb.def.beamHeight >= 0.85 && (crouching || isRolling);
              if (!clearedLow && !clearedHigh) {
                beamHitCooldown = 1.8;
                stamina = Math.max(0, stamina - 20);
                alertsTriggered += 1;
                notifyBeamHit(missionState);
                audio.playAlertStinger();
                if (lockdownTriggered) {
                  const activeLecturer = getLecturerDef(lecturerIdRef.current);
                  madukaBrain = {
                    ...madukaBrain,
                    aiState: isBossMode && missionState.bossPhase >= 2 ? 'CHASE' : 'INVESTIGATE',
                    targetX: playerX,
                    targetZ: playerZ,
                    suspicion: Math.max(madukaBrain.suspicion, 72),
                    stateTimer: 5.0,
                    activeLine: activeLecturer.lines.tripwireHit,
                    lineTimer: 3.4,
                  };
                }
              }
            }
          }
        }

        // Step Confessional auto-fade timer & Mission runtime rules (L1-L10) BEFORE lecturer AI so helper-bot noise feeds straight into perception
        if (confessionalTimer > 0) {
          confessionalTimer = Math.max(0, confessionalTimer - dt);
          if (confessionalTimer === 0) activeConfessional = null;
        }
        let missionBotNoiseRadius = 0;
        let missionRaceTimedOut = false;
        if (phaseRef.current === 'playing') {
          const mStep = stepMissionRuntime(missionState, {
            dt,
            playerX,
            playerZ,
            playerHidden: Boolean(hiddenInLockerId),
            playerSprinting: wantSprint,
            grounded,
            surface: currentSurface,
            nearestAllyDistance,
            lecturerState: madukaBrain.aiState,
            lockdownTriggered,
            alertsTriggered,
            level: activeLevel,
            difficulty: difficultyRef.current,
          });
          solitaryWarningActive = mStep.solitaryWarning;
          missionBotNoiseRadius = mStep.helperBotNoiseRadius ?? 0;

          if (repairBotVisual) {
            repairBotVisual.group.position.set(missionState.botX, 0, missionState.botZ);
            repairBotVisual.group.rotation.y = missionState.botYaw;
            repairBotVisual.antenna.rotation.y += dt * (missionState.botReprogrammed ? 3.2 : 8.5);
          }

          if (helperBotVisual) {
            helperBotVisual.group.position.set(missionState.helperBotX, 0, missionState.helperBotZ);
            helperBotVisual.group.rotation.y = missionState.helperBotYaw;
            helperBotVisual.antenna.rotation.y += dt * (missionState.helperBotPaused ? 0.6 : 6.0);
            helperBotVisual.lamp.intensity = missionState.helperBotPaused
              ? 1.4
              : 5.8 + Math.sin(missionState.helperBotPulseTimer * 6.5) * 0.6;
          }

          if (mStep.triggerObjectionFlash && objectionSpotlightMesh && objectionPointLight) {
            objectionSpotlightMesh.position.set(playerX, 2.3, playerZ);
            objectionSpotlightMesh.visible = true;
            objectionPointLight.position.set(playerX, 3.2, playerZ);
            objectionPointLight.intensity = 9.0;
          } else if (objectionSpotlightMesh && objectionPointLight) {
            const flashActive = missionState.objectionFlashTimer > 0;
            objectionSpotlightMesh.visible = flashActive;
            objectionPointLight.intensity = flashActive ? missionState.objectionFlashTimer * 5.5 : 0;
          }

          if (mStep.botDecoyAt) {
            if (isBossMode) {
              applyBossSlowTool(missionState, 3.0);
            }
            madukaBrain = {
              ...madukaBrain,
              aiState: isBossMode && missionState.bossPhase >= 2 ? 'CHASE' : 'INVESTIGATE',
              targetX: mStep.botDecoyAt.x,
              targetZ: mStep.botDecoyAt.z,
              lastKnownPlayerX: mStep.botDecoyAt.x,
              lastKnownPlayerZ: mStep.botDecoyAt.z,
              suspicion: Math.max(madukaBrain.suspicion, 52),
              stateTimer: 5.0,
              activeLine: isBossMode
                ? 'WHO TAMPERED WITH MY SANCTUM COMMS?!'
                : 'WHO REPROGRAMMED MY REPAIR-BOT?!',
              lineTimer: 3.4,
            };
          }

          if (mStep.bossBatteryDelta) {
            battery = Math.min(100, battery + mStep.bossBatteryDelta);
          }

          if (mStep.triggerBossTelegraph && bossTelegraphCooldown <= 0) {
            bossTelegraphCooldown = 1.1;
            bossTelegraphVisualTimer = 0.5;
            audio.playTelegraphCue();
          }

          if (mStep.forceLockerEject && hiddenInLockerId) {
            hiddenInLockerId = null;
            playerX = preHideX;
            playerZ = preHideZ;
            physicsState = createInitialPhysicsState(preHideX, preHideZ);
            bossCameraShakeTimer = 0.35;
            audio.playBossLungeSting();
            npcLineSpeaker = 'LOCKER RIPPED OPEN!';
            npcLineText = 'Principal Blackwood dragged the locker door open—RUN!';
            npcLineTimer = 4.2;
          }

          if (mStep.toastText) {
            npcLineSpeaker = mStep.toastSpeaker ?? `${activeLevel.shortCode} MISSION`;
            npcLineText = mStep.toastText;
            npcLineTimer = 4.6;
          }
          if (mStep.triggerBell) {
            audio.playLockdownBell();
          }
          if (mStep.forceAlertSpike) {
            alertsTriggered += 1;
            audio.playAlertStinger();
            madukaBrain = {
              ...madukaBrain,
              aiState: isBossMode && missionState.bossPhase >= 2 ? 'CHASE' : 'INVESTIGATE',
              targetX: playerX,
              targetZ: playerZ,
              suspicion: Math.min(100, madukaBrain.suspicion + mStep.forceAlertSpike),
              stateTimer: 5.5,
            };
          }
          if (mStep.lecturerLine) {
            madukaBrain = {
              ...madukaBrain,
              activeLine: mStep.lecturerLine,
              lineTimer: 4.0,
            };
          }
          if (mStep.triggerRaceFail) {
            missionRaceTimedOut = true;
            document.exitPointerLock?.();
            onPhaseChangeRef.current('gameover', buildHudSnapshot(null, null, 'race_timeout'));
          }
        }

        // L11 Boss Emergency Lighting, Phase 2 Alarm Pulse & Phase 3 Countdown Audio
        if (isBossMode && !missionRaceTimedOut) {
          if (missionState.bossPhase >= 2) {
            const flicker = cfg.reduceFlashing
              ? 0.35
              : 0.5 + 0.5 * Math.sin(elapsedSeconds * (missionState.bossPhase === 3 ? 11.5 : 6.2));
            hallLampA.color.setHex(0xef4444);
            hallLampB.color.setHex(0xef4444);
            hallLampA.intensity = 2.0 + flicker * 2.8;
            hallLampB.intensity = 1.8 + (1 - flicker) * 2.6;
            hemiLight.intensity = 0.7 + flicker * 0.25;
            if (missionState.bossPhase === 2) {
              bossAlarmPulseTimer -= dt;
              if (bossAlarmPulseTimer <= 0) {
                bossAlarmPulseTimer = 2.6;
                audio.playBossAlarmPulse();
              }
            } else if (missionState.bossPhase === 3 && missionState.phase3SecondsRemaining !== null) {
              const urgent = missionState.phase3SecondsRemaining <= 12;
              bossCountdownTickAccum -= dt;
              if (bossCountdownTickAccum <= 0) {
                bossCountdownTickAccum = urgent ? 0.5 : 1.0;
                audio.playCountdownTick(urgent);
              }
            }
          } else {
            hallLampA.color.setHex(activeLevel.theme.lampColor);
            hallLampB.color.setHex(activeLevel.theme.lampColor);
          }
        }

        // Step Active Lecturer AI + 2-Minute Break Timer (Level 1 Faculty of IT)
        const activeLecturer = getLecturerDef(lecturerIdRef.current);
        const activeLecturerVisual = showActiveLecturerVisual(activeLecturer.id);

        if (!missionRaceTimedOut && breakSecondsRemaining !== null && breakSecondsRemaining > 0) {
          breakSecondsRemaining = Math.max(0, breakSecondsRemaining - dt);
          madukaBrain.yaw = activeLevel.madukaSpawn.yaw + Math.sin(elapsedSeconds * 0.9) * 0.28;
          if (madukaBrain.lineTimer > 0) {
            madukaBrain.lineTimer = Math.max(0, madukaBrain.lineTimer - dt);
            if (madukaBrain.lineTimer === 0) madukaBrain.activeLine = null;
          }
          activeLecturerVisual.leftLeg.rotation.x *= 0.85;
          activeLecturerVisual.rightLeg.rotation.x *= 0.85;

          if (breakSecondsRemaining === 0 && !lockdownTriggered) {
            lockdownTriggered = true;
            hemiLight.intensity = 0.85;
            hallLampA.intensity = 3.0;
            hallLampB.intensity = 2.6;
            audio.playLockdownBell();
            audio.playAlertStinger();
            madukaBrain = {
              ...madukaBrain,
              aiState: 'INVESTIGATE',
              targetX: playerX,
              targetZ: playerZ,
              suspicion: 82,
              stateTimer: 6.5,
              activeLine: "TIME'S UP! Two-minute break is over — EVERY STUDENT RUN!",
              lineTimer: 4.8,
            };
          }
        } else if (madukaBrain.lineTimer > 0 && activeLevel.id === 0) {
          madukaBrain.lineTimer = Math.max(0, madukaBrain.lineTimer - dt);
          if (madukaBrain.lineTimer === 0) madukaBrain.activeLine = null;
        }

        if (!missionRaceTimedOut && lockdownTriggered && activeLevel.id !== 0) {
          const prevX = madukaBrain.x;
          const prevZ = madukaBrain.z;
          const aiRes = stepMadukaAi(
            madukaBrain,
            {
              playerX,
              playerZ,
              playerCrouching: crouching,
              playerHidden: Boolean(hiddenInLockerId),
              flashlightOn,
              hallLit: powerRestored || Boolean(activeLevel.ambientLit),
              noiseRadius: Math.max(noiseRadius, missionBotNoiseRadius),
              nearNpc: nearestAnyNpcDist <= 5.5,
            },
            difficultyRef.current,
            dt,
            activeLevel.colliders,
            activeLevel.patrolRoute,
            activeLevel.madukaSpeedMultiplier * activeLecturer.speedMultiplier,
            activeLecturer.lines,
            activeLevel.worldBounds ?? WORLD_BOUNDS,
            activeLecturer.aiOverride,
            isBossMode
              ? {
                  permanentChase: missionState.bossPhase >= 2,
                  chaseSpeedScale: missionState.bossPhase >= 2 ? 1.15 : 1.0,
                  slowFactor: missionState.bossSlowTimer > 0 ? 0.54 : 1.0,
                  telegraphRange: 3.6,
                  chaseLinePool: PRINCIPAL_PHASE_LINES[missionState.bossPhase],
                }
              : undefined,
          );
          madukaBrain = aiRes.next;

          if (aiRes.stateChanged && madukaBrain.aiState === 'CHASE') {
            alertsTriggered += 1;
            audio.playAlertStinger();
          }

          if (isBossMode && aiRes.lungeTelegraph && bossTelegraphCooldown <= 0) {
            bossTelegraphCooldown = 1.25;
            bossTelegraphVisualTimer = 0.5;
            bossCameraShakeTimer = 0.35;
            audio.playTelegraphCue();
          }

          // Proximity warning stealth-horror heartbeat & tension cue (louder & faster as lecturer closes in)
          if (!aiRes.caughtPlayer) {
            const lecturerDist = Math.hypot(madukaBrain.x - playerX, madukaBrain.z - playerZ);
            const proximityCue = computeProximityCueParams(
              lecturerDist,
              madukaBrain.aiState,
              lockdownTriggered,
            );
            if (proximityCue.active) {
              proximityCueTimer -= dt;
              if (proximityCueTimer <= 0) {
                audio.playProximityWarning(proximityCue);
                proximityCueTimer = proximityCue.intervalSec;
              }
            } else {
              proximityCueTimer = 0.15;
            }
          }

          const mdDist = Math.hypot(madukaBrain.x - prevX, madukaBrain.z - prevZ);
          if (mdDist > 0.001) {
            madukaWalkPhase += mdDist * 3.6;
            activeLecturerVisual.leftLeg.rotation.x = Math.sin(madukaWalkPhase) * 0.45;
            activeLecturerVisual.rightLeg.rotation.x = -Math.sin(madukaWalkPhase) * 0.45;
            activeLecturerVisual.pointerArm.rotation.x = Math.sin(madukaWalkPhase * 0.5) * 0.16;
          } else {
            activeLecturerVisual.leftLeg.rotation.x *= 0.85;
            activeLecturerVisual.rightLeg.rotation.x *= 0.85;
          }

          if (aiRes.caughtPlayer) {
            if (isBossMode && missionState.bossInvulnTimer > 0) {
              madukaBrain.catchCooldown = 0.8;
            } else {
              const secondChance = handleBossSecondChanceCatch(
                missionState,
                playerX,
                playerZ,
                madukaBrain.x,
                madukaBrain.z,
                activeLevel.colliders,
                activeLevel.worldBounds ?? WORLD_BOUNDS,
              );
              if (secondChance.saved) {
                playerX = secondChance.knockX;
                playerZ = secondChance.knockZ;
                physicsState = createInitialPhysicsState(playerX, playerZ);
                madukaBrain = {
                  ...madukaBrain,
                  catchCooldown: 2.0,
                  activeLine: 'THAT KNOCKBACK WILL NOT SAVE YOU FOR LONG!',
                  lineTimer: 3.2,
                };
                bossCameraShakeTimer = 0.45;
                bossTelegraphVisualTimer = 0.7;
                audio.playBossLungeSting();
                npcLineSpeaker = 'SECOND CHANCE! (2s SHIELD)';
                npcLineText = 'You survived Blackwood’s lunge—sprint for the South Gate NOW!';
                npcLineTimer = 4.0;
              } else {
                madukaBrain = {
                  ...madukaBrain,
                  activeLine: activeLecturer.lines.caught,
                  lineTimer: 6.0,
                };
                audio.playLockdownBell();
                document.exitPointerLock?.();
                onPhaseChangeRef.current('gameover', buildHudSnapshot(null, null, 'caught'));
              }
            }
          }
        }

        activeLecturerVisual.group.position.set(madukaBrain.x, 0, madukaBrain.z);
        activeLecturerVisual.group.rotation.y = madukaBrain.yaw;

        // Throttled HUD snapshot sync (<= 10Hz)
        hudEmitTimer += dt;
        if (hudEmitTimer >= 0.1) {
          hudEmitTimer = 0;
          const near = findNearestInteractable();
          onHudUpdateRef.current(buildHudSnapshot(near?.prompt ?? null, near?.id ?? null));
        }
      }

      renderer.render(scene, camera);
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearHeldInputs);
      document.removeEventListener('visibilitychange', clearHeldInputs);
      renderer.domElement.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('touchstart', onTouchStart);
      renderer.domElement.removeEventListener('touchmove', onTouchMove);
      renderer.domElement.removeEventListener('touchend', onTouchEnd);
      renderer.domElement.removeEventListener('touchcancel', onTouchEnd);
      audio.dispose();
      while (levelGroup.children.length > 0) {
        const child = levelGroup.children[0];
        levelGroup.remove(child);
        disposeLevelChild(child);
      }
      floorTex.dispose();
      activeChalkTex?.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      data-testid="game-webgl-canvas"
      className="fixed inset-0 w-full h-full bg-[#0a0d12] touch-none"
    />
  );
}
