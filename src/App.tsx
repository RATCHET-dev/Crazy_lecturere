import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DifficultyLevel,
  GameHudSnapshot,
  GamePhase,
  LecturerId,
  ProtagonistProfile,
  SaveGamePayload,
} from './game/types';
import {
  createDefaultSave,
  getHighestUnlockedLevel,
  isLevelUnlocked,
  isValidLecturerId,
  loadGameProgress,
  saveGameProgress,
} from './game/saveSystem';
import { CAMPAIGN_LEVELS, getLevelDef } from './game/levels';
import { getLecturerDef } from './game/lecturers';
import {
  ControlSettings,
  loadControlSettings,
  saveControlSettings,
} from './game/controls';
import { GameEngineCanvas, GameEngineHandle } from './game/GameEngineCanvas';
import { createInitialTutorialState, getTutorialSummary } from './game/tutorial';
import { TitleScreen } from './components/TitleScreen';
import { GameHud } from './components/GameHud';
import { GameModals } from './components/GameModals';
import {
  createMissionRuntime,
  getConfessionalForLevel,
  getMissionHudSummary,
} from './game/missions';

function buildInitialHudForLevel(
  levelId: number,
  rank: ProtagonistProfile['rank'] = 'C',
  lecturerId?: LecturerId,
  difficulty: DifficultyLevel = 'standard',
  baseMeritPoints = 0,
  studentName = 'Student',
  trustFlags: SaveGamePayload['trustFlags'] = {},
): GameHudSnapshot {
  const lvl = getLevelDef(levelId);
  const lecturer = getLecturerDef(lecturerId ?? lvl.lecturerId);
  const tutorialSummary =
    lvl.id === 0 ? getTutorialSummary(createInitialTutorialState()) : undefined;
  const missionState = createMissionRuntime(lvl, difficulty, trustFlags);
  const missionSummary = getMissionHudSummary(missionState, lvl, false, false, false);
  const startConfessional = getConfessionalForLevel(
    lvl,
    'start',
    studentName,
    baseMeritPoints,
    false,
    trustFlags,
  );

  return {
    levelId: lvl.id,
    totalLevels: CAMPAIGN_LEVELS.length,
    levelTitle: lvl.title,
    crazyTwist: lvl.crazyTwist,
    chapterTitle: `${lvl.shortCode} · ${lvl.title}`,
    objectiveText:
      lvl.id === 0
        ? 'Orientation: Follow the checklist, grab the East 30A Fuse & restore West Breaker!'
        : lvl.breakSeconds
          ? `Break 2:00: Ask IT students for clues & find the hidden ${lecturer.courseCode} Assignment!`
          : lvl.startsInLockdown
            ? `Find the 30A Ceramic Fuse · ${lvl.crazyTwist}`
            : `Collect your ${lecturer.courseCode} Assignment from ${lecturer.shortName}'s Office (North-East)`,
    missionLine: missionSummary.hudLine,
    missionProgress: missionSummary.progressBadge,
    bonusTitle: lvl.mission?.bonusTitle,
    bonusStatus: missionState.bonusStatus,
    meritPoints: baseMeritPoints,
    meritEarnedRun: 0,
    raceTimerSeconds: missionSummary.raceSeconds,
    victorEliminated: false,
    solitaryWarning: false,
    paperPlaneHint: lvl.mission?.paperPlaneIntroHint ?? null,
    confessional: startConfessional,
    stamina: 100,
    battery: 100,
    flashlightOn: true,
    crouching: false,
    sprinting: false,
    hiddenInLockerId: null,
    nearPrompt: null,
    nearInteractableId: null,
    inventory: [],
    powerRestored: false,
    lockdownTriggered: lvl.startsInLockdown,
    breakSecondsRemaining: lvl.breakSeconds ?? null,
    lecturerId: lecturer.id,
    lecturerName: lecturer.name,
    madukaState: 'PATROL',
    madukaDistance: 14,
    suspicionLevel: 0,
    dialogueSpeaker: null,
    dialogueText: null,
    elapsedSeconds: 0,
    alertsTriggered: 0,
    evidenceCollected: 0,
    npcsTalkedCount: 0,
    npcsTotalCount: lvl.npcs.length,
    rank,
    cameraMode: '3p',
    expression: 'neutral',
    activeEmote: null,
    planeReady: true,
    rolling: false,
    grounded: true,
    surface: 'carpet',
    endingKind: null,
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
}

export default function App() {
  const [savedRun, setSavedRun] = useState<SaveGamePayload | null>(() => loadGameProgress());
  const [profile, setProfile] = useState<ProtagonistProfile>(
    () => savedRun?.profile ?? createDefaultSave().profile,
  );
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(
    () => savedRun?.difficulty ?? 'standard',
  );
  const [selectedLevelId, setSelectedLevelId] = useState<number>(() => {
    const completed = savedRun?.completedLevels ?? [];
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const rawParam = params.get('level');
      if (rawParam !== null && rawParam !== '') {
        const lvlParam = Number(rawParam);
        if (
          Number.isFinite(lvlParam) &&
          lvlParam >= 0 &&
          lvlParam <= CAMPAIGN_LEVELS.length &&
          isLevelUnlocked(lvlParam, completed)
        ) {
          return lvlParam;
        }
      }
    }
    if (!savedRun?.tutorialCompleted && completed.length === 0) {
      return 0;
    }
    return getHighestUnlockedLevel(completed, CAMPAIGN_LEVELS.length);
  });
  const [selectedLecturerId, setSelectedLecturerId] = useState<LecturerId>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const lecParam = params.get('lecturer');
      if (isValidLecturerId(lecParam)) return lecParam;
    }
    const completed = savedRun?.completedLevels ?? [];
    const initialLvl =
      !savedRun?.tutorialCompleted && completed.length === 0
        ? 0
        : getHighestUnlockedLevel(completed, CAMPAIGN_LEVELS.length);
    return getLevelDef(initialLvl).lecturerId;
  });
  const [phase, setPhase] = useState<GamePhase>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') return 'playing';
    }
    return 'title';
  });
  const [runNonce, setRunNonce] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') return 1;
    }
    return 0;
  });
  const [hud, setHud] = useState<GameHudSnapshot>(() =>
    buildInitialHudForLevel(
      selectedLevelId,
      profile.rank,
      selectedLecturerId,
      difficulty,
      savedRun?.meritPoints ?? 0,
      profile.name,
      savedRun?.trustFlags ?? {},
    ),
  );
  const [controlSettings, setControlSettings] = useState<ControlSettings>(() =>
    loadControlSettings(),
  );
  const [muted, setMuted] = useState(false);

  const handleControlSettingsChange = useCallback((next: ControlSettings) => {
    setControlSettings(next);
    saveControlSettings(next);
  }, []);

  const engineHandleRef = useRef<GameEngineHandle | null>(null);

  // Sync document.body.dataset.state per Game Shell contract
  useEffect(() => {
    const domState = phase === 'victory' ? 'gameover' : phase;
    document.body.dataset.state = domState;
  }, [phase]);

  const persistProgress = useCallback(
    (
      nextProfile: ProtagonistProfile,
      nextDiff: DifficultyLevel,
      nextLecturer: LecturerId,
      victorySnapshot?: GameHudSnapshot,
    ) => {
      const prev = loadGameProgress() ?? createDefaultSave();
      const updatedBestCh1 =
        victorySnapshot &&
        victorySnapshot.levelId === 1 &&
        (prev.bestChapter1TimeSec === null ||
          victorySnapshot.elapsedSeconds < prev.bestChapter1TimeSec)
          ? victorySnapshot.elapsedSeconds
          : prev.bestChapter1TimeSec;

      const completedSet = new Set(prev.completedLevels ?? []);
      const bestTimes = { ...(prev.bestTimesByLevel ?? {}) };
      const bestMerits = { ...(prev.bestMeritByLevel ?? {}) };
      let totalMerit = prev.meritPoints ?? 0;

      if (victorySnapshot) {
        if (victorySnapshot.levelId >= 1) {
          completedSet.add(victorySnapshot.levelId);
        }
        const existingBest = bestTimes[victorySnapshot.levelId];
        if (existingBest === undefined || victorySnapshot.elapsedSeconds < existingBest) {
          bestTimes[victorySnapshot.levelId] = victorySnapshot.elapsedSeconds;
        }
        const runMerit = Math.max(0, victorySnapshot.meritEarnedRun ?? 0);
        totalMerit += runMerit;
        const prevBestMerit = bestMerits[victorySnapshot.levelId] ?? 0;
        if (runMerit > prevBestMerit) {
          bestMerits[victorySnapshot.levelId] = runMerit;
        }
      }

      const nextSave: SaveGamePayload = {
        version: 2,
        savedAt: new Date().toISOString(),
        profile: nextProfile,
        difficulty: nextDiff,
        lecturerId: nextLecturer,
        chapterReached: victorySnapshot
          ? Math.max(
              prev.chapterReached,
              Math.min(CAMPAIGN_LEVELS.length, Math.max(1, victorySnapshot.levelId + 1)),
            )
          : prev.chapterReached,
        bestChapter1TimeSec: updatedBestCh1,
        evidenceCollected: Math.max(
          prev.evidenceCollected,
          victorySnapshot?.evidenceCollected ?? 0,
        ),
        completedLevels: Array.from(completedSet).sort((a, b) => a - b),
        bestTimesByLevel: bestTimes,
        tutorialCompleted: Boolean(
          prev.tutorialCompleted || victorySnapshot?.levelId === 0 || completedSet.size > 0,
        ),
        meritPoints: totalMerit,
        bestMeritByLevel: bestMerits,
        trustFlags: {
          ...(prev.trustFlags ?? {}),
          ...(victorySnapshot?.pendingTrustFlags ?? {}),
        },
      };
      saveGameProgress(nextSave);
      setSavedRun(nextSave);
    },
    [],
  );

  const handleSelectLevel = useCallback(
    (levelId: number) => {
      const completed = savedRun?.completedLevels ?? [];
      if (!isLevelUnlocked(levelId, completed)) return;
      const lvlDef = getLevelDef(levelId);
      setSelectedLevelId(lvlDef.id);
      setSelectedLecturerId(lvlDef.lecturerId);
    },
    [savedRun],
  );

  const handleStartGame = useCallback(() => {
    const completed = savedRun?.completedLevels ?? [];
    const safeLevelId = isLevelUnlocked(selectedLevelId, completed)
      ? selectedLevelId
      : getHighestUnlockedLevel(completed, CAMPAIGN_LEVELS.length);
    const activeLecturer = getLevelDef(safeLevelId).lecturerId;
    const effectiveLecturer = selectedLecturerId || activeLecturer;
    persistProgress(profile, difficulty, effectiveLecturer);
    setSelectedLevelId(safeLevelId);
    setRunNonce((n) => n + 1);
    setHud(
      buildInitialHudForLevel(
        safeLevelId,
        profile.rank,
        effectiveLecturer,
        difficulty,
        savedRun?.meritPoints ?? 0,
        profile.name,
        savedRun?.trustFlags ?? {},
      ),
    );
    setPhase('playing');
  }, [profile, difficulty, selectedLecturerId, selectedLevelId, savedRun, persistProgress]);

  const handleRestart = useCallback(() => {
    setRunNonce((n) => n + 1);
    setHud(
      buildInitialHudForLevel(
        selectedLevelId,
        profile.rank,
        selectedLecturerId,
        difficulty,
        savedRun?.meritPoints ?? 0,
        profile.name,
        savedRun?.trustFlags ?? {},
      ),
    );
    setPhase('playing');
  }, [selectedLevelId, profile.rank, profile.name, selectedLecturerId, difficulty, savedRun]);

  const handleNextLevel = useCallback(() => {
    const completed = savedRun?.completedLevels ?? [];
    const nextLvl =
      selectedLevelId === 0 ? 1 : Math.min(CAMPAIGN_LEVELS.length, selectedLevelId + 1);
    if (!isLevelUnlocked(nextLvl, completed)) return;
    const nextLecturer = getLevelDef(nextLvl).lecturerId;
    setSelectedLevelId(nextLvl);
    setSelectedLecturerId(nextLecturer);
    setRunNonce((n) => n + 1);
    setHud(
      buildInitialHudForLevel(
        nextLvl,
        profile.rank,
        nextLecturer,
        difficulty,
        savedRun?.meritPoints ?? 0,
        profile.name,
        savedRun?.trustFlags ?? {},
      ),
    );
    setPhase('playing');
  }, [selectedLevelId, savedRun, profile.rank, profile.name, difficulty]);

  const handlePhaseChange = useCallback(
    (nextPhase: GamePhase, snapshot: GameHudSnapshot) => {
      setHud(snapshot);
      setPhase(nextPhase);
      if (nextPhase === 'victory') {
        persistProgress(profile, difficulty, selectedLecturerId, snapshot);
      }
    },
    [profile, difficulty, selectedLecturerId, persistProgress],
  );

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      engineHandleRef.current?.setMuted(next);
      return next;
    });
  }, []);

  // Global Pause (Esc / P) & Mute (M) listeners
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.activeElement?.tagName === 'INPUT') return;
      if (e.code === 'KeyM' && !e.repeat) {
        handleToggleMute();
      } else if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
        setPhase((cur) => {
          if (cur === 'playing') {
            document.exitPointerLock?.();
            return 'paused';
          }
          if (cur === 'paused') return 'playing';
          return cur;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleToggleMute]);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#0a0d12] text-[#efece6]">
      <GameEngineCanvas
        gamePhase={phase}
        difficulty={difficulty}
        profile={profile}
        levelId={selectedLevelId}
        lecturerId={selectedLecturerId}
        runNonce={runNonce}
        baseMeritPoints={savedRun?.meritPoints ?? 0}
        trustFlags={savedRun?.trustFlags ?? {}}
        controlSettings={controlSettings}
        onHudUpdate={setHud}
        onPhaseChange={handlePhaseChange}
        engineHandleRef={engineHandleRef}
      />

      {phase === 'title' && (
        <TitleScreen
          profile={profile}
          difficulty={difficulty}
          selectedLevelId={selectedLevelId}
          selectedLecturerId={selectedLecturerId}
          savedRun={savedRun}
          controlSettings={controlSettings}
          onControlSettingsChange={handleControlSettingsChange}
          onProfileChange={setProfile}
          onDifficultyChange={setDifficulty}
          onLevelChange={handleSelectLevel}
          onLecturerChange={setSelectedLecturerId}
          onPreviewEmote={(em) => engineHandleRef.current?.triggerEmote(em)}
          onStartGame={handleStartGame}
        />
      )}

      {phase === 'playing' && (
        <GameHud
          hud={hud}
          profile={profile}
          muted={muted}
          controlSettings={controlSettings}
          onControlSettingsChange={handleControlSettingsChange}
          onToggleMute={handleToggleMute}
          onPause={() => {
            document.exitPointerLock?.();
            setPhase('paused');
          }}
          onToggleCamera={() => engineHandleRef.current?.toggleCameraMode()}
          onTriggerEmote={(em) => engineHandleRef.current?.triggerEmote(em)}
          onInteract={() => engineHandleRef.current?.triggerInteract()}
          onToggleCrouch={() => engineHandleRef.current?.toggleCrouch()}
          onToggleSprint={() => engineHandleRef.current?.toggleSprint()}
          onToggleFlashlight={() => engineHandleRef.current?.toggleFlashlight()}
          onDismissConfessional={() => engineHandleRef.current?.dismissConfessional()}
          onResolveMissionChoice={(optionId) =>
            engineHandleRef.current?.resolveMissionChoice(optionId)
          }
          onDismissMissionChoice={() => engineHandleRef.current?.dismissMissionChoice()}
          onMobileMove={(mx, my) => engineHandleRef.current?.setMobileMove(mx, my)}
          onMobileLook={(dx, dy) => engineHandleRef.current?.applyMobileLook(dx, dy)}
          onMobileSprint={(sprinting) => engineHandleRef.current?.setMobileSprint(sprinting)}
          onJump={() => engineHandleRef.current?.triggerJump()}
          onRoll={() => engineHandleRef.current?.triggerRoll()}
          onTriggerBossBatteryPulse={() => engineHandleRef.current?.triggerBossBatteryPulse()}
        />
      )}

      <GameModals
        phase={phase}
        hud={hud}
        showConfessionals={controlSettings.showConfessionals}
        onResume={() => setPhase('playing')}
        onRestart={handleRestart}
        onRetryCheckpoint={(checkpointPhase) => {
          engineHandleRef.current?.retryBossCheckpoint(checkpointPhase);
          setPhase('playing');
        }}
        onNextLevel={handleNextLevel}
        onMainMenu={() => {
          document.exitPointerLock?.();
          setPhase('title');
        }}
      />
    </main>
  );
}

