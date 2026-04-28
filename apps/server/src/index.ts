import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";

type Player = {
  id: string;
  name: string;
  x: number;
  y: number;
};

type RoomPlayers = Record<string, Player>;
type Rooms = Record<string, RoomPlayers>;

type JoinPayload = {
  spaceId: string;
  name: string;
  x?: number;
  y?: number;
};

type MovePayload = {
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

const WORLD_MIN = 0;
const WORLD_MAX = 1200;
const MOVE_THROTTLE_MS = 50;
const CHAT_HISTORY_LIMIT = 100;

const PORT = Number(process.env.PORT ?? 4000);
const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: "*",
  },
});

const rooms: Rooms = {};
const socketToRoom = new Map<string, string>();
const socketLastMoveAt = new Map<string, number>();
const roomChatHistory = new Map<string, ChatMessage[]>();

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const normalizePosition = (x: number, y: number) => ({
  x: clamp(x, WORLD_MIN, WORLD_MAX),
  y: clamp(y, WORLD_MIN, WORLD_MAX),
});

const createChatMessage = (player: Player, text: string): ChatMessage => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  playerId: player.id,
  name: player.name,
  text,
  createdAt: new Date().toISOString(),
});

const cleanupRoomIfEmpty = (spaceId: string) => {
  if (rooms[spaceId] && Object.keys(rooms[spaceId]).length === 0) {
    delete rooms[spaceId];
    roomChatHistory.delete(spaceId);
  }
};

app.get("/health", (_req, res) => {
  res.status(200).json({ ok: true });
});

io.on("connection", (socket) => {
  socket.on("space:join", (payload: JoinPayload) => {
    const spaceId = payload.spaceId?.trim();
    const name = payload.name?.trim();

    if (!spaceId || !name) {
      socket.emit("error", { message: "spaceId and name are required" });
      return;
    }

    if (name.length > 32) {
      socket.emit("error", { message: "name must be 32 characters or fewer" });
      return;
    }

    const previousRoom = socketToRoom.get(socket.id);
    if (previousRoom) {
      socket.leave(previousRoom);
      delete rooms[previousRoom]?.[socket.id];
      socket.to(previousRoom).emit("player:left", { id: socket.id });
      cleanupRoomIfEmpty(previousRoom);
    }

    socket.join(spaceId);
    socketToRoom.set(socket.id, spaceId);

    if (!rooms[spaceId]) {
      rooms[spaceId] = {};
    }

    const startPosition = normalizePosition(payload.x ?? 0, payload.y ?? 0);

    const player: Player = {
      id: socket.id,
      name,
      x: startPosition.x,
      y: startPosition.y,
    };

    rooms[spaceId][socket.id] = player;

    socket.emit("space:state", {
      spaceId,
      players: rooms[spaceId],
      chat: roomChatHistory.get(spaceId) ?? [],
    });

    socket.to(spaceId).emit("player:joined", player);
  });

  socket.on("player:move", (payload: MovePayload) => {
    const spaceId = socketToRoom.get(socket.id);
    if (!spaceId) {
      socket.emit("error", { message: "Join a space first" });
      return;
    }

    if (!isFiniteNumber(payload?.x) || !isFiniteNumber(payload?.y)) {
      socket.emit("error", { message: "invalid move payload" });
      return;
    }

    const now = Date.now();
    const lastMoveAt = socketLastMoveAt.get(socket.id) ?? 0;
    if (now - lastMoveAt < MOVE_THROTTLE_MS) {
      return;
    }

    socketLastMoveAt.set(socket.id, now);

    const player = rooms[spaceId]?.[socket.id];
    if (!player) {
      return;
    }

    const nextPosition = normalizePosition(payload.x, payload.y);
    player.x = nextPosition.x;
    player.y = nextPosition.y;

    socket.to(spaceId).emit("player:moved", {
      id: socket.id,
      x: player.x,
      y: player.y,
    });
  });

  socket.on("chat:send", (payload: { message: string }) => {
    const spaceId = socketToRoom.get(socket.id);
    if (!spaceId) {
      socket.emit("error", { message: "Join a space first" });
      return;
    }

    const player = rooms[spaceId]?.[socket.id];
    if (!player) {
      return;
    }

    const messageText = payload?.message?.trim();
    if (!messageText) {
      return;
    }

    if (messageText.length > 280) {
      socket.emit("error", { message: "message must be 280 characters or fewer" });
      return;
    }

    const message = createChatMessage(player, messageText);
    const history = roomChatHistory.get(spaceId) ?? [];
    history.push(message);
    if (history.length > CHAT_HISTORY_LIMIT) {
      history.shift();
    }
    roomChatHistory.set(spaceId, history);

    io.to(spaceId).emit("chat:message", message);
  });

  socket.on("disconnect", () => {
    const spaceId = socketToRoom.get(socket.id);
    if (!spaceId) {
      return;
    }

    delete rooms[spaceId]?.[socket.id];
    socket.to(spaceId).emit("player:left", { id: socket.id });

    cleanupRoomIfEmpty(spaceId);

    socketToRoom.delete(socket.id);
    socketLastMoveAt.delete(socket.id);
  });
});

httpServer.listen(PORT, () => {
  console.log(`server listening on http://localhost:${PORT}`);
});
