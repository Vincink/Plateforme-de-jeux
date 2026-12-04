"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import {
  CheckCircle2,
  Compass,
  Crosshair,
  Delete,
  Flame,
  Gamepad2,
  Lock,
  RotateCcw,
  Sparkles,
  Target,
  Trash2,
  Trophy,
  Wifi,
  WifiOff,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  getNextAvailableColorIndex,
  getUniquePlayerColor,
} from "@/lib/colorsplayer";
import { QUESTIONS, type QuizQuestion } from "@/lib/questions";
import {
  JUSTE_CHIFFRE_QUESTIONS,
  type JusteChiffreQuestion,
} from "@/lib/juste-chiffre-questions";
import type {
  GameSession,
  PlayerScore,
  SessionPlayer,
} from "@/types/game.types";

interface PlayerIdentity {
  playerId: string;
  playerToken: string;
  nickname: string;
  avatarId: string;
  avatar: string;
}

interface QuizQuestionPayload {
  id?: string | number;
  question?: string;
  prompt?: string;
  title?: string;
  text?: string;
  options?: string[] | Record<string, string>;
  choices?: string[] | Record<string, string>;
  answers?: string[] | Record<string, string>;
  correct?: string | number;
  correctIndex?: number;
  correct_index?: number;
  correctAnswer?: string | number;
  correct_answer?: string | number;
  answer?: string | number;
  unit?: string;
  points?: number;
}

interface QuizGameState {
  mode?: string;
  minValue?: number;
  maxValue?: number;
  questionStarted?: boolean;
  roundTriggered?: boolean;
  roundNumber?: number;
  questionIndex?: number | null;
  currentQuestionIndex?: number | null;
  questionStartedAt?: string | number | null;
  durationSeconds?: number | null;
  isPaused?: boolean;
  pausedRemainingSeconds?: number | null;
  seriesNumber?: number;
  seriesSeed?: string;
  questions?: QuizQuestionPayload[];
  currentQuestion?: QuizQuestionPayload | null;
  targetNumber?: number | null;
  estimates?: Record<string, unknown>;
  guesses?: Record<string, unknown>;
  answers?: Record<string, unknown>;
  stunnedUntil?: Record<string, number>;
  revealed?: boolean;
  [key: string]: unknown;
}

type ExtendedGameSession = GameSession & {
  game_state?: QuizGameState | null;
};

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

interface QuestionSnapshot {
  key: string;
  question: QuizQuestionPayload;
  options: string[];
  chosenLetter: string | null;
}

type DeviceOrientationWithPermission = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<"granted" | "denied">;
};

const CHOICE_STYLES = [
  {
    letter: "A",
    bgHex: "#ef4444",
    borderHex: "#fca5a5",
    textHex: "#ffffff",
  },
  {
    letter: "B",
    bgHex: "#2563eb",
    borderHex: "#93c5fd",
    textHex: "#ffffff",
  },
  {
    letter: "C",
    bgHex: "#eab308",
    borderHex: "#fef08a",
    textHex: "#111827",
  },
  {
    letter: "D",
    bgHex: "#16a34a",
    borderHex: "#86efac",
    textHex: "#ffffff",
  },
] as const;

const KEYPAD_DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;
const LETTERS = ["A", "B", "C", "D"] as const;
const DEFAULT_QUESTION_DURATION_SECONDS = 12;
const DEFAULT_JUSTE_CHIFFRE_DURATION_SECONDS = 20;
const JUSTE_CHIFFRE_MIN = 1;
const JUSTE_CHIFFRE_MAX = 1000;

function isJusteChiffreGameState(
  state: QuizGameState | null | undefined,
  gameTitle?: string | null,
  gameSlug?: string | null
): boolean {
  const mode = String(state?.mode ?? "").toLowerCase();
  const title = String(gameTitle ?? "").toLowerCase();
  const slug = String(gameSlug ?? "").toLowerCase();
  return (
    mode.includes("juste-chiffre") ||
    mode.includes("juste_chiffre") ||
    mode.includes("estimation") ||
    slug.includes("juste-chiffre") ||
    slug.includes("juste_chiffre") ||
    slug.includes("estimation") ||
    title.includes("juste chiffre") ||
    title.includes("estimation")
  );
}

function isTargetBlitzGameState(
  state: QuizGameState | null | undefined,
  gameTitle?: string | null,
  gameSlug?: string | null
): boolean {
  const mode = String(state?.mode ?? "").toLowerCase();
  const title = String(gameTitle ?? "").toLowerCase();
  const slug = String(gameSlug ?? "").toLowerCase();
  return (
    mode.includes("target-blitz") ||
    mode.includes("target_blitz") ||
    mode.includes("targetblitz") ||
    slug.includes("target-blitz") ||
    slug.includes("target_blitz") ||
    slug.includes("targetblitz") ||
    title.includes("target blitz")
  );
}

function isMarbleRushGameState(
  state: QuizGameState | null | undefined,
  gameTitle?: string | null,
  gameSlug?: string | null
): boolean {
  const mode = String(state?.mode ?? "").toLowerCase();
  const title = String(gameTitle ?? "").toLowerCase();
  const slug = String(gameSlug ?? "").toLowerCase();
  return (
    mode.includes("marble-rush") ||
    mode.includes("marble_rush") ||
    mode.includes("marblerush") ||
    slug.includes("marble-rush") ||
    slug.includes("marble_rush") ||
    slug.includes("marblerush") ||
    title.includes("marble rush")
  );
}

function parseNumericEstimate(
  raw: unknown,
  minVal: number,
  maxVal: number
): number | null {
  if (raw === null || raw === undefined) return null;
  const candidate =
    typeof raw === "object"
      ? (raw as { guess?: unknown; value?: unknown; answer?: unknown })
          .guess ??
        (raw as { guess?: unknown; value?: unknown; answer?: unknown })
          .value ??
        (raw as { guess?: unknown; value?: unknown; answer?: unknown })
          .answer
      : raw;
  const num =
    typeof candidate === "number"
      ? candidate
      : typeof candidate === "string" && candidate.trim() !== ""
      ? Number(candidate.trim())
      : NaN;
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num);
  if (rounded < minVal || rounded > maxVal) return null;
  return rounded;
}

function hashStringToSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function shuffleWithSeed<T>(items: T[], seedKey: string): T[] {
  const copy = [...items];
  let seed = hashStringToSeed(seedKey) || 1;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const itemI = copy[i];
    const itemJ = copy[j];
    if (itemI !== undefined && itemJ !== undefined) {
      copy[i] = itemJ;
      copy[j] = itemI;
    }
  }
  return copy;
}

function extractOptions(
  rawOptions: QuizQuestionPayload["options"]
): string[] {
  if (!rawOptions) return [];
  if (Array.isArray(rawOptions)) {
    return rawOptions.map((item) => String(item));
  }
  if (typeof rawOptions === "string") {
    try {
      const decoded = JSON.parse(rawOptions) as unknown;
      if (Array.isArray(decoded)) {
        return decoded.map((item) => String(item));
      }
    } catch {
      return [];
    }
  }
  return LETTERS.map((letter) => String(rawOptions[letter] ?? "")).filter(
    Boolean
  );
}

function normalizeAnswerLetter(
  raw: unknown,
  options: string[] = []
): string | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 3) {
    return LETTERS[raw] ?? null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const upper = trimmed.toUpperCase();
    if (upper === "A" || upper === "B" || upper === "C" || upper === "D") {
      return upper;
    }
    if (upper === "0" || upper === "1" || upper === "2" || upper === "3") {
      return LETTERS[Number(upper)] ?? null;
    }
    const matchedIdx = options.findIndex(
      (opt) => opt.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (matchedIdx >= 0 && matchedIdx <= 3) {
      return LETTERS[matchedIdx] ?? null;
    }
  }
  return null;
}

function resolveCorrectLetter(
  question: QuizQuestionPayload | null,
  options: string[] = []
): string | null {
  if (!question) return null;
  const rawIdx =
    typeof question.correctIndex === "number"
      ? question.correctIndex
      : typeof question.correct_index === "number"
      ? question.correct_index
      : null;
  if (rawIdx !== null && rawIdx >= 0 && rawIdx <= 3) {
    return LETTERS[rawIdx] ?? null;
  }
  return normalizeAnswerLetter(
    question.correct ??
      question.correctAnswer ??
      question.correct_answer ??
      question.answer,
    options
  );
}

function extractScoreValue(row: PlayerScore | undefined): number {
  if (!row) return 0;
  const rec = row as unknown as { total_score?: number; score?: number };
  const val = rec.total_score ?? rec.score ?? 0;
  return typeof val === "number" && Number.isFinite(val) ? Math.max(0, val) : 0;
}

export default function PlayerControllerPage() {
  const params = useParams<{ sessionCode: string }>();
  const sessionCode = (params?.sessionCode ?? "").toUpperCase();
  const supabase = getSupabaseBrowserClient();

  const [identity, setIdentity] = useState<PlayerIdentity | null>(null);
  const [nicknameInput, setNicknameInput] = useState<string>("");
  const [session, setSession] = useState<ExtendedGameSession | null>(null);
  const [gameMeta, setGameMeta] = useState<{
    title?: string | null;
    slug?: string | null;
  } | null>(null);
  const [players, setPlayers] = useState<SessionPlayer[]>([]);
  const [scores, setScores] = useState<PlayerScore[]>([]);
  const [localScore, setLocalScore] = useState<number>(0);
  const [submittedQuestionKey, setSubmittedQuestionKey] = useState<
    string | null
  >(null);
  const [submittedChoiceLetter, setSubmittedChoiceLetter] = useState<
    string | null
  >(null);
  const [highlightedChoiceLetter, setHighlightedChoiceLetter] = useState<
    string | null
  >(null);

  const [digitsInput, setDigitsInput] = useState<string>("");
  const [submittedEstimate, setSubmittedEstimate] = useState<number | null>(
    null
  );
  const [estimateFeedback, setEstimateFeedback] = useState<string | null>(null);
  const [isSubmittingEstimate, setIsSubmittingEstimate] =
    useState<boolean>(false);

  const cursorRef = useRef({ x: 50, y: 50 });
  const [cursorPos, setCursorPos] = useState({ x: 50, y: 50 });
  const [isFiring, setIsFiring] = useState<boolean>(false);
  const [stunnedUntilMs, setStunnedUntilMs] = useState<number>(0);
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());
  const [isPortraitViewport, setIsPortraitViewport] = useState<boolean>(false);
  const trackpadRef = useRef<HTMLDivElement | null>(null);
  const lastTouchRef = useRef<{ x: number; y: number; time: number } | null>(
    null
  );
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(
    null
  );
  const lastBroadcastRef = useRef<number>(0);
  const blitzChannelRef = useRef<ReturnType<
    NonNullable<typeof supabase>["channel"]
  > | null>(null);

  // Gyroscope & joystick state for Marble Rush
  const [gyroEnabled, setGyroEnabled] = useState<boolean>(false);
  const [gyroStatus, setGyroStatus] = useState<string>(
    "Appuie pour activer le gyroscope"
  );
  const [tiltVec, setTiltVec] = useState<{ ax: number; ay: number }>({
    ax: 0,
    ay: 0,
  });
  const latestRawOrientationRef = useRef<{ beta: number; gamma: number }>({
    beta: 0,
    gamma: 0,
  });
  const neutralOrientationRef = useRef<{ beta: number; gamma: number }>({
    beta: 0,
    gamma: 0,
  });
  const tiltVecRef = useRef<{ ax: number; ay: number }>({ ax: 0, ay: 0 });
  const joystickPadRef = useRef<HTMLDivElement | null>(null);
  const marbleChannelRef = useRef<ReturnType<
    NonNullable<typeof supabase>["channel"]
  > | null>(null);

  const [remainingSeconds, setRemainingSeconds] = useState<number>(
    DEFAULT_QUESTION_DURATION_SECONDS
  );
  const [isConnected, setIsConnected] = useState<boolean>(true);
  const [isJoining, setIsJoining] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string>("");

  const highlightTimeoutRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const settledQuestionsRef = useRef<Set<string>>(new Set());
  const currentScoreRef = useRef<number>(0);
  const snapshotByKeyRef = useRef<Record<string, QuestionSnapshot>>({});
  const prevQuestionKeyRef = useRef<string | null>(null);
  const questionStartMsRef = useRef<number>(Date.now());
  const identityRef = useRef<PlayerIdentity | null>(null);
  const sessionRef = useRef<ExtendedGameSession | null>(null);
  const scoresRef = useRef<PlayerScore[]>([]);
  const lastResetKeyRef = useRef<string>("");
  const lockedBlitzGameIdRef = useRef<string | null>(null);

  identityRef.current = identity;
  sessionRef.current = session;
  scoresRef.current = scores;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const checkOrientation = () => {
      const portrait = window.innerHeight > window.innerWidth;
      setIsPortraitViewport(portrait);
      if (!portrait) {
        window.scrollTo(0, 1);
      }
    };
    checkOrientation();
    window.addEventListener("resize", checkOrientation);
    window.addEventListener("orientationchange", checkOrientation);
    return () => {
      window.removeEventListener("resize", checkOrientation);
      window.removeEventListener("orientationchange", checkOrientation);
    };
  }, []);

  const persistPlayerScore = async (
    targetSessionId: string,
    targetIdentity: PlayerIdentity,
    nextScore: number
  ) => {
    if (!supabase || !targetSessionId) return;

    const clampedScore = Math.max(0, nextScore);

    const { data: existingRows } = await supabase
      .from("player_scores")
      .select("id, total_score")
      .eq("session_id", targetSessionId)
      .eq("player_id", targetIdentity.playerId);

    if (Array.isArray(existingRows) && existingRows.length > 0) {
      const targetId = (existingRows[0] as { id: string }).id;
      await supabase
        .from("player_scores")
        .update({
          nickname: targetIdentity.nickname,
          avatar_id: targetIdentity.avatarId,
          total_score: clampedScore,
        })
        .eq("id", targetId);
      return;
    }

    await supabase.from("player_scores").upsert(
      {
        session_id: targetSessionId,
        player_id: targetIdentity.playerId,
        nickname: targetIdentity.nickname,
        avatar_id: targetIdentity.avatarId,
        total_score: clampedScore,
      },
      { onConflict: "session_id,player_id" }
    );
  };

  const clearHighlightTimer = () => {
    if (highlightTimeoutRef.current !== null) {
      window.clearTimeout(highlightTimeoutRef.current);
      highlightTimeoutRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearHighlightTimer();
    };
  }, []);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator)) {
      return;
    }

    let isDisposed = false;

    const navWithWakeLock = navigator as Navigator & {
      wakeLock?: {
        request: (type: "screen") => Promise<WakeLockSentinelLike>;
      };
    };

    const releaseWakeLock = async () => {
      const current = wakeLockRef.current;
      wakeLockRef.current = null;
      if (current) {
        await current.release().catch(() => {});
      }
    };

    const requestWakeLock = async () => {
      if (isDisposed || document.visibilityState !== "visible") return;
      if (wakeLockRef.current) return;

      try {
        const sentinel = await navWithWakeLock.wakeLock?.request("screen");
        if (!sentinel) return;

        if (isDisposed) {
          await sentinel.release().catch(() => {});
          return;
        }

        wakeLockRef.current = sentinel;
      } catch {
        wakeLockRef.current = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void requestWakeLock();
      } else {
        void releaseWakeLock();
      }
    };

    const handleResume = () => {
      if (document.visibilityState === "visible") {
        void requestWakeLock();
      }
    };

    void requestWakeLock();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pageshow", handleResume);
    window.addEventListener("focus", handleResume);

    return () => {
      isDisposed = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pageshow", handleResume);
      window.removeEventListener("focus", handleResume);
      void releaseWakeLock();
    };
  }, []);

  useEffect(() => {
    if (!sessionCode) return;
    try {
      const saved = localStorage.getItem(`player_identity_${sessionCode}`);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<PlayerIdentity>;
        if (parsed?.playerId && parsed?.nickname) {
          const restored: PlayerIdentity = {
            playerId: parsed.playerId,
            playerToken:
              parsed.playerToken ??
              `tok-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            nickname: parsed.nickname,
            avatarId: parsed.avatarId ?? "gamepad",
            avatar: parsed.avatar ?? "🎮",
          };
          setIdentity(restored);
          identityRef.current = restored;
          setNicknameInput(restored.nickname);
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, [sessionCode]);

  useEffect(() => {
    if (!sessionCode) return;

    const handleOnline = () => setIsConnected(true);
    const handleOffline = () => setIsConnected(false);

    setIsConnected(typeof navigator !== "undefined" ? navigator.onLine : true);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [sessionCode]);

  const quizState = session?.game_state ?? {};
  const activeGameId = session?.game_id ?? null;
  const roundStatus = session?.status ?? "lobby";
  const statusLower = String(roundStatus).toLowerCase();
  const seriesNumber = Math.max(1, Number(quizState.seriesNumber ?? 1) || 1);
  const seriesSeed =
    typeof quizState.seriesSeed === "string" ? quizState.seriesSeed : "";

  const detectedMarbleRush = isMarbleRushGameState(
    quizState,
    gameMeta?.title,
    gameMeta?.slug
  );

  const detectedBlitz = isTargetBlitzGameState(
    quizState,
    gameMeta?.title,
    gameMeta?.slug
  );

  useEffect(() => {
    if (statusLower === "lobby" || statusLower === "finished") {
      lockedBlitzGameIdRef.current = null;
      return;
    }
    if (detectedBlitz) {
      lockedBlitzGameIdRef.current = activeGameId ?? "__blitz_active__";
    } else if (
      activeGameId &&
      lockedBlitzGameIdRef.current &&
      lockedBlitzGameIdRef.current !== "__blitz_active__" &&
      activeGameId !== lockedBlitzGameIdRef.current
    ) {
      lockedBlitzGameIdRef.current = null;
    }
  }, [detectedBlitz, activeGameId, statusLower]);

  const isMarbleRushMode = useMemo(() => {
    const isSessionActive =
      statusLower !== "finished" &&
      statusLower !== "ended" &&
      statusLower !== "completed";
    return Boolean(detectedMarbleRush && isSessionActive);
  }, [detectedMarbleRush, statusLower]);

  const isTargetBlitzMode = useMemo(() => {
    if (isMarbleRushMode) return false;
    if (detectedBlitz) return true;
    const isSessionActive =
      statusLower !== "lobby" &&
      statusLower !== "finished" &&
      statusLower !== "ended" &&
      statusLower !== "completed";
    if (!isSessionActive || !lockedBlitzGameIdRef.current) return false;
    if (lockedBlitzGameIdRef.current === "__blitz_active__") return true;
    return activeGameId === lockedBlitzGameIdRef.current;
  }, [isMarbleRushMode, detectedBlitz, statusLower, activeGameId]);

  const isJusteChiffreMode = useMemo(
    () =>
      !isMarbleRushMode &&
      !isTargetBlitzMode &&
      isJusteChiffreGameState(quizState, gameMeta?.title, gameMeta?.slug),
    [isMarbleRushMode, isTargetBlitzMode, quizState, gameMeta?.title, gameMeta?.slug]
  );

  const minEstimate = useMemo(() => {
    const raw = Number(quizState.minValue);
    return Number.isFinite(raw) && raw >= 1
      ? Math.round(raw)
      : JUSTE_CHIFFRE_MIN;
  }, [quizState.minValue]);

  const maxEstimate = useMemo(() => {
    const raw = Number(quizState.maxValue);
    return Number.isFinite(raw) && raw > minEstimate
      ? Math.round(raw)
      : JUSTE_CHIFFRE_MAX;
  }, [quizState.maxValue, minEstimate]);

  useEffect(() => {
    if (!session?.id) return;

    const isResetStatus =
      statusLower === "lobby" ||
      statusLower === "finished" ||
      statusLower === "ended" ||
      statusLower === "completed";

    const resetTrigger = isResetStatus
      ? `${session.id}-status:${statusLower}`
      : `${session.id}-series:${seriesNumber}:${seriesSeed}`;

    const isNewSeries =
      lastResetKeyRef.current !== "" &&
      !lastResetKeyRef.current.includes(`series:${seriesNumber}:${seriesSeed}`) &&
      resetTrigger.includes("series:");

    if (lastResetKeyRef.current === "") {
      lastResetKeyRef.current = resetTrigger;
      if (!isResetStatus) return;
    }

    if (!isResetStatus && !isNewSeries) {
      return;
    }

    if (lastResetKeyRef.current === resetTrigger) {
      return;
    }

    lastResetKeyRef.current = resetTrigger;
    currentScoreRef.current = 0;
    setLocalScore(0);
    settledQuestionsRef.current = new Set();
    snapshotByKeyRef.current = {};
    setSubmittedQuestionKey(null);
    setSubmittedChoiceLetter(null);
    setHighlightedChoiceLetter(null);
    setDigitsInput("");
    setSubmittedEstimate(null);
    setEstimateFeedback(null);
    setStunnedUntilMs(0);
    setScores((prev) => {
      const updated = prev.map((row) => ({
        ...row,
        total_score: 0,
      }));
      scoresRef.current = updated;
      return updated;
    });
  }, [session?.id, statusLower, seriesNumber, seriesSeed]);

  const activeQuestionIndex = useMemo<number | null>(() => {
    const rawIdx =
      quizState.questionIndex ?? quizState.currentQuestionIndex ?? null;
    if (typeof rawIdx === "number" && Number.isFinite(rawIdx) && rawIdx >= 0) {
      return Math.floor(rawIdx);
    }
    return null;
  }, [quizState.questionIndex, quizState.currentQuestionIndex]);

  const currentQuestionKey = useMemo<string | null>(() => {
    if (activeQuestionIndex === null) return null;
    return `${session?.id ?? sessionCode}-s${seriesNumber}-${seriesSeed}-q${activeQuestionIndex}`;
  }, [
    activeQuestionIndex,
    seriesNumber,
    seriesSeed,
    session?.id,
    sessionCode,
  ]);

  const activeQuestion = useMemo<QuizQuestionPayload | null>(() => {
    if (quizState.currentQuestion) {
      return quizState.currentQuestion;
    }
    const idx = activeQuestionIndex ?? 0;
    const fallbackPool: QuizQuestionPayload[] = isJusteChiffreMode
      ? (JUSTE_CHIFFRE_QUESTIONS as JusteChiffreQuestion[])
      : (QUESTIONS as QuizQuestion[]);

    const rawList: QuizQuestionPayload[] =
      Array.isArray(quizState.questions) && quizState.questions.length > 0
        ? quizState.questions
        : fallbackPool;

    if (rawList.length > 0) {
      const ordered = shuffleWithSeed<QuizQuestionPayload>(
        rawList,
        `${session?.id ?? ""}-${sessionCode}-${seriesNumber}-${seriesSeed}`
      ).slice(0, Math.min(15, rawList.length));
      const safeIdx = Math.min(idx, ordered.length - 1);
      return ordered[safeIdx] ?? null;
    }

    return null;
  }, [
    quizState.currentQuestion,
    quizState.questions,
    activeQuestionIndex,
    isJusteChiffreMode,
    seriesNumber,
    seriesSeed,
    session?.id,
    sessionCode,
  ]);

  const parsedOptions = useMemo<string[]>(() => {
    const raw =
      activeQuestion?.options ??
      activeQuestion?.choices ??
      activeQuestion?.answers;
    return extractOptions(raw);
  }, [activeQuestion]);

  const questionDuration = useMemo<number>(() => {
    if (
      typeof quizState.durationSeconds === "number" &&
      Number.isFinite(quizState.durationSeconds) &&
      quizState.durationSeconds > 0
    ) {
      return quizState.durationSeconds;
    }
    return isJusteChiffreMode
      ? DEFAULT_JUSTE_CHIFFRE_DURATION_SECONDS
      : DEFAULT_QUESTION_DURATION_SECONDS;
  }, [quizState.durationSeconds, isJusteChiffreMode]);

  const settleSnapshot = (
    snapshot: QuestionSnapshot | null,
    updateMessage: boolean
  ) => {
    const activeIdentity = identityRef.current;
    const activeSession = sessionRef.current;
    if (!activeIdentity || !snapshot) return;

    const settlementKey = `${activeIdentity.playerId}::${snapshot.key}`;
    if (settledQuestionsRef.current.has(settlementKey)) return;

    const chosenLetter = snapshot.chosenLetter;
    settledQuestionsRef.current.add(settlementKey);

    if (!chosenLetter) {
      if (updateMessage) {
        setStatusMessage("Temps écoulé • 0 pt");
      }
      return;
    }

    const correctLetter = resolveCorrectLetter(
      snapshot.question,
      snapshot.options
    );
    const isCorrect = Boolean(correctLetter) && chosenLetter === correctLetter;
    const delta = isCorrect ? 3 : -1;

    const dbRowScore = extractScoreValue(
      scoresRef.current.find((s) => s.player_id === activeIdentity.playerId)
    );
    const baseScore = Math.max(currentScoreRef.current, dbRowScore);
    const nextScore = Math.max(0, baseScore + delta);
    currentScoreRef.current = nextScore;
    setLocalScore(nextScore);

    setScores((prev) => {
      const exists = prev.some((s) => s.player_id === activeIdentity.playerId);
      const updated = exists
        ? prev.map((s) =>
            s.player_id === activeIdentity.playerId
              ? ({
                  ...s,
                  total_score: nextScore,
                  score: nextScore,
                } as PlayerScore)
              : s
          )
        : [
            ...prev,
            {
              id: `score-${activeIdentity.playerId}`,
              session_id: activeSession?.id ?? sessionCode,
              player_id: activeIdentity.playerId,
              total_score: nextScore,
              score: nextScore,
            } as unknown as PlayerScore,
          ];
      scoresRef.current = updated;
      return updated;
    });

    if (activeSession?.id) {
      void persistPlayerScore(activeSession.id, activeIdentity, nextScore);
    }

    if (updateMessage) {
      setStatusMessage(
        isCorrect
          ? "Temps écoulé • Bonne réponse (+3 pts)"
          : "Temps écoulé • Mauvaise réponse (-1 pt)"
      );
    }
  };

  useEffect(() => {
    if (
      isMarbleRushMode ||
      isTargetBlitzMode ||
      isJusteChiffreMode ||
      !currentQuestionKey ||
      !activeQuestion
    ) {
      return;
    }

    const existing = snapshotByKeyRef.current[currentQuestionKey];
    const chosen =
      submittedQuestionKey === currentQuestionKey && submittedChoiceLetter
        ? submittedChoiceLetter
        : existing?.chosenLetter ?? null;

    snapshotByKeyRef.current[currentQuestionKey] = {
      key: currentQuestionKey,
      question: activeQuestion,
      options: parsedOptions,
      chosenLetter: chosen,
    };
  }, [
    isMarbleRushMode,
    isTargetBlitzMode,
    isJusteChiffreMode,
    currentQuestionKey,
    activeQuestion,
    parsedOptions,
    submittedQuestionKey,
    submittedChoiceLetter,
  ]);

  useEffect(() => {
    const previousKey = prevQuestionKeyRef.current;
    if (
      !isMarbleRushMode &&
      !isTargetBlitzMode &&
      !isJusteChiffreMode &&
      previousKey &&
      previousKey !== currentQuestionKey
    ) {
      const prevSnap = snapshotByKeyRef.current[previousKey] ?? null;
      settleSnapshot(prevSnap, false);
    }

    prevQuestionKeyRef.current = currentQuestionKey;
    questionStartMsRef.current = Date.now();
    clearHighlightTimer();
    setSubmittedQuestionKey(null);
    setSubmittedChoiceLetter(null);
    setHighlightedChoiceLetter(null);
    setDigitsInput("");
    setSubmittedEstimate(null);
    setEstimateFeedback(null);
    setRemainingSeconds(questionDuration);
    setStatusMessage("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isMarbleRushMode,
    isTargetBlitzMode,
    isJusteChiffreMode,
    activeGameId,
    currentQuestionKey,
    questionDuration,
  ]);

  useEffect(() => {
    if (!isJusteChiffreMode || !identity?.playerId) return;
    const rawMap =
      quizState.estimates ?? quizState.guesses ?? quizState.answers ?? {};
    const existingEst = parseNumericEstimate(
      rawMap[String(identity.playerId)],
      minEstimate,
      maxEstimate
    );
    if (existingEst !== null && submittedEstimate === null) {
      setSubmittedEstimate(existingEst);
      setDigitsInput(String(existingEst));
    }
  }, [
    isJusteChiffreMode,
    identity?.playerId,
    quizState.estimates,
    quizState.guesses,
    quizState.answers,
    minEstimate,
    maxEstimate,
    submittedEstimate,
  ]);

  useEffect(() => {
    if (
      isMarbleRushMode ||
      isTargetBlitzMode ||
      currentQuestionKey === null ||
      roundStatus !== "playing" ||
      quizState.revealed ||
      quizState.isPaused
    ) {
      return;
    }

    const tick = () => {
      const elapsed = Math.max(
        0,
        (Date.now() - questionStartMsRef.current) / 1000
      );
      setRemainingSeconds(Math.max(0, questionDuration - elapsed));
    };

    tick();
    const intervalId = window.setInterval(tick, 200);
    return () => window.clearInterval(intervalId);
  }, [
    isMarbleRushMode,
    isTargetBlitzMode,
    currentQuestionKey,
    roundStatus,
    quizState.revealed,
    quizState.isPaused,
    questionDuration,
  ]);

  const alreadySubmittedThisQuestion =
    currentQuestionKey !== null &&
    submittedQuestionKey === currentQuestionKey;
  const isTimerExpired =
    !isMarbleRushMode &&
    !isTargetBlitzMode &&
    currentQuestionKey !== null &&
    roundStatus === "playing" &&
    !quizState.isPaused &&
    (remainingSeconds <= 0 || Boolean(quizState.revealed));
  const isPlaying = roundStatus === "playing" && !isTimerExpired;

  useEffect(() => {
    if (
      isMarbleRushMode ||
      isTargetBlitzMode ||
      isJusteChiffreMode ||
      !isTimerExpired ||
      !currentQuestionKey
    ) {
      return;
    }
    const snap = snapshotByKeyRef.current[currentQuestionKey] ?? null;
    settleSnapshot(snap, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isMarbleRushMode,
    isTargetBlitzMode,
    isJusteChiffreMode,
    isTimerExpired,
    currentQuestionKey,
    identity?.playerId,
  ]);

  useEffect(() => {
    if (!supabase || !sessionCode) return;

    let isMounted = true;
    let childrenChannel: ReturnType<typeof supabase.channel> | null = null;

    const loadGameMeta = async (gameId: string | null | undefined) => {
      if (!gameId) return;
      const { data } = await supabase
        .from("games")
        .select("title, slug")
        .eq("id", gameId)
        .maybeSingle<{ title?: string | null; slug?: string | null }>();
      if (isMounted && data) {
        setGameMeta(data);
      }
    };

    const loadPlayersAndScores = async (targetSessionId: string) => {
      const [{ data: playersData }, { data: scoresData }] = await Promise.all([
        supabase
          .from("session_players")
          .select("*")
          .eq("session_id", targetSessionId)
          .order("id", { ascending: true }),
        supabase
          .from("player_scores")
          .select("*")
          .eq("session_id", targetSessionId),
      ]);

      if (!isMounted) return;
      const nextPlayers = (playersData as SessionPlayer[] | null) ?? [];
      setPlayers(nextPlayers);

      if (scoresData) {
        const rows = scoresData as PlayerScore[];
        setScores(rows);
        scoresRef.current = rows;
        try {
          const saved = localStorage.getItem(`player_identity_${sessionCode}`);
          const parsed = saved
            ? (JSON.parse(saved) as Partial<PlayerIdentity>)
            : null;
          if (parsed?.playerId) {
            const match = rows.find((r) => r.player_id === parsed.playerId);
            if (match) {
              const dbScore = extractScoreValue(match);
              currentScoreRef.current = dbScore;
              setLocalScore(dbScore);
            }
          }
        } catch {
          // Ignore storage errors
        }
      }

      try {
        const saved = localStorage.getItem(`player_identity_${sessionCode}`);
        if (saved) {
          const parsed = JSON.parse(saved) as Partial<PlayerIdentity>;
          if (
            parsed?.playerId &&
            !nextPlayers.some((p) => p.id === parsed.playerId)
          ) {
            localStorage.removeItem(`player_identity_${sessionCode}`);
            setIdentity(null);
            identityRef.current = null;
            setLocalScore(0);
            currentScoreRef.current = 0;
            setStatusMessage("Tu as été exclu de la partie.");
          }
        }
      } catch {
        // Ignore storage errors
      }
    };

    const bindSessionData = (targetSession: ExtendedGameSession) => {
      if (childrenChannel) {
        void supabase.removeChannel(childrenChannel);
      }

      void loadPlayersAndScores(targetSession.id);
      void loadGameMeta(targetSession.game_id);

      childrenChannel = supabase
        .channel(`play-children-${targetSession.id}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "session_players",
            filter: `session_id=eq.${targetSession.id}`,
          },
          () => {
            void loadPlayersAndScores(targetSession.id);
          }
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "player_scores",
            filter: `session_id=eq.${targetSession.id}`,
          },
          () => {
            void loadPlayersAndScores(targetSession.id);
          }
        )
        .subscribe();
    };

    const fetchInitialSession = async () => {
      const { data } = await supabase
        .from("game_sessions")
        .select("*")
        .eq("code", sessionCode)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle<ExtendedGameSession>();

      if (!isMounted) return;
      if (data) {
        setSession(data);
        sessionRef.current = data;
        bindSessionData(data);
      }
    };

    void fetchInitialSession();

    const sessionChannel = supabase
      .channel(`play-session-${sessionCode}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "game_sessions",
          filter: `code=eq.${sessionCode}`,
        },
        (payload) => {
          if (!isMounted) return;
          const nextRow = payload.new as ExtendedGameSession | null;
          if (!nextRow) return;
          setSession(nextRow);
          sessionRef.current = nextRow;
          bindSessionData(nextRow);
        }
      )
      .subscribe();

    return () => {
      isMounted = false;
      void supabase.removeChannel(sessionChannel);
      if (childrenChannel) {
        void supabase.removeChannel(childrenChannel);
      }
    };
  }, [supabase, sessionCode]);

  const qcmChoices = useMemo(() => {
    return CHOICE_STYLES.map((style, idx) => ({
      ...style,
      optionValue: parsedOptions[idx] ?? style.letter,
    }));
  }, [parsedOptions]);

  const myScore = useMemo(() => {
    if (!identity) return 0;
    const match = scores.find((s) => s.player_id === identity.playerId);
    const dbScore = extractScoreValue(match);
    const effective = Math.max(localScore, dbScore, currentScoreRef.current);
    currentScoreRef.current = effective;
    return effective;
  }, [identity, scores, localScore]);

  const currentPlayerRecord = useMemo(() => {
    if (!identity) return undefined;
    return players.find(
      (p) =>
        p.id === identity.playerId ||
        (Boolean(identity.playerToken) &&
          (p as unknown as { player_token?: string }).player_token ===
            identity.playerToken)
    );
  }, [identity, players]);

  const myColor = useMemo(
    () =>
      getUniquePlayerColor(
        currentPlayerRecord?.id ?? identity?.playerId,
        players
      ),
    [currentPlayerRecord?.id, identity?.playerId, players]
  );

  // Marble Rush Broadcast channel + gyroscope listener + auto-calibration on new round
  useEffect(() => {
    if (!supabase || !sessionCode || !identity?.playerId || !isMarbleRushMode) {
      return;
    }

    const channel = supabase.channel(`marble-rush-${sessionCode}`, {
      config: {
        broadcast: { self: false },
      },
    });
    channel.subscribe();
    marbleChannelRef.current = channel;

    return () => {
      void supabase.removeChannel(channel);
      marbleChannelRef.current = null;
    };
  }, [supabase, sessionCode, identity?.playerId, isMarbleRushMode]);

  const sendMarbleInput = useCallback(
    (ax: number, ay: number, force = false) => {
      if (!identity?.playerId || !marbleChannelRef.current) return;
      const clampedX = Math.max(-1, Math.min(1, ax));
      const clampedY = Math.max(-1, Math.min(1, ay));
      tiltVecRef.current = { ax: clampedX, ay: clampedY };
      setTiltVec({ ax: clampedX, ay: clampedY });

      const now = Date.now();
      if (!force && now - lastBroadcastRef.current < 45) return;
      lastBroadcastRef.current = now;

      void marbleChannelRef.current.send({
        type: "broadcast",
        event: "marble-input",
        payload: {
          playerId: identity.playerId,
          ax: clampedX,
          ay: clampedY,
        },
      });
    },
    [identity?.playerId]
  );

  const handleCalibrateNeutral = useCallback(() => {
    neutralOrientationRef.current = { ...latestRawOrientationRef.current };
    sendMarbleInput(0, 0, true);
    setGyroStatus("Neutre calibré !");
  }, [sendMarbleInput]);

  useEffect(() => {
    if (!isMarbleRushMode) return;
    if (quizState.roundStarted) {
      neutralOrientationRef.current = { ...latestRawOrientationRef.current };
    }
  }, [isMarbleRushMode, quizState.roundStarted, quizState.roundNumber]);

  const handleEnableGyroscope = async () => {
    if (typeof window === "undefined" || !("DeviceOrientationEvent" in window)) {
      setGyroStatus("Gyroscope indisponible : utilise le joystick");
      return;
    }

    try {
      const devOri = window.DeviceOrientationEvent as DeviceOrientationWithPermission;
      if (typeof devOri.requestPermission === "function") {
        const res = await devOri.requestPermission();
        if (res !== "granted") {
          setGyroStatus("Permission refusée : utilise le joystick");
          return;
        }
      }
      neutralOrientationRef.current = { ...latestRawOrientationRef.current };
      setGyroEnabled(true);
      setGyroStatus("Gyroscope actif • Neutre calibré");
    } catch {
      setGyroStatus("Erreur gyroscope : utilise le joystick");
    }
  };

  useEffect(() => {
    if (!isMarbleRushMode || !gyroEnabled || typeof window === "undefined") {
      return;
    }

    const onOrientation = (event: DeviceOrientationEvent) => {
      const beta = typeof event.beta === "number" ? event.beta : 0;
      const gamma = typeof event.gamma === "number" ? event.gamma : 0;
      latestRawOrientationRef.current = { beta, gamma };

      const deltaGamma = gamma - neutralOrientationRef.current.gamma;
      const deltaBeta = beta - neutralOrientationRef.current.beta;

      const deadzone = 3;
      const maxTilt = 28;

      const normX =
        Math.abs(deltaGamma) < deadzone
          ? 0
          : (deltaGamma - Math.sign(deltaGamma) * deadzone) / (maxTilt - deadzone);
      const normY =
        Math.abs(deltaBeta) < deadzone
          ? 0
          : (deltaBeta - Math.sign(deltaBeta) * deadzone) / (maxTilt - deadzone);

      sendMarbleInput(normX, normY);
    };

    window.addEventListener("deviceorientation", onOrientation);
    return () => {
      window.removeEventListener("deviceorientation", onOrientation);
    };
  }, [isMarbleRushMode, gyroEnabled, sendMarbleInput]);

  const updateJoystickFromClient = (clientX: number, clientY: number) => {
    const pad = joystickPadRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = Math.max(20, rect.width / 2 - 16);

    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, maxR);
    const angle = Math.atan2(dy, dx);

    const normX = dist > 4 ? (Math.cos(angle) * clampedDist) / maxR : 0;
    const normY = dist > 4 ? (Math.sin(angle) * clampedDist) / maxR : 0;
    sendMarbleInput(normX, normY);
  };

  const stateStunnedUntil = useMemo(() => {
    if (!identity?.playerId) return 0;
    const raw = quizState.stunnedUntil?.[String(identity.playerId)];
    return typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
  }, [identity?.playerId, quizState.stunnedUntil]);

  const effectiveStunnedUntil = Math.max(stunnedUntilMs, stateStunnedUntil);
  const isBlitzStunned =
    isTargetBlitzMode && effectiveStunnedUntil > nowTickMs;

  useEffect(() => {
    if (!isBlitzStunned) return;
    const timer = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 150);
    return () => window.clearInterval(timer);
  }, [isBlitzStunned]);

  useEffect(() => {
    if (!supabase || !sessionCode || !identity?.playerId || !isTargetBlitzMode) {
      return;
    }

    const channel = supabase.channel(`target-blitz-${sessionCode}`, {
      config: {
        broadcast: { self: false },
      },
    });

    channel
      .on("broadcast", { event: "player_stunned" }, (message) => {
        const payload = message.payload as
          | { playerId?: string; durationMs?: number }
          | undefined;
        if (payload?.playerId === identity.playerId) {
          const duration =
            typeof payload.durationMs === "number" && payload.durationMs > 0
              ? payload.durationMs
              : 2000;
          const until = Date.now() + duration;
          setStunnedUntilMs(until);
          setNowTickMs(Date.now());
        }
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void channel.send({
            type: "broadcast",
            event: "cursor_move",
            payload: {
              playerId: identity.playerId,
              playerName: identity.nickname,
              color: myColor.bgHex,
              x: cursorRef.current.x,
              y: cursorRef.current.y,
            },
          });
        }
      });

    blitzChannelRef.current = channel;

    return () => {
      void supabase.removeChannel(channel);
      blitzChannelRef.current = null;
    };
  }, [
    supabase,
    sessionCode,
    identity?.playerId,
    identity?.nickname,
    myColor.bgHex,
    isTargetBlitzMode,
  ]);

  const broadcastBlitzCursor = useCallback(
    (x: number, y: number, force = false) => {
      if (!identity || !blitzChannelRef.current) return;
      const now = Date.now();
      if (!force && now - lastBroadcastRef.current < 40) return;
      lastBroadcastRef.current = now;

      void blitzChannelRef.current.send({
        type: "broadcast",
        event: "cursor_move",
        payload: {
          playerId: identity.playerId,
          playerName: identity.nickname,
          color: myColor.bgHex,
          x,
          y,
        },
      });
    },
    [identity, myColor.bgHex]
  );

  const triggerBlitzShoot = useCallback(() => {
    if (!identity || isBlitzStunned || roundStatus !== "playing") return;

    setIsFiring(true);
    if (typeof navigator !== "undefined" && navigator.vibrate) {
      navigator.vibrate(25);
    }

    broadcastBlitzCursor(cursorRef.current.x, cursorRef.current.y, true);

    void blitzChannelRef.current?.send({
      type: "broadcast",
      event: "shoot",
      payload: {
        playerId: identity.playerId,
        playerName: identity.nickname,
        color: myColor.bgHex,
        x: cursorRef.current.x,
        y: cursorRef.current.y,
        timestamp: Date.now(),
      },
    });

    window.setTimeout(() => setIsFiring(false), 120);
  }, [
    identity,
    isBlitzStunned,
    roundStatus,
    broadcastBlitzCursor,
    myColor.bgHex,
  ]);

  const handleRecenterBlitz = () => {
    cursorRef.current = { x: 50, y: 50 };
    setCursorPos({ x: 50, y: 50 });
    broadcastBlitzCursor(50, 50, true);
  };

  const handleTrackpadTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    const now = Date.now();
    lastTouchRef.current = { x: touch.clientX, y: touch.clientY, time: now };
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, time: now };
  };

  const handleTrackpadTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!lastTouchRef.current || !trackpadRef.current || !touch) return;
    const rect = trackpadRef.current.getBoundingClientRect();

    const sensitivity = 1.35;
    const deltaX =
      ((touch.clientX - lastTouchRef.current.x) / rect.width) *
      100 *
      sensitivity;
    const deltaY =
      ((touch.clientY - lastTouchRef.current.y) / rect.height) *
      100 *
      sensitivity;

    const nextX = Math.max(2, Math.min(98, cursorRef.current.x + deltaX));
    const nextY = Math.max(5, Math.min(95, cursorRef.current.y + deltaY));

    cursorRef.current = { x: nextX, y: nextY };
    setCursorPos({ x: nextX, y: nextY });
    lastTouchRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now(),
    };

    broadcastBlitzCursor(nextX, nextY);
  };

  const handleTrackpadTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.changedTouches[0];
    if (touchStartRef.current && touch) {
      const dist = Math.hypot(
        touch.clientX - touchStartRef.current.x,
        touch.clientY - touchStartRef.current.y
      );
      const elapsed = Date.now() - touchStartRef.current.time;

      if (dist < 12 && elapsed < 220) {
        triggerBlitzShoot();
      }
    }
    lastTouchRef.current = null;
    touchStartRef.current = null;
  };

  const handleJoinGame = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = nicknameInput.trim();
    if (!cleanName || !sessionCode) return;

    setIsJoining(true);
    setStatusMessage("");

    try {
      let targetSession = session;

      if (!targetSession && supabase) {
        const { data } = await supabase
          .from("game_sessions")
          .select("*")
          .eq("code", sessionCode)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle<ExtendedGameSession>();
        targetSession = data ?? null;
        if (data) {
          setSession(data);
          sessionRef.current = data;
        }
      }

      const generatedId =
        identity?.playerId &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          identity.playerId
        )
          ? identity.playerId
          : crypto.randomUUID();

      const newIdentity: PlayerIdentity = {
        playerId: generatedId,
        playerToken:
          identity?.playerToken ??
          `tok-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        nickname: cleanName,
        avatarId: identity?.avatarId ?? "gamepad",
        avatar: identity?.avatar ?? "🎮",
      };

      setIdentity(newIdentity);
      identityRef.current = newIdentity;

      try {
        localStorage.setItem(
          `player_identity_${sessionCode}`,
          JSON.stringify(newIdentity)
        );
      } catch {
        // Ignore storage errors
      }

      if (supabase && targetSession?.id) {
        const { data: currentSessionPlayers } = await supabase
          .from("session_players")
          .select("id, player_token, color_index")
          .eq("session_id", targetSession.id);

        const existingRows =
          (currentSessionPlayers as Array<{
            id: string;
            player_token?: string;
            color_index?: number | null;
          }> | null) ?? [];

        const existingSelf = existingRows.find(
          (row) =>
            row.id === newIdentity.playerId ||
            row.player_token === newIdentity.playerToken
        );

        const assignedColorIndex =
          typeof existingSelf?.color_index === "number"
            ? existingSelf.color_index
            : getNextAvailableColorIndex(existingRows);

        const { error: playerError } = await supabase
          .from("session_players")
          .upsert(
            {
              id: newIdentity.playerId,
              session_id: targetSession.id,
              nickname: newIdentity.nickname,
              avatar_id: newIdentity.avatarId,
              player_token: newIdentity.playerToken,
              color_index: assignedColorIndex,
              is_connected: true,
              last_seen_at: new Date().toISOString(),
            },
            { onConflict: "session_id,player_token" }
          );

        if (playerError) {
          setStatusMessage(`Connexion impossible : ${playerError.message}`);
          return;
        }

        await persistPlayerScore(targetSession.id, newIdentity, 0);

        const [{ data: playersData }, { data: scoresData }] =
          await Promise.all([
            supabase
              .from("session_players")
              .select("*")
              .eq("session_id", targetSession.id)
              .order("id", { ascending: true }),
            supabase
              .from("player_scores")
              .select("*")
              .eq("session_id", targetSession.id),
          ]);

        if (playersData) setPlayers(playersData as SessionPlayer[]);
        if (scoresData) {
          setScores(scoresData as PlayerScore[]);
          scoresRef.current = scoresData as PlayerScore[];
        }
      }

      setStatusMessage("Connecté à la partie !");
    } finally {
      setIsJoining(false);
    }
  };

  const handleSubmitChoice = async (choice: {
    letter: string;
    optionValue: string;
  }) => {
    if (
      !identity ||
      alreadySubmittedThisQuestion ||
      !isPlaying ||
      !currentQuestionKey
    ) {
      return;
    }

    const round = (activeQuestionIndex ?? 0) + 1;
    const chosenLetter = choice.letter;

    snapshotByKeyRef.current[currentQuestionKey] = {
      key: currentQuestionKey,
      question: activeQuestion ?? {},
      options: parsedOptions,
      chosenLetter,
    };

    if (supabase && session?.id) {
      const currentAnswers =
        quizState.answers && typeof quizState.answers === "object"
          ? ({ ...quizState.answers } as Record<string, string>)
          : {};
      currentAnswers[String(identity.playerId)] = chosenLetter;

      const nextGameState: QuizGameState = {
        ...quizState,
        answers: currentAnswers,
      };

      const [{ error: actionError }, { error: sessionUpdateError }] =
        await Promise.all([
          supabase.from("player_actions").insert({
            session_id: session.id,
            player_id: identity.playerId,
            round_number: round,
            action_type: "answer",
            payload: {
              answer: choice.optionValue,
              choice_letter: chosenLetter,
              question_index: activeQuestionIndex ?? 0,
            },
          }),
          supabase
            .from("game_sessions")
            .update({ game_state: nextGameState })
            .eq("id", session.id),
        ]);

      if (actionError || sessionUpdateError) {
        setStatusMessage(
          `Envoi impossible : ${
            actionError?.message ?? sessionUpdateError?.message ?? ""
          }`
        );
        return;
      }

      setSession((prev) => {
        const updated = prev ? { ...prev, game_state: nextGameState } : prev;
        sessionRef.current = updated;
        return updated;
      });
    }

    clearHighlightTimer();
    setSubmittedQuestionKey(currentQuestionKey);
    setSubmittedChoiceLetter(chosenLetter);
    setHighlightedChoiceLetter(chosenLetter);
    highlightTimeoutRef.current = window.setTimeout(() => {
      setHighlightedChoiceLetter(null);
      highlightTimeoutRef.current = null;
    }, 1000);

    setStatusMessage(
      `Choix ${chosenLetter} enregistré (points à la fin du chrono)`
    );
  };

  const isKeypadLocked =
    submittedEstimate !== null || !isPlaying || isSubmittingEstimate;

  const handleDigitPress = (digit: string) => {
    if (isKeypadLocked) return;
    setEstimateFeedback(null);
    setDigitsInput((prev) => {
      if (prev === "0") {
        return digit === "0" ? "0" : digit;
      }
      const next = `${prev}${digit}`;
      if (next.length > 4) return prev;
      const parsed = Number(next);
      if (parsed > maxEstimate) {
        setEstimateFeedback(
          `Maximum ${maxEstimate} (entre ${minEstimate} et ${maxEstimate})`
        );
        return prev;
      }
      return next;
    });
  };

  const handleBackspaceDigit = () => {
    if (isKeypadLocked) return;
    setEstimateFeedback(null);
    setDigitsInput((prev) => prev.slice(0, -1));
  };

  const handleClearDigits = () => {
    if (isKeypadLocked) return;
    setEstimateFeedback(null);
    setDigitsInput("");
  };

  const handleSubmitEstimate = async () => {
    if (isKeypadLocked || !identity) return;

    const trimmed = digitsInput.trim();
    if (!trimmed) {
      setEstimateFeedback(
        `Entre un nombre entre ${minEstimate} et ${maxEstimate}.`
      );
      return;
    }

    const numericValue = Number(trimmed);
    if (
      !Number.isInteger(numericValue) ||
      numericValue < minEstimate ||
      numericValue > maxEstimate
    ) {
      setEstimateFeedback(
        `La réponse doit être entre ${minEstimate} et ${maxEstimate}.`
      );
      return;
    }

    setIsSubmittingEstimate(true);
    setEstimateFeedback(null);

    try {
      const round = (activeQuestionIndex ?? 0) + 1;
      const playerIdStr = String(identity.playerId);

      const currentEstimates =
        quizState.estimates && typeof quizState.estimates === "object"
          ? { ...quizState.estimates }
          : {};
      const currentAnswers =
        quizState.answers && typeof quizState.answers === "object"
          ? { ...quizState.answers }
          : {};

      currentEstimates[playerIdStr] = numericValue;
      currentAnswers[playerIdStr] = String(numericValue);

      const nextGameState: QuizGameState = {
        ...quizState,
        estimates: currentEstimates,
        answers: currentAnswers,
      };

      if (supabase && session?.id) {
        const [{ error: actionError }, { error: updateError }] =
          await Promise.all([
            supabase.from("player_actions").insert({
              session_id: session.id,
              player_id: identity.playerId,
              round_number: round,
              action_type: "answer",
              payload: {
                answer: String(numericValue),
                guess: numericValue,
                question_index: activeQuestionIndex ?? 0,
              },
            }),
            supabase
              .from("game_sessions")
              .update({ game_state: nextGameState })
              .eq("id", session.id),
          ]);

        if (actionError || updateError) {
          setEstimateFeedback(
            `Envoi impossible : ${
              actionError?.message ?? updateError?.message ?? ""
            }`
          );
          return;
        }
      }

      setSubmittedEstimate(numericValue);
      setSession((prev) => {
        const updated = prev ? { ...prev, game_state: nextGameState } : prev;
        sessionRef.current = updated;
        return updated;
      });
      setStatusMessage(`Estimation ${numericValue} validée !`);
    } finally {
      setIsSubmittingEstimate(false);
    }
  };

  const isMarbleFullScreenActive = Boolean(identity) && isMarbleRushMode;
  const isBlitzLandscapeActive = Boolean(identity) && isTargetBlitzMode;
  const isFullScreenController =
    isMarbleFullScreenActive || isBlitzLandscapeActive;

  return (
    <div
      style={isFullScreenController ? { touchAction: "none" } : undefined}
      className={`min-h-[100dvh] bg-neutral-950 text-white flex flex-col justify-between select-none ${
        isFullScreenController
          ? "fixed inset-0 z-50 overflow-hidden p-2.5 sm:p-4"
          : "p-4 sm:p-5"
      }`}
    >
      <div
        className={`w-full mx-auto flex-1 flex flex-col ${
          isFullScreenController
            ? "max-w-none gap-2 min-h-0"
            : "max-w-md space-y-4"
        }`}
      >
        {!isFullScreenController && (
          <header className="flex items-center justify-between border-b border-white/10 pb-3.5 shrink-0">
            <div>
              <div className="text-[11px] uppercase tracking-widest text-neutral-400">
                Salle
              </div>
              <div className="font-mono text-xl font-bold tracking-widest text-amber-400">
                {sessionCode || "----"}
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5 bg-white/5 border border-white/10 rounded-xl px-3 py-1.5">
                <Trophy className="w-4 h-4 text-amber-400" />
                <span className="font-mono font-bold text-sm">
                  {myScore} pts
                </span>
              </div>

              <div
                className={`p-2 rounded-xl border ${
                  isConnected
                    ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                    : "bg-rose-500/10 border-rose-500/30 text-rose-300"
                }`}
                title={isConnected ? "Connecté" : "Hors ligne"}
              >
                {isConnected ? (
                  <Wifi className="w-4 h-4" />
                ) : (
                  <WifiOff className="w-4 h-4" />
                )}
              </div>
            </div>
          </header>
        )}

        {!identity ? (
          <form
            onSubmit={handleJoinGame}
            className="bg-white/5 border border-white/10 rounded-3xl p-6 space-y-4 my-auto"
          >
            <div className="flex items-center gap-2 text-amber-400 text-xs uppercase tracking-wider font-semibold">
              <Sparkles className="w-4 h-4" />
              <span>Rejoindre la partie</span>
            </div>

            <h1 className="text-2xl font-bold">Choisis ton pseudo</h1>

            <input
              type="text"
              value={nicknameInput}
              onChange={(e) => setNicknameInput(e.target.value)}
              placeholder="Ton pseudo..."
              maxLength={24}
              className="w-full rounded-2xl bg-black/40 border border-white/15 px-4 py-3 text-white placeholder:text-neutral-500 focus:outline-none focus:border-amber-400"
            />

            <button
              type="submit"
              disabled={!nicknameInput.trim() || isJoining}
              className="w-full py-3.5 rounded-2xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-black font-bold transition"
            >
              {isJoining ? "Connexion..." : "Entrer dans la salle"}
            </button>
          </form>
        ) : isMarbleRushMode ? (
          <main className="flex-1 min-h-0 flex flex-col justify-between gap-3">
            {/* Barre joueur + statut */}
            <div className="flex items-center justify-between gap-2 shrink-0">
              <div
                style={{
                  backgroundColor: myColor.bgHex,
                  borderColor: myColor.borderHex,
                  color: myColor.textHex,
                }}
                className="border-2 rounded-2xl px-3 py-1.5 flex items-center gap-2 min-w-0"
              >
                <span className="text-lg">{identity.avatar ?? "🎮"}</span>
                <span className="font-black text-sm truncate">
                  {identity.nickname}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="flex items-center gap-1 bg-white/5 border border-white/10 rounded-xl px-2.5 py-1.5">
                  <Trophy className="w-3.5 h-3.5 text-amber-400" />
                  <span className="font-mono font-bold text-xs">
                    {myScore} pts
                  </span>
                </div>
                <span className="px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 font-mono text-xs text-amber-300">
                  {sessionCode || "----"}
                </span>
              </div>
            </div>

            {/* Activation gyroscope + calibrage neutre */}
            <section className="bg-white/5 border border-white/10 rounded-3xl p-4 space-y-3 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                  <Compass className="w-4 h-4" />
                  <span>Marble Rush • Gyroscope</span>
                </span>
                <span className="text-[11px] font-mono text-neutral-400">
                  X:{tiltVec.ax.toFixed(2)} Y:{tiltVec.ay.toFixed(2)}
                </span>
              </div>

              <p className="text-xs text-neutral-300">{gyroStatus}</p>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleEnableGyroscope()}
                  className={`py-3 px-3 rounded-2xl font-bold text-xs uppercase tracking-wider transition ${
                    gyroEnabled
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/40"
                      : "bg-amber-400 hover:bg-amber-300 text-black"
                  }`}
                >
                  {gyroEnabled ? "Gyroscope activé" : "Activer gyroscope"}
                </button>

                <button
                  type="button"
                  onClick={handleCalibrateNeutral}
                  className="py-3 px-3 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 border border-white/15 font-bold text-xs uppercase tracking-wider text-white flex items-center justify-center gap-1.5 transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Calibrer neutre</span>
                </button>
              </div>
            </section>

            {/* Joystick tactile de secours */}
            <section className="flex-1 min-h-0 bg-white/5 border border-white/10 rounded-3xl p-4 flex flex-col items-center justify-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
                Commande tactile (gyroscope ou stick)
              </span>

              <div
                ref={joystickPadRef}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  updateJoystickFromClient(e.clientX, e.clientY);
                }}
                onPointerMove={(e) => {
                  if (e.buttons === 0 && e.pointerType === "mouse") return;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    updateJoystickFromClient(e.clientX, e.clientY);
                  }
                }}
                onPointerUp={() => sendMarbleInput(0, 0, true)}
                onPointerCancel={() => sendMarbleInput(0, 0, true)}
                className="relative w-44 h-44 rounded-full bg-black/50 border-2 border-white/15 flex items-center justify-center shadow-inner"
              >
                <div
                  style={{
                    transform: `translate(${tiltVec.ax * 52}px, ${
                      tiltVec.ay * 52
                    }px)`,
                    backgroundColor: myColor.bgHex,
                    borderColor: myColor.borderHex,
                  }}
                  className="w-14 h-14 rounded-full border-4 shadow-xl transition-transform duration-75"
                />
              </div>
            </section>
          </main>
        ) : isTargetBlitzMode ? (
          <main className="flex-1 min-h-0 flex flex-row items-stretch gap-3 sm:gap-5">
            {/* Moitié gauche : trackpad carré */}
            <section className="w-1/2 min-w-0 min-h-0 bg-white/5 border border-white/10 rounded-3xl p-2.5 flex flex-col items-center justify-between gap-1.5">
              <div className="w-full flex items-center justify-between shrink-0 px-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1 truncate">
                  <Crosshair className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Trackpad</span>
                </span>
                <button
                  type="button"
                  onClick={handleRecenterBlitz}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 active:bg-white/25 border border-white/15 text-[11px] font-bold text-white transition shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  Centre
                </button>
              </div>

              <div className="flex-1 w-full min-h-0 flex items-center justify-center">
                <div
                  ref={trackpadRef}
                  onTouchStart={handleTrackpadTouchStart}
                  onTouchMove={handleTrackpadTouchMove}
                  onTouchEnd={handleTrackpadTouchEnd}
                  className={`relative aspect-square h-full max-h-full max-w-full rounded-2xl border-2 transition-colors flex items-center justify-center overflow-hidden ${
                    roundStatus !== "playing"
                      ? "border-white/15 bg-black/50"
                      : isBlitzStunned
                      ? "border-rose-500/80 bg-rose-950/35"
                      : "border-cyan-400/45 bg-black/40 active:border-cyan-300"
                  }`}
                >
                  <div
                    className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 transition-transform duration-75"
                    style={{
                      left: `${cursorPos.x}%`,
                      top: `${cursorPos.y}%`,
                    }}
                  >
                    <div
                      className={`w-8 h-8 rounded-full border-2 flex items-center justify-center ${
                        isFiring ? "scale-150" : "scale-100"
                      } transition-transform`}
                      style={{ borderColor: myColor.bgHex }}
                    >
                      <div
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: myColor.bgHex }}
                      />
                    </div>
                  </div>

                  <div className="pointer-events-none text-center px-3 opacity-65">
                    {roundStatus !== "playing" ? (
                      <p className="text-amber-300 font-black text-xs uppercase tracking-wider">
                        {roundStatus === "paused"
                          ? "Pause"
                          : roundStatus === "finished"
                          ? "Terminée"
                          : "En attente"}
                      </p>
                    ) : isBlitzStunned ? (
                      <p className="text-rose-300 font-black text-xs uppercase tracking-wider">
                        Bloqué !
                      </p>
                    ) : (
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-cyan-200">
                        Glisse pour viser
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </section>

            {/* Moitié droite : infos compactes + gros bouton rond */}
            <aside className="w-1/2 min-w-0 min-h-0 bg-white/5 border border-white/10 rounded-3xl p-3 flex flex-col items-center justify-between gap-2">
              <div className="w-full flex items-center justify-between gap-2 shrink-0 px-1">
                <div
                  style={{
                    backgroundColor: myColor.bgHex,
                    borderColor: myColor.borderHex,
                    color: myColor.textHex,
                  }}
                  className="border rounded-xl px-2.5 py-1 flex items-center gap-1.5 min-w-0"
                >
                  <span className="text-sm">{identity.avatar ?? "🎮"}</span>
                  <span className="font-black text-xs truncate">
                    {identity.nickname}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isPortraitViewport && (
                    <span className="text-[10px] font-bold text-amber-300 bg-amber-400/15 border border-amber-400/35 rounded-lg px-2 py-0.5">
                      Paysage
                    </span>
                  )}
                  <div className="flex items-center gap-1 bg-black/40 border border-white/10 rounded-xl px-2.5 py-1">
                    <Trophy className="w-3.5 h-3.5 text-amber-400" />
                    <span className="font-mono font-bold text-xs">
                      {myScore}
                    </span>
                  </div>
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      isConnected ? "bg-emerald-400" : "bg-rose-400"
                    }`}
                    title={isConnected ? "Connecté" : "Hors ligne"}
                  />
                </div>
              </div>

              <div className="flex-1 w-full min-h-0 flex items-center justify-center">
                <button
                  type="button"
                  disabled={isBlitzStunned || roundStatus !== "playing"}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    triggerBlitzShoot();
                  }}
                  aria-label="Tirer"
                  className={`w-32 h-32 sm:w-36 sm:h-36 rounded-full font-black text-lg tracking-widest uppercase shadow-2xl flex flex-col items-center justify-center gap-1 transition-transform active:scale-90 ${
                    isBlitzStunned || roundStatus !== "playing"
                      ? "bg-neutral-800 text-neutral-500 border-2 border-white/10"
                      : "bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500 text-slate-950 border-4 border-amber-200/80 shadow-[0_0_32px_rgba(251,146,60,0.45)]"
                  }`}
                >
                  <Flame className="w-8 h-8" />
                  <span>
                    {roundStatus !== "playing"
                      ? "OFF"
                      : isBlitzStunned
                      ? "BLOQUÉ"
                      : "TIRER"}
                  </span>
                </button>
              </div>

              <div className="text-[10px] font-mono text-neutral-400 shrink-0">
                SALLE {sessionCode || "----"} • {roundStatus.toUpperCase()}
              </div>
            </aside>
          </main>
        ) : (
          <main className="flex-1 flex flex-col space-y-4">
            <div
              style={{
                backgroundColor: myColor.bgHex,
                borderColor: myColor.borderHex,
                color: myColor.textHex,
              }}
              className="border-2 rounded-3xl p-4 flex items-center justify-between shadow-lg shrink-0"
            >
              <div className="flex items-center gap-3">
                <span
                  style={{ backgroundColor: myColor.badgeBgHex }}
                  className="text-3xl flex h-12 w-12 items-center justify-center rounded-2xl"
                >
                  {identity.avatar ?? "🎮"}
                </span>
                <div>
                  <div className="font-black text-lg">{identity.nickname}</div>
                  <div className="text-xs opacity-90 font-semibold">
                    {activeQuestionIndex !== null
                      ? `Question ${activeQuestionIndex + 1}`
                      : isJusteChiffreMode
                      ? "Le Juste Chiffre"
                      : "Quiz"}{" "}
                    • État : <span className="uppercase">{roundStatus}</span>
                  </div>
                </div>
              </div>
              <Gamepad2 className="w-6 h-6 opacity-90" />
            </div>

            <div className="flex-1 flex flex-col justify-between bg-white/5 border border-white/10 rounded-3xl p-4 sm:p-5 space-y-4">
              {roundStatus !== "playing" ? (
                <div className="my-auto py-8 text-center space-y-1">
                  <p className="text-base font-bold text-amber-300">
                    {roundStatus === "paused"
                      ? "Partie en pause"
                      : roundStatus === "finished"
                      ? "Partie terminée"
                      : "Regarde la télé pour la suite..."}
                  </p>
                  <p className="text-xs text-neutral-400">
                    {activeQuestionIndex !== null
                      ? `Question ${activeQuestionIndex + 1}`
                      : "En attente"}
                  </p>
                </div>
              ) : isJusteChiffreMode ? (
                <div className="flex-1 flex flex-col justify-between gap-3">
                  <div className="rounded-2xl bg-black/40 border border-white/10 p-3 flex flex-col items-center gap-1.5">
                    <div className="w-full flex items-center justify-between text-[11px] font-bold text-neutral-400">
                      <span className="inline-flex items-center gap-1 text-amber-300">
                        <Target className="w-3.5 h-3.5" />
                        {minEstimate} à {maxEstimate}
                      </span>
                      {submittedEstimate !== null ? (
                        <span className="inline-flex items-center gap-1 text-emerald-300">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Validé
                        </span>
                      ) : isKeypadLocked ? (
                        <span className="inline-flex items-center gap-1 text-amber-300">
                          <Lock className="w-3.5 h-3.5" />
                          Verrouillé
                        </span>
                      ) : (
                        <span>Tape ton chiffre</span>
                      )}
                    </div>

                    <div className="w-full py-2.5 px-3 rounded-xl bg-neutral-900 border border-white/10 text-center font-mono text-4xl font-black tracking-wider text-amber-300">
                      {submittedEstimate !== null
                        ? submittedEstimate
                        : digitsInput || "—"}
                      {activeQuestion?.unit &&
                      (submittedEstimate !== null || digitsInput) ? (
                        <span className="text-sm font-sans font-bold text-neutral-300 ml-1.5">
                          {activeQuestion.unit}
                        </span>
                      ) : null}
                    </div>

                    {estimateFeedback && (
                      <p className="text-xs font-bold text-rose-300 text-center">
                        {estimateFeedback}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {KEYPAD_DIGITS.map((digit) => (
                      <button
                        key={digit}
                        type="button"
                        disabled={isKeypadLocked}
                        onClick={() => handleDigitPress(digit)}
                        className="h-12 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 disabled:opacity-35 disabled:pointer-events-none border border-white/15 font-mono text-xl font-black text-white transition"
                      >
                        {digit}
                      </button>
                    ))}

                    <button
                      type="button"
                      disabled={isKeypadLocked || !digitsInput}
                      onClick={handleClearDigits}
                      aria-label="Effacer"
                      className="h-12 rounded-2xl bg-rose-500/15 hover:bg-rose-500/25 active:scale-95 disabled:opacity-35 disabled:pointer-events-none border border-rose-400/35 flex items-center justify-center text-rose-200 transition"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      disabled={isKeypadLocked}
                      onClick={() => handleDigitPress("0")}
                      className="h-12 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 disabled:opacity-35 disabled:pointer-events-none border border-white/15 font-mono text-xl font-black text-white transition"
                    >
                      0
                    </button>

                    <button
                      type="button"
                      disabled={isKeypadLocked || !digitsInput}
                      onClick={handleBackspaceDigit}
                      aria-label="Corriger"
                      className="h-12 rounded-2xl bg-amber-500/15 hover:bg-amber-500/25 active:scale-95 disabled:opacity-35 disabled:pointer-events-none border border-amber-400/35 flex items-center justify-center text-amber-200 transition"
                    >
                      <Delete className="w-4 h-4" />
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={isKeypadLocked || !digitsInput}
                    onClick={() => void handleSubmitEstimate()}
                    className="w-full h-12 rounded-2xl bg-emerald-400 hover:bg-emerald-300 active:scale-[0.99] disabled:bg-white/10 disabled:text-neutral-500 disabled:pointer-events-none text-black font-black text-sm uppercase tracking-wider transition"
                  >
                    {submittedEstimate !== null
                      ? `Estimation validée (${submittedEstimate})`
                      : isSubmittingEstimate
                      ? "Validation..."
                      : "Valider"}
                  </button>
                </div>
              ) : (
                <div className="flex-1 grid grid-cols-2 grid-rows-2 gap-4 min-h-[300px]">
                  {qcmChoices.map((choice) => {
                    const isHighlighted =
                      highlightedChoiceLetter === choice.letter;
                    return (
                      <button
                        key={choice.letter}
                        type="button"
                        disabled={
                          alreadySubmittedThisQuestion || isTimerExpired
                        }
                        onClick={() =>
                          void handleSubmitChoice({
                            letter: choice.letter,
                            optionValue: choice.optionValue,
                          })
                        }
                        style={{
                          backgroundColor: choice.bgHex,
                          borderColor: isHighlighted
                            ? "#ffffff"
                            : choice.borderHex,
                          color: choice.textHex,
                        }}
                        className={`h-full min-h-[140px] rounded-3xl border-4 flex items-center justify-center text-6xl font-black tracking-tight shadow-xl active:scale-95 transition-all duration-300 ${
                          isHighlighted ? "scale-105" : "scale-100"
                        }`}
                      >
                        {choice.letter}
                      </button>
                    );
                  })}
                </div>
              )}

              {statusMessage && (
                <p className="text-xs text-emerald-300 text-center pt-1 font-semibold shrink-0">
                  {statusMessage}
                </p>
              )}
            </div>
          </main>
        )}
      </div>

      {!isFullScreenController && (
        <footer className="text-center text-[11px] text-neutral-500 pt-4 shrink-0">
          Manette Joueur • {sessionCode || "—"}
        </footer>
      )}
    </div>
  );
}
