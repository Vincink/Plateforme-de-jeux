"use client";

import React, { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Trophy, Skull, Sparkles, Flag, AlertTriangle } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { getUniquePlayerColor } from "@/lib/colorsplayer";
import type { PlayerSession } from "@/types/game.types";

type BotLevel = "cool" | "normal" | "expert";

type RosterPlayer = PlayerSession & {
  isBot?: boolean;
  botLevel?: BotLevel;
};

interface GyroInput {
  ax: number; // -1..1
  ay: number; // -1..1
  updatedAt: number;
}

interface MarbleEntity {
  id: string;
  nickname: string;
  avatar: string;
  isBot: boolean;
  botLevel: BotLevel;
  bgHex: string;
  borderHex: string;
  textHex: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  eliminated: boolean;
  finishedRank: number | null;
  finishedTimeMs: number | null;
  respawnUntil: number;
}

interface HoleObstacle {
  x: number;
  y: number;
  r: number;
}

interface BumperObstacle {
  x: number;
  y: number;
  r: number;
  pulse: number;
}

interface MovingWallObstacle {
  baseX: number;
  baseY: number;
  w: number;
  h: number;
  axis: "x" | "y";
  range: number;
  speed: number;
  phase: number;
  x: number;
  y: number;
}

interface StaticWall {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CourseLayout {
  width: number;
  height: number;
  startX: number;
  finishX: number;
  walls: StaticWall[];
  movingWalls: MovingWallObstacle[];
  holes: HoleObstacle[];
  bumpers: BumperObstacle[];
}

const CANVAS_W = 1280;
const CANVAS_H = 720;
const MARBLE_RADIUS = 18;
const ROUND_MAX_SECONDS = 50;

function buildCourseForRound(round: number, isFinal: boolean): CourseLayout {
  const speedBoost = 1 + Math.min(round - 1, 6) * 0.18 + (isFinal ? 0.35 : 0);
  const holeGrow = Math.min(round - 1, 5) * 3 + (isFinal ? 6 : 0);

  const walls: StaticWall[] = [
    // Bordures extérieures
    { x: 0, y: 0, w: CANVAS_W, h: 24 },
    { x: 0, y: CANVAS_H - 24, w: CANVAS_W, h: 24 },
    { x: 0, y: 0, w: 24, h: CANVAS_H },
    { x: CANVAS_W - 24, y: 0, w: 24, h: CANVAS_H },
    // Chicane centrale
    { x: 340, y: 24, w: 26, h: 240 },
    { x: 340, y: 456, w: 26, h: 240 },
    { x: 650, y: 170, w: 26, h: 380 },
    { x: 940, y: 24, w: 26, h: 230 },
    { x: 940, y: 466, w: 26, h: 230 },
  ];

  const holes: HoleObstacle[] = [
    { x: 250, y: 150, r: 28 + holeGrow },
    { x: 250, y: 570, r: 28 + holeGrow },
    { x: 500, y: 120, r: 30 + holeGrow },
    { x: 500, y: 360, r: 32 + holeGrow },
    { x: 500, y: 600, r: 30 + holeGrow },
    { x: 800, y: 210, r: 30 + holeGrow },
    { x: 800, y: 510, r: 30 + holeGrow },
    { x: 1050, y: 360, r: 34 + holeGrow },
  ];

  if (round >= 2 || isFinal) {
    holes.push(
      { x: 420, y: 240, r: 24 + holeGrow },
      { x: 420, y: 480, r: 24 + holeGrow },
      { x: 870, y: 360, r: 26 + holeGrow }
    );
  }

  const bumpers: BumperObstacle[] = [
    { x: 240, y: 360, r: 26, pulse: 0 },
    { x: 560, y: 240, r: 24, pulse: 0 },
    { x: 560, y: 480, r: 24, pulse: 0 },
    { x: 800, y: 360, r: 28, pulse: 0 },
    { x: 1030, y: 190, r: 24, pulse: 0 },
    { x: 1030, y: 530, r: 24, pulse: 0 },
  ];

  const movingWalls: MovingWallObstacle[] = [
    {
      baseX: 340,
      baseY: 310,
      w: 26,
      h: 100,
      axis: "y",
      range: 75,
      speed: 1.7 * speedBoost,
      phase: 0,
      x: 340,
      y: 310,
    },
    {
      baseX: 650,
      baseY: 40,
      w: 26,
      h: 110,
      axis: "y",
      range: 45,
      speed: 2.1 * speedBoost,
      phase: 1.4,
      x: 650,
      y: 40,
    },
    {
      baseX: 650,
      baseY: 570,
      w: 26,
      h: 110,
      axis: "y",
      range: 45,
      speed: 2.1 * speedBoost,
      phase: 3.1,
      x: 650,
      y: 570,
    },
    {
      baseX: 940,
      baseY: 310,
      w: 26,
      h: 100,
      axis: "y",
      range: 80,
      speed: 2.3 * speedBoost,
      phase: 2.2,
      x: 940,
      y: 310,
    },
  ];

  return {
    width: CANVAS_W,
    height: CANVAS_H,
    startX: 95,
    finishX: CANVAS_W - 95,
    walls,
    movingWalls,
    holes,
    bumpers,
  };
}

function resolveCircleRectCollision(
  marble: MarbleEntity,
  rx: number,
  ry: number,
  rw: number,
  rh: number
) {
  const closestX = Math.max(rx, Math.min(marble.x, rx + rw));
  const closestY = Math.max(ry, Math.min(marble.y, ry + rh));
  const dx = marble.x - closestX;
  const dy = marble.y - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq < marble.radius * marble.radius) {
    const dist = Math.sqrt(distSq) || 0.001;
    const nx = dx / dist;
    const ny = dy / dist;
    const overlap = marble.radius - dist;

    marble.x += nx * overlap;
    marble.y += ny * overlap;

    const vn = marble.vx * nx + marble.vy * ny;
    if (vn < 0) {
      const restitution = 0.65;
      marble.vx -= (1 + restitution) * vn * nx;
      marble.vy -= (1 + restitution) * vn * ny;
    }
  }
}

export default function MarbleRushTvPage() {
  const params = useParams();
  const router = useRouter();
  const rawCode = Array.isArray(params?.sessionCode)
    ? params.sessionCode[0]
    : params?.sessionCode;
  const sessionCode = (rawCode ?? "").toUpperCase();

  const supabase = getSupabaseBrowserClient();

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("lobby");
  const [roundNumber, setRoundNumber] = useState<number>(0);
  const [roster, setRoster] = useState<RosterPlayer[]>([]);
  const [eliminatedIds, setEliminatedIds] = useState<string[]>([]);
  const [lastEliminatedName, setLastEliminatedName] = useState<string | null>(
    null
  );
  const [champion, setChampion] = useState<RosterPlayer | null>(null);
  const [roundPhase, setRoundPhase] = useState<
    "waiting" | "countdown" | "racing" | "round_end" | "game_over"
  >("waiting");
  const [countdown, setCountdown] = useState<number>(3);
  const [timeLeft, setTimeLeft] = useState<number>(ROUND_MAX_SECONDS);
  const [qualifiedCount, setQualifiedCount] = useState<number>(0);
  const [activeRacersCount, setActiveRacersCount] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const marblesRef = useRef<MarbleEntity[]>([]);
  const courseRef = useRef<CourseLayout>(buildCourseForRound(1, false));
  const inputsRef = useRef<Record<string, GyroInput>>({});
  const roundStartTimeRef = useRef<number>(0);
  const roundPhaseRef = useRef(roundPhase);
  roundPhaseRef.current = roundPhase;
  const statusRef = useRef(status);
  statusRef.current = status;
  const lastHandledRoundRef = useRef<number>(0);
  const rosterRef = useRef<RosterPlayer[]>(roster);
  rosterRef.current = roster;
  const eliminatedIdsRef = useRef<string[]>(eliminatedIds);
  eliminatedIdsRef.current = eliminatedIds;

  // Charger session + joueurs + écoute temps réel
  useEffect(() => {
    if (!supabase || !sessionCode) return;
    let active = true;

    const loadSession = async () => {
      const { data: sessionRow, error } = await supabase
        .from("game_sessions")
        .select("*")
        .eq("code", sessionCode)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error || !sessionRow) {
        if (active) setErrorMsg("Session introuvable.");
        return;
      }

      if (!active) return;
      setSessionId(sessionRow.id);
      setStatus(sessionRow.status ?? "lobby");

      const gs = (sessionRow.game_state ?? {}) as Record<string, unknown>;
      const mode = String(gs.mode ?? gs.gameSlug ?? "");
      if (mode && mode !== "marble-rush") {
        if (mode === "target-blitz") {
          router.replace(`/tv/${sessionCode}/target`);
          return;
        }
        if (mode === "juste-chiffre") {
          router.replace(`/tv/${sessionCode}/juste-chiffre`);
          return;
        }
        if (mode === "quiz") {
          router.replace(`/tv/${sessionCode}/quiz`);
          return;
        }
      }

      const { data: dbPlayers } = await supabase
        .from("session_players")
        .select("*")
        .eq("session_id", sessionRow.id)
        .order("id", { ascending: true });

      const botsRaw = Array.isArray(gs.bots)
        ? (gs.bots as Array<Record<string, unknown>>)
        : [];
      const botPlayers: RosterPlayer[] = botsRaw.map((b, idx) => ({
        id: String(b.id ?? `bot-${idx}`),
        session_id: sessionRow.id,
        nickname: String(b.nickname ?? `Bot ${idx + 1}`),
        avatar: String(b.avatar ?? "🤖"),
        is_host: false,
        is_connected: true,
        isBot: true,
        botLevel: (b.botLevel as BotLevel) ?? "normal",
      }));

      const combined = [
        ...((dbPlayers as RosterPlayer[]) ?? []),
        ...botPlayers,
      ];
      setRoster(combined);

      const incomingRound = Number(gs.roundNumber ?? 0);
      const roundStarted = Boolean(gs.roundStarted);
      if (
        roundStarted &&
        incomingRound > 0 &&
        incomingRound !== lastHandledRoundRef.current &&
        sessionRow.status === "playing"
      ) {
        lastHandledRoundRef.current = incomingRound;
        setRoundNumber(incomingRound);
        startRoundSequence(incomingRound, combined);
      }
    };

    void loadSession();
    const interval = window.setInterval(() => void loadSession(), 1500);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, sessionCode]);

  // Canal Broadcast pour recevoir l'inclinaison gyroscope des téléphones
  useEffect(() => {
    if (!supabase || !sessionCode) return;

    const channel = supabase
      .channel(`marble-rush-${sessionCode}`)
      .on("broadcast", { event: "marble-input" }, (msg) => {
        const payload = msg.payload as {
          playerId?: string;
          ax?: number;
          ay?: number;
        };
        if (!payload?.playerId) return;
        const ax = Math.max(-1, Math.min(1, Number(payload.ax ?? 0)));
        const ay = Math.max(-1, Math.min(1, Number(payload.ay ?? 0)));
        inputsRef.current[String(payload.playerId)] = {
          ax,
          ay,
          updatedAt: Date.now(),
        };
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, sessionCode]);

  const startRoundSequence = (round: number, currentRoster: RosterPlayer[]) => {
    const activeList =
      round === 1
        ? currentRoster
        : currentRoster.filter(
            (p) => !eliminatedIdsRef.current.includes(String(p.id))
          );

    if (round === 1) {
      setEliminatedIds([]);
      eliminatedIdsRef.current = [];
      setLastEliminatedName(null);
      setChampion(null);
    }

    if (activeList.length <= 1) {
      setChampion(activeList[0] ?? null);
      setRoundPhase("game_over");
      return;
    }

    const isFinal = activeList.length === 2;
    const course = buildCourseForRound(round, isFinal);
    courseRef.current = course;

    const spacing = (CANVAS_H - 160) / Math.max(1, activeList.length);
    const entities: MarbleEntity[] = activeList.map((p, idx) => {
      const color = getUniquePlayerColor(p.id, currentRoster);
      return {
        id: String(p.id),
        nickname: p.nickname,
        avatar: p.avatar ?? "🎮",
        isBot: Boolean(p.isBot),
        botLevel: p.botLevel ?? "normal",
        bgHex: color.bgHex,
        borderHex: color.borderHex,
        textHex: color.textHex,
        x: course.startX,
        y: 80 + spacing * (idx + 0.5),
        vx: 0,
        vy: 0,
        radius: MARBLE_RADIUS,
        eliminated: false,
        finishedRank: null,
        finishedTimeMs: null,
        respawnUntil: 0,
      };
    });

    marblesRef.current = entities;
    setActiveRacersCount(entities.length);
    setQualifiedCount(0);
    setTimeLeft(ROUND_MAX_SECONDS);
    setCountdown(3);
    setRoundPhase("countdown");

    let count = 3;
    const timer = window.setInterval(() => {
      count -= 1;
      if (count > 0) {
        setCountdown(count);
      } else {
        window.clearInterval(timer);
        roundStartTimeRef.current = performance.now();
        setRoundPhase("racing");
      }
    }, 900);
  };

  const concludeRound = async (entities: MarbleEntity[]) => {
    if (roundPhaseRef.current === "round_end" || roundPhaseRef.current === "game_over") {
      return;
    }

    // Classer : d'abord ceux qui ont franchi la ligne (par ordre d'arrivée),
    // puis les autres par distance X la plus proche de l'arrivée.
    const ranked = [...entities].sort((a, b) => {
      if (a.finishedRank !== null && b.finishedRank !== null) {
        return a.finishedRank - b.finishedRank;
      }
      if (a.finishedRank !== null) return -1;
      if (b.finishedRank !== null) return 1;
      return b.x - a.x;
    });

    const eliminatedEntity = ranked[ranked.length - 1];
    if (!eliminatedEntity) return;

    const nextEliminated = [...eliminatedIdsRef.current, eliminatedEntity.id];
    eliminatedIdsRef.current = nextEliminated;
    setEliminatedIds(nextEliminated);
    setLastEliminatedName(eliminatedEntity.nickname);

    const remainingPlayers = rosterRef.current.filter(
      (p) => !nextEliminated.includes(String(p.id))
    );

    // Enregistrer les points dans Supabase (survivants +1 pt, champion +3 pts)
    if (supabase && sessionId) {
      const winnerPlayer =
        remainingPlayers.length === 1 ? remainingPlayers[0] : null;
      const { data: existingScores } = await supabase
        .from("player_scores")
        .select("*")
        .eq("session_id", sessionId);

      const scoreMap = new Map<string, number>();
      for (const row of existingScores ?? []) {
        scoreMap.set(
          String(row.player_id),
          Number(row.total_score ?? 0)
        );
      }

      for (const m of ranked) {
        if (m.isBot) continue;
        const isLast = m.id === eliminatedEntity.id;
        const isChamp = winnerPlayer && String(winnerPlayer.id) === m.id;
        const bonus = isChamp ? 3 : isLast ? 0 : 1;
        if (bonus > 0) {
          const prevVal = scoreMap.get(m.id) ?? 0;
          await supabase.from("player_scores").upsert(
            {
              session_id: sessionId,
              player_id: m.id,
              nickname: m.nickname,
              avatar_id: "gamepad",
              total_score: prevVal + bonus,
            },
            { onConflict: "session_id,player_id" }
          );
        }
      }
    }

    if (remainingPlayers.length <= 1) {
      setChampion(remainingPlayers[0] ?? null);
      setRoundPhase("game_over");
    } else {
      setRoundPhase("round_end");
    }
  };

  // Boucle physique 60 FPS + rendu Canvas
  useEffect(() => {
    let animId = 0;
    let lastTs = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.033, (now - lastTs) / 1000);
      lastTs = now;

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      const course = courseRef.current;
      const marbles = marblesRef.current;

      // Mise à jour des obstacles mobiles
      const elapsedSec = (now - roundStartTimeRef.current) / 1000;
      for (const mw of course.movingWalls) {
        const offset = Math.sin(elapsedSec * mw.speed + mw.phase) * mw.range;
        if (mw.axis === "y") {
          mw.y = mw.baseY + offset;
        } else {
          mw.x = mw.baseX + offset;
        }
      }

      if (roundPhaseRef.current === "racing" && statusRef.current === "playing") {
        const rem = Math.max(0, ROUND_MAX_SECONDS - elapsedSec);
        setTimeLeft(Math.ceil(rem));

        let finishedThisFrame = marbles.filter(
          (m) => m.finishedRank !== null
        ).length;

        for (const m of marbles) {
          if (m.finishedRank !== null) continue;

          if (m.respawnUntil > now) {
            continue;
          } else if (m.respawnUntil > 0 && m.respawnUntil <= now) {
            m.respawnUntil = 0;
            m.x = course.startX;
            m.y = 120 + Math.random() * (CANVAS_H - 240);
            m.vx = 0;
            m.vy = 0;
          }

          let ax = 0;
          let ay = 0;

          if (m.isBot) {
            // IA simple qui vise l'arrivée en évitant les trous proches
            ax = 0.72;
            const wave = Math.sin(now * 0.003 + m.y * 0.02);
            ay = wave * 0.35;
            for (const hole of course.holes) {
              const dx = hole.x - m.x;
              const dy = hole.y - m.y;
              const dist = Math.hypot(dx, dy);
              if (dx > 0 && dist < hole.r + 75) {
                ay += dy >= 0 ? -0.9 : 0.9;
              }
            }
            const botFactor =
              m.botLevel === "expert"
                ? 1.05
                : m.botLevel === "cool"
                ? 0.68
                : 0.85;
            ax *= botFactor;
            ay *= botFactor;
          } else {
            const inp = inputsRef.current[m.id];
            if (inp && Date.now() - inp.updatedAt < 1500) {
              ax = inp.ax;
              ay = inp.ay;
            }
          }

          const accel = 760;
          const friction = 0.982;
          m.vx = (m.vx + ax * accel * dt) * friction;
          m.vy = (m.vy + ay * accel * dt) * friction;

          const maxSpeed = 460;
          const spd = Math.hypot(m.vx, m.vy);
          if (spd > maxSpeed) {
            m.vx = (m.vx / spd) * maxSpeed;
            m.vy = (m.vy / spd) * maxSpeed;
          }

          m.x += m.vx * dt;
          m.y += m.vy * dt;

          // Murs fixes et mobiles
          for (const w of course.walls) {
            resolveCircleRectCollision(m, w.x, w.y, w.w, w.h);
          }
          for (const mw of course.movingWalls) {
            resolveCircleRectCollision(m, mw.x, mw.y, mw.w, mw.h);
          }

          // Bumpers
          for (const b of course.bumpers) {
            const dx = m.x - b.x;
            const dy = m.y - b.y;
            const dist = Math.hypot(dx, dy);
            const minDist = m.radius + b.r;
            if (dist < minDist) {
              const nx = (dx || 1) / (dist || 1);
              const ny = (dy || 0) / (dist || 1);
              m.x = b.x + nx * minDist;
              m.y = b.y + ny * minDist;
              m.vx = nx * 430;
              m.vy = ny * 430;
              b.pulse = 1;
            }
          }

          // Trous
          for (const hole of course.holes) {
            const dist = Math.hypot(m.x - hole.x, m.y - hole.y);
            if (dist < hole.r - 4) {
              m.respawnUntil = now + 1400;
              m.vx = 0;
              m.vy = 0;
              break;
            }
          }

          // Ligne d'arrivée
          if (m.x + m.radius >= course.finishX && m.respawnUntil === 0) {
            finishedThisFrame += 1;
            m.finishedRank = finishedThisFrame;
            m.finishedTimeMs = Math.round(now - roundStartTimeRef.current);
            m.vx = 0;
            m.vy = 0;
            setQualifiedCount(finishedThisFrame);
          }
        }

        // Collisions bille contre bille
        for (let i = 0; i < marbles.length; i++) {
          for (let j = i + 1; j < marbles.length; j++) {
            const a = marbles[i];
            const b = marbles[j];
            if (!a || !b) continue;
            if (
              a.finishedRank !== null ||
              b.finishedRank !== null ||
              a.respawnUntil > now ||
              b.respawnUntil > now
            ) {
              continue;
            }
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const dist = Math.hypot(dx, dy);
            const minDist = a.radius + b.radius;
            if (dist > 0 && dist < minDist) {
              const nx = dx / dist;
              const ny = dy / dist;
              const overlap = (minDist - dist) / 2;
              a.x -= nx * overlap;
              a.y -= ny * overlap;
              b.x += nx * overlap;
              b.y += ny * overlap;

              const rvx = b.vx - a.vx;
              const rvy = b.vy - a.vy;
              const velAlongNormal = rvx * nx + rvy * ny;
              if (velAlongNormal < 0) {
                const restitution = 0.92;
                const impulse = (-(1 + restitution) * velAlongNormal) / 2;
                a.vx -= impulse * nx;
                a.vy -= impulse * ny;
                b.vx += impulse * nx;
                b.vy += impulse * ny;
              }
            }
          }
        }

        // Dès que N-1 joueurs ont franchi la ligne (ou chrono écoulé), le dernier est éliminé
        const requiredQualifiers = Math.max(1, marbles.length - 1);
        if (finishedThisFrame >= requiredQualifiers || rem <= 0) {
          void concludeRound(marbles);
        }
      }

      // Dessin du plateau
      if (ctx) {
        ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

        // Fond plateau quadrillé
        ctx.fillStyle = "#0b0f19";
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

        ctx.strokeStyle = "rgba(255,255,255,0.04)";
        ctx.lineWidth = 1;
        for (let gx = 40; gx < CANVAS_W; gx += 40) {
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, CANVAS_H);
          ctx.stroke();
        }
        for (let gy = 40; gy < CANVAS_H; gy += 40) {
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.lineTo(CANVAS_W, gy);
          ctx.stroke();
        }

        // Zone départ
        ctx.fillStyle = "rgba(56, 189, 248, 0.12)";
        ctx.fillRect(24, 24, 120, CANVAS_H - 48);

        // Ligne d'arrivée damier
        ctx.fillStyle = "rgba(16, 185, 129, 0.18)";
        ctx.fillRect(course.finishX, 24, CANVAS_W - 24 - course.finishX, CANVAS_H - 48);
        ctx.strokeStyle = "#10b981";
        ctx.lineWidth = 4;
        ctx.setLineDash([12, 10]);
        ctx.beginPath();
        ctx.moveTo(course.finishX, 24);
        ctx.lineTo(course.finishX, CANVAS_H - 24);
        ctx.stroke();
        ctx.setLineDash([]);

        // Trous
        for (const hole of course.holes) {
          const grad = ctx.createRadialGradient(
            hole.x,
            hole.y,
            4,
            hole.x,
            hole.y,
            hole.r
          );
          grad.addColorStop(0, "#000000");
          grad.addColorStop(0.75, "#09090b");
          grad.addColorStop(1, "#ef4444");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(hole.x, hole.y, hole.r, 0, Math.PI * 2);
          ctx.fill();
        }

        // Murs fixes
        ctx.fillStyle = "#334155";
        ctx.strokeStyle = "#64748b";
        ctx.lineWidth = 2;
        for (const w of course.walls) {
          ctx.fillRect(w.x, w.y, w.w, w.h);
          ctx.strokeRect(w.x, w.y, w.w, w.h);
        }

        // Murs mobiles
        ctx.fillStyle = "#f59e0b";
        ctx.strokeStyle = "#fde68a";
        for (const mw of course.movingWalls) {
          ctx.fillRect(mw.x, mw.y, mw.w, mw.h);
          ctx.strokeRect(mw.x, mw.y, mw.w, mw.h);
        }

        // Bumpers
        for (const b of course.bumpers) {
          b.pulse = Math.max(0, b.pulse - dt * 4);
          const radius = b.r + b.pulse * 6;
          ctx.fillStyle = "#ec4899";
          ctx.strokeStyle = "#fbcfe8";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(b.x, b.y, radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Billes des joueurs
        for (const m of marbles) {
          if (m.respawnUntil > now) continue;

          ctx.save();
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.radius, 0, Math.PI * 2);
          ctx.fillStyle = m.bgHex;
          ctx.fill();
          ctx.lineWidth = 3;
          ctx.strokeStyle = m.borderHex;
          ctx.stroke();

          // Reflet bille
          ctx.beginPath();
          ctx.arc(
            m.x - m.radius * 0.32,
            m.y - m.radius * 0.32,
            m.radius * 0.28,
            0,
            Math.PI * 2
          );
          ctx.fillStyle = "rgba(255,255,255,0.45)";
          ctx.fill();

          // Pseudo au-dessus
          ctx.font = "bold 13px sans-serif";
          ctx.textAlign = "center";
          ctx.fillStyle = "#ffffff";
          ctx.fillText(m.nickname, m.x, m.y - m.radius - 7);
          ctx.restore();
        }
      }

      animId = window.requestAnimationFrame(step);
    };

    animId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(animId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const isFinalRound = activeRacersCount === 2;

  return (
    <div className="min-h-screen bg-neutral-950 text-white flex flex-col p-4 md:p-6 select-none overflow-hidden">
      {/* Bandeau supérieur */}
      <header className="flex items-center justify-between gap-4 pb-4 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-2xl bg-amber-400/20 border border-amber-400/40 flex items-center justify-center">
            <Sparkles className="w-6 h-6 text-amber-400" />
          </div>
          <div>
            <h1 className="text-2xl font-black tracking-tight">MARBLE RUSH</h1>
            <p className="text-xs text-neutral-400">
              Salle <span className="font-mono text-amber-400 font-bold">{sessionCode}</span> •{" "}
              {isFinalRound
                ? "FINALE À 2 !"
                : roundNumber > 0
                ? `Manche ${roundNumber} — Le dernier est éliminé`
                : "En attente du lancement"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          {roundPhase === "racing" && (
            <>
              <div className="px-4 py-2 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-sm font-bold text-emerald-300 flex items-center gap-2">
                <Flag className="w-4 h-4" />
                <span>
                  Qualifiés : {qualifiedCount} /{" "}
                  {Math.max(1, activeRacersCount - 1)}
                </span>
              </div>
              <div className="px-4 py-2 rounded-2xl bg-white/10 font-mono text-xl font-black">
                {timeLeft}s
              </div>
            </>
          )}
        </div>
      </header>

      {errorMsg && (
        <div className="mt-4 flex items-center gap-2 rounded-2xl bg-rose-500/20 border border-rose-500/40 px-4 py-3 text-rose-200 text-sm">
          <AlertTriangle className="w-5 h-5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Zone centrale Plateau */}
      <main className="flex-1 flex items-center justify-center relative my-3">
        <div className="relative w-full max-w-[1280px] aspect-[16/9] rounded-3xl overflow-hidden border-2 border-white/15 shadow-2xl bg-[#0b0f19]">
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            className="w-full h-full block"
          />

          {roundPhase === "waiting" && (
            <div className="absolute inset-0 bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center text-center p-6">
              <h2 className="text-4xl font-black mb-2">Prêts pour Marble Rush ?</h2>
              <p className="text-neutral-300 max-w-md mb-6">
                Inclinez votre téléphone pour guider votre bille jusqu&apos;à la ligne verte. À chaque manche, le dernier est éliminé !
              </p>
              <div className="flex flex-wrap justify-center gap-2 max-w-2xl">
                {roster.map((p) => {
                  const c = getUniquePlayerColor(p.id, roster);
                  return (
                    <span
                      key={p.id}
                      style={{
                        backgroundColor: c.bgHex,
                        borderColor: c.borderHex,
                        color: c.textHex,
                      }}
                      className="px-3.5 py-1.5 rounded-full border-2 font-bold text-sm"
                    >
                      {p.avatar ?? "🎮"} {p.nickname}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {roundPhase === "countdown" && (
            <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center">
              <span className="text-lg uppercase tracking-widest text-amber-300 font-bold mb-2">
                {isFinalRound ? "GRANDE FINALE" : `MANCHE ${roundNumber}`}
              </span>
              <span className="text-8xl font-black text-white animate-pulse">
                {countdown}
              </span>
            </div>
          )}

          {roundPhase === "round_end" && (
            <div className="absolute inset-0 bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center text-center p-6">
              <Skull className="w-16 h-16 text-rose-400 mb-3" />
              <h2 className="text-3xl font-black text-rose-300 mb-1">
                {lastEliminatedName} est éliminé !
              </h2>
              <p className="text-neutral-300">
                Appuyez sur <span className="text-amber-400 font-bold">Lancer la manche suivante (→)</span> sur la console animateur.
              </p>
            </div>
          )}

          {roundPhase === "game_over" && (
            <div className="absolute inset-0 bg-black/85 backdrop-blur-md flex flex-col items-center justify-center text-center p-6">
              <Trophy className="w-20 h-20 text-amber-400 mb-4" />
              <span className="text-sm uppercase tracking-widest text-amber-300 font-bold">
                Vainqueur de Marble Rush
              </span>
              <h2 className="text-5xl font-black mt-1 mb-4">
                {champion?.nickname ?? "Champion"}
              </h2>
              <p className="text-neutral-400 text-sm">
                Vous pouvez relancer une partie ou changer de jeu depuis le panneau admin.
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
