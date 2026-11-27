import { getLevelDef } from '../game/levels';
import { getLecturerDef } from '../game/lecturers';
import { GameHudSnapshot, GamePhase } from '../game/types';

interface GameModalsProps {
  phase: GamePhase;
  hud: GameHudSnapshot;
  showConfessionals?: boolean;
  onResume: () => void;
  onRestart: () => void;
  onRetryCheckpoint?: (checkpointPhase: 1 | 2 | 3) => void;
  onNextLevel: () => void;
  onMainMenu: () => void;
}

export function GameModals({
  phase,
  hud,
  showConfessionals = true,
  onResume,
  onRestart,
  onRetryCheckpoint,
  onNextLevel,
  onMainMenu,
}: GameModalsProps) {
  if (phase !== 'paused' && phase !== 'victory' && phase !== 'gameover') {
    return null;
  }

  const isVictory = phase === 'victory';
  const isCaught = phase === 'gameover';
  const isRaceTimeout = isCaught && hud.endingKind === 'race_timeout';
  const levelDef = getLevelDef(hud.levelId);
  const lecturerDef = getLecturerDef(hud.lecturerId);
  const hasNextLevel = hud.levelId < hud.totalLevels;
  const nextLevelDef = hasNextLevel ? getLevelDef(hud.levelId + 1) : null;
  const nextLecturerDef = nextLevelDef ? getLecturerDef(nextLevelDef.lecturerId) : null;

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center p-4 bg-[#07090d]/85">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md bg-[#11151b] border border-white/15 rounded-lg p-6 sm:p-8 space-y-6"
      >
        <div className="space-y-2">
          <div className="text-xs font-mono text-[#d99b43]">
            {isVictory
              ? hud.endingKind === 'expose_merit'
                ? 'BROADCAST ENDING · PROJECT MERIT EXPOSED'
                : hud.endingKind === 'graduate_quiet'
                  ? 'QUIET GRADUATION ENDING · GRAD-500'
                  : hud.levelId === 0
                    ? 'ORIENTATION COMPLETE · SAFE TUTORIAL'
                    : `${levelDef.shortCode} OF ${hud.totalLevels} COMPLETE · ${levelDef.gimmickTag}`
              : isRaceTimeout
                ? `${levelDef.shortCode} · ${lecturerDef.courseCode} ${
                    hud.bossPhase === 3 ? 'FINAL EXAM TIMEOUT' : 'ELIMINATION BELL'
                  }`
                : isCaught
                  ? `${levelDef.shortCode} · ${lecturerDef.courseCode} DETENTION`
                  : `${levelDef.shortCode} · GAME PAUSED`}
          </div>
          <h2 className="font-serif text-3xl font-semibold text-[#efece6]">
            {isVictory
              ? hud.endingTitle ?? levelDef.victoryTitle
              : isRaceTimeout
                ? hud.bossPhase === 3
                  ? 'Sanctum Lockdown Sealed'
                  : 'Eliminated at the Bell'
                : isCaught
                  ? `Caught by ${lecturerDef.shortName}`
                  : 'Class Suspended'}
          </h2>
          <p className="text-sm text-[#b8c0c8] leading-relaxed">
            {isVictory
              ? hud.endingSummary ?? levelDef.victorySummary
              : isRaceTimeout
                ? hud.bossPhase === 3
                  ? 'The 45-second Final Exam clock expired before you crossed the South Exit! Retry from Phase 3 Checkpoint and use [Q] Plane or Pulse to clear Blackwood.'
                  : 'The Elimination Bell sounded before you crossed the South Exit! Throw a Paper Airplane to stall Victor and vault the desk bridge.'
                : isCaught
                  ? `“${lecturerDef.lines.caught}”`
                  : `Tip: ${levelDef.crazyTwist} (Hunter: ${lecturerDef.name})`}
          </p>
          {isVictory && showConfessionals && hud.confessional?.timing === 'end' && (
            <div className="mt-2 p-2.5 rounded bg-[#0a0d12] border border-[#d99b43]/40 text-xs text-[#efece6] italic">
              <span className="not-italic font-mono text-[10px] text-[#d99b43] block mb-0.5">
                REC · {hud.confessional.speaker}
              </span>
              “{hud.confessional.text}”
            </div>
          )}
          {isVictory && nextLevelDef && nextLecturerDef && (
            <div className="text-xs font-mono text-[#34d399] pt-1">
              Unlocked {nextLevelDef.shortCode}: {nextLevelDef.title} ({nextLecturerDef.shortName})
            </div>
          )}
        </div>

        {/* Run Metrics (tabular-nums) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="bg-[#0a0d12] border border-white/10 rounded p-3">
            <div className="text-[11px] font-mono text-[#89929c]">TIME</div>
            <div className="font-mono text-lg font-medium text-[#efece6] tabular-nums mt-0.5">
              {hud.elapsedSeconds}s
            </div>
          </div>
          <div className="bg-[#0a0d12] border border-white/10 rounded p-3">
            <div className="text-[11px] font-mono text-[#89929c]">ALERTS</div>
            <div className="font-mono text-lg font-medium text-[#d99b43] tabular-nums mt-0.5">
              {hud.alertsTriggered}
            </div>
          </div>
          <div className="bg-[#0a0d12] border border-white/10 rounded p-3">
            <div className="text-[11px] font-mono text-[#89929c]">ALLIES</div>
            <div className="font-mono text-lg font-medium text-[#efece6] tabular-nums mt-0.5">
              {hud.npcsTalkedCount}/{hud.npcsTotalCount}
            </div>
          </div>
          <div className="bg-[#0a0d12] border border-white/10 rounded p-3">
            <div className="text-[11px] font-mono text-[#89929c]">MERIT</div>
            <div
              data-testid="modal-merit-earned"
              className="font-mono text-lg font-medium text-[#fbbf24] tabular-nums mt-0.5"
            >
              +{hud.meritEarnedRun}
            </div>
          </div>
        </div>

        {phase === 'paused' && (
          <section
            aria-label="Controls Reference"
            className="bg-[#0a0d12] border border-white/10 rounded p-3 space-y-2"
          >
            <div className="text-[11px] font-mono text-[#d99b43]">CONTROLS &amp; ABILITIES</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-[#cfd4da]">
              <div>
                <span className="font-mono text-[#efece6]">Shift / Btn</span> — Sprint
              </div>
              <div>
                <span className="font-mono text-[#efece6]">Space</span> — Jump / Vault
              </div>
              <div>
                <span className="font-mono text-[#efece6]">R</span> — Dodge Roll
              </div>
              <div>
                <span className="font-mono text-[#efece6]">C</span> — Crouch Stealth
              </div>
              <div>
                <span className="font-mono text-[#efece6]">Q</span> — Paper Plane
              </div>
              <div>
                <span className="font-mono text-[#efece6]">E · F · V</span> — Use · Light · Cam
              </div>
            </div>
          </section>
        )}

        <div className="flex flex-wrap items-center gap-3">
          {phase === 'paused' ? (
            <button
              type="button"
              onClick={onResume}
              className="flex-1 px-4 py-2.5 text-sm font-semibold rounded-md bg-[#d99b43] text-[#0e1114] hover:bg-[#e5aa54] transition-colors cursor-pointer whitespace-nowrap"
            >
              Resume Class
            </button>
          ) : isVictory && nextLevelDef && nextLecturerDef ? (
            <button
              type="button"
              data-start="true"
              onClick={onNextLevel}
              className="flex-1 px-4 py-2.5 text-sm font-semibold rounded-md bg-[#d99b43] text-[#0e1114] hover:bg-[#e5aa54] transition-colors cursor-pointer whitespace-nowrap"
            >
              Next: {nextLevelDef.shortCode} · {nextLecturerDef.shortName}
            </button>
          ) : isCaught &&
            hud.bossCheckpointPhase &&
            hud.bossCheckpointPhase > 1 &&
            onRetryCheckpoint ? (
            <button
              type="button"
              data-start="true"
              data-testid="retry-boss-checkpoint-btn"
              onClick={() => onRetryCheckpoint(hud.bossCheckpointPhase!)}
              className="flex-1 px-4 py-2.5 text-sm font-semibold rounded-md bg-[#d99b43] text-[#0e1114] hover:bg-[#e5aa54] transition-colors cursor-pointer whitespace-nowrap"
            >
              Retry Phase {hud.bossCheckpointPhase} Checkpoint
            </button>
          ) : (
            <button
              type="button"
              data-start="true"
              onClick={onRestart}
              className="flex-1 px-4 py-2.5 text-sm font-semibold rounded-md bg-[#d99b43] text-[#0e1114] hover:bg-[#e5aa54] transition-colors cursor-pointer whitespace-nowrap"
            >
              {isVictory ? 'Replay Finale' : 'Try Again'}
            </button>
          )}

          {(phase === 'paused' ||
            (isVictory && hasNextLevel) ||
            (isCaught &&
              hud.bossCheckpointPhase !== undefined &&
              hud.bossCheckpointPhase > 1 &&
              Boolean(onRetryCheckpoint))) && (
            <button
              type="button"
              onClick={onRestart}
              className="px-4 py-2.5 text-sm font-medium rounded-md border border-white/15 text-[#efece6] hover:border-white/35 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isCaught ? 'Restart Boss' : 'Restart'}
            </button>
          )}

          <button
            type="button"
            onClick={onMainMenu}
            className="px-4 py-2.5 text-sm font-medium rounded-md border border-white/15 text-[#cfd4da] hover:border-white/35 hover:text-[#efece6] transition-colors cursor-pointer whitespace-nowrap"
          >
            Title Menu
          </button>
        </div>
      </div>
    </div>
  );
}

