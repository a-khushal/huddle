"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import styles from "./page.module.css";

type Player = {
  id: string;
  name: string;
  x: number;
  y: number;
};

type ChatMessage = {
  id: string;
  playerId: string;
  name: string;
  text: string;
  createdAt: string;
};

const SERVER_URL = process.env.NEXT_PUBLIC_SERVER_URL ?? "http://localhost:4000";
const ROOM_ID = "lobby";
const CANVAS_SIZE = 560;
const PLAYER_RADIUS = 12;
const MOVE_SPEED = 3;
const EMIT_INTERVAL_MS = 50;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export default function Home() {
  const [name, setName] = useState("");
  const [joined, setJoined] = useState(false);
  const [connected, setConnected] = useState(false);
  const [selfId, setSelfId] = useState("");
  const [players, setPlayers] = useState<Record<string, Player>>({});
  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [debugEvents, setDebugEvents] = useState<string[]>([]);

  const socketRef = useRef<Socket | null>(null);
  const roomRef = useRef(ROOM_ID);
  const keysRef = useRef<Record<string, boolean>>({});
  const lastEmitAtRef = useRef(0);
  const playersRef = useRef<Record<string, Player>>({});
  const targetsRef = useRef<Record<string, { x: number; y: number }>>({});

  useEffect(() => {
    playersRef.current = players;
  }, [players]);

  const addDebug = (event: string, payload?: unknown) => {
    setDebugEvents((prev) => {
      const renderedPayload = payload ? ` ${JSON.stringify(payload)}` : "";
      const next = [`${new Date().toLocaleTimeString()} ${event}${renderedPayload}`, ...prev];
      return next.slice(0, 12);
    });
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      keysRef.current[event.key.toLowerCase()] = true;
    };

    const onKeyUp = (event: KeyboardEvent) => {
      keysRef.current[event.key.toLowerCase()] = false;
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  useEffect(() => {
    let animationFrameId = 0;

    const tick = () => {
      if (!joined || !selfId) {
        animationFrameId = requestAnimationFrame(tick);
        return;
      }

      const localPlayer = playersRef.current[selfId];
      if (!localPlayer) {
        animationFrameId = requestAnimationFrame(tick);
        return;
      }

      let nextX = localPlayer.x;
      let nextY = localPlayer.y;
      const keys = keysRef.current;

      if (keys.w || keys.arrowup) {
        nextY -= MOVE_SPEED;
      }
      if (keys.s || keys.arrowdown) {
        nextY += MOVE_SPEED;
      }
      if (keys.a || keys.arrowleft) {
        nextX -= MOVE_SPEED;
      }
      if (keys.d || keys.arrowright) {
        nextX += MOVE_SPEED;
      }

      nextX = clamp(nextX, PLAYER_RADIUS, CANVAS_SIZE - PLAYER_RADIUS);
      nextY = clamp(nextY, PLAYER_RADIUS, CANVAS_SIZE - PLAYER_RADIUS);

      if (nextX !== localPlayer.x || nextY !== localPlayer.y) {
        setPlayers((prev) => {
          const currentSelf = prev[selfId];
          if (!currentSelf) {
            return prev;
          }

          return {
            ...prev,
            [selfId]: {
              ...currentSelf,
              x: nextX,
              y: nextY,
            },
          };
        });

        const now = performance.now();
        if (now - lastEmitAtRef.current >= EMIT_INTERVAL_MS) {
          socketRef.current?.emit("player:move", { x: nextX, y: nextY });
          lastEmitAtRef.current = now;
        }
      }

      setPlayers((prev) => {
        const next = { ...prev };
        for (const [id, target] of Object.entries(targetsRef.current)) {
          if (id === selfId || !next[id]) {
            continue;
          }

          const current = next[id];
          const lerpedX = current.x + (target.x - current.x) * 0.25;
          const lerpedY = current.y + (target.y - current.y) * 0.25;
          next[id] = { ...current, x: lerpedX, y: lerpedY };
        }
        return next;
      });

      animationFrameId = requestAnimationFrame(tick);
    };

    animationFrameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animationFrameId);
  }, [joined, selfId]);

  const connectAndJoin = () => {
    const trimmedName = name.trim();
    if (!trimmedName || joined) {
      return;
    }

    const socket = io(SERVER_URL, {
      transports: ["websocket"],
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      setConnected(true);
      setSelfId(socket.id ?? "");
      addDebug("connect", { socketId: socket.id });
      socket.emit("space:join", {
        spaceId: roomRef.current,
        name: trimmedName,
        x: 120,
        y: 120,
      });
    });

    socket.on("disconnect", () => {
      setConnected(false);
      setJoined(false);
      addDebug("disconnect");
    });

    socket.on("space:state", (payload: { spaceId: string; players: Record<string, Player>; chat?: ChatMessage[] }) => {
      setPlayers(payload.players);
      targetsRef.current = Object.fromEntries(
        Object.values(payload.players).map((player) => [player.id, { x: player.x, y: player.y }]),
      );
      setChatMessages(payload.chat ?? []);
      setJoined(true);
      addDebug("space:state", { spaceId: payload.spaceId, players: Object.keys(payload.players).length });
    });

    socket.on("player:joined", (player: Player) => {
      setPlayers((prev) => ({ ...prev, [player.id]: player }));
      targetsRef.current[player.id] = { x: player.x, y: player.y };
      addDebug("player:joined", { id: player.id, name: player.name });
    });

    socket.on("player:moved", (payload: { id: string; x: number; y: number }) => {
      targetsRef.current[payload.id] = { x: payload.x, y: payload.y };
    });

    socket.on("player:left", (payload: { id: string }) => {
      setPlayers((prev) => {
        const next = { ...prev };
        delete next[payload.id];
        return next;
      });
      delete targetsRef.current[payload.id];
      addDebug("player:left", payload);
    });

    socket.on("chat:message", (message: ChatMessage) => {
      setChatMessages((prev) => [...prev, message].slice(-100));
      addDebug("chat:message", { from: message.name });
    });

    socket.on("error", (payload: { message: string }) => {
      addDebug("error", payload);
    });
  };

  const sendChat = () => {
    const message = chatInput.trim();
    if (!message) {
      return;
    }

    socketRef.current?.emit("chat:send", { message });
    setChatInput("");
  };

  const playersList = useMemo(() => Object.values(players), [players]);

  return (
    <main className={styles.page}>
      <section className={styles.leftPanel}>
        <h1>Metaverse Lobby Prototype</h1>
        <p>Join from two tabs and move with WASD or arrow keys.</p>

        <div className={styles.joinRow}>
          <input
            className={styles.input}
            value={name}
            maxLength={32}
            placeholder="Your name"
            onChange={(event) => setName(event.target.value)}
          />
          <button className={styles.button} onClick={connectAndJoin} disabled={joined || !name.trim()}>
            {joined ? "Joined" : "Join"}
          </button>
        </div>

        <div className={styles.statusRow}>
          <span>Server: {SERVER_URL}</span>
          <span>{connected ? "Connected" : "Disconnected"}</span>
          <span>Players: {playersList.length}</span>
        </div>

        <div className={styles.canvas}>
          {playersList.map((player) => (
            <div
              key={player.id}
              className={player.id === selfId ? styles.selfPlayer : styles.remotePlayer}
              style={{
                left: `${player.x - PLAYER_RADIUS}px`,
                top: `${player.y - PLAYER_RADIUS}px`,
              }}
              title={player.name}
            >
              <span>{player.name}</span>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.rightPanel}>
        <h2>Chat</h2>
        <div className={styles.chatBox}>
          {chatMessages.map((message) => (
            <p key={message.id}>
              <strong>{message.name}:</strong> {message.text}
            </p>
          ))}
        </div>
        <div className={styles.chatRow}>
          <input
            className={styles.input}
            value={chatInput}
            maxLength={280}
            placeholder="Type message"
            onChange={(event) => setChatInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                sendChat();
              }
            }}
          />
          <button className={styles.button} onClick={sendChat} disabled={!joined || !chatInput.trim()}>
            Send
          </button>
        </div>

        <h2>Debug Events</h2>
        <div className={styles.debugBox}>
          {debugEvents.map((event) => (
            <p key={event}>{event}</p>
          ))}
        </div>
      </section>
    </main>
  );
}
